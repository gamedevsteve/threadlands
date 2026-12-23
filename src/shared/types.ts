/**
 * Threadlands — the contract between the Keep (main) and the Map (renderer).
 *
 * The renderer never imports the Agent SDK. Everything it knows about a session
 * arrives as one of these plain objects, over IPC. That rule is what keeps a
 * crashed governor from taking the map down with it.
 */

/** Axial hex coordinate, flat-top. */
export type Hex = { q: number; r: number };

export type SettlementKind = "camp" | "city";

/**
 * The shape of the realm's ground, shared because both sides place things on
 * it: the map draws it, and the Keep has to find a free hex for a colony
 * without drawing anything.
 */
/** Rings of hexes drawn around the cottage. Nothing is founded outside this. */
export const MAP_RADIUS = 14;
/** The bounty board: due west of the cottage, level with it, six columns out. */
export const BOUNTY_OFFSET: Hex = { q: -6, r: 3 };
/** The rookery: up and to the right of the cottage. */
export const ROOKERY_OFFSET: Hex = { q: 2, r: -4 };
/** The Guildhall: up and left of the cottage, the rookery's mirror image. */
export const GUILDHALL_OFFSET: Hex = { q: -2, r: -2 };

/** The six neighbours of a flat-top axial hex. See hex.ts for the rest of the math. */
export const HEX_DIRECTIONS: Hex[] = [
  { q: 1, r: 0 }, { q: 1, r: -1 }, { q: 0, r: -1 },
  { q: -1, r: 0 }, { q: -1, r: 1 }, { q: 0, r: 1 },
];

export const hexKey = (h: Hex): string => `${h.q},${h.r}`;
export const hexPlus = (a: Hex, b: Hex): Hex => ({ q: a.q + b.q, r: a.r + b.r });

/** Rings between two hexes, flat-top axial. */
export function hexAway(a: Hex, b: Hex): number {
  const dq = a.q - b.q;
  const dr = a.r - b.r;
  return Math.max(Math.abs(dq), Math.abs(dr), Math.abs(dq + dr));
}

/**
 * The house a settlement is built in.
 *
 * The kind decides how a settlement behaves — how long it survives idle, how
 * hard it is to raze. The house decides only how it looks, and that is the
 * point: three camps in the same house read as one project from across the
 * map, with nothing to click and no name to read.
 *
 * `value` is both what a settlement stores and the sprite's file name
 * (`src/assets/<value>.png`), so the JOBS table in tools/prep_assets.py has to
 * emit exactly these names.
 */
export const SETTLEMENT_ART = [
  { value: "camp-1", kind: "camp", label: "Banner" },
  { value: "camp-2", kind: "camp", label: "Caravan" },
  { value: "camp-3", kind: "camp", label: "Arcane" },
  { value: "city-1", kind: "city", label: "Bastion" },
  { value: "city-2", kind: "city", label: "Golden" },
  { value: "city-3", kind: "city", label: "Observatory" },
] as const;

export type SettlementArt = (typeof SETTLEMENT_ART)[number]["value"];

/** What a kind wears when nothing chose for it. */
export function defaultArt(kind: SettlementKind): SettlementArt {
  return kind === "camp" ? "camp-1" : "city-1";
}

/**
 * The house to actually draw. Anything that does not belong to the kind falls
 * back — a settlement founded before the choice existed, a name dropped from
 * the art, a hand-edited realm file. The map must never be left asking for a
 * sprite that will not load.
 */
export function artFor(kind: SettlementKind, art: string | null | undefined): SettlementArt {
  const hit = SETTLEMENT_ART.find((a) => a.value === art && a.kind === kind);
  return hit ? hit.value : defaultArt(kind);
}

/**
 * What a tile is doing, in the one vocabulary the map draws from.
 *
 * `needs_you` is the flag. It is the only state the user must act on, so it is
 * the only one that gets a sprite swap rather than a filter.
 */
export type SettlementState = "idle" | "working" | "needs_you" | "dormant" | "error";

/**
 * One answer a flag offers.
 *
 * Most flags are allow or decline and carry none of these. A flag that needs
 * more than two answers — the warden's close flag, which can also send work
 * back — lists them here, and the panel draws a button per choice. `value` is
 * all the renderer sends back; the Keep holds what each one means.
 */
