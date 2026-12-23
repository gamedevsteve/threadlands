/**
 * Threadlands — the Keep.
 *
 * Owns every Agent SDK session. One `Governor` per settlement. The renderer
 * never sees any of this; it gets plain `Settlement` snapshots pushed at it.
 *
 * Three lifecycle traps are load-bearing here, all found in the Phase 0 spike:
 *   1. Never `for await ... break` over a Query — the break calls .return() and
 *      kills the session. Hold one iterator and call .next() by hand.
 *   2. `canUseTool` must never throw. An exception takes down the whole session,
 *      not just the tool call, so it degrades to a deny.
 *   3. Never `await` iterator teardown on a session whose input stream is parked
 *      on a promise that never settles. It hangs forever. Fire and forget.
 *   4. Permission requests arrive in parallel. A governor that calls three
 *      tools at once gets three `canUseTool` calls before you answer any of
 *      them, so they queue; a single slot would strand the ones it replaced.
 */
import { query } from "@anthropic-ai/claude-agent-sdk";
import type {
  CanUseTool,
  Options,
  PermissionResult,
  Query,
  SDKMessage,
  SDKUserMessage,
} from "@anthropic-ai/claude-agent-sdk";
import { randomUUID } from "node:crypto";
import type {
  FlagChoice,
  PendingFlag,
  PermissionModeValue,
  Session,
  Settlement,
  SettlementKind,
} from "../shared/types.js";

/** A push-driven async iterable that never closes on its own: the governor's ear. */
function createInputStream() {
  const queue: SDKUserMessage[] = [];
  let wake: (() => void) | null = null;
  let closed = false;

  const push = (text: string) => {
    queue.push({
      type: "user",
      message: { role: "user", content: text },
      parent_tool_use_id: null,
      session_id: "",
    });
    wake?.();
    wake = null;
  };

  const close = () => {
    closed = true;
    wake?.();
    wake = null;
  };

  const stream = (async function* () {
    while (!closed) {
      if (!queue.length) await new Promise<void>((r) => { wake = r; });
      while (queue.length) yield queue.shift()!;
    }
  })();

  return { stream, push, close };
}

/** A short, human line about a tool call, so the map never parses tool input. */
export function summarise(toolName: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const path = typeof i.file_path === "string" ? i.file_path : undefined;
  switch (toolName) {
    case "Write": return `write ${path ?? "a file"}`;
    case "Edit": return `edit ${path ?? "a file"}`;
    case "Read": return `read ${path ?? "a file"}`;
    case "Bash": return `run: ${String(i.command ?? "").slice(0, 120)}`;
    default: return `use ${toolName}`;
  }
}

function textOf(content: unknown): string {
  if (typeof content === "string") return content;
  if (!Array.isArray(content)) return "";
  return content
    .filter((b): b is { type: "text"; text: string } => (b as any)?.type === "text")
    .map((b) => b.text)
    .join("")
    .trim();
}

export type SupervisorEvents = {
  changed: (s: Settlement) => void;
};

export class Supervisor {
  private governors = new Map<string, Governor<Settlement>>();

  constructor(
    private readonly settlements: Map<string, Settlement>,
    private readonly emit: (s: Settlement) => void,
    private readonly profileDir: (profileId: string) => string | null,
    private readonly maxBudgetUsd: () => number,
    private readonly defaultModel: () => string | null,
    private readonly defaultMode: () => PermissionModeValue,
    private readonly executable: string | undefined,
    private readonly sessionResetsAt: (profileId: string) => string | null,
    /**
     * What a settlement is given on top of the realm's defaults: its board
     * tools, bound to it. Merged last, so nothing above can be lost to it.
     */
    private readonly extrasFor: (s: Settlement) => GovernorExtras = () => ({}),
  ) {}

  /**
   * Start the settlement's session spend again if the account's usage session
   * has reset since it was counted: the reset time has passed, or the probe
   * reports a new one.
   */
  private rollWindow(s: Settlement): void {
    const current = this.sessionResetsAt(s.profileId);
    const now = Date.now();
    const expired = !!s.windowResetsAt && Date.parse(s.windowResetsAt) <= now;
    const moved = !!current && current !== s.windowResetsAt;
    if (!expired && !moved) return;
    s.windowSpentUsd = 0;
    s.windowResetsAt = current && Date.parse(current) > now ? current : null;
  }

