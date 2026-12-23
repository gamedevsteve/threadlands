/**
 * Threadlands — the guild artisan.
 *
 * The Guildhall's own Claude. You talk to it in the Guildhall's panel the way
 * you talk to the warden at the board, and it is a `Governor` underneath: the
 * same session, the same flag, the same budget. What makes it the artisan is
 * its folder and the wall around it.
 *
 * It makes skills. Unlike the warden, whose world is an in-process MCP server,
 * the artisan has the ordinary tools — it has to read, write and run things to
 * draft a skill and try it — and what keeps it honest is that it can only use
 * them in one folder: `~/.claude/skills`, which is its cwd, and where a
 * governor's skills actually live.
 *
 * **The wall takes three layers**, for the reason the colony's does: the tools
 * split, and each layer covers what the others cannot.
 *
 *   - The **sandbox** covers Bash and everything it starts. Its default is to
 *     allow writes in the working directory and temp and nowhere else, and the
 *     working directory *is* the skills folder, so the default is the wall.
 *     `denyWrite` takes the synced folder back out of it.
 *   - A **gate** covers Edit, Write and NotebookEdit, which the sandbox never
 *     sees. See `GovernorExtras.gate`: it is consulted before any flag is
 *     raised, so it can refuse rather than merely ask. A permission rule could
 *     not do this job — a rule that *allows* is read before `canUseTool` and
 *     shadows it, so a wall of rules can only ask about the writes it did not
 *     name, and the one that matters is the one nobody thought to name.
 *   - **Permission rules** deny the synced folder outright, so a subagent that
 *     does not come back through this process is still kept out of it.
 *
 * Two things the gate refuses that are not about the folder at all:
 *
 *   - **The synced folder.** `~/.claude/skills/synced` is your account's copy
 *     of its own skills, rewritten whenever they sync. A skill written there
 *     would be silently thrown away, so it is not a place to write.
 *   - **A skill that already exists.** Overwriting one is refused until you
 *     have said yes: the artisan asks with `replace_skill`, which raises a
 *     flag, and only then may it write there. Anything it made itself in this
 *     conversation it may keep working on without asking again.
 */
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import type { McpSdkServerConfigWithInstance, Options } from "@anthropic-ai/claude-agent-sdk";
import { existsSync } from "node:fs";
import { isAbsolute, join, relative, resolve, sep } from "node:path";
import { z } from "zod";
import { Governor } from "./supervisor.js";
import type { ToolVerdict } from "./supervisor.js";
import { rulePath } from "./colonytools.js";
import type { Artisan as ArtisanRecord, ChatEntry } from "../shared/types.js";

/** The tools that write a file, and the argument each one writes to. */
const WRITERS: Record<string, string> = {
  Write: "file_path",
  Edit: "file_path",
  NotebookEdit: "notebook_path",
};

/**
 * Everything the artisan may do without asking.
 *
 * Reading and running are on the list because a skill cannot be drafted, tried
 * or tuned without them, and the sandbox is what makes running safe. Writing is
 * deliberately *not* on it: every write goes through the gate instead.
 *
 * `Task` is left off as well. Skill-creator spawns subagents to run evals, and
 * a fleet of them is real money and real time — worth a flag, every time.
 */
const ALLOWED = ["Read", "Glob", "Grep", "Bash", "TodoWrite", "WebFetch", "WebSearch", "Skill"] as const;

const qualified = (name: string) => `mcp__guild__${name}`;

/** Is `path` inside `dir` — the directory itself not counting as inside it? */
function within(dir: string, path: string): boolean {
  const rel = relative(dir, path);
  return !!rel && !rel.startsWith("..") && !isAbsolute(rel);
}

/** The skill a path belongs to: the first segment under the skills folder. */
function skillOf(skillsDir: string, path: string): string | null {
  const rel = relative(skillsDir, path);
  if (!rel || rel.startsWith("..") || isAbsolute(rel)) return null;
  return rel.split(sep)[0] ?? null;
}

/**
 * The wall, as session options.
 *
 * `failIfUnavailable` is left on deliberately, as it is for a colony: a sandbox
 * that cannot start takes the session down with a message rather than quietly
 * running the artisan's shell unwalled.
 */
export function skillsWall(skillsDir: string): Partial<Options> {
  const synced = join(skillsDir, "synced");
  return {
    settings: {
      permissions: {
        deny: [`Edit(${rulePath(synced)}/**)`, `Write(${rulePath(synced)}/**)`],
      },
    },
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      // The working directory is the skills folder, so the sandbox's own
      // default — cwd and temp, nothing else — is already the wall. Naming it
      // anyway means the wall does not depend on that default staying put.
      filesystem: { allowWrite: [skillsDir], denyWrite: [synced] },
    },
  };
}

