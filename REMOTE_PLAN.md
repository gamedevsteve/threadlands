# Threadlands Remote: Build Plan

Run Threadlands on an always-on Mac mini and use it from a laptop, iPhone and iPad.
Each device gets its own app; the mini does all the work. Nobody looks at the mini's
screen.

| | |
|---|---|
| **Server** | Mac mini, always on, headless. Runs the Keep, every governor, every dev server |
| **Network** | Tailscale. Nothing exposed to the public internet |
| **Clients** | Mac (the Electron app in "connect" mode), iPhone and iPad (a Swift shell around the same screen) |
| **Notifications** | Apple push (APNs) to every device |
| **Updates** | Update the mini; every client reloads itself. Device apps rebuilt only when the shell changes |
| **Effort** | R1–R3 ~2 weeks of evenings to a working browser client; R4–R5 another ~1–2 |

---

## 1. The idea

Today the Electron main process (the Keep) and the screen (the Map) live in one app on one
laptop, and the laptop sleeps. The split between them already exists: the renderer never
touches the SDK, and everything it knows arrives over the ~50 calls in
`src/preload/preload.ts`. Requests go one way (`send`, `answerFlag`, `found`…); events come
back the other (`settlement`, `board`, `rookery`, `budgets`…).

Remote Threadlands keeps that contract and changes its transport. The Keep runs as a
background service on the mini with no window. The same calls travel over a WebSocket.
Any number of screens connect, and every event is broadcast to all of them, so the phone,
iPad and laptop show the same realm live, and picking up on another device is just opening it.

This is still one person's realm. §12 of `BUILD_PLAN.md` ("Anything multiplayer") stays cut.

**Where things live after this:**

| On the mini | On each device |
|---|---|
| The Keep, the supervisor, the warden | The app shell |
| `realm/`, `~/.claude/` (sessions, logins, skills) | A login token for the mini |
| Every repo the governors work in | Nothing else that matters |
| Dev servers, headless Chrome, git, AWS credentials | |
| The screen's code (served to clients) | Per-device UI prefs (message-box height) |

---

## 2. The hardware and network

**Mac mini.** Any Apple Silicon model. The AI runs at Anthropic; the mini runs Node
processes, dev servers and headless Chrome. **16GB memory minimum, 24–32GB preferred**:
it can't be upgraded later and is what several settlements plus dev servers will hit
first. **512GB storage** if possible (`node_modules` per repo, media originals). Wired
Ethernet.

Staying a Mac matters: `tools/shot.sh`, `sips`, `osascript`, Seatbelt walls (§5 of the
build plan) and the user's existing tooling all work unchanged. A Linux server would be
a port on top of this plan.

**System Settings on the mini:** prevent automatic sleeping; start up after a power
failure; log in automatically (the service runs as the user, so it needs the user's
session and keychain).

**Tailscale** on the mini and every client, all signed into one account. The mini gets
a name like `mini.<tailnet>.ts.net`. `tailscale serve` puts HTTPS in front of the Keep's
local port. **Never `tailscale funnel`**: that publishes it to the internet.

---

## 3. Phases

### R0: Set up the mini · an afternoon

1. Install Tailscale, Node, Bun, git, Homebrew tools, Chrome, Claude Code. Log in to
   Claude (and any extra profiles), GitHub and AWS.
2. **Use the same username (`steve`) and the same repo paths (`~/Documents/repos/...`)
   as the laptop.** Every settlement's `cwd` in `realm.json` is an absolute path, and the
   sessions under `~/.claude/projects/` are keyed by that path. Matching paths means the
   realm moves over without a migration.
3. Clone every repo a settlement points at.

Nothing in Threadlands changes in R0.

### R1: The Keep as a server · 4–6 evenings · terminal only

⚠️ This rewrites session launch and IPC in `src/main/main.ts` and touches
`src/main/realm.ts`. Per `CLAUDE.md`, do it from a terminal session, not from inside
Threadlands.

