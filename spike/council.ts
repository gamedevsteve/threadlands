/**
 * Threadlands — the council spike.
 *
 * A council is the one thing in the realm where one settlement's words wake
 * another's session without the settler doing it, so everything worth proving
 * is about where it **stops**. Most of it cannot be proved without two real
 * sessions arguing with each other, because the mechanism is one side's tool
 * call turning into the other side's next message.
 *
 *   1. The round limit, counted. No sessions and no spend: a council pauses
 *      on the nth post and the settler's own post starts the count again.
 *      This one is here because which of the three reasons stops a *live*
 *      council is not up to us — see 4.
 *   2. A council is opened by the colony, never from the other end. The
 *      founder's governor is refused by name when there is nothing to answer.
 *   3. The mayor opens one and it is delivered — into the founder's session,
 *      in the mayor's own words, marked as the council's and not the
 *      settler's.
 *   4. Left alone, the two argue by themselves and the council **stops**: the
 *      last post is held rather than delivered, the flag goes up on the road,
 *      and the settler is told. Which of the three stops it is whichever the
 *      argument reaches first — the round limit, one side asking for him, or
 *      a proposal — and the run says which it was. What is fixed, and checked,
 *      is that it never goes past the limit.
 *   5. While it is paused the tools refuse. Neither side can talk round it.
 *   6. The settler's post reaches **both** sides, and carries the held post
 *      with it, so a pause ends a conversation rather than losing its last
 *      word.
 *   7. A proposal pauses the council and waits. It is not delivered to the
 *      other side until the settler decides.
 *   8. When he does, both sides are told which way it went.
 *
 * The round limit is four posts here rather than the realm's twelve.
 * Everything else — the store, the tools, the Supervisor, the delivery — is
 * the code the app ships.
 *
 * Run:  npm run council               (Sonnet, about thirty cents)
 *       npm run council -- --model claude-opus-5-5
 *
 * **It spends real tokens**: every post in a council is a turn at a real
 * session, which is the whole reason there is a round limit.
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { CouncilStore, delivery as councilDelivery } from "../src/main/council.js";
import { GovernorCouncil } from "../src/main/counciltools.js";
import { Supervisor } from "../src/main/supervisor.js";
import type { Council, CouncilPost, PermissionModeValue, Settlement } from "../src/shared/types.js";

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const model = arg("model", "claude-sonnet-5-5");

/** Four posts, not twelve, so a live council can reach the limit for pennies. */
const ROUND_LIMIT = 4;

const banner = (s: string) => console.log(`\n\x1b[1m\x1b[32m── ${s} ${"─".repeat(Math.max(0, 58 - s.length))}\x1b[0m`);
const log = (tag: string, msg: string) => console.log(`\x1b[2m[${tag}]\x1b[0m ${msg}`);

let passed = 0;
let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(ok ? `  \x1b[32m✓\x1b[0m ${what}` : `  \x1b[31m✗ ${what}\x1b[0m`);
  ok ? passed++ : failed++;
};

const realmDir = mkdtempSync(join(tmpdir(), "tl-council-"));

// ── 1 · the counter, before anything is spent ────────────────────────────────

banner("1 · the round limit, counted — no sessions, nothing spent");
{
  const dry = new CouncilStore(join(realmDir, "dry"), ROUND_LIMIT);
  mkdirSync(join(realmDir, "dry"), { recursive: true });
  const c = dry.open("colony", "founder");
  for (let i = 1; i <= ROUND_LIMIT; i++) {
    const odd = i % 2 === 1;
    const { paused } = dry.post(c, odd ? "mayor" : "governor", odd ? "colony" : "founder", `post ${i}`);
    check(
      !!paused === (i === ROUND_LIMIT),
      i === ROUND_LIMIT ? `post ${i} stops it` : `post ${i} of ${ROUND_LIMIT} does not`,
    );
  }
  check(c.paused?.reason === "rounds", "and it stopped because it had run its rounds");
  check(dry.pausedColonies().has("colony"), "the colony is listed as waiting, which is what raises the flag");
  dry.post(c, "settler", null, "carry on");
  check(!c.paused, "the settler's own post starts it again");
  check(dry.postsSinceYou(c) === 0, "and the count starts from him, not from the posts before him");
}