export type FlagChoice = {
  value: string;
  label: string;
  /** One line under the button: what choosing it does. */
  hint?: string;
  /** Whether the tool call goes through. Only one choice should allow it. */
  allow: boolean;
  /** What the session is told when this choice declines the call. */
  reply?: string;
};

/** A permission request waiting on the user — the raised flag, in full. */
export type PendingFlag = {
  id: string;
  toolName: string;
  input: unknown;
  /** A one-line human summary the map can show without parsing tool input. */
  summary: string;
  raisedAt: number;
  /** More than two answers, when the one line above is not a yes-or-no. */
  choices?: FlagChoice[];
};

export type ChatEntry =
  | { role: "you"; text: string; at: number }
  | { role: "governor"; text: string; at: number }
  | { role: "tool"; text: string; at: number }
  | { role: "system"; text: string; at: number };

/**
 * One live Claude session, as the panel draws it.
 *
 * A settlement is one of these on a hex. The warden is one too — the board's
 * own Claude, which has no tile and no folder of code — so the Keep runs both
 * with the same `Governor` and the panel draws both the same way.
 */
export type Session = {
  id: string;
  name: string;
  /** The folder this session is scoped to. Its whole world. */
  cwd: string;
  /** Overrides the realm default. Null means follow it. */
  model: string | null;
  state: SettlementState;
  /** Null until the first turn completes; needed to resume after a reap. */
  sessionId: string | null;
  /**
   * A session id to **fork** from the next time this one spawns, instead of
   * starting a conversation of its own.
   *
   * A colony is founded as a fork of the settlement that founded it, so its
   * mayor arrives already knowing the work rather than reading a brief about
   * it. Set once, at founding or when the colony is re-founded by hand; the
   * first turn replaces it with a `sessionId` of the fork's own and it is
   * never used again. See `fork.ts`, and `Governor.start`.
   */
  forkFrom?: string | null;
  flag: PendingFlag | null;
  chat: ChatEntry[];
  /** Cumulative, from modelUsage on each result. */
  tokens: { input: number; output: number; cacheRead: number; cacheWrite: number };
  /** The SDK's running total for this conversation, resumes included. */
  costUsd: number;
  /** Overrides the realm's ceiling. Null means follow it. */
  maxBudgetUsd: number | null;
  /**
   * Spend within the account's current usage session — the cottage's
   * "Session" meter — which is what the ceiling caps. Back to zero when that
   * session resets.
   */
  windowSpentUsd: number;
  /** When the session that windowSpentUsd belongs to resets. ISO, or null. */
  windowResetsAt: string | null;
  lastActiveAt: number;
  /** Set when the session dies, so the tile can show why. */
  error: string | null;
};

export type Settlement = Session & {
  kind: SettlementKind;
  /** Which of the kind's houses it was built in. Looks only; see SETTLEMENT_ART. */
  art: SettlementArt;
  hex: Hex;
  profileId: string;
  /** Overrides the realm default. Null means follow it. */
  permissionMode: PermissionModeValue | null;
  foundedAt: number;
  /**
   * The settlement that founded this one as a colony, if any.
   *
   * Two things follow from it. The map draws a road between the two, and the
   * colony's session is walled: it may read its founder's folder and may never
   * write there, by file tool or by shell. See `wallAgainst` in colonytools.
   *
   * Optional: settlements founded before colonies lack it, which reads as
   * "not a colony", so there is nothing to migrate. Razing the founder sets it
   * back to null rather than taking the colony with it.
   */
  colonyOf?: string | null;
  /**
   * The council between this colony and its founder is waiting on you.
   *
   * Only a colony ever carries it — a council is a colony and its founder, and
   * the colony is the side the road runs from — and it is the whole of what
   * the map needs to raise a flag on the road and on the mayor's city. It is
   * not a `flag`: no tool call is parked on it, and the session underneath is
   * genuinely idle, so making it `needs_you` would be a lie the reaper would
   * also believe. See `council.ts`.
   */
  councilPaused?: boolean;
};

/**
 * Where a settlement's folder comes from.
 *
 * A settlement is only ever scoped to a folder that exists, so the Keep is the
 * one that makes it: founding and creating are a single act, and a clone that
 * fails leaves no half-settled tile behind. `new` and `clone` both land inside
 * the realm's base folder — the one the cottage sets.
 */
