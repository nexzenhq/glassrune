# Glassrune

A markdown editor built on [Electrobun](https://docs.electrobun.dev) (Bun + the system webview), React 19 and CodeMirror 6.

Glassrune is a GPL-3.0 port of [Writer Computer](https://github.com/joelbqz/writer-computer) by joelbqz, moving it from Tauri/Rust to Electrobun/Bun. See [NOTICE](./NOTICE) for credit and the list of changes.

> Status: early port.

## Requirements

- macOS 14+, or Windows 10+ (the blurred window needs Windows 11 22H2)
- [Bun](https://bun.sh) 1.5+
- [Hutch](https://github.com/blackboardsh/electrobun) (Electrobun's build CLI)

## Run

```bash
bun install      # install dependencies, once, at the root
bun run dev      # launch the app with Vite HMR on :5173
bun run build    # stable build, output in apps/desktop/artifacts
bun run verify   # typecheck, lint, format check and tests
bun run dev:web  # the website, on :4321
```

`bun run dev` and `bun run build` run Hutch scripts from `apps/desktop/hutch.config.ts`. Run `hutch electrobun prepare` in `apps/desktop` once before the first `verify`, because the Electrobun types live in the generated `.hutch/` folder.

## Canvas

A canvas is a plain `.excalidraw` file in your workspace, which other Excalidraw apps can open. Draw on it, add notes and images from the workspace, and paste links to put websites, YouTube videos and X posts on it. On macOS and Windows those are live: double-click one to use it. On Linux they are pictures or cards that open in the browser.

It has the tools of [excalidraw.com](https://excalidraw.com), including shape libraries, frames, Mermaid diagrams, charts from pasted tables, and PNG, SVG and clipboard export. Its AI features and the paid Excalidraw+ ones are left out.

**Sharing.** The people button in the canvas bar makes a link to edit or only view the canvas with you. Others open it in their browser, without installing anything, or in their own Glassrune. Your canvas has to stay open. Computers connect to each other directly where they can. The public [PeerJS](https://peerjs.com) server introduces them, and relays the traffic when a direct connection is not possible. The drawing is encrypted with a key that is only in the link.

## Google Drive sync

A workspace can sync both ways with a folder in Google Drive (Preferences → Google Drive). Glassrune only gets access to files it creates (`drive.file`). When a note changed on both sides, both versions are kept.

Builds need a Google OAuth client, otherwise sync is turned off:

1. In the [Google Cloud console](https://console.cloud.google.com), create a project and enable the Google Drive API.
2. Set up the consent screen with the `drive.file` scope and publish it, which needs a homepage and a privacy policy URL. While it is in testing, Google signs people out every 7 days.
3. Create an OAuth client of type **Desktop app**.
4. Set `GLASSRUNE_GOOGLE_CLIENT_ID` and `GLASSRUNE_GOOGLE_CLIENT_SECRET` when you run or build the app. For development, put them in `.env.local` at the root and run `bun --env-file=.env.local run dev`. The Release workflow reads them from the `GOOGLE_CLIENT_ID` variable and the `GOOGLE_CLIENT_SECRET` secret.

Hidden, gitignored and linked files, and files over 50 MB, are not synced.

## Releases

```bash
bun run release:nightly        # build main and publish it to the rolling `nightly` prerelease
bun run release:stable         # promote the commit of the latest nightly to vX.Y.Z (patch)
bun run release:stable minor   # or bump minor / major
```

Both start the [Release workflow](./.github/workflows/release.yml) for macOS (Apple silicon) and Windows (x64). The app updates from GitHub Releases, which only works while the repo is public. Builds are not signed.

## Layout

```
apps/desktop/
  src/bun/       Bun main process (windows, RPC handlers, file system)
  src/mainview/  React frontend
  src/shared/    RPC schema shared by both sides
  shared/        Themes, settings schema, contracts
  native/        Objective-C helpers loaded with bun:ffi
  tests/         Vitest suites
apps/web/        The website (Astro)
```

## License

GPL-3.0. See [LICENSE](./LICENSE).
