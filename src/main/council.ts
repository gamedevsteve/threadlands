/**
 * The council: the thread along the road between a colony and its founder.
 *
 * In `councils.json`, beside the board and the rookery rather than in
 * `realm.json`, for the reason the board is: a council turn must never be able
 * to cost a settlement its session id.
 *
 * Unlike the rookery, this store **delivers**. A post made while the council
 * is running goes straight into the other side's session as its next message.
 * That is the whole point of a council — the settler watches an argument
 * instead of carrying it — and it is also the only thing in the realm that
 * wakes a settlement without the settler doing it.
 *
 * What makes that safe is the pause, and the pause is this file's real
 * subject. A council runs for `COUNCIL_ROUNDS` exchanges and then stops. It
 * stops sooner if either side says it needs the settler, and it stops the
 * moment a proposal is posted. While it is paused **nothing is delivered**:
 * posts are held, and tools that would add to it are refused. Only the settler
 * starts it again, by saying something or by deciding a proposal — and what
 * was held then goes, so a limit ends a conversation rather than losing its
 * last word.
 *
 * Nothing here builds anything. A council can agree on an implementation; a
 * proposal is how it says so, and a proposal waits for the settler.
 */
import { randomUUID } from "node:crypto";
import { existsSync, readFileSync, renameSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { COUNCIL_POSTS_PER_ROUND, COUNCIL_ROUNDS } from "../shared/types.js";
import type {
  Council,
  CouncilPause,
  CouncilPost,
  CouncilSide,
  Councils,
  Settlement,
} from "../shared/types.js";

/** Who a post is delivered to, and who it came from, in one place. */
export type CouncilPair = { colony: Settlement; founder: Settlement };

export class CouncilStore {
  private readonly file: string;
  councils: Councils = { councils: [] };

  /**
   * `postsWithoutYou` is how many posts a council carries before it pauses.
   * Settable so the council spike can prove the pause in four turns rather
   * than twelve; nothing in the app passes it.
   */
  constructor(dir: string, readonly postsWithoutYou = COUNCIL_ROUNDS * COUNCIL_POSTS_PER_ROUND) {
    this.file = join(dir, "councils.json");
    if (existsSync(this.file)) {
      try {
        const raw = JSON.parse(readFileSync(this.file, "utf8")) as Partial<Councils>;
        this.councils = { councils: raw.councils ?? [] };
      } catch (e) {
        console.error(`[council] could not read councils.json, starting fresh: ${e}`);
        try { renameSync(this.file, `${this.file}.unreadable-${Date.now()}`); } catch { /* best effort */ }
      }
    }
  }

  save(): void {
    const tmp = `${this.file}.tmp`;
    writeFileSync(tmp, JSON.stringify(this.councils, null, 2));
    renameSync(tmp, this.file);
  }

  /** The council for a colony, if one has ever been opened. */
  find(colonyId: string): Council | undefined {
    return this.councils.councils.find((c) => c.colonyId === colonyId);
  }

  /**
   * The council for a colony, opened if it is not there yet.
   *
   * A council has no existence before its first post: opening one is simply
   * the first thing anybody says along that road.
   */
  open(colonyId: string, founderId: string): Council {
    const had = this.find(colonyId);
    if (had) {
      // A colony re-founded under a different founder keeps its thread, which
      // is the history of that road whoever stands at the other end of it.
      had.founderId = founderId;
      return had;
    }
    const made: Council = { colonyId, founderId, posts: [], paused: null, createdAt: Date.now() };
    this.councils.councils.push(made);
    this.save();
    return made;
  }

  /** Councils waiting on the settler, as colony ids. The map's flags come from this. */
  pausedColonies(): Set<string> {
    return new Set(this.councils.councils.filter((c) => c.paused).map((c) => c.colonyId));
  }

  /** A council goes when its colony does. The founder's going only ends the road. */
  forgetColony(colonyId: string): void {
    const before = this.councils.councils.length;
    this.councils.councils = this.councils.councils.filter((c) => c.colonyId !== colonyId);
    if (this.councils.councils.length !== before) this.save();
  }

  /** How many posts have been made since the settler last said anything. */
  postsSinceYou(c: Council): number {
    const last = c.posts.map((p) => p.from).lastIndexOf("settler");
    return c.posts.length - (last + 1);
  }

  /**
   * Whether this post stops the council, and why.
   *
   * Order matters only in what the settler is told: a proposal that also asks
   * for him is a proposal, because that is the decision in front of him.
   */
  private pauseFor(c: Council, p: CouncilPost): CouncilPause | null {
    if (p.proposal) return { reason: "proposal", at: Date.now(), postId: p.id };
    if (p.asksSettler) return { reason: "asked", at: Date.now(), postId: p.id };
    if (this.postsSinceYou(c) >= this.postsWithoutYou) {
      return { reason: "rounds", at: Date.now(), postId: p.id };
    }
    return null;
  }

  /**
   * Add a post to a council, and say what has to be delivered as a result.
   *
   * Nothing is sent from in here. The caller does the delivering, because
   * delivery is a turn at a real session and this file knows nothing about
   * sessions — and because a post that cannot be delivered must still be on
   * the record, the way a report is written on a bounty before the warden
   * ever sees it.
   */
  post(
    c: Council,
    from: CouncilSide,
    settlementId: string | null,
    text: string,
    opts: { asksSettler?: boolean; proposal?: string } = {},
  ): { post: CouncilPost; paused: CouncilPause | null } {
    const body = text.trim();
    if (!body && !opts.proposal) throw new Error("A post in the council needs something in it.");
    const p: CouncilPost = {
      id: randomUUID(),
      at: Date.now(),
      from,
      settlementId,
      text: body.slice(0, 100_000),
      asksSettler: from !== "settler" && !!opts.asksSettler,
      proposal: opts.proposal
        ? { summary: opts.proposal.trim().slice(0, 20_000), state: "waiting", decidedAt: null, note: null }
        : null,
      deliveredTo: [],
    };
    c.posts.push(p);
    // The settler speaking is what starts a paused council again, and what
    // resets the count: his post is round zero, not the last of the old ones.
    c.paused = from === "settler" ? null : this.pauseFor(c, p);
    this.save();
    return { post: p, paused: c.paused };
  }

  /**
   * Your word on a proposal. Either answer starts the council again: a
   * declined proposal is still an answer, and both sides need to hear it.
   */
  decide(c: Council, postId: string, approve: boolean, note: string): CouncilPost {
    const p = c.posts.find((x) => x.id === postId);
    if (!p?.proposal) throw new Error("That proposal is gone.");
    if (p.proposal.state !== "waiting") throw new Error("That proposal has already been decided.");
    p.proposal.state = approve ? "approved" : "declined";
    p.proposal.decidedAt = Date.now();
    p.proposal.note = note.trim() || null;
    if (c.paused?.postId === postId) c.paused = null;
    this.save();
    return p;
  }

  /**
   * Everything in this council that the given settlement has not been sent,
   * oldest first, marked as sent.
   *
   * A post is never sent back to whoever wrote it, and the settler's posts go
   * to both. Marking before the send is deliberate: a message that fails to
   * reach a session is lost once, and re-sending the whole backlog on the next
   * post would be worse than losing it.
   */
  takeUndelivered(c: Council, to: string): CouncilPost[] {
    const out = c.posts.filter((p) => p.settlementId !== to && !p.deliveredTo.includes(to));
    for (const p of out) p.deliveredTo.push(to);
    if (out.length) this.save();
    return out;
  }
}

/** Which side of a council a settlement sits on. */
export const sideOf = (c: Council, settlementId: string): CouncilSide | null =>
  c.colonyId === settlementId ? "mayor" : c.founderId === settlementId ? "governor" : null;

/** What a side is called in the thread, in the realm's words. */
export function whoSaid(c: Council, p: CouncilPost, pair: Partial<CouncilPair>, settlerName: string): string {
  if (p.from === "settler") return settlerName;
  if (p.from === "mayor") return `${pair.colony?.name ?? "the colony"}, the mayor`;
  return `${pair.founder?.name ?? "the founder"}, the governor`;
}

/**
 * One council post, as the session on the other side receives it.
 *
 * Marked as the council's rather than the settler's, every time and in the
 * first line, because the difference matters: a governor must not treat an
 * argument from the other side of a road as an instruction from the person
 * who owns both repos.
 */
export function delivery(
  c: Council,
  posts: CouncilPost[],
  to: "mayor" | "governor",
  pair: CouncilPair,
  settlerName: string,
): string {
  const other = to === "mayor" ? `${pair.founder.name}'s governor` : `${pair.colony.name}'s mayor`;
  const reply =
    to === "mayor"
      ? `Answer with \`council_say\`. You are the mayor of ${pair.colony.name}: argue for what this colony is ` +
        `for and what the settler asked it to do.`
      : `Answer with \`council_reply\`, naming ${pair.colony.name}. You are the governor of ${pair.founder.name}: ` +
        `say whether what the mayor wants fits this repo's patterns, breaks anything, or is a risk.`;
  const body = posts
    .map((p) => {
      const who = p.from === "settler" ? settlerName : p.from === "mayor" ? `${pair.colony.name}'s mayor` : `${pair.founder.name}'s governor`;
      if (p.proposal) {
        const state =
          p.proposal.state === "approved" ? "the settler has approved it"
          : p.proposal.state === "declined" ? "the settler has declined it"
          : "it is waiting on the settler";
        const note = p.proposal.note ? `\n\nThe settler said: ${p.proposal.note}` : "";
        return `### A proposal from ${who} — ${state}\n\n${p.proposal.summary}${note}`;
      }
      return `### ${who}\n\n${p.text}`;
    })
    .join("\n\n---\n\n");
  return [
    `**From the council** between ${pair.colony.name} and ${pair.founder.name} — not from the settler.`,
    ``,
    `This came along the road from ${other}. The settler can read every word of it and can join in at any ` +
      `time, but he did not write this and has not approved it.`,
    ``,
    body,
    ``,
    `---`,
    ``,
    reply,
    ``,
    `Nothing agreed in a council is a decision. When the two of you have settled on something to build, say ` +
      `so with \`council_propose\` and stop: it waits for the settler, and neither side builds it until he ` +
      `says yes. The council pauses by itself every few rounds so he can catch up.`,
  ].join("\n");
}
