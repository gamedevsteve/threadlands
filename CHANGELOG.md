# Changelog

Notable changes, newest first. Dates are the day the tag was cut.

This project is not published anywhere — there are no downloads and no CI.
A release is a **tag plus an entry here**, and anyone who wants the app builds
it themselves with `npm run package`. See [RELEASING.md](RELEASING.md).

The format follows [Keep a Changelog](https://keepachangelog.com/en/1.1.0/),
and versions follow [semver](https://semver.org/) — loosely, while below 1.0.

## [Unreleased]

### Added

- **The Guildhall, and its skills room.** A fourth building on the realm's own
  ground. Its first room lists every skill a governor could reach, grouped by
  where it lives: yours in `~/.claude/skills`, the ones synced from your Claude
  account, and a project's own `.claude/skills`, which only that settlement's
  governor sees. What it is really showing is the **trigger** — a governor
  decides whether to use a skill by reading its description and nothing else —
  so each card reads the frontmatter back as two chips and highlights the "use
  this when" sentences in the description. A skill with no description is said
  to have none: nothing to match, typed only. `src/main/skills.ts` reads and
  never writes, so nothing there can stop a settlement from starting.
- **The guild artisan.** The Guildhall's own Claude, talked to in its panel the
  way the warden is talked to at the board. It makes skills: drafting with
  `anthropic-skills:skill-creator`, and writing descriptions that say exactly
  when a skill should fire, since the description is the only trigger there is.
  The list refreshes at the end of every turn of its, and a governor picks a new
  skill up at its next session. It lives in `guild.json` beside the board, so a
  turn of the artisan's can never cost a settlement its session id.
- **A wall around the artisan, in three layers.** Its folder is
  `~/.claude/skills` and that is the only place it can write. The sandbox covers
  `Bash` and everything it starts — its working directory *is* the skills
  folder, so the sandbox's own default is the wall. Permission rules deny the
  `synced` folder by name, which is your account's own copy and is rewritten at
  every sync. And a **gate** covers `Edit`, `Write` and `NotebookEdit`, which
  the sandbox never sees.
- **`GovernorExtras.gate`**, which is why the wall can refuse rather than only
  ask. A permission rule that *allows* is read **before** `canUseTool` and
  shadows it — the thing `CLAUDE_SDK_CAN_USE_TOOL_SHADOWED` warns about — so a
  wall built out of rules alone can never do more than raise a flag about the
  writes it did not name, and the write that matters is the one nobody thought
  to name. A gate is consulted first, inside `canUseTool`, and may deny with a
  message the session reads. Nothing else in the realm passes one, so no
  existing session changes behaviour.
- **Overwriting a skill asks first.** A skill that already exists cannot be
  written over until you have said so: the artisan calls `replace_skill`, which
  raises a flag, and only then may it write there. Anything it made itself in
  the same conversation it keeps working on freely, and leave given is forgotten
  when the session is reaped — leave once is not leave forever.
- **`npm run artisan`**, the proof: the real artisan against a **scratch**
  skills folder, never your own. Fifteen checks — it writes a skill without
  asking, a file tool cannot reach outside the folder, the shell cannot either,
  `synced` is out of bounds, overwriting raises exactly one flag and the answer
  decides it, and what it made shows up in `listSkills`. `--no` declines that
  flag instead; both paths pass.

### Changed

- **The jump-to-newest button** moved out of the message box and into the panel,
  and now floats above the box when there is one. The Guildhall's skills room
  has no box, and the old rule put the button off the top of a panel without
  one. With it, `conversation()` replaces `chatScroller`: it names which
  conversation the panel is showing, so each one opens at its newest message and
  keeps its place on every render after that.
- **Compact** now works wherever the panel is open. It was wired only to a
  settlement, so the button sat there and did nothing at the board; it reaches
  the warden and the artisan too.

- **A colony is forked out of its founder.** `found_colony` now starts the
  colony's session as a fork of the conversation the founder was having when it
  called the tool — the same thread, continued under an id of its own, with the
  brief on top of it. A brief is a summary written by someone who was in the
  room for a settlement that was not; forked, none of what makes the work make
  sense has to be written down. The founder's own conversation is untouched.
  The fork's meter starts at the founder's total, since the SDK's running cost
  comes across with the thread, so only the colony's own turns are charged to
  it. The first thing the fork reads is a line telling it that it is not the
  founder any more, in a folder it cannot write to. `npm run fork` proves all
  of it, and settled the question everyone asks: conversations are filed per
  folder under `~/.claude/projects`, but a resume is found by **session id
  wherever it sits**, so forking across folders needs no copying and no code.
- **Mayors and councils.** A colony's governor is its mayor, and it argues for
  what the colony is for and the task you gave it; the founder's governor says
  whether that fits its repo, breaks anything, or is a risk. They now have that
  argument **directly**, in a council — the thread along the road between them,
  one per colony, in `councils.json` beside the board and the rookery. Click
  the road and it opens in the panel, live. It is the only place in the realm
  where one settlement's words reach another's session without you carrying
  them. `council_say` for the mayor, `council_reply` for the founder's governor,
  `council_propose` for either. A council is opened by the colony or by you,
  never from the founder's end.
- **A council pauses, and that is what makes it safe.** Six exchanges without
  you, or either side setting `asks_settler`, or a proposal, and it stops:
  nothing more is delivered, the post that stopped it is held rather than sent,
  and the tools refuse until you say something. Your post — which goes to both
  sides at once — or your decision on a proposal starts it again, and what was
  held goes with it, so a limit ends a conversation rather than losing its last
  word. Nothing agreed in a council is ever built: that takes a proposal, and a
  proposal takes your approval. Council turns are charged to each settlement's
  budget like any other, which is the other reason for the limit.
- **A flag on the road.** A paused council raises the flag on the road itself
  and on the mayor's city, and sends the same notification a settlement does,
  so a road off the edge of the screen can still ask for you. It is not a
  permission flag — nothing is parked on it and both sessions stay idle, so the
  reaper still takes them.
- **Re-found as a fork**, in a colony's details. Replaces its session with a
  fresh fork of its founder's, for the colonies founded before forking existed
  and for one whose founder has since learnt something. The folder, the
  repository, the wall, the road and the council all stay as they are. It asks
  first, every time, and never happens by itself. Existing colonies are not
  migrated: they keep their own conversation until you do this.
- **A settlement can found a colony.** `found_colony` gives a governor a new
  settlement in a new folder with a git repository of its own — for work that
  is really a separate project, a package or a library, rather than more of
  this one. It is the one thing in the realm that **always** asks: the flag is
  raised by hand rather than through the permission system, because *Never ask*
  skips that entirely, and that mode is a decision about one settlement's
  folder and not permission to go and settle somewhere else. Declining makes no
  folder and founds nothing. The colony lands on free ground beside its
  founder, in its founder's house, and starts work on the brief it was given.
  **Colony of** in the founding form does the same by hand.
- **The wall.** A colony can read its founder's folder and can never write
  there — not with Edit, not with Write, not from the shell — so work that
  belongs in the founder's repo has to go back through the rookery rather than
  being quietly done in place. It takes both layers, because the tools split:
  permission rules for Edit and Write, the sandbox for Bash and everything it
  starts. The sandbox is also opened back up to the home folder and the founder
  taken out of it again, so a colony's `npm install` and `git push` behave like
  any other settlement's. `npm run colony` founds one against a live session
  and tries all three ways out, in *Ask every time* and in *Never ask*,
  checking the founder's folder on disk rather than believing what the governor
  says about it.
- **A dirt road** between a settlement and the colony it founded, painted from
  one rotated half-road mask and filled with the ground's own dirt texture.
- **With me / Background**, beside Compact: whether you are waiting on this
  governor. The line travels with every message, so it needs nothing set up in
  the project, and the bubble shows it as a tag rather than text.
- **Governors can write to the rookery.** Four tools, next to the board's, and
  the whole of what one settlement can say to another: `send_finding` with the
  evidence for something wrong in another settlement's code, `send_plan` written
  out or read from a markdown file inside the settlement's own folder,
  `reply_to_letter` to answer a letter forwarded to it, and `read_letter`.
  Every one of them only *waits* at the rookery: nothing wakes a settlement, and
  nothing is delivered but by your forward, exactly as before. A governor reads
  only the posts it wrote and the posts you forwarded to it — a half-inspected
  thread stays half-inspected — and a plan's path cannot lead out of its own
  folder. Any of the three that post can set `asks_question`, which marks the
  letter **asks you** in the list, on the post, and with a `?` on the rookery's
  plate; the governor then stops and waits for you in its own chat.
- **The rookery opens.** Click it, its rail button, or its row under the realm
  for `The rookery › L-7`. Letters are threads: a plan or a finding, then its
  replies. Anything a settlement sends waits there, marked *waiting for you*,
  until you keep it, bin it, or forward it to a settlement with a note. Forwarding
  sends the thread up to that post, and that governor starts on it. You can
  post in any thread yourself, or for someone outside the realm, pasting what
  your lead dev said under his name, so a review's whole back-and-forth stays in
  one place. Add a plan from any markdown file in a settlement's folder. Kept in
  `rookery.json`, beside the board. Any letter, or its whole thread, goes out as **markdown**,
  a typeset **PDF**, or a **plain-language PDF** for people who are not
  technical, written by a one-off Claude call that sees only the letter, which
  you read before it goes anywhere. **Share…** opens the Mac's share sheet:
  AirDrop, Mail, Messages, Slack. The art arrived with a transparency
  checkerboard painted in, which `key_checkerboard` in the asset tool clears.
- **The panel lists your settlements** when nothing is open, in place of the
  how-to text: the ones that need you first, then the ones at work, then the
  rest by when they were last active, each with a dot for its state. Click one
  and the map glides in on it and its conversation opens.
  Under them, **the realm**: the cottage and the bounty board (with its open
  count, and when the warden needs you), each opening on a click, and planned
  buildings greyed out — the Guildhall, for now.
- **A governor can read the board.** Every settlement is spawned with the
  board's own tools: the ledgers granted to it, the bounties in them, and one
  bounty in full by the id you say out loud — `B-12`. Anything assigned to a
  settlement is readable by it even when its ledger is not, because assigning
  is its own grant. Anything else is refused by name, so a governor knows to
  ask rather than to guess. That is all it may do: no governor can post, edit,
  move, assign or close a bounty, and none of this reaches another settlement.
- **A governor can report a bounty fixed**, and that goes to the warden rather
  than to the board. The board writes the report in the bounty's log, the
  warden wakes with it, checks the folder in git, says what it found against
  what was claimed, and raises **the close flag**, which has three answers
  rather than two: *close it*, which records the branch and commit from git;
  *send it back*, where the warden writes what is still missing on the bounty
  and you tell its governor yourself; or *leave it open*, where nothing
  happens. Nothing ever messages a settlement or starts work.
  `npm run governor` proves the lot against real sessions, for about thirty
  cents.
- **The warden stands at his board**, at its right-hand side, the way you stand
  by the cottage: fixed to it, with a shadow, at every zoom. Your avatar and he
  share the same drawing code now.
- **The panel has layers.** A settlement's details now slide in as a layer
  over its conversation, and the panel's header is a breadcrumb,
  `Threadlands › Details`, with each earlier crumb a way back. Escape or `⌘[`
  goes back one layer; with none left, Escape closes the panel. Clicking
  something on the map starts afresh. The bounty board will build on this.
- **A budget ceiling per settlement**, in its details sheet, over the realm
  default. It caps what the settlement spends within your account's current
  usage session (the cottage's Session meter), and starts again when that
  session resets. Changing a ceiling takes effect without a restart: an idle
  governor is retired and the next message brings it back with the new amount
  and its memory intact. A settlement that is out of budget says so instead of
  failing mid-task.
- **The warden keeps the board.** The board's own Claude, talked to in the
  bounty board's panel the way you talk to a governor: a message box, a budget,
  an interrupt, and a flag when it needs you — raised on the board itself,
  since the warden has no tile. Its world is the board and nothing else. It has
  no shell, no files and no code; its folder is an empty one in your realm, and
  its only tools are the board's: read the ledgers and bounties, post, edit,
  move and comment, look over the settlements, and **check a settlement's work**
  through git — branch, last commit, anything uncommitted, anything unpushed.
  Brain-dump a pile of issues at it and it proposes bounties for you to agree
  to before it posts any. **Assigning and closing ask first**, as a flag you
  answer; everything else on the board it may simply do. It never
  messages a settlement and nothing it does starts work. The warden and its
  transcript live in `board.json` with the rest of the board, so a warden turn
  can never cost a settlement its session. `npm run warden` proves the lot
  against a real session, for about ten cents.
- **The bounty board opens.** Click it on the map, or its rail button, for
  `Bounty board › Ledger › Bounty`. Ledgers are checklists you make by hand;
  the board starts with one called *Mine*. Post a bounty with Enter, tick it
  off, and open it for its notes, its assignment, which ledger it lives in, and
  a log of comments and everything that happened to it. Every bounty has an
  id, `B-12`, to tell a governor about it yourself; **Copy** puts its id, title
  and notes on the clipboard. Assigning only records who it is for: nothing is
  sent and nothing starts. Marking it done records the branch and commit in the
  assigned settlement's folder. A bounty can move between ledgers and
  keeps its assignment. Ledgers can be marked as readable by cities, which is
  what a governor's board tools go by. Kept in `board.json`, beside the realm.
- `⌘=` / `⌘-` / `⌘0` size the conversation text.
- The hex under the pointer shows in the top bar: its coordinate and what stands on it.
- Your own messages render markdown, Slack style: `*bold*`, `_italic_`.

### Fixed

- Code in backticks showed escaped entities (`~&gt; 6.0`), and `>` quotes never
  rendered.
- The message box could be pushed off the bottom of the window on very tall
  and very short screens.
- Notifications are titled with the settlement's name.

- **A flag pole beside every settlement, and a flag it raises.** A bare pole
  stands behind each one; when it needs you the pole is drawn waving instead —
  eight frames off a 4×2 sheet, at about 11fps. Every frame carries its own
  pole and base, and `tools/prep_assets.py` fits the bare pole onto the frames'
  square at the frames' scale, so raising the flag moves nothing. It replaces
  the pole and pennant that were drawn on canvas. The flag is cream for now;
  colours meaning different things can come later.
- **Two more ways to give a settlement a folder.** Founding no longer assumes
  the folder already exists: the form offers *On disk* (as before), *New
  folder* — a name, created empty — and *Clone a repo* — a git URL, cloned and
  then stepped into, so the settlement is scoped to the folder git made rather
  than the one above it. Both new paths land in the realm's base folder, the
  one the cottage sets. The Keep does the making, so founding and creating are
  one act: a clone that fails or a name already taken leaves the map exactly as
  it was, with the form still open and git's own reason in the toast.
- **Houses.** A camp or a city can be built in any of three looks, and the art
  for all six ships. The house is looks only — the kind still decides how long
  a settlement survives idle and how hard it is to raze — which is what makes
  it useful for grouping: a run of related projects raised in the same house
  reads as one thing from across the map, with nothing to click and no name to
  read. An existing settlement can be rebuilt in another house from its details
  sheet, mid-conversation, without disturbing its session.
- **The build tool**, second on the map rail, and the only way to found a
  settlement now. It opens a palette of every house, and picking one puts it in
  your hand: the map shows a ghost of it under the pointer, and the next empty
  tile you click becomes it, with the founding form already on the kind and
  house you chose. Escape, or the tool again, puts it down — and so does
  clicking anything that is not empty ground, since that was not a placement.
  While something is in hand a chip sits under the tool saying what it is and
  how to stop, which stays on screen whatever else you open.
- **Bare ground no longer opens the founding form.** With nothing in hand a
  click on grass puts the panel down and nothing else, so the map can be
  cleared without being asked to found something. It is also the way out of a
  form you did not mean to open, alongside Escape.

- **Your name and your avatar.** The cottage takes a name, so the map says who
  you are instead of "You", and an image that stands outside the cottage door.
  The avatar is kept beside your realm rather than in the app's assets, so it is
  yours and not shipped to anyone else; it is copied in, scaled to 512px and
  read back as a data URL.
- A vertical rail of map tools against the inside edge of the panel, following
  the splitter as you drag it. First tool: **home**, which glides the map back
  to the cottage. The camera eases rather than snapping, and a notification you
  click now glides to its settlement the same way.

### Fixed

- **The ground flickered and seamed while zooming.** Ground chunks bake the
  zoom into the grid, so every zoom step voided the whole set and it came back
  one chunk a frame while the next step voided it again. A zoom in motion now
  draws the chunks it already has, scaled, and repaints them once the zoom has
  held still; anything missing is painted straight to the screen rather than
  left showing water. The thin dark lines down the chunk boundaries were whole
  device-pixel canvases landing at fractional offsets — chunks are now painted
  a pixel wide and drawn overlapping.
- **The packaged app could not start a session at all.** The SDK spawns the
  Claude CLI as a child process and resolves its path relative to its own
  module, which inside a packaged app is a path *within* `app.asar`. Electron
  remaps asar paths for file reads but not for `spawn`, so every session, the
  model list and the budget probe failed with `ENOTDIR` — while the app itself
  launched normally. The CLI is now unpacked and the SDK is handed its real
  path.

### Changed

- **Home** zooms back out as well as recentring. Centred at full zoom the
  cottage is 400-odd pixels across and fills the view, so home looked like it
  had gone somewhere else — there was nothing left on screen to recognise.
  `0` does the same, and both now glide rather than snap.
- Dragging the map a long way no longer stutters. The ground is cached in
  chunks rather than one viewport-sized piece, so a long pan builds only what
  has just come into view.
- New art for the cottage, the camp and the city. Camps and cities now sit
  directly on the ground rather than each on its own disc.

- The avatar stands at a fixed spot beside the cottage, in the same world units
  as the building, behind the name plate rather than in front, and its shadow is
  sized from the figure itself.
  Avatars arrive padded — a 512px square with the person in the middle 59% —
  so measuring the file's dimensions put a shadow under empty space.
- The cottage reads like a settlement's details: capitalised labels, one setting
  per field, a hairline between each.
- The map tool rail sits at the top right rather than centred, and its buttons
  grow from their middle on hover instead of sliding left.

- A settlement's panel pins only its **name**, with an info button beside it.
  Everything else — folder, account, tokens, spend, model, permission mode,
  Raze — slides out over the transcript as its own sheet of parchment, and
  `Esc` closes it. Labels
  are capitalised with a hairline between rows, and Raze sits at the foot,
  right-aligned and red.
- A settlement's details stay put while only its transcript scrolls. Scrolling
  both together meant losing the name, the mode and the spend as soon as you
  read back through a conversation. On a short window the details scroll
  themselves rather than starve the transcript.

## [0.1.0] — 2026-10-29

First version that replaces a terminal rather than demonstrating that it could.

### Added

- **The map.** A hex realm you pan and zoom, with the cottage at its centre.
  Found a camp or a city on a folder, drag it to another hex, raze it — a city
  makes you type `delete` first.
- **The Keep.** The main process owns every Agent SDK session; the renderer
  never touches the SDK. Sessions resume by id, so a reaped settlement wakes
  with its transcript intact.
- **The flag.** A settlement raises one when its governor needs permission, and
  you answer from its panel.
- **Permission modes** per settlement over a realm default — ask, auto, accept
  edits, plan, never ask — cycled with `Shift`+`Tab`.
- **A model per settlement** over a realm default, switchable mid-conversation
  without restarting the session.
- **Notifications** when a settlement needs you or has gone idle. Clicking one
  focuses the app, selects that settlement and pans to it.
- **The cottage** holds realm settings and a budget panel: what each account has
  left against its plan windows, and when they reset.
- **The panel.** Markdown replies, tool work between two bubbles rolled up to
  one expandable line, exact token counts and spend, and Open Terminal.
- **Idle reaper.** Camps go dormant after 20 minutes, cities after 120.
- `npm run selftest` drives the whole app through its real IPC against a live
  session and exits non-zero if any check fails.

### Known limits

- **Nothing fences a settlement yet.** It is scoped to a folder by `cwd` and
  nothing stops it reading outside. Walls, grants, routes and libraries are
  still only described in `BUILD_PLAN.md` §5.
- **Notifications need the packaged app.** macOS refuses them to an app it has
  not registered, so running from source they fail silently. See RELEASING.md.
- **One account.** Profiles are plumbed through but there is no UI to add one.
- No workers, no messengers, no diffs in the transcript.

[Unreleased]: https://github.com/gamedevsteve/threadlands/compare/v0.1.0...HEAD
[0.1.0]: https://github.com/gamedevsteve/threadlands/releases/tag/v0.1.0
