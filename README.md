# Obsidian

A small, fast Discord desktop client. It uses a Rust backend (Tauri 2) and a plain
TypeScript frontend, so it uses much less RAM and CPU than the Electron app.
The window has no frame and uses a dark glass design.

**This is Stage 1.** It is a read-and-send client: servers, channels, DMs, message
history and a composer. It is not a full Discord client yet.

Checks:

- `cargo test --lib` — 15 tests pass (models, REST buckets, 429 decision, token
  helpers).
- `cargo fmt --check` — clean.
- `npm run build` — writes `dist/app.js`, `dist/styles.css` and `dist/index.html`.
- `cargo check` for the whole Tauri app cannot run in the Linux builder used here,
  because the Linux WebKit/GTK system packages are absent. The Windows build in
  GitHub Actions is the real check.

## What is in Stage 1

- Sign in with an account token. The token is checked with `GET /users/@me`
  before it is saved.
- Server rail, channel list with categories, and a direct message list.
- Message feed with day separators, author grouping, a capped number of mounted
  message nodes, and older messages loaded when you scroll to the top.
- Composer: grows with the text, Enter sends, Shift+Enter adds a line, optimistic
  send with an error line when Discord rejects the message.
- Connection pill: connected, reconnecting, offline, with gateway ping.
- Gateway: heartbeats, resume, reconnect with backoff, and a clear error for
  fatal close codes.
- Frameless window with a drag region and minimize / maximize / close buttons.

Not in Stage 1 yet: voice, reactions, edits, deletes, uploads, search, threads and
typing indicators.

## Risks

Logging in with your own account token is against Discord's rules, and Discord can
ban your account for it. Use it only if you accept that risk.

## Get the .exe

The quickest way is the latest release (no GitHub login needed):

- <https://github.com/mewo010/obsidian-discord-client/releases/latest>
- Download `Obsidian_0.1.0_x64-setup.exe` and run it.

Or take a build straight from Actions:

1. Open <https://github.com/mewo010/obsidian-discord-client/actions>.
2. Click the newest green **build** run.
3. Scroll to **Artifacts** and download one of these:
   - `obsidian-nsis-setup` — the installer. Unzip it and run `Obsidian_0.1.0_x64-setup.exe`.
   - `obsidian-portable-exe` — the portable app. Unzip it and run
     `obsidian-discord-client.exe`.
4. Windows may show a SmartScreen warning because the app is not signed. Choose
   **More info** > **Run anyway**.

To make a release, push a tag such as `v0.1.0`. The workflow then attaches the
installer to a GitHub Release too.

## Run a local build on Windows

You need Node.js LTS, the Rust stable toolchain (MSVC), and the WebView2 runtime
(Windows 10 and 11 already have it).

```bat
npm install
npm run build
cargo build --release --manifest-path src-tauri/Cargo.toml
```

The portable exe is at `src-tauri\target\release\obsidian-discord-client.exe`.
To make the installer, use `npm run tauri build` (not included in Stage 1 scripts)
or run `tauri build --bundles nsis` with the Tauri CLI.

## Create the repository from an empty folder

These are the exact commands used to make this repository:

```bash
git init
git add .
git commit -m "Stage 1: Tauri Discord client with dark glass UI"
gh repo create mewo010/obsidian-discord-client --public --source=. --remote=origin --push
```

If the repository already exists, use:

```bash
git remote add origin https://github.com/mewo010/obsidian-discord-client.git
git branch -M main
git push -u origin main
```

## Where the token is stored

The token goes into the **Windows Credential Manager** under the service name
`obsidian-discord-client` and the account name `default`. The small
`accounts.json` file in the app config folder (`%APPDATA%\obsidian-discord-client`)
holds only account labels for later multi-account support. The token is never
written to a plain file and never leaves the app except in requests to Discord.

## Design palette

| Use | Value |
| --- | --- |
| Background | `#07070a` |
| Glass panel | `rgba(15, 15, 22, 0.72)` with `backdrop-filter: blur(20px)` |
| Accent | `#8b5cf6` |
| Glow | `#a855f7` |
| Hairline border | `rgba(168, 85, 247, 0.18)` |

## Project tree

```
.github/workflows/build.yml   Windows build and artifacts
index.html                    app shell and screens
package.json                  build scripts and the three dev dependencies
tsconfig.json                 strict TypeScript config
scripts/gen-icons.mjs         makes the icon set with Node only
src/api.ts                    the only IPC wrapper
src/main.ts                   UI logic
src/state.ts                  shared types and helpers
src/styles.css                dark glass styles
src-tauri/Cargo.toml          Rust dependencies
src-tauri/build.rs            tauri-build, Windows only
src-tauri/tauri.conf.json     window, bundle and CSP settings
src-tauri/capabilities/default.json  window permissions
src-tauri/icons/              PNG, ICO, ICNS and Store logos
src-tauri/src/lib.rs          core library (no Tauri)
src-tauri/src/models.rs       typed Discord models and gateway payloads
src-tauri/src/api.rs          REST client with per-bucket rate limits
src-tauri/src/config.rs       app config folder and the install client id
src-tauri/src/secret.rs       Windows Credential Manager and account labels
src-tauri/src/gateway.rs      gateway loop, heartbeats, resume, reconnect
src-tauri/src/main.rs         Tauri builder, commands and window controls
```
