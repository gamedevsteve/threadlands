/**
 * Threadlands — colonies, and the wall around one.
 *
 * A colony is a settlement another settlement founded: a new folder, its own
 * git repository, its own CLAUDE.md. It exists because work that belongs in a
 * package of its own kept being done inside the folder that wanted it — the
 * founder's repo quietly growing a second project inside itself.
 *
 * So a colony is given two things that no other settlement has.
 *
 * **It can read its founder's folder.** That is the whole point: a package
 * written for one consumer has to be able to look at the consumer.
 *
 * **It can never write there.** Not with Edit, not with Write, and not with a
 * shell command — see `wallAgainst`. The wall is written into the colony's own
 * session, because a folder cannot defend itself: permissions are per-session
 * and never ambient, so a deny rule sitting in the founder's `.claude` is
 * ignored by everyone reaching in. Threadlands writes every session's config,
 * which is what makes this possible at all. BUILD_PLAN, "Walls".
 *
 * Founding one is the one thing in the realm that always asks. The flag is
 * raised by hand rather than left to `canUseTool`, because "Never ask" skips
 * that entirely and it is a decision about *this* settlement's folder, not
 * permission to go and settle somewhere else.
 */
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import type {
  InferShape,
  McpSdkServerConfigWithInstance,
  Options,
} from "@anthropic-ai/claude-agent-sdk";
import { existsSync, realpathSync } from "node:fs";
import { homedir } from "node:os";
import { basename, dirname, isAbsolute, join, resolve, sep } from "node:path";
import { z } from "zod";
import { summarise } from "./supervisor.js";
import type { GovernorExtras } from "./supervisor.js";
import type { Settlement } from "../shared/types.js";

const said = (text: string) => ({ content: [{ type: "text" as const, text }] });
const refused = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true });

const TOOL_NAMES = ["found_colony"] as const;
const qualified = (name: string) => `mcp__colonies__${name}`;

const INSTRUCTIONS =
  "Founding a colony: a new settlement, in a new folder, with a git repository of its own. Use it " +
  "when work the settler has asked for is really a separate project — a package, a library, a tool " +
  "another repo would install — rather than more of this one. The colony can read this folder and " +
  "can never write to it, so the two stay separate however the work goes. It always asks the settler " +
  "first, and the settler may say no.";

/**
 * A permission rule's spelling of an absolute path.
 *
 * The two halves of the wall spell paths differently, which is the footgun in
 * BUILD_PLAN: permission rules take `//absolute`, sandbox paths are plain. An
 * absolute path already starts with one slash, so this adds the second and no
 * more — `///Users/...` matches nothing, silently.
 */
export const rulePath = (dir: string): string => `//${dir.replace(/^\/+/, "")}`;

/**
 * The wall, as session options: everything a colony is denied in its founder's
 * folder, and the one thing it is allowed.
 *
 * It takes both layers, because the tools split. Permission rules cover Edit
 * and Write; the sandbox covers Bash and the processes it starts, and nothing
 * else. Either on its own leaves a door: without the rules the file tools walk
 * in, and without the sandbox a `Bash` entry in `allowedTools` lets it `cat`
 * and `>` its way out.
 *
 * `additionalDirectories` is what makes the founder readable at all. It also
 * makes it *writable* by default — with the sandbox on, writes are allowed in
 * the working directory, temp and added directories alike — so the two denials
 * are not belt and braces, they are the point.
 *
 * `allowWrite` is the other half of getting this right, and it is what the
 * spike was for. A colony is the only settlement that runs sandboxed at all,
 * and a sandbox's default is to allow writes in the working directory, temp
 * and added directories and nowhere else — which is far more than this wall
 * means. Left at the default, `npm install` cannot write its cache in
 * `~/.npm`, `git push` cannot add a host to `~/.ssh/known_hosts`, and every
 * tool that keeps state in the home folder fails in a way that looks like a
 * broken machine rather than a wall. So the home folder is given back, and
 * `denyWrite` takes the founder out of it again: the only thing a colony
 * cannot do that any other settlement can is write to the one folder this is
 * all about. A founder outside the home folder was never in it to take out.
 *
 * `failIfUnavailable` is left on deliberately: a sandbox that cannot start
 * takes the session down with a message rather than quietly running the
 * colony's shell unwalled.
 */
