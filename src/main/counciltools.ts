/**
 * Threadlands — the council, as a governor sees it.
 *
 * Three tools, and the only thing in the realm that lets one settlement reach
 * another without the settler carrying it. A letter at the rookery waits for
 * him; a council post goes straight into the other side's session.
 *
 * It is allowed because of who the two are. A colony and the settlement that
 * founded it are not strangers — the colony was forked from the founder's own
 * conversation, and the one repo exists to be used by the other — and they
 * have the same argument every time: the **mayor** wants what its mission and
 * its brief call for, and the **governor** of the founder says whether that
 * fits the repo it would land in. Making the settler relay that by hand is
 * making him a courier for an argument he can simply read.
 *
 * Three rules hold it in place, and none of them is a prompt:
 *
 * 1. **The mayor opens; the governor only answers.** `council_say` starts a
 *    council or adds to one. `council_reply` refuses to speak into a thread
 *    that has nothing in it, so a founder cannot summon its colony.
 * 2. **It pauses, and the pause is not negotiable.** Six exchanges without
 *    the settler, or either side saying it needs him, or a proposal, and the
 *    council stops: nothing more is delivered and these tools refuse until he
 *    says something. See `council.ts`.
 * 3. **Nothing agreed here is a decision.** `council_propose` is how the two
 *    say they have settled on something; it pauses the council and waits for
 *    the settler, and neither side may build it until he says yes.
 *
 * Built per spawn, like the board's and the rookery's: which tools a
 * settlement gets depends on whether it is a colony, has colonies, or both.
 */
import { createSdkMcpServer, tool } from "@anthropic-ai/claude-agent-sdk";
import type { InferShape, McpSdkServerConfigWithInstance } from "@anthropic-ai/claude-agent-sdk";
import { z } from "zod";
import { summarise } from "./supervisor.js";
import type { GovernorExtras } from "./supervisor.js";
import type { CouncilStore } from "./council.js";
import type { Council, CouncilPost, Settlement } from "../shared/types.js";

const said = (text: string) => ({ content: [{ type: "text" as const, text }] });
const refused = (text: string) => ({ content: [{ type: "text" as const, text }], isError: true });

const MAYOR_TOOLS = ["council_say", "council_propose"] as const;
const GOVERNOR_TOOLS = ["council_reply", "council_propose"] as const;
const qualified = (name: string) => `mcp__council__${name}`;

const INSTRUCTIONS =
  "The council: the thread along the road between a colony and the settlement that founded it. It is the " +
  "one place where what you say reaches another settlement's session directly instead of waiting at the " +
  "rookery for the settler. Use it for the argument the two of you have to have — what the colony needs, " +
  "and whether it fits the founder's repo. The settler reads every word and can join in whenever he likes. " +
  "The council pauses by itself every few exchanges and waits for him, and either side can stop it sooner " +
  "by setting asks_settler. Nothing you agree in a council is a decision: when you have settled on " +
  "something to build, post it with council_propose and stop, and neither side touches it until the " +
  "settler says yes. Council turns are charged to each settlement's budget like any other.";

/** What a settlement may do in a council, worked out from the map. */
export type CouncilRole = {
  /** The council this settlement speaks in as mayor: it is a colony. */
  asMayor: Settlement | null;
  /** The colonies whose councils it answers in as governor. */
  asGovernor: Settlement[];
};

export class GovernorCouncil {
  constructor(
    private readonly store: CouncilStore,
    /** Push the councils at the renderer, and the map's flags with them. */
    private readonly emit: () => void,
    /** The settlement as it stands now, so a razed one cannot still speak. */
    private readonly look: (id: string) => Settlement | undefined,
    /** Every settlement, for finding a governor's colonies. */
    private readonly all: () => Settlement[],
    /**
     * Deliver what the other side has not heard, and tell the settler when a
     * council has stopped. Both belong to the Keep: this file knows nothing
     * about sessions or notifications.
     */
    private readonly deliver: (council: Council) => Promise<void>,
    private readonly stopped: (council: Council, post: CouncilPost) => void,
  ) {}

  /** Which side of which councils this settlement sits on. */
  roleOf(s: Settlement): CouncilRole {
    const founder = s.colonyOf ? this.look(s.colonyOf) : undefined;
    return {
      asMayor: founder ? s : null,
      asGovernor: this.all().filter((c) => c.colonyOf === s.id),
    };
  }

