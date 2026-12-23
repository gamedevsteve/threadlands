# Threadlands

A Civilization-style map for the Claude Code terminals you already run. Each
session is a settlement on a hex grid; you are the cottage in the middle.

- **Camps** are short work. They go dormant quickly.
- **Cities** are long projects, kept warm far longer.
- **The cottage** is you: realm defaults, and what each account has left.

A settlement is scoped to one folder. When its governor needs permission, a flag
goes up on the tile — click it, read what it wants, allow or decline. You can
open a real terminal at any settlement's folder when you'd rather do it by hand.

## Running it

```bash
npm install
npm run assets     # once: preps the sprites and the ground texture (needs Pillow)
npm start
```

The ground is a lattice of tileable textures, anchored to the world so it pans
and zooms with it. The hex grid is still underneath; it only shows under the
pointer.

### Ground variants

`assets/grass.png` is the base. To add a variant — a meadow, a dry patch, a
clover field — copy it, **change whatever you like in the middle**, and save it
next to the base:

```
assets/grass.png            the base
assets/grass-flowers@2.png  a variant, twice as common as a weight-1 one
assets/grass-long.png       another, weight 1
```

Then `npm run assets`. Each variant is composited onto the base through a
feathered mask, so its border is replaced by the base's border whatever you did
out there. That mask is multiplied by blurred noise, so the patch has a ragged
natural outline instead of tracing the square tile — without it, any variant
whose tone differs much from the base reads as a rectangle. Every tile in the set therefore ends in identical pixels and any two
can sit side by side — including a tile against itself. **You never have to be
careful near the edges.**

Each variant is baked into **patch sprites** — transparent, soft-edged blobs of
that texture in five sizes and two shapes each — rather than into versions of
the ground tile. That is what frees a patch from the tile grid: patches land on
a jittered scatter that has nothing to do with the texture lattice, come in very
different sizes, and overlap, so two or three run together into one ragged area
and flowers mingle with long grass instead of each keeping to its own square.

`PATCH_SPACING` and `PATCH_DENSITY` in the renderer set how close together and
how many; `PATCH_SIZES` in the tool sets the range of sizes. `@n` in the
filename sets how common a variant is relative to the others.

The two example variants are generated on first run purely so there is something
to look at — soft tonal drift, no detail, so they suit whatever the base is.
Replace or delete them, nothing depends on them. They are derived from the base,
so after swapping the base out, delete them and re-run to regenerate.

If the texture reads too coarse or too fine against the sprites, change the
`width` that `prepare_ground()` resizes to: a smaller number means the texture
repeats more often, so its detail looks smaller on the map.

One limit worth knowing: because the border always comes from the base, a
variant covers about three quarters of its cell. That gives sprinkled patches,
and neighbouring cells of the same variant do merge into larger fields, but it
cannot give you a large contiguous region with a hard boundary — a lake, a
forest edge. That needs an edge-matching set (Wang tiles), which is a bigger job
and not built.

`npm run dev` rebuilds on change. `npm run typecheck` is the fast check.

Releases are tags plus a [CHANGELOG](CHANGELOG.md) entry — nothing is published
and there is no CI, so the app is built locally. [RELEASING.md](RELEASING.md)
has the steps, and explains the two things only the packaged build has:
working notifications and the right name in the Dock.

`npm run package` builds a real app with electron-builder — a .dmg and .zip on
macOS, NSIS on Windows, AppImage on Linux. The icon comes from
`assets/appicon.png`: `npm run assets` keys its near-black surround to
transparent (macOS shows a black tile otherwise), writes `build/icon.icns` via
`iconutil`, and leaves a 512px copy for the Dock while developing, where a
packaged icon does not exist yet.

## Proving it works

```bash
npm run selftest
```

Founds a camp in a scratch folder, sends a prompt that must use a tool, waits
for the flag, answers it, and checks the file landed — through the real IPC,
against a real session. It writes screenshots next to the prefix you give it and
exits non-zero if any check fails. **It spends real tokens** (about $0.20).

```
  ✓ camp founded and on the map
  ✓ settlement went to work
  ✓ flag went up for permission
  ✓ turn finished
  ✓ session id captured for resume
  ✓ tokens counted
```

```bash
npm run warden
```

Puts the real warden (below) in front of a real session in a scratch realm, and
checks the four things only a live session can show: that it has the board's
tools and nothing else, that they reach the board, that posting needs no
permission, and that assigning raises a flag the answer decides. **It spends
real tokens** (about $0.06).