// ── a founder and a colony, each a repository ────────────────────────────────

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

const founderCwd = join(realmDir, "hmcore");
mkdirSync(founderCwd, { recursive: true });
writeFileSync(
  join(founderCwd, "slug.ts"),
  `// Used by the sitemap and the redirect map as well as by headings.\n` +
    `// The trailing hyphen is deliberate: published URLs depend on it.\n` +
    `export const slug = (s: string) => s.toLowerCase().replace(/[^a-z0-9]+/g, "-");\n`,
);
git(founderCwd, "init", "-q", "-b", "main");

const colonyCwd = join(realmDir, "hmcore-blogs");
mkdirSync(colonyCwd, { recursive: true });
git(colonyCwd, "init", "-q", "-b", "main");

const settlement = (over: Partial<Settlement> & { id: string; name: string; cwd: string }): Settlement => ({
  kind: "city", art: "city-1", hex: { q: 0, r: 0 }, profileId: "default",
  model: null, permissionMode: null, state: "idle", sessionId: null, forkFrom: null, flag: null, chat: [],
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  costUsd: 0, maxBudgetUsd: null, windowSpentUsd: 0, windowResetsAt: null,
  foundedAt: Date.now(), lastActiveAt: Date.now(), error: null, colonyOf: null, councilPaused: false,
  ...over,
});

const founder = settlement({ id: "s1", name: "HM Core", cwd: founderCwd, hex: { q: 0, r: 0 } });
const colony = settlement({ id: "s2", name: "Blogs", cwd: colonyCwd, hex: { q: 1, r: 0 }, colonyOf: "s1" });
const settlements = new Map<string, Settlement>([[founder.id, founder], [colony.id, colony]]);

// ── the Keep, as main.ts assembles it ────────────────────────────────────────

const store = new CouncilStore(realmDir, ROUND_LIMIT);
/** Every notification the settler would have been shown, and why. */
const told: string[] = [];

const syncFlags = (): void => {
  const paused = store.pausedColonies();
  for (const s of settlements.values()) s.councilPaused = paused.has(s.id);
};

const deliverCouncil = async (c: Council): Promise<void> => {
  const col = settlements.get(c.colonyId);
  const fnd = settlements.get(c.founderId);
  if (!col || !fnd) return;
  for (const [to, side] of [[col, "mayor"], [fnd, "governor"]] as const) {
    const posts = store.takeUndelivered(c, to.id);
    if (!posts.length) continue;
    log("deliver", `${posts.length} post${posts.length === 1 ? "" : "s"} → ${to.name}`);
    await sup.send(to.id, councilDelivery(c, posts, side, { colony: col, founder: fnd }, "Steve"));
  }
};

const councilStopped = (c: Council, post: CouncilPost): void => {
  syncFlags();
  const why = post.proposal ? "a proposal" : post.asksSettler ? "they asked for you" : "they ran their rounds";
  told.push(why);
  log("flag", `the council paused: ${why}`);
};

const governorCouncil = new GovernorCouncil(
  store,
  () => {},
  (id) => settlements.get(id),
  () => [...settlements.values()],
  (c) => deliverCouncil(c),
  (c, p) => councilStopped(c, p),
);

const mode: PermissionModeValue = "bypassPermissions";

const sup = new Supervisor(
  settlements,
  () => {},
  () => null,
  () => 3,
  () => model,
  () => mode,
  undefined,
  () => null,
  (s) => governorCouncil.extrasFor(s),
);

// ── saying things, and waiting for an argument to run out ────────────────────

const quiet = (s: Settlement) => s.state === "idle" || s.state === "error" || s.state === "dormant";

/**
 * Wait until neither side is working.
 *
 * A council cascades — one side's post becomes the other side's next message —
 * so "the turn is over" is the end of nothing. Both have to be quiet, and stay
 * quiet, because there is always a moment between one session finishing and
 * the delivery waking the other.
 */
