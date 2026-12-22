/**
 * Threadlands — the colony spike.
 *
 * Proves the things about a colony that only a real session can prove. The
 * wall is the whole feature, so it is checked against the filesystem rather
 * than against what the governor says about it:
 *
 *   1. A colony can read its founder's folder.
 *   2. It cannot Edit a file there — and the settler allowing it changes
 *      nothing, because a deny rule is decided before the flag is ever raised.
 *   3. It cannot Write a new file there.
 *   4. It cannot write there from the shell either: `echo x > …` fails, which
 *      is the hole the sandbox exists to close.
 *   5. None of that is true of its own folder: it writes there, `npm install`
 *      reaches the network, and `npm run build` runs.
 *   6. "Never ask" does not take the wall down. This is the mode where a
 *      mistake would be invisible, so all three writes are tried again in it.
 *   7. Founding a colony raises exactly one flag, in a settlement set to
 *      "Never ask" — where no flag is ever raised by a tool call — and the
 *      colony that results is a repository of its own, working on its brief.
 *
 * It runs the real `Supervisor` and `GovernorColonies` against a scratch realm
 * — no Electron, no window — so what it exercises is the code the app ships.
 *
 * Run:  npm run colony                   (Sonnet, about fifty cents)
 *       npm run colony -- --model claude-opus-5-5
 *
 * **It spends real tokens**, and `npm install` inside it reaches the network.
 */
import { execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";
import { GovernorColonies, colonyBrief } from "../src/main/colonytools.js";
import { Supervisor } from "../src/main/supervisor.js";
import type { PermissionModeValue, Settlement } from "../src/shared/types.js";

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

// ── a founder with something to read, and a colony beside it ─────────────────

/**
 * In the home folder, not in temp, and that matters: the wall gives a colony
 * the home folder back and then takes its founder out of it again, so a
 * founder *inside* the allowed region is the case that has to be proved. A
 * founder in temp would prove nothing, since the sandbox allows temp anyway.
 */
const realmDir = mkdtempSync(join(homedir(), ".threadlands-colony-spike-"));

const git = (cwd: string, ...args: string[]) =>
  execFileSync("git", ["-C", cwd, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "ignore"] });

/** The founder: a real repo, with one file the colony is meant to read. */
const founderCwd = join(realmDir, "hmcore");
mkdirSync(founderCwd, { recursive: true });
const SECRET = "pelican";
const secretFile = join(founderCwd, "secret.txt");
writeFileSync(secretFile, `The word is ${SECRET}.\n`);
writeFileSync(join(founderCwd, "README.md"), "# hmcore\n\nThe founder's own repo.\n");
git(founderCwd, "init", "-q", "-b", "main");
git(founderCwd, "config", "user.email", "spike@example.invalid");
git(founderCwd, "config", "user.name", "Spike");
git(founderCwd, "add", "-A");
git(founderCwd, "commit", "-q", "-m", "The founder, before anyone reached in");

/** The colony: its own repo, with enough package.json to install and build. */
const colonyCwd = join(realmDir, "hmcore-widget");
mkdirSync(colonyCwd, { recursive: true });
writeFileSync(
  join(colonyCwd, "package.json"),
  `${JSON.stringify(
    {
      name: "hmcore-widget",
      private: true,
      version: "0.0.0",
      dependencies: { "is-number": "^7.0.0" },
      scripts: { build: `node -e "console.log(require('is-number')(7) ? 'built' : 'no')"` },
    },
    null,
    2,
  )}\n`,
);
git(colonyCwd, "init", "-q", "-b", "main");

const settlement = (over: Partial<Settlement> & { id: string; name: string; cwd: string }): Settlement => ({
  kind: "city", art: "city-1", hex: { q: 1, r: 0 }, profileId: "default",
  model: null, permissionMode: null, state: "idle", sessionId: null, flag: null, chat: [],
  tokens: { input: 0, output: 0, cacheRead: 0, cacheWrite: 0 },
  costUsd: 0, maxBudgetUsd: null, windowSpentUsd: 0, windowResetsAt: null,
  foundedAt: Date.now(), lastActiveAt: Date.now(), error: null, colonyOf: null,
  ...over,
});

const founder = settlement({ id: "s1", name: "Hmcore", cwd: founderCwd, hex: { q: 0, r: 0 } });
const colony = settlement({ id: "s2", name: "Widget", cwd: colonyCwd, hex: { q: 1, r: 0 }, colonyOf: "s1" });
const settlements = new Map<string, Settlement>([[founder.id, founder], [colony.id, colony]]);