1. **Pull the Keep out of `main.ts`** into `src/keep/`. A `Keep` owns the store,
   supervisor, warden, board and rookery. It exposes:
   - `handlers`: one function per call, named as the IPC channels are today
   - an event emitter for what is pushed today (`settlement`, `removed`, `board`,
     `rookery`, `budgets`, `models`, `focusSettlement`, `focusBoard`)

   `main.ts` becomes a thin Electron adapter: `ipcMain.handle(name, …)` for each handler
   and `webContents.send` for each event. **The installed app must behave exactly as before
   at the end of this step.** `npm run selftest` passes.
2. **No Electron imports in `src/keep/`.** Today:
   - `realm.ts` uses `app.getPath("userData")`: pass the data dir in instead. Keep the
     same default (`~/Library/Application Support/threadlands`) and honour
     `THREADLANDS_DATA`. Get this path wrong and the realm looks empty.
   - The `.asar.unpacked` executable fix-up is Electron-only. Under plain Node the SDK
     finds its own `claude`.
   - `Notification`, `dialog`, `shell` and `BrowserWindow` stay in the adapter (see R2).
3. **A server entry, `src/server.ts`**, run with `node dist/server.js`.
   - HTTP serves `dist/renderer` and `assets/`.
   - A WebSocket carries calls and events: `{id, call, args}` → `{id, ok, result | error}`,
     and `{event, data}` broadcast to every client.
   - It binds to `127.0.0.1` only, with Tailscale in front.
4. **`src/renderer/keep-client.ts`** implements the same `window.keep` surface over the
   WebSocket, and reconnects with backoff. It shows a "can't reach the mini" bar while
   down and re-fetches `getRealm`/`getBoard`/`getRookery` on reconnect.
   **`renderer.ts` should barely change.** If it needs to, the contract has leaked.
5. **Login.** Tailscale already limits who can reach the mini; add a device token anyway,
   since a governor can run any shell command and a stolen session is code execution on
   the mini.
   - First run prints a pairing code.
   - A client trades it for a long-lived token, kept in the device's keychain or
     storage.
   - Every WebSocket must present the token.
   - `tokens.json` in the data dir lists devices so one can be revoked.

**Done when:** a browser on the laptop, pointed at the mini over Tailscale, can found a
settlement, talk to it, answer its flag, use the board and the rookery, and the
installed Electron app still works as it does today.

### R2: Window features on the right machine · 2–3 evenings

Nothing is removed. Today the Keep and the window are one program, so a call like
`pickFolder` opens a dialog wherever the Keep runs. With the Keep on the mini, that
dialog would open on a screen nobody is looking at. Each call has to run where it makes
sense. On the Mac client nearly all of them stay native and feel the same.

**Need the mini's files, so they change:**

| Call today | Remote version |
|---|---|
| `pickFolder` (native dialog) | `listDirs(path)` on the server, drawn as a folder browser in the panel, starting at `~/Documents/repos`. The repos are on the mini, so the laptop's own picker would show the wrong disk |
| `openTerminal` | On the Mac client, opens Terminal **locally** with `ssh mini -t 'cd <cwd> && claude --resume <id>'`. Hidden on iOS |

**Move to the device, still native there:**

| Call today | Remote version |
|---|---|
| `saveLetter` / `shareLetter` | Server returns the file; the Mac client shows its usual save dialog or share menu, iOS its share sheet |
| `testNotification`, `notify()` | The Mac client shows Mac notifications from the events; APNs on iOS (R5) |
| `toggleMaximize` / `windowState`, `openExternal` | Client-local, never sent to the server |

**Picked on the device, uploaded:** `setAvatar`.

**The "background" notification rule** (`main.ts` `notify`) becomes "no client is
looking". Each client reports page visibility over the socket; notify only if none is
visible.

**Two clients at once.** The first answer to a flag wins and the second gets "already
answered", not an error. Check what the supervisor does with two `send`s to a busy
settlement, and queue or reject plainly.