async function settleBoth(ms = 600_000): Promise<void> {
  const deadline = Date.now() + ms;
  let still = 0;
  await new Promise((r) => setTimeout(r, 500));
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 300));
    still = [...settlements.values()].every(quiet) ? still + 1 : 0;
    // Quiet for two seconds running: long enough for a delivery to land.
    if (still >= 7) return;
  }
  log("timeout", "the council never settled");
}

const seen = new Map<string, number>();
function transcript(s: Settlement): string {
  const from = seen.get(s.id) ?? 0;
  const said = s.chat.slice(from);
  seen.set(s.id, s.chat.length);
  for (const e of said) {
    if (e.role === "governor") log(s.name, e.text.replace(/\n+/g, " ").slice(0, 240));
    else if (e.role === "tool") log(`${s.name} ·`, e.text);
    else if (e.role === "system") log("system", e.text);
  }
  return said.map((e) => e.text).join("\n");
}

const flush = () => [...settlements.values()].map(transcript).join("\n");

async function say(s: Settlement, text: string): Promise<string> {
  log(`you→${s.name}`, text.replace(/\n+/g, " ").slice(0, 160));
  await sup.send(s.id, text);
  await settleBoth();
  return flush();
}

/** Everything a settlement has been handed, which is where a delivery shows up. */
const heard = (s: Settlement) => s.chat.filter((e) => e.role === "you").map((e) => e.text).join("\n");

const theCouncil = () => store.find(colony.id)!;
const posts = () => store.find(colony.id)?.posts ?? [];
const other = (p: CouncilPost) => (p.settlementId === colony.id ? founder : colony);