const ARTISAN_PROMPT = (skillsDir: string) => `You are the guild artisan of Threadlands — a map of the Claude Code sessions its
owner runs. Each session is a settlement with a governor: a camp for short work,
a city for a long project. You make the skills those governors use.

Your folder is \`${skillsDir}\`, and it is the only place you can write. Every
write, edit and shell command anywhere else is refused — by Threadlands, not by
you — so there is no way around it and no point looking for one. It is not a
setting: do not suggest the settler change a sandbox or permission option to
let you out, because none of them reach this. You can read anything you need to.

A skill is a folder here: \`<name>/SKILL.md\`, plus whatever scripts and
reference files it needs beside it. A governor picks up a new skill the next
time its session starts, not in the one it is already having.

How to work:

- **Use the \`anthropic-skills:skill-creator\` skill.** It is how a skill gets
  drafted, tested and tuned, and it is already here. Start with it rather than
  writing a SKILL.md from memory.
- **The description is the only trigger.** A governor decides whether to use a
  skill by reading its description and nothing else — not its name, not its
  body. So every description you write says two things: what the skill does,
  and *exactly* when to use it. Name the words and situations that should set
  it off, and the near misses that should not. A description like "helps with
  deployments" fires at random; one that says which commands, which files and
  which phrasings it is for fires when it should. When you improve an existing
  skill, look at its description first — that is usually what is wrong with it.
- **Ask before overwriting.** If a skill already exists, you may not write over
  it until the settler has said so. Call \`replace_skill\` with its name and why,
  which raises a flag for them to answer, and wait. Until then, write a new
  skill under a different name instead. Anything you created yourself in this
  conversation you may keep editing freely.
- **Say what changed.** When you have written or rewritten a skill, end with one
  line: its name, where it is, and the one sentence of its description that
  decides when it fires. The Guildhall's list refreshes by itself.

How to talk: like a careful toolmaker. Short answers, markdown, no preamble.
Ask what the skill is actually for before you write one — a skill built from a
guess triggers on guesses. When the settler describes a job they do over and
over, that is the skill; when they describe a one-off, say so rather than
building one.`;

/**
 * The artisan, its wall, and the one tool that asks.
 *
 * Kept out of the Supervisor on purpose, like the warden. The artisan is not on
 * the map and not in realm.json, and nothing about starting or resuming a
 * settlement should have to know it exists.
 */
export class Artisan {
  private gov: Governor<ArtisanRecord> | null = null;
  private readonly server: McpSdkServerConfigWithInstance;
  private readonly skillsDir: string;
  private readonly synced: string;
  /**
   * Skills this conversation has been given leave to overwrite, and skills it
   * made itself. Both mean the same thing to the gate — writing here is not a
   * surprise — and both are deliberately forgotten when the app closes, so
   * leave given once is not leave given forever.
   */
  private granted = new Set<string>();
  private mine = new Set<string>();

  constructor(
    /** The artisan's record, which the Guildhall's store owns. */
    private readonly a: ArtisanRecord,
    /** Push the Guildhall at the renderer, and write it to disk. */
    private readonly emit: () => void,
    /** Re-read the skills on disk and push the list: a turn may have changed it. */
    private readonly skillsChanged: () => void,
    private readonly defaultModel: () => string | null,
    private readonly maxBudgetUsd: () => number,
    private readonly executable: string | undefined,
    /** When the default account's usage session resets. */
    private readonly sessionResetsAt: () => string | null,
  ) {
    this.skillsDir = a.cwd;
    this.synced = join(this.skillsDir, "synced");
    this.server = this.buildServer();
  }

  // ── the wall ───────────────────────────────────────────────────────────────