  /** Send a prompt, spawning or resuming the governor as needed. */
  async send(id: string, text: string): Promise<void> {
    const s = this.settlements.get(id);
    if (!s) throw new Error(`no settlement ${id}`);

    let g = this.governors.get(id);
    if (!g) {
      // The ceiling caps spend within the account's usage session, so a spawn
      // is given only what is left of it this session.
      this.rollWindow(s);
      const left = this.ceilingOf(s) - s.windowSpentUsd;
      if (left < 0.01) {
        s.chat.push({ role: "you", text, at: Date.now() });
        s.chat.push({ role: "system", text: overBudget(s, this.ceilingOf(s)), at: Date.now() });
        s.state = s.sessionId ? "dormant" : "idle";
        this.emit(s);
        return;
      }
      g = new Governor(
        s,
        this.emit,
        this.profileDir(s.profileId),
        left,
        s.model ?? this.defaultModel(),
        s.permissionMode ?? this.defaultMode(),
        this.executable,
        (subtype) => this.afterTurn(id, subtype),
        (delta) => {
          this.rollWindow(s);
          s.windowSpentUsd += delta;
        },
        this.extrasFor(s),
      );
      this.governors.set(id, g);
      g.start();
    }
    s.chat.push({ role: "you", text, at: Date.now() });
    s.state = "working";
    s.lastActiveAt = Date.now();
    this.emit(s);
    g.push(text);
  }

  /** True or false, or the value of one of the flag's own choices. */
  answerFlag(id: string, answer: boolean | string): void {
    this.governors.get(id)?.answerFlag(answer);
  }

  /**
   * Raise a flag at a settlement that no tool call raised, and wait for the
   * answer. For a tool that must never act unasked — founding a colony is the
   * one — because `canUseTool` cannot be relied on for that: "Never ask" skips
   * it entirely, and that mode is a decision about this settlement's folder,
   * not permission to settle new ground.
   *
   * False when there is no governor to raise it on, so a caller that cannot
   * ask never acts.
   */
  ask(id: string, summary: string, input: unknown = {}): Promise<boolean> {
    const g = this.governors.get(id);
    return g ? g.ask(summary, input) : Promise.resolve(false);
  }

  /**
   * Point a settlement at a different model.
   *
   * A live session changes in place — `setModel` works in streaming input mode,
   * so a governor mid-conversation just answers the next turn differently. One
   * that is dormant picks it up when it next wakes.
   */
  async setModel(id: string, model: string | null): Promise<void> {
    const s = this.settlements.get(id);
    if (!s) return;
    s.model = model;
    await this.governors.get(id)?.setModel(model ?? this.defaultModel());
    this.emit(s);
  }

  /**
   * Change how much a settlement asks before acting.
   *
   * Live sessions change in place. `bypassPermissions` needs a flag that can
   * only be given at spawn, so if the running session refuses the switch the
   * governor is reaped — the next thing you say respawns it with the right
   * options and the transcript intact.
   */
  async setPermissionMode(id: string, mode: PermissionModeValue | null): Promise<void> {
    const s = this.settlements.get(id);
    if (!s) return;
    s.permissionMode = mode;
    const effective = mode ?? this.defaultMode();
    const g = this.governors.get(id);
    if (g && !(await g.setPermissionMode(effective))) this.reap(id);
    this.emit(s);
  }

  private ceilingOf(s: Settlement): number {
    return s.maxBudgetUsd ?? this.maxBudgetUsd();
  }

  /**
   * Governors whose session options are out of date, to be retired the moment
   * they stop working.
   *
   * Some things can only be decided when a session spawns — its budget, which
   * the SDK cannot change mid-session, and the set of tools it is given. When
   * one of those changes the governor is retired once it is idle, and the next
   * thing anybody says respawns it with the new ones and its transcript
   * intact.
   */
  private stale = new Set<string>();

  /**
   * Retire this governor as soon as it is idle, because something it was
   * given at spawn has changed.
   *
   * Founding a colony is the case that is not about budget: the founder gains
   * the council's `council_reply` the moment its colony exists, and a tool
   * set is fixed for the life of a session. It is safe to call mid-turn —
   * which is when founding happens — because nothing is reaped until the turn
   * is over.
   */
  retireWhenIdle(id: string): void {
    const g = this.governors.get(id);
    const s = this.settlements.get(id);
    if (!g || !s) return;
    if (s.state === "idle") this.reapIfStillIdle(id);
    else this.stale.add(id);
  }