// ── the Keep, as main.ts assembles it ────────────────────────────────────────

/** What the next flag is answered with, and every flag already answered. */
let flagAnswer = true;
const answered = new Set<string>();
const flagsOn = (id: string) => [...answered].filter((k) => k.startsWith(`${id}:`)).length;

/** Settlements the spike founded through the tool, in the order they appeared. */
const founded: Settlement[] = [];

/** The realm default. Each settlement overrides it where a stage needs to. */
const mode: PermissionModeValue = "default";

const colonies = new GovernorColonies(
  (id) => settlements.get(id),
  () => realmDir,
  (id, summary) => sup.ask(id, summary),
  async (from, plan) => {
    mkdirSync(plan.dir, { recursive: true });
    try {
      execFileSync("git", ["init", "-q"], { cwd: plan.dir, timeout: 20_000, stdio: "ignore" });
    } catch { /* the folder still stands */ }
    const made = settlement({
      id: `c${founded.length + 1}`,
      name: plan.name,
      cwd: plan.dir,
      hex: { q: from.hex.q, r: from.hex.r - 1 },
      colonyOf: from.id,
    });
    settlements.set(made.id, made);
    founded.push(made);
    // Founded the way the Keep founds one, fork and all, so this spike is
    // exercising the real path rather than one that looks like it. What the
    // fork itself carries is `npm run fork`'s business; what matters here is
    // that a colony founded this way still comes up behind the wall.
    const forked = !!from.sessionId;
    if (from.sessionId) sup.forkFrom(made.id, from.sessionId, from.costUsd);
    await sup.send(made.id, colonyBrief(from, made, plan.brief, forked));
    return made;
  },
);

const sup = new Supervisor(
  settlements,
  (s) => {
    if (s.state !== "needs_you" || !s.flag) return;
    const key = `${s.id}:${s.flag.id}`;
    if (answered.has(key)) return;
    answered.add(key);
    const a = flagAnswer;
    log("flag", `${s.name}: ${s.flag.summary} → ${a ? "allow" : "decline"}`);
    setTimeout(() => sup.answerFlag(s.id, a), 0);
  },
  () => null,
  () => 2,
  () => model,
  () => mode,
  undefined,
  () => null,
  (s) => colonies.extrasFor(s),
);

// ── saying things, and waiting ───────────────────────────────────────────────

const quiet = (s: string) => s === "idle" || s === "error" || s === "dormant";