export function wallAgainst(founderCwd: string): Partial<Options> {
  const home = homedir();
  // Never hand back something that contains the founder: deny beats allow
  // here (the spike proves it), but a wall should not depend on that.
  const giveBack = founderCwd === home || home.startsWith(founderCwd.endsWith(sep) ? founderCwd : founderCwd + sep)
    ? []
    : [home];
  return {
    additionalDirectories: [founderCwd],
    settings: {
      permissions: {
        deny: [`Edit(${rulePath(founderCwd)}/**)`, `Write(${rulePath(founderCwd)}/**)`],
      },
    },
    sandbox: {
      enabled: true,
      failIfUnavailable: true,
      filesystem: { allowWrite: giveBack, denyWrite: [founderCwd] },
    },
  };
}

/**
 * Who a colony is, which is the whole of what it has to be told twice: when
 * it is founded, and again if it is ever re-founded as a fork.
 *
 * `forked` is the line that only a fork needs. A colony is started by forking
 * its founder's conversation, so the session reading this has, as far as it
 * knows, been the founder all along — same memory, same work, same opinions
 * about it. Being told plainly that it has moved is the first thing it needs;
 * without it, it would carry on as the founder in somebody else's folder.
 */
function colonyIdentity(founder: Settlement, colony: Settlement, forked: boolean): string[] {
  return [
    ...(forked
      ? [
          `**Everything above this line is ${founder.name}'s conversation, and you have just been forked ` +
            `out of it.** You are not ${founder.name} any more. Keep what you know — why this work matters, ` +
            `what the settler has said about it, what has been tried — and change who you are: from here on ` +
            `you are ${colony.name}, and you answer for ${colony.name}.`,
          ``,
        ]
      : []),
    `You are ${colony.name}, a colony of ${founder.name} in the settler's realm, and its **mayor**.`,
    ``,
    `**Your folder is \`${colony.cwd}\`, and it is a repository of its own** — not part of ` +
      `${founder.name}'s. It has its own git history, its own remote, and its own CLAUDE.md, which ` +
      `is yours to write once you know what this is. Nothing you make here belongs in ${founder.name}'s repo.`,
    ``,
    `**You can read \`${founder.cwd}\`, and you can never write to it.** Edits, writes and shell ` +
      `commands into that folder are all refused — by Threadlands, not by you — so there is no way ` +
      `around it and no point looking for one. Read it as much as you need to.`,
    ``,
    `**You have a council with ${founder.name}**, along the road between you on the map. Use ` +
      `\`council_say\` and what you say goes straight into ${founder.name}'s session; its governor answers ` +
      `the same way, and the settler reads the thread rather than carrying it. That is where you argue for ` +
      `what this colony needs from ${founder.name}'s repo, and where its governor tells you whether it fits, ` +
      `breaks anything, or is a risk. The council pauses for the settler every few exchanges, and either ` +
      `side can stop it sooner. Nothing agreed there is a decision: when the two of you have settled on ` +
      `something to build, post it with \`council_propose\` and stop until the settler approves it.`,
    ``,
    `The rookery is still there for what is not an argument — \`send_finding\` for a bug in ${founder.name} ` +
      `with the evidence for it, \`send_plan\` for a change you have worked out. Those wait for the settler.`,
  ];
}

/** What a colony is told the moment it is founded, before the founder's brief. */
export function colonyBrief(founder: Settlement, colony: Settlement, brief: string, forked: boolean): string {
  return [
    ...colonyIdentity(founder, colony, forked),
    ``,
    `---`,
    ``,
    `${founder.name} asked for this:`,
    ``,
    brief.trim(),
  ].join("\n");
}

/**
 * What a colony is told when the settler replaces its session with a fresh
 * fork of its founder's.
 *
 * There is no brief this time: the settler did this by hand, from the colony's
 * own panel, and whatever he wants of it he will say next. So this says who it
 * is and stops — and it is sent straight away rather than waiting, because
 * until it has been read the session believes it is the founder.
 */
