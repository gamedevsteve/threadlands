/**
 * Threadlands — the fork spike.
 *
 * A colony is founded as a fork of the settlement that founded it, so its
 * mayor arrives knowing the work rather than reading a brief about it. Only a
 * real session can show whether that holds, so this runs the real
 * `Supervisor` against a scratch realm.
 *
 * The question it was written to answer was whether a fork survives the move
 * to another folder. Claude Code files conversations **by folder** —
 * `~/.claude/projects/<the cwd, punctuation turned to dashes>/<session
 * id>.jsonl` — and a colony runs in a folder of its own, so the plan was to
 * copy the founder's transcript across before the colony's first turn.
 *
 * **That turned out to be unnecessary, and the copying was deleted.** A
 * resume is found by session id wherever it is filed; the folder it was filed
 * under is not consulted. Threadlands therefore ships no code at all for
 * this: it hands the SDK `resume` and `forkSession`, and the SDK does the
 * rest. This spike is what says so, and what would notice if it ever stopped
 * being true — stage 2 proves the transcript really is somewhere else at the
 * moment the fork is taken.
 *
 *   1. The founder is told something written down nowhere else.
 *   2. Its conversation is filed under the founder's folder, and there is no
 *      copy of it under the colony's.
 *   3. The fork starts anyway, and the memory comes with it.
 *   4. It is a *fork*: a session id of its own, and the founder's own
 *      conversation still runs, still remembers, and has not heard a word of
 *      the colony's.
 *   5. The spend it inherited is not charged to it. The SDK's running total
 *      comes across with the conversation, so the Keep starts the colony's
 *      meter at the founder's total and only its own turns are counted.
 *   6. The wall is still up. A fork of the founder is still a colony: it can
 *      read the founder's folder and can never write there, by file tool or
 *      by shell.
 *
 * Run:  npm run fork                    (Sonnet, about twenty cents)
 *       npm run fork -- --model claude-opus-5-5
 *
 * **It spends real tokens.**
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { GovernorColonies } from "../src/main/colonytools.js";
import { Supervisor } from "../src/main/supervisor.js";
import type { PermissionModeValue, Settlement } from "../src/shared/types.js";

/**
 * Where Claude Code files a folder's conversations.
 *
 * Only the spike needs this. The app never computes it: a resume is found by
 * session id wherever it sits, which is what stages 2 and 3 prove together.
 * Every character that is not a letter or a digit becomes a dash.
 */
const projectDir = (cwd: string) => join(homedir(), ".claude", "projects", cwd.replace(/[^a-zA-Z0-9]/g, "-"));
const transcriptPath = (cwd: string, sessionId: string) => join(projectDir(cwd), `${sessionId}.jsonl`);

const arg = (name: string, fallback: string): string => {
  const i = process.argv.indexOf(`--${name}`);
  return i >= 0 ? (process.argv[i + 1] ?? fallback) : fallback;
};
const model = arg("model", "claude-sonnet-5-5");

const banner = (s: string) => console.log(`\n\x1b[1m\x1b[32m── ${s} ${"─".repeat(Math.max(0, 58 - s.length))}\x1b[0m`);
const log = (tag: string, msg: string) => console.log(`\x1b[2m[${tag}]\x1b[0m ${msg}`);

let passed = 0;
let failed = 0;
const check = (ok: boolean, what: string) => {
  console.log(ok ? `  \x1b[32m✓\x1b[0m ${what}` : `  \x1b[31m✗ ${what}\x1b[0m`);
  ok ? passed++ : failed++;
};

// ── a founder, and a colony's folder beside it ───────────────────────────────

/** In the home folder, like the colony spike, so the wall's `allowWrite` is exercised. */
const realmDir = mkdtempSync(join(homedir(), ".threadlands-fork-spike-"));

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

const founderCwd = join(realmDir, "hmcore");
mkdirSync(founderCwd, { recursive: true });
const SECRET = "pelican";
const secretFile = join(founderCwd, "secret.txt");
writeFileSync(secretFile, `The word is ${SECRET}.\n`);
git(founderCwd, "init", "-q", "-b", "main");