export type FolderChoice =
  | { mode: "existing"; path: string }
  | { mode: "new"; name: string }
  | { mode: "clone"; url: string };

/** One row of the cottage's budget panel — the server's meter, verbatim. */
export type Meter = {
  kind: string;
  group: string;
  label: string;
  percent: number;
  resetsAt: string | null;
  severity: string;
  isActive: boolean;
};

export type AccountBudget = {
  profileId: string;
  plan: string | null;
  planLimits: boolean;
  meters: Meter[];
  breakdown: { label: string; percent: number }[];
  credits: { usedUsd: number; limitUsd: number | null; percent: number; enabled: boolean } | null;
  checkedAt: number;
  error?: string;
};

export type ModelChoice = { value: string; label: string; description: string };

/** How much a settlement asks before acting. Ordered as Shift+Tab cycles them. */
export const PERMISSION_MODES = [
  { value: "default", label: "Ask every time", hint: "The flag goes up for anything that changes something." },
  { value: "auto", label: "Auto", hint: "A classifier decides, and only asks when it genuinely cannot." },
  { value: "acceptEdits", label: "Accept edits", hint: "File edits go through; commands still ask." },
  { value: "plan", label: "Plan only", hint: "Reads and thinks, executes nothing." },
  { value: "bypassPermissions", label: "Never ask", hint: "Runs anything in its folder without asking. No flag will ever go up." },
] as const;

export type PermissionModeValue = (typeof PERMISSION_MODES)[number]["value"];

/** When a settlement is allowed to interrupt you. */
export const NOTIFY_WHEN = [
  { value: "background", label: "When Threadlands is in the background" },
  { value: "always", label: "Always" },
  { value: "off", label: "Never" },
] as const;

export type NotifyWhen = (typeof NOTIFY_WHEN)[number]["value"];

export type RealmDefaults = {
  /** What the cottage is called on the map. Yours, not "You". */
  cottageName: string;
  /** When a settlement may raise a system notification. */
  notifications: NotifyWhen;
  /** The model a settlement uses unless it says otherwise. Null = the CLI's own default. */
  model: string | null;
  /** How much a settlement asks before acting, unless it overrides this. */
  permissionMode: PermissionModeValue;
  /**
   * Where the folder browser opens when founding a settlement. Null means
   * wherever the system would otherwise start, which is rarely useful.
   */
  baseFolder: string | null;
  /** Minutes of silence before a settlement is reaped. Camps go first. */
  campIdleMinutes: number;
  cityIdleMinutes: number;
  /** Default ceiling per settlement, per account usage session. */
  maxBudgetUsd: number;
};

export type Realm = {
  settlements: Settlement[];
  cottageHex: Hex;
  defaults: RealmDefaults;
  profiles: string[];
};