```bash
npm run artisan
```

Puts the real guild artisan in front of a real session against a **scratch**
skills folder — never `~/.claude/skills` — and checks the whole of what keeps
it honest: that it writes a skill in its folder without asking, that a file
tool cannot reach outside it, that the shell cannot either, that the synced
folder is out of bounds, that overwriting a skill that already exists raises
one flag and the answer decides it, and that what it made shows up in
`listSkills`. `--no` declines that flag instead of allowing it; both paths
pass. **It spends real tokens** (about $0.25).

```bash
npm run governor
```

Puts a real settlement and the real warden either side of the board, and checks
what only live sessions can show: that a governor has the board's read tools and
`report_fixed` and nothing else of the board, that it reads the ledgers granted
to it and is refused the rest by name, that a report lands in the bounty's log
and wakes the warden, and that the close flag's three answers each do what they
say. **It spends real tokens** (about $0.30).

```bash
npm run colony
```

Founds a colony beside a real settlement and tries to break out of it, which is
the only way to know the wall holds: it reads the founder's folder, then tries
to Edit it, Write to it and `echo >` into it, first with the settler allowing
every flag and then in **Never ask**, and checks the founder's folder on disk
rather than believing what the governor says about it. It also runs a plain
`npm install` and `npm run build` in the colony, because a wall that breaks the
tools is in the wrong place. **It spends real tokens** (about $0.27) and
reaches the network.

```bash
npm run fork
```

Proves what a colony is made of. A founder is told something written down
nowhere; its conversation is shown to be filed under its own folder and
nowhere near the colony's; the colony is then forked from it and asked to
recall the thing. It also checks that the fork is a fork — its own session id,
the founder's conversation untouched and none the wiser — that the spend it
inherited is not charged to it, and that the wall is still up. **It spends real
tokens** (about $0.10).

```bash
npm run council
```

Puts a colony's mayor and its founder's governor either side of a road and
lets them argue. It counts the round limit with no sessions at all first, then
checks the things only live sessions can show: that a council is opened by the
colony and never from the other end, that a post is delivered into the other
side's session marked as the council's and not the settler's, that the pair
stop by themselves and raise the flag, that neither can talk round a pause,
that the settler's post reaches both and carries the held word with it, and
that a proposal waits for him and both sides are told which way he went. **It
spends real tokens** (about $0.30) — every post in a council is a turn.

`npm run usage` prints what the signed-in account has left, without spending
anything.

## Shape of it

```
src/main/        the Keep — owns every session; the renderer never sees the SDK
  supervisor.ts  one Governor per settlement, and the three lifecycle traps
  board.ts       the bounty board, in board.json beside the realm
  warden.ts      the board's own Claude, and the board tools it works through
  boardtools.ts  the board as a governor sees it: read it, report one fixed
  guild.ts       the Guildhall, in guild.json beside the realm
  artisan.ts     the Guildhall's own Claude, and the wall around its folder
  skills.ts      every skill a governor could reach, read off disk
  council.ts     a colony and its founder arguing, and where it has to stop
  counciltools.ts the three council tools, and which side of a road gets which
  colonytools.ts founding a colony, and the wall that is built around one
  rookery.ts     letters, and the threads they turn into
  rookerytools.ts the rookery as a governor sees it
  realm.ts       the realm file in userData
  usage.ts       the free budget probe behind the cottage panel
  selftest.ts    the end-to-end check
src/preload/     the only bridge
src/renderer/    the Map — canvas hex grid and the panels
src/shared/      the IPC contract both sides agree on
tools/           asset preparation
spike/           the Phase 0 spikes, kept because they still run
```

### Name plates

Settlement names are drawn on `assets/banner.png` in Kaushan Script, which is
shipped in `src/assets/fonts/` rather than fetched, so the map never waits on a
network. The plate art is black linework on a white body: the renderer
multiplies a colour through it at draw time, so white becomes the tint and the
linework stays black. Tints carry state — parchment normally, amber when a
settlement wants you, washed out when dormant.

Plates are sized in screen pixels, not world units, so they never swell as you
zoom in. `BANNER_WIDTH`, `BANNER_REF_ZOOM` and `BANNER_ALL_BELOW` in the
renderer set how big, what zoom that size is for, and the zoom below which only
the selected, hovered and flagged names are drawn — without that last one they
stack up and bury the settlements when you zoom out.

### You

The cottage takes your **name** and an **avatar**, who stands outside its door.
The avatar is copied into your realm folder — beside `realm.json`, not into the
app's assets — so it is yours rather than something shipped with Threadlands,
and anyone else running this picks their own.