  private retireForBudget(id: string): void {
    const g = this.governors.get(id);
    const s = this.settlements.get(id);
    if (!g || !s) return;
    if (s.state === "idle") this.reap(id);
    else this.stale.add(id);
  }

  /** Called by a governor at the end of every turn. */
  private afterTurn(id: string, subtype: string): void {
    const s = this.settlements.get(id);
    if (!s) return;
    if (subtype === "error_max_budget_usd") {
      s.chat.push({ role: "system", text: overBudget(s, this.ceilingOf(s)), at: Date.now() });
      this.stale.delete(id);
      this.reapIfStillIdle(id);
      return;
    }
    if (this.stale.has(id) && s.state === "idle") {
      this.stale.delete(id);
      this.reapIfStillIdle(id);
    }
  }

  /** Deferred, because this runs inside the governor's own pump; and only if
   *  nothing was said in between, or that message would go down with it. */
  private reapIfStillIdle(id: string): void {
    setTimeout(() => {
      if (this.settlements.get(id)?.state === "idle") this.reap(id);
    }, 0);
  }

  /**
   * Make this settlement's next spawn a **fork** of another session rather
   * than a conversation of its own.
   *
   * Used twice: when a colony is founded, and when one is re-founded as a
   * fork by hand. Any live session is reaped first — session options are
   * fixed once the process is running, so the fork can only happen at the
   * next spawn, which is the next thing anyone says to it.
   *
   * `baselineCostUsd` is what the conversation being forked had already cost.
   * The SDK's running total comes across with the conversation, so without it
   * the fork's first turn would be charged the founder's whole history. See
   * `Governor`'s constructor.
   */
  forkFrom(id: string, fromSessionId: string, baselineCostUsd: number): void {
    const s = this.settlements.get(id);
    if (!s) return;
    this.reap(id);
    s.sessionId = null;
    s.forkFrom = fromSessionId;
    s.costUsd = baselineCostUsd;
    s.state = "idle";
    s.error = null;
    this.emit(s);
  }

  /** Null follows the realm default. */
  setBudget(id: string, usd: number | null): void {
    const s = this.settlements.get(id);
    if (!s) return;
    s.maxBudgetUsd = usd;
    this.retireForBudget(id);
    this.emit(s);
  }

  defaultBudgetChanged(): void {
    for (const id of [...this.governors.keys()]) {
      if (this.settlements.get(id)?.maxBudgetUsd === null) this.retireForBudget(id);
    }
  }

  /** Settlements following the realm default need telling when it changes. */
  async defaultModelChanged(): Promise<void> {
    for (const [id, g] of this.governors) {
      const s = this.settlements.get(id);
      if (s && s.model === null) await g.setModel(this.defaultModel());
    }
  }

  async defaultModeChanged(): Promise<void> {
    for (const [id, g] of [...this.governors]) {
      const s = this.settlements.get(id);
      if (s && s.permissionMode === null && !(await g.setPermissionMode(this.defaultMode()))) {
        this.reap(id);
      }
    }
  }

  async interrupt(id: string): Promise<void> {
    await this.governors.get(id)?.interrupt();
  }

  /** Reap: kill the process, keep the sessionId. The settlement goes dormant. */
  reap(id: string): void {
    this.stale.delete(id);
    const g = this.governors.get(id);
    if (!g) return;
    g.stop();
    this.governors.delete(id);
    const s = this.settlements.get(id);
    if (s && s.state !== "needs_you") {
      s.state = s.sessionId ? "dormant" : "idle";
      s.flag = null;
      this.emit(s);
    }
  }

  razed(id: string): void {
    this.governors.get(id)?.stop();
    this.governors.delete(id);
  }

  stopAll(): void {
    for (const g of this.governors.values()) g.stop();
    this.governors.clear();
  }

  /** Settlements whose governor is alive but which have been quiet too long. */
  idleCandidates(now: number, minutesFor: (k: SettlementKind) => number): string[] {
    const out: string[] = [];
    for (const [id, _g] of this.governors) {
      const s = this.settlements.get(id);
      if (!s || s.state === "working" || s.state === "needs_you") continue;
      if (now - s.lastActiveAt > minutesFor(s.kind) * 60_000) out.push(id);
    }
    return out;
  }
}