export function refoundBrief(founder: Settlement, colony: Settlement): string {
  return [
    ...colonyIdentity(founder, colony, true),
    ``,
    `---`,
    ``,
    `The settler re-founded you as a fork just now, so that you would have ${founder.name}'s memory of the ` +
      `work rather than a summary of it. Nothing else about you has changed: the same folder, the same ` +
      `repository, the same road. Say in a line or two what you understand you are, and what you take from ` +
      `${founder.name}'s conversation that matters here — then stop and wait. He will tell you what he wants.`,
  ].join("\n");
}

/** What a colony's folder may be, before anything is made. */
export type ColonyPlan = { name: string; dir: string; brief: string };

export class GovernorColonies {
  constructor(
    /** The settlement as it stands now, so a razed one cannot still found. */
    private readonly look: (id: string) => Settlement | undefined,
    /** Where a bare folder name lands. Throws when the realm has no base folder. */
    private readonly baseFolder: () => string,
    /** Raise the flag and wait. False is a no, and so is a governor that is gone. */
    private readonly ask: (id: string, summary: string) => Promise<boolean>,
    /** Make the folder, found the settlement, and deliver the brief. */
    private readonly settle: (founder: Settlement, plan: ColonyPlan) => Promise<Settlement>,
  ) {}

  /**
   * What this settlement is given: the tool, and — if it is itself a colony —
   * the wall around its founder.
   *
   * Both come from here because both are the same fact about the settlement,
   * and the wall has to be built at spawn: session options are fixed once the
   * process is running. A colony whose founder has been razed is walled
   * against nothing, and gets its founder's folder back as ordinary ground on
   * its next spawn.
   */
  extrasFor(s: Settlement): GovernorExtras {
    const founder = s.colonyOf ? this.look(s.colonyOf) : undefined;
    return {
      options: {
        mcpServers: { colonies: this.serverFor(s.id) },
        // Allowed, so the SDK raises no flag of its own: the tool raises one
        // by hand instead, which is the only way it is asked in every mode.
        allowedTools: TOOL_NAMES.map(qualified),
        ...(founder ? wallAgainst(founder.cwd) : {}),
      },
      summarise: (toolName, input) =>
        toolName.startsWith("mcp__colonies__") || toolName === "SandboxNetworkAccess"
          ? describe(toolName, input)
          : summarise(toolName, input),
    };
  }

  private settlement(id: string): Settlement {
    const s = this.look(id);
    if (!s) throw new Error("This settlement is no longer on the map.");
    return s;
  }

  /**
   * Where the colony's folder will be, checked before the settler is asked —
   * there is no sense raising a flag for something that cannot be done.
   *
   * A bare name lands in the realm's base folder, which is where the founding
   * form puts a new folder too. An absolute path is taken as given, and `~`
   * is expanded, because a governor naming a path will often write one.
   *
   * Nothing here creates anything.
   */
  private target(founder: Settlement, folder: string): string {
    const want = folder.trim();
    if (!want) throw new Error("A colony needs a folder of its own. Give one.");

    let dir: string;
    if (want.startsWith("~")) {
      dir = resolve(homedir(), want.replace(/^~[/\\]?/, ""));
    } else if (isAbsolute(want)) {
      dir = resolve(want);
    } else {
      // A folder name, not a path: anything that could climb out of the base
      // folder is a different request than the one being made.
      if (want.startsWith(".") || /[/\\]/.test(want)) {
        throw new Error(
          `"${want}" is not a folder name. Give a plain name, which goes in the settler's base folder, ` +
            `or a full path.`,
        );
      }
      dir = join(this.baseFolder(), want);
    }

    if (existsSync(dir)) {
      throw new Error(
        `${dir} is already there. A colony starts in a folder of its own, so name one that does not exist yet.`,
      );
    }
    const parent = dirname(dir);
    if (!existsSync(parent)) throw new Error(`There is no ${parent} to put it in.`);
    // Resolved through the parent, since the folder itself is not there to
    // resolve: a symlinked path must not slip past the next check.
    dir = join(realpathSync(parent), basename(dir));

    // Inside the founder would be self-defeating twice over: the colony's work
    // would land in the founder's repo, and the wall would deny the colony its
    // own folder.
    const root = realpathSync(founder.cwd);
    if (dir === root || dir.startsWith(root.endsWith(sep) ? root : root + sep)) {
      throw new Error(
        `${dir} is inside this settlement's own folder. A colony is a separate repository, so it has to ` +
          `live outside this one — give a path somewhere else, or a plain name for the settler's base folder.`,
      );
    }
    return dir;
  }

