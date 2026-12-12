# Obsidian

A small, fast Discord desktop client. It uses a Rust backend (Tauri 2) and a plain
TypeScript frontend, so it uses much less RAM and CPU than the Electron app.
The window has no frame and uses a dark glass design.

**This is Stage 2.** You can read and send messages, reply, edit, delete, react,
upload files, and see typing and presence. It is not a full Discord client yet.

Checks:

- `cargo test --lib` — 27 tests pass (models, gateway payloads, REST buckets,
  429 decision, upload helpers, token helpers).
- `cargo fmt --check` — clean.
- `npm run build` — type checks, then writes `dist/app.js`, `dist/styles.css` and
  `dist/index.html`.
- `cargo check` for the whole Tauri app cannot run in the Linux builder used here,
  because the Linux WebKit/GTK system packages are absent. The Windows build in
  GitHub Actions is the real check.

## What is new in Stage 2

- **Fixed navigation.** The server rail and the channel list never go away. The
  layout is always three columns. On a narrow window a **Back to All Chats** or
  **Back to Channels** button opens the chat list, and the header shows
  `Server › #channel` or `Direct Messages › Name`.
- **Home view.** The home button shows Direct Messages plus a Friends list with
  Online, All, Pending, Blocked and Add Friend tabs.
- **Command palette.** `Ctrl+K` searches servers, channels, DMs and friends.
- **Rich text.** Bold, italics, strike, underline, inline code, code blocks with
  syntax colours and a Copy button, quotes, spoiler blur, custom emojis,
  `@user`, `#channel`, timestamps, image cards, video thumbnails and website cards.
- **Replies and actions.** Hover a message for Reply, React, Edit, Delete and Copy.
  Replies show the name and a preview above the composer. Edit runs in the
  message, with Esc to cancel and Enter to save. Delete asks first.
- **Reactions.** Badges with counts, click to toggle, quick emojis on hover and a
  full emoji picker. Your recent emojis are kept.
- **Uploads.** Drag files onto the window or use the + button. Files show a
  thumbnail, name, size and a remove button before sending. One message can hold
  several files. A bar shows the upload progress.
- **Typing.** "X is typing…" with bouncing dots, cleared after a few seconds.
- **Member sidebar.** Toggle it from the header. It shows online and offline
  members, or the profile of a DM partner.

Not in Stage 2 yet: voice, threads, search, message pins and GIFs.

## Risks

Logging in with your own account token is against Discord's rules, and Discord can
ban your account for it. Use it only if you accept that risk.

## Get the .exe

The quickest way is the latest release (no GitHub login needed):

- <https://github.com/mewo010/obsidian-discord-client/releases/latest>
- Download `Obsidian_0.2.0_x64-setup.exe` and run it.

Or take a build straight from Actions:

1. Open <https://github.com/mewo010/obsidian-discord-client/actions>.
2. Click the newest green **build** run.
3. Scroll to **Artifacts** and download one of these:
   - `obsidian-nsis-setup` — the installer. Unzip it and run `Obsidian_0.2.0_x64-setup.exe`.
   - `obsidian-portable-exe` — the portable app. Unzip it and run
     `obsidian-discord-client.exe`.
4. Windows may show a SmartScreen warning because the app is not signed. Choose
   **More info** > **Run anyway**.

To make a release, push a tag such as `v0.2.0`. The workflow then attaches the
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
To make the installer, use `npm run tauri build` (not included in Stage 2 scripts)
or run `tauri build --bundles nsis` with the Tauri CLI.

## Create the repository from an empty folder

These are the exact commands used to make this repository:

```bash
git init
git add .
git commit -m "Obsidian: Tauri Discord client with dark glass UI"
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

## Limits you should know

- A file must be 25 MB or smaller. Discord's own limit depends on your account.
- A friend request can be sent from the Add Friend tab. To accept a pending
  request, use the official Discord app; Stage 2 shows the pending list only.
- Message text comes from Discord and is always drawn as plain text or through the
  markdown renderer, never as raw HTML.

## Design palette

| Use | Value |
| --- | --- |
| Background | `#07070a` |
| Glass panel | `rgba(15, 15, 22, 0.72)` with `backdrop-filter: blur(20px)` |
| Accent | `#8b5cf6` |
| Glow | `#a855f7` |
| Hairline border | `rgba(168, 85, 247, 0.15)` |
| Text | Inter, then Segoe UI |

## Project tree

```
.github/workflows/build.yml   Windows build and artifacts
index.html                    app shell, login, layout, palette and modals
package.json                  build scripts and the three dev dependencies
tsconfig.json                 strict TypeScript config
scripts/gen-icons.mjs         makes the icon set with Node only
src/api.ts                    the only IPC wrapper, plus Tauri events
src/main.ts                   navigation, feed, composer and uploads
src/markdown.ts               markdown, code highlighting, spoilers, emojis
src/state.ts                  shared types, app state and helpers
src/ui.ts                     messages, reactions, replies, palette, members
src/styles.css                dark glass styles
src-tauri/Cargo.toml          Rust dependencies
src-tauri/build.rs            tauri-build, Windows only
src-tauri/tauri.conf.json     window, bundle and CSP settings
src-tauri/capabilities/default.json  window permissions
src-tauri/icons/              PNG, ICO, ICNS and Store logos
src-tauri/src/lib.rs          core library (no Tauri)
src-tauri/src/models.rs       typed Discord models and gateway payloads
src-tauri/src/api.rs          REST client with per-bucket rate limits and uploads
src-tauri/src/upload.rs       upload size, content type, base64 and multipart
src-tauri/src/config.rs       app config folder and the install client id
src-tauri/src/secret.rs       Windows Credential Manager and account labels
src-tauri/src/gateway.rs      gateway loop, heartbeats, resume, reconnect, events
src-tauri/src/main.rs         Tauri builder, commands and window controls
```