function overBudget(s: Settlement, ceiling: number): string {
  const resets = s.windowResetsAt
    ? ` It starts again when your account's session resets, at ${new Date(s.windowResetsAt).toLocaleTimeString([], { hour: "numeric", minute: "2-digit" })}.`
    : "";
  return `Out of budget: $${s.windowSpentUsd.toFixed(2)} of its $${ceiling.toFixed(2)} ceiling is spent this session.` +
    `${resets} Or raise the ceiling in this settlement's details, then send your message again.`;
}

/**
 * What a session is given beyond the realm's defaults.
 *
 * The warden is the reason this exists: it is a Governor like any other, but
 * its world is the board rather than a folder of code, so it hands in its own
 * tools, its own system prompt, and its own way of putting a tool call into
 * one line for the flag.
 */
/**
 * What a `gate` says about one tool call.
 *
 * `"allow"` lets it through without a flag, `"ask"` raises one as usual, and
 * `{ deny }` refuses it with a message the session reads and can act on.
 */
export type ToolVerdict = "allow" | "ask" | { deny: string };

export type GovernorExtras = {
  /** Merged into the query's options, last. */
  options?: Partial<Options>;
  /** Overrides the default one-liner for a tool call. */
  summarise?: (toolName: string, input: unknown) => string;
  /**
   * More than two answers for this call, when allow-or-decline is the wrong
   * question. The warden's close flag is the one that has them.
   */
  choicesFor?: (toolName: string, input: unknown) => FlagChoice[] | undefined;
  /**
   * Decide a tool call before any flag is raised, when a rule can decide it
   * and the settler should not have to.
   *
   * The artisan is why this exists. A permission rule can say "allow Write
   * under this folder", but a rule that allows is consulted *before*
   * `canUseTool` and shadows it, so a wall built only out of rules can never
   * do more than ask about the writes it did not name. A gate is asked first
   * and may refuse outright, which is what "it can write here and nowhere
   * else" actually needs.
   *
   * Return nothing, or `"ask"`, to leave the call to the flag. A gate may not
   * throw — `canUseTool` catches it and degrades to a deny — and it must be
   * cheap: it runs on every call that reaches the callback.
   */
  gate?: (toolName: string, input: unknown) => ToolVerdict | undefined;
};

/**
 * Everything a settlement is given, from more than one place at once: the
 * board's tools and the rookery's.
 *
 * Servers and allowed tools are gathered rather than overwritten, so neither
 * set can lose the other. Each `summarise` renames only its own tools and falls
 * back to the Keep's words for the rest, so the one that differs from the
 * default is the one that recognised the call.
 */
export function mergeExtras(...all: GovernorExtras[]): GovernorExtras {
  const servers = Object.assign({}, ...all.map((e) => e.options?.mcpServers ?? {}));
  const allowed = all.flatMap((e) => e.options?.allowedTools ?? []);
  const options = Object.assign({}, ...all.map((e) => e.options ?? {}), {
    mcpServers: servers,
    allowedTools: [...new Set(allowed)],
  });
  const describers = all.map((e) => e.summarise).filter((f): f is NonNullable<typeof f> => !!f);
  const choosers = all.map((e) => e.choicesFor).filter((f): f is NonNullable<typeof f> => !!f);
  const gates = all.map((e) => e.gate).filter((f): f is NonNullable<typeof f> => !!f);
  return {
    options,
    // A refusal beats an allowance, whoever gave it: a gate that refuses is a
    // wall, and no other extra may open a door through one.
    gate: (toolName, input) => {
      let allowed = false;
      for (const f of gates) {
        const v = f(toolName, input);
        if (v && v !== "ask" && v !== "allow") return v;
        if (v === "allow") allowed = true;
      }
      return allowed ? "allow" : undefined;
    },
    summarise: (toolName, input) => {
      const base = summarise(toolName, input);
      for (const f of describers) {
        const line = f(toolName, input);
        if (line !== base) return line;
      }
      return base;
    },
    choicesFor: (toolName, input) => {
      for (const f of choosers) {
        const choices = f(toolName, input);
        if (choices?.length) return choices;
      }
      return undefined;
    },
  };
}

/**
 * One live session. Spawns lazily, resumes when it has a sessionId.
 *
 * Generic over what it is driving so the caller gets its own record back from
 * `emit` — a Settlement for the map, the Warden for the board.
 */
