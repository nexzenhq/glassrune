# Glassrune

Glassrune is a local-first markdown editor built with Electrobun, Bun, React, Tailwind CSS v4 and CodeMirror 6. It is a GPL-3.0 port of Writer Computer from Tauri/Rust, so some names and comments refer to "Writer". Keep the credit in `NOTICE` intact.

## Monorepo

This repo is a Bun workspace. `apps/desktop` is the Electrobun app, and everything below is about it. `apps/web` is the website, with its own `AGENTS.md`. `packages/canvas-share` is live sharing of a canvas, which both use.

Run `bun install` at the root. Root scripts call into the apps (`bun run dev`, `bun run build`, `bun run verify`), or use `bun run --cwd apps/<app> <script>`.

## What makes Glassrune special?

### 1. Your files stay plain files

Glassrune edits markdown on disk and never owns the data. Saving, watching, renaming and moving must not lose or rewrite text the user did not touch. Treat anything that could drop an edit as the most serious kind of bug.

### 2. One typed boundary

`src/shared/rpc.ts` is the contract between the Bun main process and the webview. Keep both sides typed against it instead of passing loose payloads around.

### 3. The window is glass

The window is transparent with a native blur behind it. Colors in `App.css` are mixed with transparency so the blur shows through. An opaque background on a full-size element breaks the look.

## A note from Ard

I like ambitious ideas, simple systems, and software that feels obvious. Do not preserve complexity just because it already exists. Do not introduce machinery because it looks architecturally impressive. Understand the real constraint, then fight for the smallest model that makes the correct behavior unsurprising.

Channel both "measure twice, cut once" and "yagni". Fight scope creep. Try to honor the dev's intent in both a minimal and realistic fashion. If you do not know the answer or do not understand something, say so, instead of guessing.

The rest of this document is meant to help you navigate the codebase and make changes effectively. Think of these instructions less as "hard rules", more as "good defaults". The developer's preferences should be able to override anything here.

## Easy ways to break things here

1. **Drifting RPC contracts.** When you change a command or payload, update `src/shared/rpc.ts`, `src/bun/handlers.ts` and `src/mainview/lib/ipc.ts` together.
2. **Drifting settings.** `shared/settings.schema.json` is the source of truth for every setting. The settings page, defaults and CSS variables all come from it.
3. **Losing edits.** The save queue, file watcher and external reload logic guard against races. Read their tests before changing them.
4. **Missing reverse states.** Check every entry point (command palette, sidebar, context menus, shortcuts, compact window) and both light and dark themes. A one-way door is a bug.
5. **Re-registering drag and editor listeners.** They read live values through refs on purpose, so window listeners register once.

## Verifying

- Before handing back or pushing, run `bun run verify` at the root. It runs `check`, `lint`, `format:check` and `test`.
- Fix formatting and lint with `bun run format` and `bun run lint:fix` in `apps/desktop`.
- Run `bun run build` when you change the Electrobun config, entrypoints, dependencies or native code.
- If types for `electrobun/*` are missing, run `hutch electrobun prepare` in `apps/desktop`.
- Add tests to `apps/desktop/tests/` for real user-facing behavior or non-trivial regressions only. Skip smoke tests.

## Pull requests

- Never make a PR unless the developer explicitly asks you to do so.
- Conventional commit titles in plain language: `fix(editor): keep the cursor in place after an external reload`.
- Body: the problem in a sentence or two, then how you fixed it. In Verification, list your proof.
- UI changes need before/after images; motion or timing needs a short video. Upload PR evidence to GitHub, never commit it.
- Do not commit implementation plans, research notes or agent scratch files.

## Where code lives

Paths are relative to `apps/desktop`.

- `src/bun/` is the main process. `src/bun/backend/` has the file system, watcher, index, settings and session services.
- `src/mainview/` is the webview. `components/editor-area/` wires up CodeMirror, and `lib/prosemark-core/` holds the markdown extensions.
- `src/mainview/components/ui/` holds our own components, built on Base UI (`@base-ui/react`) the way shadcn does it. Use them for buttons, inputs, selects, switches, sliders and dialogs instead of raw elements. Add one when a screen needs it, not before.
- `src/mainview/stores/` holds the Zustand stores, and `hooks/` holds the APIs that components use to reach them.
- `src/mainview/lib/native.ts` and `lib/ipc.ts` are the only places the webview talks to the main process.
- `src/mainview/components/canvas/` and `lib/canvas/` are the canvas: `.excalidraw` files, opened and saved like notes. `board-file.ts` writes back what someone did not change as it was and merges changes made elsewhere. `bridge.ts` is the only code that reaches past Excalidraw's public API, so its version is pinned (a preview build, for features the last release lacks).
- `packages/canvas-share/` (from the root) is live sharing over PeerJS, for the app and for guests in a browser at `/collab` on the website. An older app may meet a newer website, so keep its messages compatible. The owner's app is the hub: it relays every change and decides who may edit by which key from the link opens their messages. Treat messages from others as untrusted and validate them in `channel.ts`. Share links are web links; the page offers a `glassrune://` one, handled in `src/bun/index.ts` and `lib/share-links.ts`.
- Live sites on a canvas are web views behind the page (`native/macos/site_views.m` on macOS, `native/win/site_views.cpp` on Windows), which shows them through holes in everything marked `data-window-tint`. `lib/site-views.ts` bridges to them (directly on macOS, via Bun FFI on Windows). Linux shows a picture or a card.
- `native/macos/` (Objective-C) and `native/win/` (C++) are compiled by `scripts/pre-build.ts` before each build.
- `src/bun/backend/updates.ts` installs updates and switches channels; `update-recovery.ts` brings the old app back when a new one does not start. Every edit must be on disk before either replaces the app.
- `src/shared/release.ts` says where releases live. Only the Release workflow makes builds that update.
- `src/bun/window-effects.ts` draws the blur: vibrancy on macOS, Acrylic on Windows 11 22H2 and newer. Older Windows gets a solid window.
- `src/bun/backend/wire-paths.ts` turns Windows paths into `/` paths for the webview and back. A new RPC field that holds a path must be listed there.

## Taste

- Use `bun` as the package manager, `bun check` for typechecking, `oxlint` for linting and `oxfmt` for formatting.
- Inferred types over redundant annotations. `any` is the enemy (`typescript/no-explicit-any` enforces this).
- Use early returns to keep control flow flat, and descriptive names.
- Style with Tailwind classes and the CSS variables in `App.css`, so every theme works.
- Avoid `useEffect` unless you sync with an external system. Derive state in render and act in handlers.
- Build accessibility in by default (`aria-label`, keyboard handlers, focusable controls).
- Skip comments that restate the code. Write a short comment only for a constraint, quirk or non-obvious invariant.
- If a rule here fights the task in front of you, say so loudly and get a human sign-off before breaking it.

## Using reference GitHub repo links

When the user gives a GitHub repo as a reference, you may clone it inside `./.ref/` without Git metadata. Do not run code inside `./.ref/` unless asked.