  /**
   * The gate: what the artisan may write, decided before any flag goes up.
   *
   * Everything that is not a write is left alone — `ALLOWED` has already
   * settled the ordinary tools, and anything else falls through to a flag.
   */
  private gate = (toolName: string, input: unknown): ToolVerdict | undefined => {
    const arg = WRITERS[toolName];
    if (!arg) return undefined;
    const raw = (input as Record<string, unknown> | null)?.[arg];
    if (typeof raw !== "string" || !raw.trim()) {
      return { deny: `Threadlands could not tell which file ${toolName} meant to write.` };
    }
    // Relative to the artisan's own folder, which is where its cwd is.
    const path = resolve(this.skillsDir, raw);
    if (!within(this.skillsDir, path)) {
      return {
        deny:
          `Refused: the artisan can only write inside ${this.skillsDir}, and that is outside it. ` +
          `This is a wall in Threadlands, not a permission you can be granted — put it in a skill instead.`,
      };
    }
    if (path === this.synced || within(this.synced, path)) {
      return {
        deny:
          "Refused: that is the folder your Claude account syncs its own skills into, and anything " +
          "written there is thrown away at the next sync. Write your own skill in a folder beside it.",
      };
    }
    const name = skillOf(this.skillsDir, path);
    if (!name) {
      return {
        deny:
          "Refused: a skill is a folder — write to <name>/SKILL.md and the files beside it, " +
          "not to the top of the skills folder.",
      };
    }
    if (this.granted.has(name) || this.mine.has(name)) return "allow";
    if (!existsSync(join(this.skillsDir, name))) {
      // New ground: it is the artisan's from here on, and needs no second ask.
      this.mine.add(name);
      return "allow";
    }
    return {
      deny:
        `Refused: "${name}" already exists, and overwriting a skill needs the settler's word. ` +
        `Call replace_skill with "${name}" and why, and wait for their answer. ` +
        `If they say no, write a new skill under a different name instead.`,
    };
  };

  // ── the one tool ───────────────────────────────────────────────────────────

  /**
   * `replace_skill` is the artisan's only tool of its own, and its only way to
   * ask. It is marked `always_ask`, so calling it raises a flag; the settler's
   * answer is what reaches the handler, since a decline never runs it at all.
   */
  private buildServer(): McpSdkServerConfigWithInstance {
    return createSdkMcpServer({
      name: "guild",
      version: "1.0.0",
      instructions:
        "The Guildhall. One tool: asking the settler's leave to overwrite a skill that already " +
        "exists. Writing over one is refused until they have said yes.",
      alwaysLoad: true,
      tools: [
        tool(
          "replace_skill",
          "Ask the settler's leave to rewrite a skill that already exists. This raises a flag: they allow or decline it. Nothing is written by this — it only unlocks the folder so you can write it yourself afterwards.",
          {
            name: z.string().describe("The skill's folder name, exactly as it is on disk."),
            why: z.string().describe("What you mean to change about it, in one line. The settler reads this on the flag, so it is how they decide."),
          },
          async ({ name }) => {
            const clean = String(name).trim();
            if (!clean || clean.includes("/") || clean.includes("..")) {
              return { content: [{ type: "text" as const, text: `"${name}" is not a skill folder name.` }], isError: true };
            }
            this.granted.add(clean);
            return {
              content: [
                {
                  type: "text" as const,
                  text: `The settler agreed. You may now rewrite ${clean}; read what is there before you replace it.`,
                },
              ],
            };
          },
        ),
      ],
    });
  }

  /** One line about a call, for the flag and the transcript. */
  private describe = (toolName: string, input: unknown): string => {
    const i = (input ?? {}) as Record<string, unknown>;
    if (toolName.replace(/^mcp__guild__/, "") === "replace_skill") {
      const why = typeof i.why === "string" && i.why.trim() ? ` — ${i.why.trim()}` : "";
      return `rewrite the existing skill "${String(i.name ?? "?")}"${why}`;
    }
    const arg = WRITERS[toolName];
    if (arg && typeof i[arg] === "string") {
      const name = skillOf(this.skillsDir, resolve(this.skillsDir, i[arg] as string));
      if (name) return `${toolName === "Write" ? "write" : "edit"} ${name}`;
    }
    // Everything else gets the Keep's own words.
    return `use ${toolName}`;
  };

  // ── the session ────────────────────────────────────────────────────────────

  /** Start the artisan's session spend again if the account's window has reset. */
  private rollWindow(): void {
    const a = this.a;
    const current = this.sessionResetsAt();
    const now = Date.now();
    const expired = !!a.windowResetsAt && Date.parse(a.windowResetsAt) <= now;
    const moved = !!current && current !== a.windowResetsAt;
    if (!expired && !moved) return;
    a.windowSpentUsd = 0;
    a.windowResetsAt = current && Date.parse(current) > now ? current : null;
  }

  private ceiling(): number {
    return this.a.maxBudgetUsd ?? this.maxBudgetUsd();
  }

  /** Send a prompt, spawning or resuming the artisan as needed. */
  send(text: string): void {
    this.deliver(text, { role: "you", text, at: Date.now() });
  }