export class Governor<S extends Session = Session> {
  private q: Query | null = null;
  private input = createInputStream();
  /**
   * Flags waiting to be answered, oldest first. The head is the one on the
   * map; the rest are held until their turn comes. Trap 4: tool calls come in
   * batches, and every one of them is parked on a promise that only an answer
   * settles, so none of them may be dropped.
   */
  private flags: { flag: PendingFlag; resolve: (r: PermissionResult) => void }[] = [];
  private stopped = false;
  /**
   * What has been said but not yet heard: pushed into a session that has not
   * proved itself alive. A refused resume says nothing at all before it dies,
   * so this is what gets said again in the session that replaces it.
   */
  private unanswered: string[] = [];
  /**
   * The last total the SDK reported. Its total_cost_usd covers the whole
   * conversation, resumes included, so a resumed session starts from what was
   * stored, and only the growth since then is new spend.
   */
  private lastTotal: number;

  constructor(
    private readonly s: S,
    private readonly emit: (s: S) => void,
    private readonly configDir: string | null,
    private readonly maxBudgetUsd: number,
    private model: string | null,
    private mode: PermissionModeValue,
    private readonly executable: string | undefined,
    private readonly onTurnEnd: (subtype: string) => void,
    private readonly onSpend: (deltaUsd: number) => void,
    private readonly extras: GovernorExtras = {},
  ) {
    // A fork inherits the conversation it was forked from, and the SDK's
    // total_cost_usd comes with it: the first result reports what the founder
    // had spent plus this turn. The Keep writes the founder's total onto the
    // colony at fork time, so measuring from it leaves only the turn's own
    // spend. See `Supervisor.forkFrom`.
    this.lastTotal = s.sessionId || s.forkFrom ? s.costUsd : 0;
  }

  /** The one line the flag shows. Board tools need their own; see the warden. */
  private describe(toolName: string, input: unknown): string {
    return (this.extras.summarise ?? summarise)(toolName, input);
  }

  push(text: string): void {
    this.unanswered.push(text);
    this.input.push(text);
  }

  /** The flag mechanic: only fires when permission falls through to a prompt. */
  private canUseTool: CanUseTool = async (toolName, input) => {
    try {
      if (this.stopped) return { behavior: "deny", message: "The settlement went dormant." };
      // A rule that can decide this without the settler decides it here, before
      // anything is put on the map. See `GovernorExtras.gate`.
      const verdict = this.extras.gate?.(toolName, input);
      if (verdict === "allow") {
        return { behavior: "allow", updatedInput: (input ?? {}) as Record<string, unknown> };
      }
      if (verdict && verdict !== "ask") return { behavior: "deny", message: verdict.deny };
      const choices = this.extras.choicesFor?.(toolName, input);
      const flag: PendingFlag = {
        id: randomUUID(),
        toolName,
        input,
        summary: this.describe(toolName, input),
        raisedAt: Date.now(),
        ...(choices?.length ? { choices } : {}),
      };
      // Joins the back of the queue; `showFlag` puts it on the map when the
      // ones before it have been answered.
      return await new Promise<PermissionResult>((resolve) => {
        this.flags.push({ flag, resolve });
        this.showFlag();
      });
    } catch (e) {
      // Trap 2: throwing here kills the session. Always degrade to a deny.
      return { behavior: "deny", message: `Threadlands could not raise the flag: ${String(e)}` };
    }
  };

  /** Put the oldest unanswered flag on the map, or take the flag down. */
  private showFlag(): void {
    const head = this.flags[0];
    this.s.flag = head?.flag ?? null;
    if (head) this.s.state = "needs_you";
    else if (this.s.state === "needs_you") this.s.state = "working";
    this.emit(this.s);
  }

  /** Every parked call gets an answer, or the session never moves again. */
  private declineAll(message: string): void {
    const waiting = this.flags;
    this.flags = [];
    for (const { resolve } of waiting) resolve({ behavior: "deny", message });
  }