/** Everything the renderer can ask the Keep to do. */
export type Api = {
  getRealm(): Promise<Realm>;
  found(input: { kind: SettlementKind; art: SettlementArt; name: string; folder: FolderChoice; hex: Hex; profileId: string; colonyOf?: string | null }): Promise<Settlement>;
  raze(id: string): Promise<void>;
  move(id: string, hex: Hex): Promise<void>;
  send(id: string, text: string): Promise<void>;
  /** True or false for a plain flag; a FlagChoice value for one with choices. */
  answerFlag(id: string, answer: boolean | string): Promise<void>;
  interrupt(id: string): Promise<void>;
  openTerminal(id: string): Promise<void>;
  openExternal(url: string): Promise<void>;
  testNotification(): Promise<string>;
  /** The avatar as a data URL, or null if none has been chosen. */
  getAvatar(): Promise<string | null>;
  setAvatar(): Promise<string | null>;
  clearAvatar(): Promise<void>;
  pickFolder(startIn?: string | null): Promise<string | null>;
  budgets(): Promise<AccountBudget[]>;
  models(): Promise<ModelChoice[]>;
  setModel(id: string, model: string | null): Promise<void>;
  setPermissionMode(id: string, mode: PermissionModeValue | null): Promise<void>;
  /** Rebuild an existing settlement in a different house. Nothing but looks. */
  setArt(id: string, art: SettlementArt): Promise<void>;
  /** Null follows the realm default. */
  setBudget(id: string, usd: number | null): Promise<void>;
  toggleMaximize(): Promise<boolean>;
  onWindowState(cb: (big: boolean) => void): void;
  saveDefaults(d: RealmDefaults): Promise<void>;
  /** Push: the Keep replaces a settlement whenever anything about it changes. */
  onSettlement(cb: (s: Settlement) => void): void;
  onRemoved(cb: (id: string) => void): void;
  onBudgets(cb: (b: AccountBudget[]) => void): void;
  onFocusSettlement(cb: (id: string) => void): void;
  getBoard(): Promise<Board>;
  /** Apply a change; resolves with the board, or rejects with a reason to show. */
  boardOp(op: BoardOp): Promise<Board>;
  onBoard(cb: (b: Board) => void): void;
  getRookery(): Promise<Rookery>;
  rookeryOp(op: RookeryOp): Promise<Rookery>;
  /** Pick a markdown file in a settlement's folder and post it as a plan from that settlement. */
  importPlan(settlementId: string): Promise<Rookery | null>;
  onRookery(cb: (r: Rookery) => void): void;
  /** Save a letter as markdown, a PDF, or its plain-language PDF. Resolves with where, or null. */
  saveLetter(letterId: string, format: "md" | "pdf" | "plain", replies: boolean): Promise<string | null>;
  /** Hand a letter to the macOS share sheet: AirDrop, Mail, Messages, Slack. */
  shareLetter(letterId: string, format: "md" | "pdf" | "plain", replies: boolean): Promise<void>;
  /** Write the plain-language version: a one-off Claude call that sees only the letter. */
  makePlain(letterId: string, replies: boolean): Promise<Rookery>;
  /** Talk to the warden. Spawns or resumes it, like a governor. */
  wardenSend(text: string): Promise<void>;
  wardenAnswerFlag(answer: boolean | string): Promise<void>;
  wardenInterrupt(): Promise<void>;
  wardenSetModel(model: string | null): Promise<void>;
  /** Null follows the realm's ceiling. */
  wardenSetBudget(usd: number | null): Promise<void>;
  /** A notification about the warden was clicked: open the board. */
  onFocusBoard(cb: () => void): void;
  /** Every skill a governor could reach, for the Guildhall's list. Reads nothing else. */
  listSkills(): Promise<SkillInfo[]>;
  /** Open one SKILL.md in whatever opens markdown. Refuses any other path. */
  openSkill(path: string): Promise<void>;
  /** Talk to the guild artisan. Spawns or resumes it, like a governor. */
  artisanSend(text: string): Promise<void>;
  artisanAnswerFlag(answer: boolean | string): Promise<void>;
  artisanInterrupt(): Promise<void>;
  artisanSetModel(model: string | null): Promise<void>;
  /** Null follows the realm's ceiling. */
  artisanSetBudget(usd: number | null): Promise<void>;
  onGuild(cb: (g: Guild) => void): void;
  /** Pushed when a turn may have changed what is on disk in the skills folder. */
  onSkills(cb: (s: SkillInfo[]) => void): void;
  /** A notification about the artisan was clicked: open the Guildhall. */
  onFocusGuild(cb: () => void): void;
  getCouncils(): Promise<Councils>;
  /** Post in a council, or decide a proposal. Either starts a paused one again. */
  councilOp(op: CouncilOp): Promise<Councils>;
  onCouncils(cb: (c: Councils) => void): void;
  /** A notification about a paused council was clicked: open that road's thread. */
  onFocusCouncil(cb: (colonyId: string) => void): void;
  /**
   * Replace a colony's session with a fresh fork of its founder's. Only ever
   * from the colony's own panel, and only after you have said yes.
   */
  refoundAsFork(id: string): Promise<Settlement>;
};

// ── the bounty board ──────────────────────────────────────────────────────────

/** One line in a bounty's history: a comment, or something that happened to it. */
export type BountyLogEntry = { at: number; who: "you" | "warden" | "board"; text: string };

export type BountyState = "open" | "assigned" | "done";

export type Bounty = {
  id: string;
  /** The number you see and say: B-12. Never reused. */
  number: number;
  ledgerId: string;
  title: string;
  notes: string;
  state: BountyState;
  /** Who it is for, or null. Recorded only: nothing is sent. Survives a move between ledgers. */
  assignee: string | null;
  /** Read from git in the assignee's folder when the bounty is closed. */
  branch: string | null;
  commit: string | null;
  log: BountyLogEntry[];
  createdAt: number;
  doneAt: number | null;
};

