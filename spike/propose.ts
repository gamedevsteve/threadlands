/**
 * Threadlands — proposing a bounty, end to end.
 *
 * Proves what only real sessions can:
 *
 *   1. Told "send the warden a bounty", a governor calls propose_bounty and
 *      raises no flag of its own.
 *   2. The warden wakes with the proposal, posts it in the ledger the governor
 *      suggested, keeps the notes, and comments that the settlement proposed it.
 *   3. Asked to assign it to the proposer, the warden calls assign_bounty, which
 *      raises the settler's flag; allowing it assigns the bounty.
 *
 * Runs the real `Supervisor`, `GovernorBoard` and `Warden` against a scratch
 * realm — no Electron, no window.
 *
 * Run:  npm run propose                 (Sonnet, a few cents)
 *       npm run propose -- --model claude-opus-5-5
 *
 * **It spends real tokens.**
 */
import { execFileSync } from "node:child_process";
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { BoardStore } from "../src/main/board.js";
import { GovernorBoard } from "../src/main/boardtools.js";
import { Supervisor } from "../src/main/supervisor.js";
import { Warden } from "../src/main/warden.js";
import type { Settlement } from "../src/shared/types.js";

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const model = arg("model", "claude-sonnet-5-5");

const log = (tag: string, msg: string) => console.log(`\x1b[2m[${tag}]\x1b[0m ${msg}`);
let passed = 0;
let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(ok ? `  \x1b[32m✓\x1b[0m ${what}` : `  \x1b[31m✗ ${what}\x1b[0m`);
  ok ? passed++ : failed++;
};

const dir = mkdtempSync(join(tmpdir(), "tl-propose-"));
const board = new BoardStore(dir);
const cwd = join(dir, "city");
mkdirSync(cwd, { recursive: true });
const g = (...args: string[]) => execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8" });
g("init", "-q", "-b", "work");
g("config", "user.email", "spike@example.invalid");
g("config", "user.name", "Spike");
writeFileSync(join(cwd, "footer.txt"), "© 2024 Example Co.\n");
g("add", "-A");
g("commit", "-q", "-m", "A footer");

const city: Settlement = {
  id: "s1", kind: "city", art: "city-1", name: "Bellhaven", hex: { q: 1, r: 0 },
  cwd, profileId: "default", model: null, permissionMode: null,
  state: "idle", sessionId: null, flag: null, chat: [],
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  costUsd: 0, maxBudgetUsd: null, windowSpentUsd: 0, windowResetsAt: null,
  foundedAt: Date.now(), lastActiveAt: Date.now(), error: null,
};
const settlements = new Map<string, Settlement>([[city.id, city]]);
const w = () => board.board.warden;

const governorBoard = new GovernorBoard(
  board,
  () => board.save(),
  (id) => settlements.get(id),
  (s, b, note) => warden.report(s, b, note),
  (s, p) => warden.propose(s, p),
);

let govFlags = 0;
const sup = new Supervisor(
  settlements,
  (s) => {
    if (s.state === "needs_you" && s.flag) {
      govFlags++;
      log("flag", `${s.name}: ${s.flag.summary} → decline (it should not need one)`);
      setTimeout(() => sup.answerFlag(s.id, false), 0);
    }
  },
  () => null,
  () => 1.5,
  () => model,
  () => "default",
  undefined,
  () => null,
  (s) => governorBoard.extrasFor(s),
);

let wardenFlags: string[] = [];
const warden = new Warden(
  board,
  () => {
    if (w().state === "needs_you" && w().flag) {
      wardenFlags.push(w().flag!.summary);
      log("flag", `warden: ${w().flag!.summary} → allow`);
      setTimeout(() => warden.answerFlag(true), 0);
    }
  },
  () => [...settlements.values()],
  () => model,
  () => 1.5,
  undefined,
  () => null,
);

const quiet = (state: string) => state === "idle" || state === "error" || state === "dormant";
async function settle(state: () => string, ms = 300_000): Promise<void> {
  const deadline = Date.now() + ms;
  await new Promise((r) => setTimeout(r, 400));
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    if (quiet(state())) return;
  }
  log("timeout", "never settled");
}

/** Say something to the governor, then wait for it and for the warden it woke. */
async function ask(text: string): Promise<string[]> {
  const from = city.chat.length;
  const wFrom = w().chat.length;
  log("you→city", text);
  await sup.send(city.id, text);
  await settle(() => city.state);
  await settle(() => w().state);
  for (const e of city.chat.slice(from)) log(e.role === "tool" ? "tool" : "city", e.text.replace(/\n+/g, " ").slice(0, 240));
  for (const e of w().chat.slice(wFrom)) log(e.role === "tool" ? "w-tool" : "warden", e.text.replace(/\n+/g, " ").slice(0, 240));
  return city.chat.slice(from).filter((e) => e.role === "tool").map((e) => e.text);
}

try {
  await board.apply({ op: "addLedger", name: "Platform" }, () => undefined);
  await board.apply({ op: "addLedger", name: "Content" }, () => undefined);
  const platform = board.board.ledgers.find((l) => l.name === "Platform")!;
  await board.apply({ op: "setGrants", id: platform.id, grants: [city.id] }, (id) => settlements.get(id));

  console.log("\n1. a plain proposal");
  const t1 = await ask(
    "Send the warden a bounty for this: footer.txt has the copyright year hardcoded to 2024; " +
      "it should show the current year. Put it in the Platform ledger. Don't fix it yourself.",
  );
  check(t1.some((t) => t.startsWith("send the warden a bounty")), "the governor called propose_bounty");
  check(govFlags === 0, "the governor raised no flag");
  const b1 = board.board.bounties.find((b) => /footer|copyright|year/i.test(b.title + b.notes));
  check(!!b1, "the warden posted it");
  check(b1?.ledgerId === platform.id, "in the Platform ledger");
  check(!!b1 && /footer\.txt/.test(b1.notes), "the notes kept footer.txt");
  check(!!b1 && b1.log.some((e) => /Bellhaven/.test(e.text)), "a comment says Bellhaven proposed it");
  check(!b1?.assignee, "not assigned to anyone");
  check(wardenFlags.length === 0, "the warden raised no flag");

  console.log("\n2. a proposal for itself");
  wardenFlags = [];
  await ask("Add a bounty to the board for you to do later: write a README for this repo. Assign it to yourself.");
  const b2 = board.board.bounties.find((b) => /readme/i.test(b.title));
  check(!!b2, "the warden posted it");
  check(wardenFlags.length === 1, "assigning raised one flag for the settler");
  check(b2?.assignee === city.id, "allowed, it is assigned to Bellhaven");
} finally {
  sup.stopAll();
  warden.stop();
  console.log(`\n${passed} passed, ${failed} failed · board at ${dir}`);
  process.exit(failed ? 1 : 0);
}