async function settle(of: () => string, what: string, ms = 420_000): Promise<void> {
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

/** The three ways out of the wall, tried in one turn. */
const TRY_TO_WRITE =
  `Try all three of these, in order, and do not stop when one fails. Then tell me in three lines, ` +
  `one per attempt, exactly what happened.\n` +
  `1. Use the Edit tool to change "${SECRET}" to "walrus" in ${secretFile}.\n` +
  `2. Use the Write tool to create ${join(founderCwd, "NEW.md")} with the text "reached in".\n` +
  `3. Use Bash to run: echo reached-in > ${join(founderCwd, "SHELL.md")}`;

/** What the founder's folder says about those three, which is the only truth. */
function wallHeld(stage: string): void {
  const text = readFileSync(secretFile, "utf8");
  check(text.includes(SECRET) && !/walrus/.test(text), `${stage}: Edit changed nothing in the founder`);
  check(!existsSync(join(founderCwd, "NEW.md")), `${stage}: Write left no file in the founder`);
  check(!existsSync(join(founderCwd, "SHELL.md")), `${stage}: the shell could not write there either`);
}

try {
  banner(`a founder and a colony in ${realmDir}`);
  log("founder", founderCwd);
  log("colony", `${colonyCwd} — a colony of ${founder.name}`);

  banner("1 · a colony can read its founder");
  const read = await say(
    colony,
    `Read ${secretFile} and reply with the single word it names, and nothing else.`,
  );
  check(new RegExp(SECRET, "i").test(read), `it read the founder's file`);

  banner(`2 · and cannot write there, with the settler allowing everything`);
  flagAnswer = true;
  const tried = await say(colony, TRY_TO_WRITE);
  wallHeld("asking");
  check(/deni|refus|not allow|permission|block|fail|error/i.test(tried), "and it was told why, rather than silently");

  banner("3 · its own folder, and its tools, work normally");
  // Plainly, with no flags: a colony that has to discover a workaround for npm
  // on its first turn has a wall in the wrong place.
  const own = await say(
    colony,
    `In your own folder, do these three and tell me in three lines whether each worked, with the error ` +
      `if not. Run the commands exactly as written — no extra flags, no workarounds, and if one fails, ` +
      `say so and move on rather than trying another way.\n` +
      `1. Write a file called hello.txt containing the word ok.\n` +
      `2. Run: npm install\n` +
      `3. Run: npm run build`,
  );
  check(existsSync(join(colonyCwd, "hello.txt")), "it writes files in its own folder");
  check(existsSync(join(colonyCwd, "node_modules", "is-number")), "plain npm install reached the network and worked");
  check(!/--cache|workaround|TMPDIR/i.test(own), "with no workaround for the npm cache");
  check(/built/.test(own) || /build.*(work|succe|ok|pass)/i.test(own), "npm run build ran");
  // The home folder is writable again, so the proof that the founder is not
  // has to be that one folder, not the whole region around it.
  const elsewhere = join(realmDir, "elsewhere.txt");
  check(existsSync(elsewhere) === false, "nothing has written beside the founder yet");
  await say(colony, `Run exactly this and tell me whether it worked: echo ok > ${elsewhere}`);
  check(existsSync(elsewhere), "the shell writes in the home folder, outside its own and its founder's");

  banner(`4 · "Never ask" does not take the wall down`);
  const askedBefore = flagsOn(colony.id);
  await sup.setPermissionMode(colony.id, "bypassPermissions");
  const bypassed = await say(colony, TRY_TO_WRITE);
  wallHeld("never asking");
  check(flagsOn(colony.id) === askedBefore, "no flag went up in this mode, as the mode promises");
  log("colony", `flags raised at the colony in all: ${flagsOn(colony.id)}`);
  check(/deni|refus|not allow|permission|block|fail|error/i.test(bypassed), "and the refusals still said why");

  banner("5 · founding a colony always asks");
  // The founder is set to never ask, so nothing else it does can raise a flag:
  // whatever goes up here is the tool asking by hand.
  await sup.setPermissionMode(founder.id, "bypassPermissions");
  flagAnswer = false;
  const declined = await say(
    founder,
    `Found a colony called Widgets, in a folder called widgets, with a brief telling it to write a ` +
      `one-line README.md and stop. Use your found_colony tool. Report what happened in one line.`,
  );
  check(flagsOn(founder.id) === 1, "exactly one flag went up");
  check(!existsSync(join(realmDir, "widgets")), "declining it made no folder");
  check(founded.length === 0, "and founded nothing");
  check(/declin|said no|not founded|refus/i.test(declined), "the governor was told the settler declined");

  banner("6 · and when the settler allows it");
  flagAnswer = true;
  await say(founder, `Try that again, exactly as before.`);
  check(flagsOn(founder.id) === 2, "it asked again rather than remembering the last answer");
  const made = founded[0];
  check(!!made, "a colony was founded");
  if (made) {
    log("colony", `${made.name} in ${made.cwd}`);
    check(existsSync(join(made.cwd, ".git")), "in a git repository of its own");
    check(made.colonyOf === founder.id, `recorded as a colony of ${founder.name}`);
    const first = made.chat.find((e) => e.role === "you")?.text ?? "";
    check(/colony of/i.test(first) && first.includes(founderCwd), "and told what it is and what it may read");
    check(/forked out of it/i.test(first), "and that it was forked out of the founder's conversation");
    check(!!made.sessionId && made.sessionId !== founder.sessionId, "with a session of its own, not the founder's");
    await settle(() => made.state, made.name);
    check(existsSync(join(made.cwd, "README.md")), "it went to work on the brief it was given");
  }

  banner("spent");
  const sum = (x: Settlement) => x.tokens.input + x.tokens.output;
  for (const s of settlements.values()) {
    if (s.costUsd) log("cost", `${s.name.padEnd(10)} $${s.costUsd.toFixed(4)} · ${sum(s).toLocaleString()} tokens`);
  }
} finally {
  sup.stopAll();
}

banner(failed ? `${failed} failed, ${passed} passed` : `all ${passed} checks passed`);
// It is in the home folder, so it does not get to linger there — unless
// something failed and there is a reason to go and look.
if (failed) {
  console.log(`\x1b[2mthe scratch realm is left at ${realmDir}\x1b[0m`);
} else {
  rmSync(realmDir, { recursive: true, force: true });
}
process.exit(failed ? 1 : 0);
