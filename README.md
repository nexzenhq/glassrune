# Glassrune

A macOS markdown editor built on [Electrobun](https://docs.electrobun.dev) (Bun + the system WKWebView), React 19 and CodeMirror 6.

Glassrune is a GPL-3.0 port of [Writer Computer](https://github.com/joelbqz/writer-computer) by joelbqz, moving it from Tauri/Rust to Electrobun/Bun. See [NOTICE](./NOTICE) for credit and the list of changes.

> Status: early port. The UI boots; most backend commands are still stubs.

## Requirements

- macOS 14+
- [Bun](https://bun.sh)
- [Hutch](https://github.com/blackboardsh/electrobun) (Electrobun's build CLI)

## Run

```bash
bun install          # install dependencies
hutch run dev        # build the view and launch the app (watch mode)
hutch run dev:hmr    # same, with Vite HMR on :5173
bunx vitest run      # unit tests
bunx tsc --noEmit    # typecheck
```

## Layout

```
src/bun/       Bun main process (window, RPC handlers)
src/mainview/  React frontend (ported from Writer)
src/shared/    RPC schema shared by both sides
shared/        Themes, settings schema, contracts
tests/         Unit tests (vitest)
```

## License

GPL-3.0. See [LICENSE](./LICENSE).