  /**
   * Answer the raised flag: true or false, or the value of one of its choices.
   *
   * This answers the one on the map — the head of the queue — and then shows
   * the next, so a batch of tool calls is answered one at a time.
   *
   * A value the flag never offered is not an answer, so it degrades to a
   * decline — anything else would leave the session parked on a promise that
   * never settles.
   */
  answerFlag(answer: boolean | string): void {
    const head = this.flags.shift();
    if (!head) return;
    const { flag, resolve } = head;
    const chosen = typeof answer === "string" ? flag.choices?.find((c) => c.value === answer) : undefined;
    const allow = chosen ? chosen.allow : answer === true;
    this.s.chat.push({
      role: "system",
      text: chosen
        ? `you chose "${chosen.label}": ${flag.summary}`
        : `you ${allow ? "allowed" : "declined"}: ${flag.summary}`,
      at: Date.now(),
    });
    resolve(
      allow
        ? { behavior: "allow", updatedInput: (flag.input ?? {}) as Record<string, unknown> }
        : { behavior: "deny", message: chosen?.reply ?? "The settler declined this." },
    );
    // The next one in the batch, or back to working with the flag down.
    this.showFlag();
  }

  /**
   * Put a flag in the queue by hand, outside any tool call, and resolve with
   * what the settler said. See `Supervisor.ask` for why this exists.
   *
   * It joins the same queue the tool calls use, so a governor that asked three
   * things at once and then asks this is still answered one at a time, in
   * order. A stopped governor answers no: nothing may act on silence.
   */
  ask(summary: string, input: unknown = {}): Promise<boolean> {
    if (this.stopped) return Promise.resolve(false);
    const flag: PendingFlag = {
      id: randomUUID(),
      toolName: "ask",
      input,
      summary,
      raisedAt: Date.now(),
    };
    return new Promise<boolean>((resolve) => {
      this.flags.push({ flag, resolve: (r) => resolve(r.behavior === "allow") });
      this.showFlag();
    });
  }

  start(): void {
    this.q = query({
      prompt: this.input.stream,
      options: {
        cwd: this.s.cwd,
        // Its own conversation if it has one; otherwise a fork of another
        // session, if it was founded as one. `forkSession` leaves the
        // conversation it forks from untouched and gives this one a new id,
        // which arrives on the first result.
        //
        // Nothing has to be done about the conversation living under another
        // folder: Claude Code files them per folder, but a resume is found by
        // session id wherever it sits. `spike/fork.ts` proves that, and would
        // notice if it stopped being true.
        ...(this.s.sessionId
          ? { resume: this.s.sessionId }
          : this.s.forkFrom
            ? { resume: this.s.forkFrom, forkSession: true }
            : {}),
        canUseTool: this.canUseTool,
        permissionMode: this.mode,
        ...(this.executable ? { pathToClaudeCodeExecutable: this.executable } : {}),
        ...(this.mode === "bypassPermissions" ? { allowDangerouslySkipPermissions: true } : {}),
        maxBudgetUsd: this.maxBudgetUsd,
        // Threadlands has no UI for the question tool yet: a question asked
        // with it goes nowhere. Governors ask in plain text instead.
        disallowedTools: ["AskUserQuestion"],
        ...(this.model ? { model: this.model } : {}),
        // Only override the config dir for a named profile. See realm.profileDir.
        ...(this.configDir ? { env: { ...process.env, CLAUDE_CONFIG_DIR: this.configDir } } : {}),
        includePartialMessages: false,
        // Last, so a session with a world of its own can replace any of these.
        ...(this.extras.options ?? {}),
      },
    }) as Query;

    void this.pump();
  }

  /** Trap 1: one iterator, .next() by hand, no break. */
  private async pump(): Promise<void> {
    const q = this.q;
    if (!q) return;
    const it = q[Symbol.asyncIterator]();
    try {
      for (;;) {
        const { value, done } = await it.next();
        if (done || this.stopped) return;
        this.ingest(value);
      }
    } catch (e) {
      if (this.stopped) return;
      const message = String((e as Error)?.message ?? e);
      if (this.restartFresh(message)) return;
      this.s.state = "error";
      this.s.error = message;
      this.s.chat.push({ role: "system", text: `the governor died: ${this.s.error}`, at: Date.now() });
      this.emit(this.s);
    }
  }