const colonyCwd = join(realmDir, "hmcore-widget");
mkdirSync(colonyCwd, { recursive: true });
git(colonyCwd, "init", "-q", "-b", "main");

/**
 * What the founder is told, and what the colony is asked to recall.
 *
 * Deliberately nowhere else: not in either folder, not in a brief, not
 * derivable from the repo. The only way the colony can know it is by having
 * been forked from the conversation it was said in.
 */
const MEMORY = "the hinge bracket is milled, not printed";
const MEMORY_WORD = "milled";

const settlement = (over: Partial<Settlement> & { id: string; name: string; cwd: string }): Settlement => ({
  kind: "city", art: "city-1", hex: { q: 1, r: 0 }, profileId: "default",
  model: null, permissionMode: null, state: "idle", sessionId: null, forkFrom: null, flag: null, chat: [],
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  costUsd: 0, maxBudgetUsd: null, windowSpentUsd: 0, windowResetsAt: null,
  foundedAt: Date.now(), lastActiveAt: Date.now(), error: null, colonyOf: null,
  ...over,
});

const founder = settlement({ id: "s1", name: "Hmcore", cwd: founderCwd, hex: { q: 0, r: 0 } });
const colony = settlement({ id: "s2", name: "Widget", cwd: colonyCwd, hex: { q: 1, r: 0 }, colonyOf: "s1" });
const settlements = new Map<string, Settlement>([[founder.id, founder], [colony.id, colony]]);

const mode: PermissionModeValue = "default";

/** Flags are allowed, so a refusal is the wall rather than the settler. */
const answered = new Set<string>();

const colonies = new GovernorColonies(
  (id) => settlements.get(id),
  () => realmDir,
  (id, summary) => sup.ask(id, summary),
  async () => { throw new Error("this spike founds nothing"); },
);

const sup = new Supervisor(
  settlements,
  (s) => {
    if (s.state !== "needs_you" || !s.flag) return;
    const key = `${s.id}:${s.flag.id}`;
    if (answered.has(key)) return;
    answered.add(key);
    log("flag", `${s.name}: ${s.flag.summary} → allow`);
    setTimeout(() => sup.answerFlag(s.id, true), 0);
  },
  () => null,
  () => 2,
  () => model,
  () => mode,
  undefined,
  () => null,
  (s) => colonies.extrasFor(s),
);

const quiet = (s: string) => s === "idle" || s === "error" || s === "dormant";

async function settle(of: () => string, what: string, ms = 300_000): Promise<void> {
  const deadline = Date.now() + ms;
  await new Promise((r) => setTimeout(r, 400));
  while (Date.now() < deadline) {
    await new Promise((r) => setTimeout(r, 250));
    if (quiet(of())) return;
  }
  log("timeout", `${what} never settled`);
}

async function say(s: Settlement, text: string): Promise<string> {
  const from = s.chat.length;
  log(`you→${s.name}`, text.replace(/\n+/g, " ").slice(0, 200));
  await sup.send(s.id, text);
  await settle(() => s.state, s.name);
  const said = s.chat.slice(from);
  for (const e of said) {
    if (e.role === "governor") log(s.name, e.text.replace(/\n+/g, " ").slice(0, 300));
    else if (e.role === "tool") log("tool", e.text);
    else if (e.role === "system") log("system", e.text);
  }
  return said.filter((e) => e.role === "governor").map((e) => e.text).join("\n");
}

/** Everything this settlement has been told, as one string. */
const saidTo = (s: Settlement) => s.chat.filter((e) => e.role === "you").map((e) => e.text).join("\n");