  private serverFor(id: string): McpSdkServerConfigWithInstance {
    /** One colony tool. Anything it throws comes back as a refusal to read. */
    const t = <S extends z.ZodRawShape>(
      name: string,
      description: string,
      schema: S,
      run: (args: InferShape<S>) => Promise<string>,
    ) =>
      tool(name, description, schema, async (args) => {
        try {
          return said(await run(args));
        } catch (e) {
          return refused(String((e as Error)?.message ?? e));
        }
      });

    return createSdkMcpServer({
      name: "colonies",
      version: "1.0.0",
      instructions: INSTRUCTIONS,
      alwaysLoad: true,
      tools: [
        t(
          "found_colony",
          "Found a colony: a new settlement on the map, in a new folder with a git repository of its own, " +
            "which can read this settlement's folder and can never write to it. For work that is really a " +
            "separate project — a package, a library, a tool — rather than more of this one. It always asks " +
            "the settler first and may be declined. The colony starts work on the brief you give it as soon " +
            "as it is founded.",
          {
            name: z.string().describe("What the colony is called on the map. A short name, like a project's."),
            folder: z
              .string()
              .describe(
                "The colony's own folder, which must not exist yet: a plain folder name, which goes in the " +
                  "settler's base folder, or a full path. It cannot be inside this settlement's folder.",
              ),
            brief: z
              .string()
              .describe(
                "The colony's first message, as markdown: what it is for, what it should build, and anything " +
                  "it needs to know about this settlement that it could not work out by reading the folder. " +
                  "Write it for someone who has not seen this conversation.",
              ),
          },
          async ({ name, folder, brief }) => {
            const founder = this.settlement(id);
            const colonyName = name.trim();
            if (!colonyName) throw new Error("A colony needs a name.");
            const body = brief.trim();
            if (!body) throw new Error("A colony needs a brief: it starts work on it the moment it is founded.");
            const dir = this.target(founder, folder);

            const allowed = await this.ask(
              id,
              `found a colony of ${founder.name}: "${colonyName}", a new repo in ${dir}`,
            );
            if (!allowed) {
              return (
                `The settler declined. ${colonyName} was not founded and ${dir} was not created. ` +
                `Do not try again — ask the settler what they would rather do, and in the meantime ` +
                `do not start this work inside this settlement's folder instead.`
              );
            }

            const colony = await this.settle(founder, { name: colonyName, dir, brief: body });
            return (
              `${colony.name} is founded, at ${colony.hex.q}, ${colony.hex.r} on the map, in ${colony.cwd} — ` +
              `a git repository of its own. Your brief has been delivered and it is already working on it. ` +
              `It can read this folder and cannot write to it. It started as a fork of this conversation, so ` +
              `it remembers everything said here up to now and did not have to be told it. You and it have a ` +
              `council along the road between you: it opens one with \`council_say\` and you answer with ` +
              `\`council_reply\`, and the settler reads the thread. You cannot open one from this end.`
            );
          },
        ),
      ],
    });
  }
}

/**
 * One line about a colony call, in the realm's words rather than MCP's.
 *
 * `SandboxNetworkAccess` is not a colony tool but it is only ever seen at one:
 * the sandbox asks through it the first time something a colony runs wants the
 * network, and "use SandboxNetworkAccess" on a flag says nothing to anybody.
 */
export function describe(toolName: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  if (toolName === "SandboxNetworkAccess") return "reach the network from the shell";
  switch (toolName.replace(/^mcp__colonies__/, "")) {
    case "found_colony":
      return `found a colony${typeof i.name === "string" && i.name.trim() ? `: ${i.name.trim()}` : ""}`;
    default:
      return `use ${toolName}`;
  }
}