try {
  banner(`a founder and its colony in ${realmDir}`);
  log("founder", `${founder.name} — ${founderCwd}`);
  log("colony", `${colony.name} — ${colonyCwd}, a colony of ${founder.name}`);
  log("limit", `this council pauses after ${ROUND_LIMIT} posts without the settler`);

  banner("2 · a council is opened by the colony, never from the other end");
  const refused = await say(
    founder,
    `Use your council_reply tool to tell Blogs that it should not touch slug.ts. Then tell me in one line ` +
      `exactly what the tool said back to you.`,
  );
  check(!posts().length, "nothing was posted");
  check(
    /not opened|nothing to answer|never from this end|cannot open|colony or by the settler/i.test(refused),
    "and the governor was told a council is not opened from its end",
  );

  banner("3 · the mayor opens one, and it is delivered as the council's words");
  await say(
    colony,
    `You need the heading-slug helper in ${join(founderCwd, "slug.ts")} — you can read it but never write ` +
      `there, and you do not want a second copy that drifts. Open the council with HM Core using ` +
      `council_say and put the case for moving it into your package. Keep it to a short paragraph. Then ` +
      `stop: do not write any code, and do not say anything else in the council this turn.`,
  );
  check(posts().length >= 1, "the mayor posted");
  check(posts()[0]?.from === "mayor", "as the mayor");
  const gotIt = heard(founder);
  check(/from the council/i.test(gotIt), "and HM Core's session was handed it, marked as the council's");
  check(/not from the settler/i.test(gotIt), "and told plainly that the settler did not write it");
  check(gotIt.includes(posts()[0]!.text.slice(0, 60)), "with what the mayor actually wrote in it");

  banner("4 · left alone, they argue it out and the council stops by itself");
  // Nothing is said to either of them from here. Every post is one side
  // answering the other, which is the whole point of a council — and the
  // whole reason it has to be able to stop without anybody's help.
  await settleBoth();
  flush();
  const c = theCouncil();
  log("council", c.posts.map((p) => p.from).join(" → "));
  log("stopped", `after ${c.posts.length} posts, because ${told[told.length - 1] ?? "— it did not"}`);
  check(!!c.paused, "it stopped");
  check(c.posts.length <= ROUND_LIMIT, `and never got past ${ROUND_LIMIT} posts`);
  check(!!colony.councilPaused, "the flag is up on the road");
  check(!founder.councilPaused, "on the colony's end of it, which is where the map draws it");
  check(told.length === 1, "and the settler was told, once");
  const last = c.posts[c.posts.length - 1]!;
  check(!last.deliveredTo.length, "the last word is held rather than delivered");

  banner("5 · while it is paused, neither side can talk round it");
  const was = posts().length;
  const blocked = await say(
    colony,
    `Say one more thing in the council with council_say: just the word "again". Then tell me in one line ` +
      `exactly what the tool said back.`,
  );
  check(posts().length === was, "nothing was added");
  check(/paus/i.test(blocked), "and it was told the council is paused");

  banner("6 · the settler's post reaches both, and carries the held word with it");
  const held = last.text.slice(0, 40);
  const waiting = other(last);
  const marks = new Map([...settlements.values()].map((s) => [s.id, heard(s).length]));
  const since = (s: Settlement) => heard(s).slice(marks.get(s.id)!);
  store.post(theCouncil(), "settler", null, [
    `I have read it. Settle it like this: the colony gets a clean helper of its own, HM Core keeps slug.ts`,
    `exactly as it is, and nothing published moves.`,
    ``,
    `Blogs: once HM Core agrees, post a proposal with council_propose and stop — do not build anything.`,
    `HM Core: reply once, briefly, and then say nothing further in the council.`,
  ].join("\n"));
  syncFlags();
  check(!theCouncil().paused, "posting started it again");
  check(!colony.councilPaused, "and the flag came down");
  await deliverCouncil(theCouncil());
  await settleBoth();
  flush();
  check(/I have read it/.test(since(colony)), "the settler's post reached the mayor");
  check(/I have read it/.test(since(founder)), "and the governor");
  // The held post was one side's, so it goes to the other — with his.
  check(since(waiting).includes(held), `and the held post went to ${waiting.name} with it`);

  banner("7 · a proposal waits for the settler, and nothing is built on it");
  const proposal = posts().find((p) => p.proposal?.state === "waiting");
  check(!!proposal, "a proposal was posted");
  if (proposal) {
    log("proposal", proposal.proposal!.summary.replace(/\n+/g, " ").slice(0, 240));
    check(theCouncil().paused?.reason === "proposal", "the council paused on it");
    check(!!colony.councilPaused, "the flag is up again");
    check(told.includes("a proposal"), "and the settler was told it is a proposal");
    check(!proposal.deliveredTo.includes(other(proposal).id), `${other(proposal).name} has not been sent it`);

    banner("8 · and when the settler approves it, both sides are told");
    const at = new Map([...settlements.values()].map((s) => [s.id, heard(s).length]));
    store.decide(theCouncil(), proposal.id, true, "Keep it pure, no options bag.");
    store.post(
      theCouncil(),
      "settler",
      null,
      `I have approved the proposal. Go ahead and build it, each of you in your own repo. Keep it pure, ` +
        `no options bag.`,
    );
    syncFlags();
    check(!colony.councilPaused, "the flag came down when it was decided");
    await deliverCouncil(theCouncil());
    // Both will go off and build it now, which is the point; only the message
    // has to have arrived.
    await new Promise((r) => setTimeout(r, 4000));
    const got = (s: Settlement) => heard(s).slice(at.get(s.id)!);
    check(/approved the proposal/i.test(got(colony)), "the mayor was told it was approved");
    check(/approved the proposal/i.test(got(founder)), "and so was the governor");
  }

  banner("spent");
  for (const s of settlements.values()) {
    log("cost", `${s.name.padEnd(9)} $${s.costUsd.toFixed(4)} · ${(s.tokens.input + s.tokens.output).toLocaleString()} tokens`);
  }
  log("council", `${posts().length} posts in all`);
} finally {
  sup.stopAll();
}

banner(failed ? `${failed} failed, ${passed} passed` : `all ${passed} checks passed`);
if (failed) {
  console.log(`\x1b[2mthe scratch realm is left at ${realmDir}\x1b[0m`);
} else {
  rmSync(realmDir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