  /**
   * Claude Code keeps conversations on disk for a while and then deletes them.
   * When the one we resume from is gone the session refuses to start at all,
   * which used to leave the settlement dead in the water for good.
   *
   * So: drop the lost id, say so in the chat, and say the same thing again in
   * a conversation that starts today. The transcript on screen is ours and
   * survives; the governor just can't remember any of it. A second pass can't
   * loop, because by then there is no id left to resume from.
   */
  private restartFresh(message: string): boolean {
    if (!this.s.sessionId && !this.s.forkFrom) return false;
    if (!/no conversation found/i.test(message)) return false;

    const again = this.unanswered;
    this.unanswered = [];
    this.declineAll("The old conversation was gone.");
    this.q = null;
    this.input.close();
    this.input = createInputStream();
    this.s.sessionId = null;
    // A fork that cannot find what it was forking from is a fresh session
    // too, and must not be tried a second time.
    const wasFork = !!this.s.forkFrom;
    this.s.forkFrom = null;
    this.s.flag = null;
    // A new conversation's total starts at zero, and so must what we measure
    // its spend against — otherwise the first turn would look free.
    this.lastTotal = 0;
    this.s.costUsd = 0;
    this.s.chat.push({
      role: "system",
      text: wasFork
        ? "The conversation this was to be forked from was gone, so this is a fresh one, with none of it."
        : "The old conversation was gone, so this is a fresh one. Earlier messages here are history only.",
      at: Date.now(),
    });
    this.s.state = again.length ? "working" : "idle";
    this.s.error = null;
    this.emit(this.s);

    this.start();
    for (const text of again) this.push(text);
    return true;
  }

  private ingest(msg: SDKMessage): void {
    const s = this.s;
    switch (msg.type) {
      case "assistant": {
        // It is talking, so it heard us: nothing is waiting to be said again.
        this.unanswered = [];
        const text = textOf(msg.message?.content);
        if (text) s.chat.push({ role: "governor", text, at: Date.now() });
        const calls = Array.isArray(msg.message?.content)
          ? msg.message.content.filter((b: any) => b?.type === "tool_use")
          : [];
        for (const c of calls as any[]) {
          s.chat.push({ role: "tool", text: this.describe(c.name, c.input), at: Date.now() });
        }
        s.lastActiveAt = Date.now();
        this.emit(s);
        break;
      }
      case "result": {
        // The session id is re-emitted every turn; the latest result is truth.
        s.sessionId = msg.session_id;
        // The fork has an id of its own now; forking again would start the
        // founder's conversation over.
        s.forkFrom = null;
        if (typeof msg.total_cost_usd === "number") {
          this.onSpend(Math.max(0, msg.total_cost_usd - this.lastTotal));
          this.lastTotal = msg.total_cost_usd;
          s.costUsd = msg.total_cost_usd;
        }
        for (const u of Object.values(msg.modelUsage ?? {})) {
          const m = u as any;
          s.tokens.input += m.inputTokens ?? 0;
          s.tokens.output += m.outputTokens ?? 0;
          s.tokens.cacheRead += m.cacheReadInputTokens ?? 0;
          s.tokens.cacheWrite += m.cacheCreationInputTokens ?? 0;
        }
        if (msg.subtype !== "success" && msg.subtype !== "error_max_budget_usd") {
          s.chat.push({ role: "system", text: `turn ended: ${msg.subtype}`, at: Date.now() });
        }
        s.state = this.flags.length ? "needs_you" : "idle";
        s.lastActiveAt = Date.now();
        this.emit(s);
        this.onTurnEnd(msg.subtype);
        break;
      }
      case "system":
        if (msg.subtype === "init") {
          // The session started, so whatever is in its stream has arrived.
          this.unanswered = [];
          if (!s.sessionId) {
            s.sessionId = msg.session_id;
            s.forkFrom = null;
          }
        }
        break;
      default:
        break;
    }
  }

  /** Returns false when the live session would not take the new mode. */
  async setPermissionMode(mode: PermissionModeValue): Promise<boolean> {
    this.mode = mode;
    if (!this.q) return true;
    try {
      await this.q.setPermissionMode(mode);
      return true;
    } catch {
      return false;
    }
  }

  async setModel(model: string | null): Promise<void> {
    this.model = model;
    try {
      await this.q?.setModel(model ?? undefined);
    } catch {
      // Not fatal: the next spawn passes it as an option anyway.
    }
  }

  async interrupt(): Promise<void> {
    try {
      await this.q?.interrupt?.();
    } catch {
      /* already gone */
    }
  }

  stop(): void {
    this.stopped = true;
    this.declineAll("The settlement went dormant.");
    this.input.close();
    // Trap 3: never await this.
    try {
      void (this.q as any)?.[Symbol.asyncIterator]?.()?.return?.(undefined);
      void this.q?.interrupt?.().catch?.(() => {});
    } catch {
      /* best effort */
    }
    this.q = null;
  }
}