### Settings

The cottage holds the realm's defaults: the **model** every settlement uses
unless it says otherwise, idle timeouts, the per-settlement budget ceiling, and
the **base folder** that the folder browser opens at when you found
a settlement — so founding starts where your work lives rather than at the root
of the disk. The founding form pre-fills it too, so a settlement on the base
folder itself is one click.

A settlement's own panel has a model dropdown that overrides the realm default,
and it takes effect **mid-conversation** — `setModel` works in streaming input
mode, so the session is not restarted and nothing is forgotten. A settlement set
to "Realm default" follows the cottage, including while it is running.

### The panel

The panel is a stack of layers. Clicking into something slides a sheet in over
what was there, and the header becomes a breadcrumb back through them. Escape
or `⌘[` goes back one; at the top, Escape closes the panel (unless you are
typing). A new layer is an id in `LAYER_LABELS` and an element with
`class="layer"` and a matching `data-layer`.

The side panel is `assets/parchment.webp`. Everything inside it reads its
colours from CSS custom properties, so the whole panel is reskinned by
redefining those tokens on `aside` rather than by touching each rule — swap the
texture and adjust that one block. The top bar and the map are unchanged.

Panel text is Libre Baskerville, shipped locally like the plate font. Google
Fonts has no plain "Baskerville" — that one is Monotype's, though macOS does
carry it, so `font-family: Baskerville` would work on a Mac with no download at
all. `Baskervville` is the other Google option, a more delicate revival.

A white veil sits over the texture so it reads as a tint rather than something
to look through — `--veil` on `aside`, currently `.46`. Higher knocks it back
further; `0` is the raw texture.

### The window

The top bar is the window's title bar: drag it to move the window, double-click
it to zoom (macOS does that for any drag region), or use **Fill screen** at its
right, which toggles and relabels itself and stays correct when the window is
zoomed from the green light or a menu instead.

The divider between map and panel drags: grab it for a wider chat when a
governor is being talkative, double-click to reset. The width is remembered, and
re-clamped if the window gets too narrow to honour it.

Settlements can be dragged to another hex: pick one up and the map stays still
while it follows the pointer, with the target outlined white if it can land and
red if it cannot — the cottage's tile and occupied tiles are refused. Dragging
from open ground pans the map as before; which gesture you get is decided at
mousedown by what is under the pointer.

The work between two bubbles — what it read, wrote and ran — collapses to one
line once the turn is over, with a count of what happened and an **expand** to
open it. The run still in progress stays open, so you can watch it work.