**Payload size.** Every change pushes a whole `Settlement`. Measure it on a long-running
city over a phone connection before deciding whether transcript deltas are needed.

### R3: The mini as a service · 1–2 evenings · terminal

1. A **LaunchAgent** (`~/Library/LaunchAgents/com.hatfieldmedia.threadlands.plist`) runs
   `node dist/server.js` with `KeepAlive` and `RunAtLoad`, logging to
   `~/Library/Logs/Threadlands/`. It runs as the user, not as root, so `~/.claude`,
   keychain logins and the walls behave as they do today.
2. `tailscale serve --bg https / http://127.0.0.1:<port>`.
3. **Updating.** `npm run update` on the mini runs `git pull`, `npm ci`, `npm run build`,
   then asks the server to **restart when quiet**:
   - It accepts no new turns, waits until no settlement or the warden has one running,
     and exits.
   - launchd starts the new build.
   - Settlements come back dormant and resume on their next message, as after a reinstall
     today.
   - The panel gets an "Update when quiet" button that does the same.
4. **Clients follow automatically.**
   - The server sends its build id when a client connects.
   - A client that sees a different id after a reconnect reloads its screen, so every
     device is on the new version within seconds.
   - The device apps themselves don't change.
5. **Governors on the mini working on Threadlands** are restarting their own server, the
   same chicken-and-egg as today. Set `THREADLANDS_SERVER=1` in the service environment
   and update `CLAUDE.md`'s detection rule to look for it as well as
   `__CFBundleIdentifier`:
   - Screen work can be done by a governor, which then asks before "update when quiet".
   - Keep, supervisor, realm-shape and service changes are done over SSH in a terminal
     session on the mini.
6. **Dev servers.** For a phone to see a site a governor is building, its dev server must
   listen beyond localhost (`vite --host`). Note it in the hmcore projects' `AGENTS.md`;
   the URL becomes `http://mini.<tailnet>.ts.net:5173`.
7. **Moving the realm over.** Commit, quit the laptop app, then copy
   `~/Library/Application Support/threadlands/realm/` and `~/.claude/projects/` to the
   same places on the mini. Start the service. From then on the laptop app runs in
   connect mode only (R4), so two Keeps never run two copies of one realm.

### R4: The Mac client · 1–2 evenings

The Electron app gains a **server setting**: blank means local (as today), or a URL such
as `https://mini.<tailnet>.ts.net`.

- **Connect mode** starts no Keep. The window loads the screen from the server and talks
  through `keep-client.ts`.
- Native Mac notifications come from the events, so the laptop gets them without APNs.
- **Local mode stays** for developing Threadlands itself and for `tools/shot.sh`, which
  runs a scratch Keep against a copy of a realm. It must never point at the real realm
  while the mini is live.

Since the shell only loads the screen, it rarely needs reinstalling: only when the Electron
shell itself changes.

**A local copy of a repo.** Sometimes you'll want the code on the laptop, to read it in
an editor or run it yourself. Three ways, best first for most days:

1. **Open it on the mini from the laptop's editor** (VS Code or Cursor, Remote-SSH over
   Tailscale). The files, terminal and `bun dev` run on the mini, and the editor forwards
   the port, so `localhost:5173` works on the laptop. Nothing to sync and nothing to drift.
   This covers "investigate the code".
2. **A real clone on the laptop, pulled straight from the mini:**
   `git clone mini:~/Documents/repos/<repo>` (or `git remote add mini …` on an existing
   clone, then `git fetch mini`). You get the mini's commits and branches, including ones
   not pushed to GitHub, with no GitHub round trip. Uncommitted work stays on the mini,
   so ask the governor to commit first. Running it locally is then normal: `bun install`,
   `bun dev`. Local `.env` files and media aren't in git and need copying once.