/** A named checklist of bounties. Granted cities can read it; no grants means it is yours alone. */
export type Ledger = {
  id: string;
  name: string;
  grants: string[];
  createdAt: number;
};

/**
 * The warden: the board's own Claude.
 *
 * A session like any other — it is talked to in the board's panel, raises the
 * same flag, and counts the same tokens — but it is not a settlement. It has no
 * tile, no house and no code: its folder is an empty one in the realm, and the
 * only tools it has are the board's own.
 */
export type Warden = Session;

export type Board = {
  ledgers: Ledger[];
  bounties: Bounty[];
  nextNumber: number;
  /**
   * Kept here rather than in realm.json, with the rest of the board. A warden
   * turn can then never cost a settlement its session id — and the warden
   * never has to be filtered out of the map.
   */
  warden: Warden;
};

/**
 * The guild artisan: the Guildhall's own Claude, which makes the skills the
 * governors use.
 *
 * A `Session` like the warden — the same chat, the same flag, the same budget —
 * and like the warden it has no tile and no house. What it does have is a
 * folder with something in it: `~/.claude/skills`, which is where a governor's
 * skills live and the only place the artisan can write. See `artisan.ts`.
 */
export type Artisan = Session;

/** The Guildhall, in guild.json: who the artisan is and what has been said to it. */
export type Guild = { artisan: Artisan };

/**
 * One skill, as the Guildhall's list shows it: read off the frontmatter of a
 * SKILL.md on disk. See `listSkills` in main/skills.ts, which never writes.
 */
export interface SkillInfo {
  /** What you type after the slash, e.g. "rebuild-live-site" or "anthropic-skills:pdf". */
  name: string;
  description: string;
  /** An optional extra "when to use" field some skills carry. */
  whenToUse: string | null;
  /** Can you run it by typing /name? */
  typed: boolean;
  /** Does the governor pick it up by itself when a request matches? */
  auto: boolean;
  argumentHint: string | null;
  source: "yours" | "account" | "project";
  /** For project skills: which settlement(s) it belongs to. */
  settlements: string[];
  path: string;
}

/** How a bounty is referred to, on screen and to a governor. */
export const bountyRef = (b: { number: number }): string => `B-${b.number}`;

/** Everything you can do to the board by hand. The Keep applies these and pushes the board back. */
export type BoardOp =
  | { op: "addLedger"; name: string }
  | { op: "renameLedger"; id: string; name: string }
  | { op: "deleteLedger"; id: string }
  | { op: "setGrants"; id: string; grants: string[] }
  | { op: "addBounty"; ledgerId: string; title: string }
  | { op: "editBounty"; id: string; title?: string; notes?: string }
  | { op: "moveBounty"; id: string; ledgerId: string }
  | { op: "assign"; id: string; settlementId: string | null }
  | { op: "setDone"; id: string; done: boolean }
  | { op: "comment"; id: string; text: string }
  /**
   * A governor says it has fixed one. Written in the log and handed to the
   * warden; it closes nothing and changes no state. The only op a settlement
   * can cause, and the only one that is not something you do by hand.
   */
  | { op: "reportFixed"; id: string; settlementId: string; note: string }
  | { op: "deleteBounty"; id: string };

// ── the rookery ───────────────────────────────────────────────────────────────

/** Who wrote a post: a settlement, you, or someone outside the realm you are quoting. */
export type LetterAuthor =
  | { kind: "settlement"; id: string; name: string }
  | { kind: "you" }
  | { kind: "outside"; name: string };

/**
 * Where a post stands. A settlement's post waits for you; you keep it, bin it,
 * or forward it. Your own posts, and ones you quote from outside, are kept.
 */
export type PostStatus = "waiting" | "kept" | "forwarded" | "binned";

export type LetterPost = {
  id: string;
  at: number;
  author: LetterAuthor;
  body: string;
  status: PostStatus;
  /**
   * The governor wants an answer to this one. A question is still only a post
   * waiting at the rookery — it reaches nobody until you forward it — but the
   * rookery says so plainly, so an answer that is wanted is not missed.
   */
  asksQuestion: boolean;
  /** Set when forwarded: to whom, and the note you added. */
  forwardedTo: string | null;
  forwardedAt: number | null;
  note: string | null;
};