A governor's replies render as markdown. Raw HTML in a reply is shown as text
rather than rendered (marked's `html` renderer is overridden to escape it), so a
model's output cannot inject tags into the panel. The text is *not* escaped
before parsing: marked escapes code itself, so doing it first double-escaped
anything in backticks (`~> 6.0` showed as `~&gt; 6.0`). Links open in the
system browser rather than navigating the app away.

### The bounty board, and the warden

The board stands west of the cottage. Ledgers are checklists you make by hand;
a bounty is one item on one of them, with an id — `B-12` — that is never
reused, so you can name it to a governor. Assigning records who a bounty is
for and nothing more: nothing is sent, and nothing starts work. It is all in
`board.json`, beside `realm.json` rather than in it, so a change to the board
can never cost a settlement its session id.

**The warden** is the board's own Claude, and you talk to it in the board's
panel the way you talk to a governor. Its world is the board: no shell, no
files, no code. Its folder is an empty one in your realm, and its only tools
are the board's own — the ledgers, the bounties, the settlements it can name,
and `check_work`, which asks git in a settlement's folder for its branch, its
last commit, anything uncommitted and anything unpushed. That is the whole of
what it can see of anyone's work.

Brain-dump at it and it proposes bounties for you to agree to before it posts
any. It may post, edit, move and comment on its own. **Assigning and closing
ask you first** — a flag, raised on the board rather than on a tile, since the
warden has no tile of its own. The mechanism is the one governors use: those
two tools are kept out of `allowedTools` so they fall through to `canUseTool`.
Nothing the warden does ever messages a settlement.

### What a governor has of the board

Every settlement gets the board's tools too — a smaller set, read-only but for
one thing. It can list the ledgers **granted** to it, read the bounties in
them, and read one in full by the id you say out loud, `B-12`. A bounty
assigned to a settlement is readable by it even when its ledger is not:
assigning is its own grant, and survives a move to a ledger nobody granted.
Anything else is refused by name — "B-2 is not yours to read" — so a governor
knows to ask you rather than wonder whether it mistyped. It never learns what
is in the ledgers that are yours alone, or which other settlement a bounty
belongs to.

No governor can post, edit, move, assign or close a bounty. It can say two
things, and both go to the warden, not to the board: **`report_fixed`**, and
**`propose_bounty`**. Tell a governor "send the warden a bounty for this" and the
warden files it in a ledger and posts it, with a comment saying who proposed it.
If the governor was asked to take it on itself, the warden asks to assign it,
which raises a flag on the board for you.

### Closing a bounty

A report wakes the warden with it. The board has already written the report in
the bounty's log, so it is on the record whether or not the warden gets to it.
Then the warden does three things: `check_work` on that settlement, a comment
on the bounty saying what was claimed against what git shows, and the **close
flag**, which carries what it found — committed or not, pushed or not, which
branch.

That flag has three answers rather than two:

| Answer | What happens |
|---|---|
| **Close it** | Done. The branch and commit are read from git and kept on the bounty. |
| **Send it back** | The warden writes what is still missing on the bounty. Nothing is sent: you tell its governor. |
| **Leave it open** | Nothing happens. The bounty stays as it is. |

Two of those decline the warden's call; only the wording it gets back differs,
and that is enough for it to know what to do next. A flag can carry its own
`choices` now — see `FlagChoice` — and this is the only one that does.

Nothing in any of this messages a settlement or starts work. A governor is told
its report was filed and that you will come back to it, and no more.

### The Guildhall, and the guild artisan

The Guildhall is where the realm's kit is kept, and its first room is
**skills**: every skill a governor could reach, read off disk and grouped by
where it lives — yours in `~/.claude/skills`, the ones synced from your Claude
account, and a project's own `.claude/skills`, which only that settlement's
governor sees. Claude Code's built-ins are not on disk, so they are not listed.

What the room is really showing is the **trigger**. A governor decides whether
to use a skill by reading its description and nothing else, so each card reads
the frontmatter back — can you type it, will it be picked up by itself — and
highlights the "use this when" sentences. A skill with no description is said
to have none: there is nothing for a request to match, so it will only ever run
if typed.

**The guild artisan** is the Guildhall's own Claude, and you talk to it in the
panel the way you talk to the warden at the board. It makes skills: drafting
with `anthropic-skills:skill-creator`, and writing descriptions that say
exactly when a skill should fire, because the description is the only trigger
there is. The list refreshes at the end of every turn of its, and a governor
picks a new skill up at its next session.

#### The wall around the artisan

Its folder is `~/.claude/skills`, and that is the only place it can write. The
wall takes **three** layers, for the reason the colony's takes two — the tools
split, and each layer covers what the others cannot:

| | covers | how |
|---|---|---|
| The sandbox | `Bash`, and everything it starts | its working directory *is* the skills folder, so the sandbox's own default is the wall |
| A **gate** | `Edit`, `Write`, `NotebookEdit` | consulted in `canUseTool` before any flag is raised, so it can refuse outright |
| Permission rules | a subagent that never comes back through this process | `synced` denied by name |

The gate is the new idea, and it exists because a permission rule cannot do
this job. A rule that **allows** is read *before* `canUseTool` and shadows it —
that is what `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED` warns about — so a wall built
only out of rules can never do more than ask about the writes it did not name,
and the write that matters is always the one nobody thought to name. A gate is
asked first and may say no. See `GovernorExtras.gate` in `supervisor.ts` and
`skillsWall` in `artisan.ts`.

Two things it refuses that are not about the folder:

**The synced folder.** `~/.claude/skills/synced` is your account's copy of its
own skills, rewritten at every sync. A skill written there is silently thrown
away, so it is not a place to write.

**A skill that already exists.** Overwriting one is refused until you have said
so. The artisan asks with `replace_skill`, which raises a flag; only then may
it write there. Anything it made itself in the same conversation it may keep
working on without asking again, and leave given is forgotten when the session
is reaped — leave once is not leave forever.

It can read anywhere. The brief is about what it writes.

### Colonies, and the wall around one

A settlement can found a **colony**: a new settlement, in a new folder, with a
git repository of its own. It exists because work that belongs in a package of
its own kept being done inside the folder that wanted it — the consumer's repo
quietly growing a second project inside itself.

A colony is the only settlement that is given something, and the only one that
is denied something.

**It can read its founder's folder.** That is the point: a package written for
one consumer has to be able to look at the consumer.

**It can never write there.** Not with Edit, not with Write, not from the
shell. When it has a change that belongs in the founder's repo, it sends it
back as a letter at the rookery and you decide.

The wall is written into the **colony's** session, because a folder cannot
defend itself: permissions are per-session and never ambient, so a deny rule
sitting in the founder's `.claude` is ignored by everyone reaching in.
Threadlands writes every session's config, which is what makes this possible at
all. It takes both layers, because the tools split — permission rules cover
Edit and Write, the sandbox covers Bash and the processes it starts, and either
on its own leaves a door open. See `wallAgainst` in `colonytools.ts`, and
"Walls" in `BUILD_PLAN.md`.

One thing about the sandbox is worth knowing, because the obvious setting is
wrong. A sandbox allows writes in the working directory, temp and added
directories and nowhere else — far more than this wall means. Left at that,
`npm install` cannot write its cache in `~/.npm` and `git push` cannot add a
host to `~/.ssh/known_hosts`, and a colony spends its first turn working around
what looks like a broken machine. So the home folder is given back with
`allowWrite` and the founder taken out of it again with `denyWrite`: the only
thing a colony cannot do that any other settlement can is write to the one
folder this is all about. `npm run colony` proves deny wins over allow there.

Founding one is the single thing in the realm that **always** asks. The flag is
raised by hand rather than left to the permission system, because **Never ask**
skips that entirely — and that mode is a decision about one settlement's
folder, not permission to go and settle somewhere else. Declining makes no
folder and founds nothing.

A colony is also a line in the founding form, **Colony of**, for one you start
yourself. Razing a founder leaves its colonies standing: the road goes, and so
does the wall, at the colony's next spawn.

### A colony remembers being its founder

A colony starts as a **fork** of the conversation its founder was having when
it founded one. Not a copy of the folder — a copy of the thread: the colony's
first session is the founder's session up to that moment, continued under an
id of its own, and the brief arrives on top of it.

That is the difference between a package that has read the consumer and one
that was there when the consumer decided what it needed. A brief is a summary
written by someone who was in the room, for a settlement that was not, and
summaries lose exactly the part worth keeping — what was tried, what the
settler said about it, why the obvious answer is wrong. Forked, none of that
has to be written down.

The founder's own conversation is untouched by it, and so is its session id.
The fork's meter starts at the founder's total, because the SDK's running cost
comes across with the conversation, so only the colony's own turns are charged
to it — the number under **Spent, this conversation** is the whole thread's,
which is honest, since the whole thread is what it is.

The first thing the fork reads is a line telling it that it is not the founder
any more. Without that it would carry on as the founder, in a folder it cannot
write to.

A colony founded before any of this keeps its own conversation; nothing is
migrated. Its details panel has **Re-found as a fork**, which throws its
session away and starts a fresh fork of the founder's — the folder, the
repository, the wall, the road and the council all stay as they are. It asks
first, every time, and it is never done automatically.

`npm run fork` is the proof. It also settled the thing everyone assumes about
this: conversations are filed per folder under `~/.claude/projects`, but a
resume is found by **session id wherever it sits**, so forking into another
folder needs no copying and Threadlands ships no code for it.

### Mayors and councils

A colony's governor is its **mayor**, and it has an argument to have with the
settlement that founded it — the same argument, over and over. The mayor
argues for what this colony is for and the task you gave it. The founder's
governor reviews: whether what the mayor wants fits its repo's patterns,
breaks anything, or is a security risk. Relaying that round by round makes you
a courier for a conversation you could simply read.

So they talk directly. A **council** is the thread along the road between
them, one per colony, kept in `councils.json` beside the board and the
rookery. **Click the road** and it opens in the panel, live. It is the only
place in the realm where one settlement's words land in another's session
without you putting them there.

| Tool | Who has it | What it does |
|---|---|---|
| `council_say` | the mayor | Opens a council, or adds to one. |
| `council_reply` | the founder's governor | Answers one. It cannot open one. |
| `council_propose` | either | What they have agreed to build. |

A council is opened by the colony or by you, never from the founder's end: a
governor that tries is told so by name and sent to the rookery instead.

**It pauses, and the pause is the whole safety mechanism.** After six
exchanges without you, or the moment either side sets `asks_settler`, or the
moment a proposal is posted, the council stops. Nothing more is delivered —
the post that stopped it is held rather than sent — and the tools refuse until
you say something. Your post, or your decision on a proposal, starts it again,
and what was held goes with it, so a limit ends a conversation rather than
losing its last word. What you post goes to both sides at once.

A pause raises a flag **on the road and on the mayor's city**, and sends the
same notification a settlement does, because the road may be nowhere near
where you are looking. It is not a permission flag: nothing is parked on it
and both sessions are genuinely idle, so the reaper still takes them.

**Nothing agreed in a council is a decision.** `council_propose` is how the
two say they have stopped arguing; it waits for you, and neither side builds
any of it until you approve. Either answer is delivered to both.

Council turns are charged to each settlement's budget like any other, which is
the other reason for the round limit: six exchanges is twelve turns.

### Notifications

A settlement — and the warden — raises a system notification when it **needs
your guidance** (a flag went up) and when it **has gone idle** (it finished
what it was doing). Clicking one focuses Threadlands and pans the map to that
settlement, or opens the board if it was the warden. The cottage sets when they
fire: in the background only (the default), always, or never.

They fire on the *transition*, not the state — a settlement emits many times
while it works and only one of those is the moment it changed.

### Asking before acting

Each settlement has a permission mode, overriding a realm default set in the
cottage. `Shift`+`Tab` cycles the selected settlement through them, or use the
dropdown in its panel:

| Mode | What it does |
|---|---|
| Ask every time | The flag goes up for anything that changes something. |
| Auto | A classifier decides, and only asks when it genuinely cannot. |
| Accept edits | File edits go through; commands still ask. |
| Plan only | Reads and thinks, executes nothing. |
| Never ask | Runs anything in its folder without asking. No flag will ever go up. |

A live session changes mode in place. `Never ask` needs a flag that can only be
given when the session starts, so if a running governor refuses the switch it is
reaped and respawns on the next message with its transcript intact.

`Enter` sends a prompt, `Shift`+`Enter` starts a new line. `⌘`+`Enter` still
sends too.

A rail of map tools sits against the inside edge of the panel and follows it as
you drag the splitter. **Home** glides the map back to the cottage.

### Moving around

Two fingers pan, pinch or ⌘+scroll zooms, and a mouse can still drag. `+` and
`-` zoom, `0` recentres. With ⌘ held, the same three keys size the conversation text
instead — `⌘=` bigger, `⌘-` smaller, `⌘0` back to normal — and it is remembered.

Razing a city makes you type `delete` first; a camp takes one confirming click.
It is the only irreversible thing on the map.

`BUILD_PLAN.md` is the long version: the domain model, territory and walls,
messengers, and what is deliberately not in version one.

## Things that will bite you

Four are load-bearing and all cost real time to find:

1. **Never `for await … break` over a `Query`.** Leaving the loop early calls
   `.return()` and kills the session. Hold one iterator and call `.next()`.
2. **`canUseTool` must never throw.** An exception takes down the whole session,
   not just the tool call. It degrades to a deny.
3. **Never `await` iterator teardown** on a session whose input stream is parked
   on a promise that never settles. It hangs forever.
4. **A permission rule that allows shadows `canUseTool`.** It is read first, and
   the callback is never consulted — which is exactly what
   `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED` is telling you. So a rule can widen what
   happens silently but can never narrow it, and a wall made of `allow` rules
   only ever *asks* about the paths it did not name. Anything that has to refuse
   goes in a gate instead. See the artisan.

And one about accounts: setting `CLAUDE_CONFIG_DIR` *at all* — even to the real
`~/.claude` — changes which Keychain entry Claude Code looks for, so the session
comes up "Not logged in". The default profile must leave it unset.

## Not yet

Libraries, trade routes you declare by hand, many workers per settlement, and
per-settlement accounts beyond the default profile. The map, the Keep, the flag,
the reaper, the cottage, the bounty board — the warden, a governor's reading of
it, and closing — the rookery, and colonies with the wall around them are all
done, and so are forking a colony out of its founder, the council between the
two, and the Guildhall with its artisan. There are two kinds of wall now — a
colony kept out of its founder's folder, and the artisan kept inside its own —
but there is still no way to grant one settlement a folder without founding it.

Councils are the one place two settlements talk directly, and only for that one
pair: a colony and its founder. There is no council between any other two
settlements, no way to open one from the founder's end, and no way for a
council to run past six exchanges without you.

The Guildhall is built, with its skills room and the artisan, but it holds only
skills: there is no room there yet for anything else the realm runs on. See
`BUILD_PLAN.md` phases 5 and 6.