3. **A live mirror** (Mutagen, over Tailscale), including uncommitted changes. Make it
   one-way, mini → laptop: if you and a governor both edit the same files, a two-way sync
   will fight. Only worth it if 1 and 2 keep falling short.

In the Mac client, each settlement gets a **"Get a local copy"** action:
- If `~/Documents/repos/<name>` doesn't exist on the laptop, it clones from the mini.
- If it does, it fetches and shows how far the two have drifted.
- It never overwrites local changes.

### R5: iPhone and iPad · 4–6 evenings

**A small Swift app** (`ios/` in this repo, one Xcode project, universal):
- a `WKWebView` that loads the server URL and keeps the token in the keychain
- a pairing screen on first launch
- a bridge for the share sheet and downloads
- safe areas, and pull to reconnect

A plain Swift shell is preferred over Capacitor: it's a few hundred lines, with no second
JS toolchain to keep current. It's sideloaded from Xcode with the paid developer account,
so builds last a year; TestFlight is optional.

**Layouts**, in the renderer, by width:
- **iPad:** the desktop layout made touch-friendly. Long-press replaces drag to move a
  tile, tap replaces hover tooltips, and the targets are bigger.
- **Phone:** no hex map. A list of settlements (flags first), then chat, with tabs for
  board and rookery. Answering a flag must be one tap.

**Push (APNs):**
1. Create an APNs key (`.p8`) in the developer account and put it on the mini, outside
   the repo.
2. The app registers for push and sends its device token to the Keep
   (`registerDevice`).
3. The Keep sends to Apple over HTTP/2: the sandbox endpoint for Xcode builds, production
   for TestFlight.
4. Tapping opens the settlement (deep link `threadlands://settlement/<id>`), using the
   same `reveal` target `notify()` takes today.
5. To check: a notification category with **Allow / Deny** actions, so a yes/no flag can
   be answered from the lock screen. Free-text answers still open the app.
6. Same rule as R2: push only when no client is visible.

**Rebuild the iOS app when:** the shell, push registration, icons or notification
actions change. Screen changes arrive through R3's reload like everywhere else.

### R6: Later, maybe

- A terminal in the browser (xterm.js over the same socket) to replace `openTerminal`
  remotely.
- A fully native SwiftUI client, only if the web view proves limiting.
- Moving the server to a cloud Linux box, if the mini's building or internet becomes the
  weak point. Walls then use bubblewrap; `shot.sh` and `sips` need Linux equivalents.

---

## 4. Where this gets hard

- **Security.** Whoever holds a token can run shell commands on the mini as Steve. Keep it
  Tailscale-only, use tokens per device, keep a way to revoke one, and never funnel.
- **The realm path and session store.** Resume depends on the session ids in `realm.json`
  matching transcripts under `~/.claude/projects/<encoded cwd>/`. Matching usernames and
  repo paths in R0 is what makes the move a copy and not a migration.
- **Two Keeps, one realm.** After the move the laptop must not run a local Keep against a
  copy of the real realm and drift. Connect mode is the only mode for daily use.
- **Restarting under a running turn.** "Update when quiet" is the guard. A plain
  `launchctl kickstart -k` loses the turn, as quitting the app does today.
- **Offline.** If the mini or its internet is down, every client is down. The clients
  should say so clearly, not show a stale map.
- **Payload size on cellular.** See R2: measure before optimising.

---

## 5. Decisions to make

1. Which mini, how much memory and storage, and where it lives (home or office).
2. Pushover or ntfy as a stopgap before R5, or wait for APNs. *Recommended: wait; the
   Mac client covers the laptop.*
3. Whether the laptop keeps a local mode for anything beyond developing Threadlands.
   *Recommended: no.*
4. The phone layout: a list-first view (recommended), or a scaled hex map.
5. How you'll look at code on the laptop: remote editing (Remote-SSH), a clone pulled from
   the mini, or a live mirror. *Recommended: Remote-SSH day to day, a clone from the mini
   when you want it fully local.*