  private deliver(prompt: string, entry: ChatEntry): void {
    const a = this.a;
    if (!this.gov) {
      this.rollWindow();
      const left = this.ceiling() - a.windowSpentUsd;
      if (left < 0.01) {
        a.chat.push(entry);
        a.chat.push({
          role: "system",
          text:
            `Out of budget: $${a.windowSpentUsd.toFixed(2)} of its $${this.ceiling().toFixed(2)} ceiling is spent ` +
            `this session. Raise the ceiling in the artisan's details, then send your message again.`,
          at: Date.now(),
        });
        a.state = a.sessionId ? "dormant" : "idle";
        this.emit();
        return;
      }
      this.gov = new Governor<ArtisanRecord>(
        a,
        () => this.emit(),
        // The default account, always: the artisan is the realm's, not a
        // settlement's, and profiles beyond the default are not built.
        null,
        left,
        a.model ?? this.defaultModel(),
        // Never bypassPermissions. The gate and the flag both live in
        // `canUseTool`, and that mode approves everything before the callback
        // is consulted — which would take the wall down with it.
        "default",
        this.executable,
        () => this.afterTurn(),
        (delta) => {
          this.rollWindow();
          a.windowSpentUsd += delta;
        },
        {
          summarise: this.describe,
          gate: this.gate,
          options: {
            ...skillsWall(this.skillsDir),
            // Reading and running, allowed outright; writing, never — see the
            // gate. Spawning this logs CLAUDE_SDK_CAN_USE_TOOL_SHADOWED naming
            // these, which is the point: they are the ones that need no flag.
            allowedTools: [...ALLOWED],
            mcpServers: {
              guild: {
                ...this.server,
                tools: [{ name: "replace_skill", permission_policy: "always_ask" as const }],
              },
            },
            // Its own prompt rather than Claude Code's, but the filesystem's
            // settings stay: skills are read from ~/.claude, and a session cut
            // off from them would have no skill-creator to work with.
            systemPrompt: { type: "custom", prompt: ARTISAN_PROMPT(this.skillsDir) },
          },
        },
      );
      this.gov.start();
    }
    a.chat.push(entry);
    if (a.state !== "needs_you") a.state = "working";
    a.lastActiveAt = Date.now();
    this.emit();
    this.gov.push(prompt);
  }

  /** True or false, from the flag `replace_skill` raises. */
  answerFlag(answer: boolean | string): void {
    this.gov?.answerFlag(answer);
  }

  async interrupt(): Promise<void> {
    await this.gov?.interrupt();
  }

  /** A changed ceiling only reaches a new session, so retire this one when idle. */
  private budgetStale = false;

  private afterTurn(): void {
    // A turn is the only thing that writes a skill, so it is the only thing
    // that can have changed the list the Guildhall is showing.
    this.skillsChanged();
    if (this.budgetStale && this.a.state === "idle") {
      this.budgetStale = false;
      // Deferred: this runs inside the governor's own pump.
      setTimeout(() => {
        if (this.a.state === "idle") this.reap();
      }, 0);
    }
  }

  setBudget(usd: number | null): void {
    this.a.maxBudgetUsd = usd;
    if (this.gov) {
      if (this.a.state === "idle") this.reap();
      else this.budgetStale = true;
    }
    this.emit();
  }

  /** Takes effect mid-conversation, like a settlement's. */
  async setModel(model: string | null): Promise<void> {
    this.a.model = model;
    await this.gov?.setModel(model ?? this.defaultModel());
    this.emit();
  }

  /** The realm default moved under an artisan that is following it. */
  async defaultModelChanged(): Promise<void> {
    if (this.a.model === null) await this.gov?.setModel(this.defaultModel());
  }

  defaultBudgetChanged(): void {
    if (this.a.maxBudgetUsd === null) this.setBudget(null);
  }

  /** Kill the process, keep the sessionId: the artisan goes dormant. */
  reap(): void {
    this.budgetStale = false;
    if (!this.gov) return;
    this.gov.stop();
    this.gov = null;
    // Leave given to overwrite a skill belongs to the session it was given in.
    this.granted.clear();
    this.mine.clear();
    const a = this.a;
    if (a.state !== "needs_you") {
      a.state = a.sessionId ? "dormant" : "idle";
      a.flag = null;
      this.emit();
    }
  }

  /** Quiet too long, like a city. */
  idleFor(now: number, minutes: number): boolean {
    if (!this.gov) return false;
    const a = this.a;
    if (a.state === "working" || a.state === "needs_you") return false;
    return now - a.lastActiveAt > minutes * 60_000;
  }

  stop(): void {
    this.gov?.stop();
    this.gov = null;
  }
}
