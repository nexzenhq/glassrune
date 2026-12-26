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