  /**
   * What this settlement is given. A settlement with no colony and no founder
   * gets nothing at all — there is no road for it to speak along.
   */
  extrasFor(s: Settlement): GovernorExtras {
    const role = this.roleOf(s);
    if (!role.asMayor && !role.asGovernor.length) return {};
    const names = [
      ...(role.asMayor ? MAYOR_TOOLS : []),
      ...(role.asGovernor.length ? GOVERNOR_TOOLS : []),
    ];
    return {
      options: {
        mcpServers: { council: this.serverFor(s.id) },
        // Allowed without a flag, like the rookery's. The pause is the gate
        // here, and it is a stronger one than asking per post would be.
        allowedTools: [...new Set(names)].map(qualified),
      },
      summarise: (toolName, input) =>
        toolName.startsWith("mcp__council__") ? describe(toolName, input) : summarise(toolName, input),
    };
  }

  // ── who may say what ───────────────────────────────────────────────────────

  private settlement(id: string): Settlement {
    const s = this.look(id);
    if (!s) throw new Error("This settlement is no longer on the map.");
    return s;
  }

  /** A colony of this settlement, by the name or id anyone would say out loud. */
  private colonyNamed(s: Settlement, ref: string): Settlement {
    const mine = this.roleOf(s).asGovernor;
    if (!mine.length) throw new Error("No colony has been founded from this settlement, so there is no council.");
    const want = ref.trim().toLowerCase();
    const hit = mine.find((c) => c.id === ref.trim()) ?? mine.find((c) => c.name.toLowerCase() === want);
    if (!hit) {
      throw new Error(
        `${ref.trim()} is not a colony of this settlement. Its colonies are: ${mine.map((c) => c.name).join(", ")}.`,
      );
    }
    return hit;
  }

  /**
   * The council a tool call is about, and the pair at either end of it.
   *
   * The founder is looked up rather than trusted from the council record: a
   * razed founder leaves the road and the wall behind, and it must leave the
   * council behind too rather than posting into a settlement that is gone.
   */
  private councilFor(colony: Settlement): { council: Council; founder: Settlement } {
    const founder = colony.colonyOf ? this.look(colony.colonyOf) : undefined;
    if (!founder) {
      throw new Error(
        `${colony.name} has no founder on the map any more, so there is no council. Use the rookery instead.`,
      );
    }
    return { council: this.store.open(colony.id, founder.id), founder };
  }

  /** The words a paused council refuses with. The same for every tool. */
  private pausedRefusal(c: Council): string | null {
    if (!c.paused) return null;
    const why =
      c.paused.reason === "proposal" ? "a proposal is waiting for the settler"
      : c.paused.reason === "asked" ? "one side asked for the settler"
      : "it has run its rounds without him";
    return (
      `The council is paused: ${why}. Nothing more is delivered along this road until the settler says ` +
      `something or decides the proposal. Say nothing further in the council — stop, and wait for him here.`
    );
  }

  /**
   * Record a post, deliver it if the council is still running, and say what
   * happened in the words the governor should act on.
   */
  private async add(
    colony: Settlement,
    from: "mayor" | "governor",
    speaker: Settlement,
    text: string,
    opts: { asksSettler?: boolean; proposal?: string } = {},
  ): Promise<string> {
    const { council, founder } = this.councilFor(colony);
    const stop = this.pausedRefusal(council);
    if (stop) throw new Error(stop);

    const other = from === "mayor" ? founder : colony;
    const { post, paused } = this.store.post(council, from, speaker.id, text, opts);
    this.emit();

    if (paused) {
      this.stopped(council, post);
      const why =
        paused.reason === "proposal"
          ? `Your proposal is posted, and the council has paused on it. It is not agreed and nothing may be ` +
            `built on it: the settler decides. ${other.name} will see it when he does.`
          : paused.reason === "asked"
            ? `It is on the record and the council has paused, because you asked for the settler. ` +
              `${other.name} has not been sent it yet; he will pass it on when he answers.`
            : `It is on the record, and the council has paused there: it has run its rounds without the ` +
              `settler. ${other.name} will be sent it when he picks this up.`;
      return `${why} Stop here and wait for him in this chat. Do not say anything else in the council.`;
    }

    await this.deliver(council);
    return (
      `It has gone to ${other.name}, straight into its session — the settler has not relayed it and has not ` +
      `approved it. It will answer along the same road. Carry on with what you can do meanwhile, or wait ` +
      `for it if you cannot go on without an answer.`
    );
  }

  // ── the tools ──────────────────────────────────────────────────────────────