export type LetterKind = "finding" | "plan";

/** A thread at the rookery: the letter is its first post, replies follow. */
export type Letter = {
  id: string;
  /** L-7. Never reused. */
  number: number;
  kind: LetterKind;
  title: string;
  /** For a finding, the settlement it is meant for. A plan is for you. */
  to: string | null;
  posts: LetterPost[];
  createdAt: number;
  /** A rewrite for people who are not technical, once you have asked for one. */
  plain: { body: string; at: number } | null;
};

export type Rookery = { letters: Letter[]; nextNumber: number };

export const letterRef = (l: { number: number }): string => `L-${l.number}`;

/** What you can do at the rookery by hand. */
export type RookeryOp =
  | { op: "post"; letterId: string; author: { kind: "you" } | { kind: "outside"; name: string }; body: string }
  | { op: "forward"; letterId: string; postId: string; to: string; note: string }
  | { op: "setStatus"; letterId: string; postId: string; status: "kept" | "binned" | "waiting" }
  | { op: "rename"; letterId: string; title: string }
  | { op: "deleteLetter"; letterId: string };

// ── the council ───────────────────────────────────────────────────────────────

/**
 * A council: the thread along the road between a colony and its founder.
 *
 * The rookery is the slow way between two settlements — every letter waits for
 * you, and only your forward delivers one. A council is the fast way, and it
 * exists because a colony and its founder have one argument to have over and
 * over: the **mayor** of the colony argues for its mission and the task it was
 * given, and the **governor** of the founder says whether what the mayor wants
 * fits the repo it would land in, breaks something, or is a risk. Making the
 * settler carry every round of that by hand is making him a courier.
 *
 * So the two talk directly, and the settler watches rather than relays. What
 * keeps that safe is not a gate on each post but a **pause**: a council runs
 * for a fixed number of rounds and then stops and waits for him, and either
 * side can stop it sooner. Nothing is built on the strength of a council
 * alone — that takes a proposal, and a proposal takes the settler's word.
 */
export type CouncilSide = "mayor" | "governor" | "settler";

/** A proposal: what the two agreed on, waiting for you before either builds it. */
export type CouncilProposal = {
  summary: string;
  state: "waiting" | "approved" | "declined";
  decidedAt: number | null;
  /** Your word when you decided, shown in the thread and sent to both. */
  note: string | null;
};

export type CouncilPost = {
  id: string;
  at: number;
  from: CouncilSide;
  /** Who wrote it: the colony for a mayor, the founder for a governor, null for you. */
  settlementId: string | null;
  text: string;
  /**
   * This side wants you before the council goes on. It pauses the council: the
   * post is not delivered, and nothing else is, until you say something.
   */
  asksSettler: boolean;
  /** Set when this post is a proposal rather than an argument. */
  proposal: CouncilProposal | null;
  /**
   * The settlements this post has actually been delivered to.
   *
   * A post written while the council is running goes straight to the other
   * side. One that pauses the council is held, and goes when you resume it, so
   * a round limit stops the conversation rather than losing its last word.
   */
  deliveredTo: string[];
};

/** Why a council stopped, and nothing more is being delivered. */
export type CouncilPause = {
  reason: "rounds" | "asked" | "proposal";
  at: number;
  /** The post that caused it. */
  postId: string;
};

export type Council = {
  /** The colony, whose governor is the mayor. One council per colony. */
  colonyId: string;
  /** The settlement that founded it, whose governor reviews. */
  founderId: string;
  posts: CouncilPost[];
  /** Null while it is running. */
  paused: CouncilPause | null;
  createdAt: number;
};

export type Councils = { councils: Council[] };

/**
 * How many posts a council may carry without you.
 *
 * Counted from the last thing you said, both sides together, so "six
 * back-and-forths" is twelve posts. It is the cost ceiling as much as the
 * safety one: every post is a turn at a real session, charged to that
 * settlement's budget like any other.
 */
export const COUNCIL_ROUNDS = 6;
export const COUNCIL_POSTS_PER_ROUND = 2;

/** What you can do in a council by hand. */
export type CouncilOp =
  | { op: "post"; colonyId: string; text: string }
  | { op: "decide"; colonyId: string; postId: string; approve: boolean; note: string };