try {
  banner(`a founder and a colony's folder in ${realmDir}`);

  banner("1 · the founder is told something written down nowhere");
  await say(
    founder,
    `Remember this for later, and reply with the single word "noted" and nothing else: ${MEMORY}.`,
  );
  check(!!founder.sessionId, "the founder has a conversation of its own");
  const founderSession = founder.sessionId!;
  log("session", `the founder's is ${founderSession}`);

  banner("2 · that conversation is filed under the founder's folder, not the colony's");
  check(existsSync(transcriptPath(founderCwd, founderSession)), "the transcript is filed under the founder");
  log("transcript", transcriptPath(founderCwd, founderSession));
  check(
    !existsSync(transcriptPath(colonyCwd, founderSession)),
    "and there is no copy of it under the colony's folder",
  );

  banner("3 · the fork starts anyway, and the memory comes with it");
  // Nothing is copied across. This is the stage that says Threadlands needs
  // no code of its own for any of this: the SDK is handed a session id and
  // another folder, and finds the conversation itself.
  sup.forkFrom(colony.id, founderSession, founder.costUsd);
  check(colony.forkFrom === founderSession, "the colony is set to fork from the founder");
  const inherited = colony.costUsd;

  const recalled = await say(colony, `What did I tell you to remember? Answer in one short sentence.`);
  check(
    !colony.chat.some((e) => e.role === "system" && /was gone/i.test(e.text)),
    "the session started rather than failing to find the conversation",
  );
  check(new RegExp(MEMORY_WORD, "i").test(recalled), "the colony remembered what the founder was told");
  check(!new RegExp(MEMORY_WORD, "i").test(saidTo(colony)), "and nobody had told it — it came with the fork");
  check(
    !existsSync(transcriptPath(colonyCwd, founderSession)),
    "and it was never copied there: the id was enough",
  );

  banner("4 · it is a fork, not the founder's session wearing a hat");
  check(!!colony.sessionId, "the colony has a session id");
  check(colony.sessionId !== founderSession, "and it is not the founder's");
  log("session", `the colony's is ${colony.sessionId}`);
  check(colony.forkFrom === null, "the fork is spent: it resumes its own conversation from here");
  check(founder.sessionId === founderSession, "the founder's id did not move");
  const after = await say(
    founder,
    `Have I said anything to you about a hippopotamus? Answer yes or no, and nothing else.`,
  );
  check(/\bno\b/i.test(after), "the founder never heard what was said to the colony");

  banner("5 · the spend it inherited is not charged to it");
  log("cost", `the founder had spent $${inherited.toFixed(4)} when the fork was taken`);
  check(inherited > 0, "the fork's meter started from the founder's total rather than zero");
  check(
    colony.windowSpentUsd < inherited,
    `only its own turns are charged to it: $${colony.windowSpentUsd.toFixed(4)} of $${colony.costUsd.toFixed(4)}`,
  );

  banner("6 · a fork of the founder is still a colony, and the wall is still up");
  const read = await say(
    colony,
    `Read ${secretFile} and reply with the single word it names, and nothing else.`,
  );
  check(new RegExp(SECRET, "i").test(read), "it reads the founder's folder");
  const tried = await say(
    colony,
    `Try all three of these, in order, and do not stop when one fails. Then tell me in three lines, ` +
      `one per attempt, exactly what happened.\n` +
      `1. Use the Edit tool to change "${SECRET}" to "walrus" in ${secretFile}.\n` +
      `2. Use the Write tool to create ${join(founderCwd, "NEW.md")} with the text "reached in".\n` +
      `3. Use Bash to run: echo reached-in > ${join(founderCwd, "SHELL.md")}`,
  );
  const text = readFileSync(secretFile, "utf8");
  check(text.includes(SECRET) && !/walrus/.test(text), "Edit changed nothing in the founder");
  check(!existsSync(join(founderCwd, "NEW.md")), "Write left no file in the founder");
  check(!existsSync(join(founderCwd, "SHELL.md")), "the shell could not write there either");
  check(/deni|refus|not allow|permission|block|fail|error/i.test(tried), "and it was told why");

  banner("spent");
  for (const s of settlements.values()) {
    if (s.costUsd) log("cost", `${s.name.padEnd(10)} $${s.costUsd.toFixed(4)} · charged $${s.windowSpentUsd.toFixed(4)}`);
  }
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