  private serverFor(id: string): McpSdkServerConfigWithInstance {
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

    const asks = z
      .boolean()
      .optional()
      .describe(
        "True if the settler has to weigh in before the two of you can go further. It pauses the council: " +
          "what you said is held rather than delivered, a flag goes up on the road, and nothing moves until " +
          "he answers. Use it when you are stuck on something only he can settle, not to end a turn.",
      );

    /** Which council a proposal is for, when the settlement stands in more than one. */
    const whichColony = (s: Settlement, given: string | undefined): Settlement => {
      const role = this.roleOf(s);
      if (given?.trim()) {
        if (role.asMayor && (given.trim() === s.id || given.trim().toLowerCase() === s.name.toLowerCase())) {
          return s;
        }
        return this.colonyNamed(s, given);
      }
      if (role.asMayor) return s;
      if (role.asGovernor.length === 1) return role.asGovernor[0]!;
      throw new Error(
        `This settlement has more than one colony, so say which council: ${role.asGovernor.map((c) => c.name).join(", ")}.`,
      );
    };

    return createSdkMcpServer({
      name: "council",
      version: "1.0.0",
      instructions: INSTRUCTIONS,
      alwaysLoad: true,
      tools: [
        t(
          "council_say",
          "Say something in the council with the settlement that founded this colony. You are its mayor: " +
            "argue for what this colony is for and what the settler asked it to do. It goes straight into " +
            "that settlement's session, and the settler reads the thread rather than carrying it. Use it for " +
            "what the colony needs from the founder's repo, and for answering what its governor says back.",
          { text: z.string().describe("What you want to say, as markdown. Write it for the other governor, not for the settler."), asks_settler: asks },
          async ({ text, asks_settler }) => {
            const s = this.settlement(id);
            if (!s.colonyOf) throw new Error("This settlement is not a colony, so it has no founder to sit in council with.");
            if (!text.trim()) throw new Error("Say something.");
            return this.add(s, "mayor", s, text, { asksSettler: !!asks_settler });
          },
        ),

        t(
          "council_reply",
          "Answer a colony in the council along the road to it. You are the governor of the settlement that " +
            "founded it: say whether what its mayor wants fits this repo's patterns, breaks anything, or is a " +
            "security risk — and what you would accept instead. You can only answer: a council is opened by " +
            "the colony, never from this end.",
          {
            colony: z.string().describe("The colony, by its name on the map."),
            text: z.string().describe("Your answer, as markdown. Write it for its mayor, not for the settler."),
            asks_settler: asks,
          },
          async ({ colony, text, asks_settler }) => {
            const s = this.settlement(id);
            const c = this.colonyNamed(s, colony);
            if (!text.trim()) throw new Error("Say something.");
            const { council } = this.councilFor(c);
            if (!council.posts.length) {
              throw new Error(
                `There is nothing to answer: ${c.name} has not opened a council. A council is opened by the ` +
                  `colony or by the settler, never from this end. If you need something from ${c.name}, send ` +
                  `it to the rookery and the settler will decide.`,
              );
            }
            return this.add(c, "governor", s, text, { asksSettler: !!asks_settler });
          },
        ),

        t(
          "council_propose",
          "Post a proposal in the council: the implementation the two of you have agreed on. It pauses the " +
            "council and waits for the settler, who approves or declines it, and **neither side may build any " +
            "of it until he approves**. Post one only when the other side has agreed — a proposal is the two " +
            "of you saying you are done arguing, not an opening position. Then stop.",
          {
            summary: z
              .string()
              .describe(
                "What is to be built, as markdown: what changes, in which repo, and what the two of you " +
                  "settled on. Write it so the settler can say yes or no without reading the whole thread.",
              ),
            colony: z
              .string()
              .optional()
              .describe("Which council, by the colony's name. Only needed when this settlement has more than one."),
          },
          async ({ summary, colony }) => {
            const s = this.settlement(id);
            if (!summary.trim()) throw new Error("A proposal needs to say what is to be built.");
            const which = whichColony(s, colony);
            const from = which.id === s.id ? "mayor" : "governor";
            return this.add(which, from, s, "", { proposal: summary });
          },
        ),
      ],
    });
  }
}

/**
 * One line about a council call, in the realm's words rather than MCP's.
 *
 * The flag and the folded run under a reply both read this, so it says which
 * way along the road the words went.
 */
export function describe(toolName: string, input: unknown): string {
  const i = (input ?? {}) as Record<string, unknown>;
  const asked = i.asks_settler === true ? ", and asked for you" : "";
  const to = typeof i.colony === "string" && i.colony.trim() ? ` to ${i.colony.trim()}` : "";
  switch (toolName.replace(/^mcp__council__/, "")) {
    case "council_say": return `speak in the council${asked}`;
    case "council_reply": return `answer${to} in the council${asked}`;
    case "council_propose": return `propose something in the council${to}`;
    default: return `use ${toolName}`;
  }
}
