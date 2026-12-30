# Glassrune web

The website: landing page, downloads, docs, release notes and privacy policy, served at glassrune.nexzen.sh. A static Astro site with Tailwind CSS v4. Only `/collab`, where people open a shared canvas in the browser, is a React app. The app lives in `../desktop`, and the root `AGENTS.md` covers the repo.

## What makes it special?

### 1. The window on the page is glass

`GlassWindow.astro` shows a real screenshot taken with a clear background, and blurs the page behind it the way the app blurs the desktop. Its slider is the app's **Translucent** setting with the same math as `apps/desktop/src/mainview/lib/theme.ts`. A screenshot with an opaque background breaks it.

### 2. Static and small

Every page is built ahead of time. Scripts are a few lines in the component that needs them, and the page works without them.

`/collab` is the exception: a single page app with TanStack Router in `src/collab/`, as Excalidraw needs React. No other page loads any of it.

## Easy ways to break things here

1. **Download links.** `src/lib/site.ts` holds the file names that `.github/workflows/release.yml` uploads. Change them together. Stable only shows once GitHub has a stable release, see `src/lib/releases.ts`.
2. **Release notes.** `/whats-new` reads GitHub releases while the site builds, so a new release shows after the next deploy. Set `GITHUB_TOKEN` on the host to avoid the anonymous rate limit.
3. **Docs that drift.** `src/pages/docs.astro` quotes labels, shortcuts and defaults from the app. Update it when they change.
4. **The privacy policy.** `src/pages/privacy.astro` lists every request the app makes and what Drive sync stores. Google checks it for the Drive sign-in. Update it when the app goes online for something new.
5. **Shared canvas links.** They look like `/collab/<room>#<key>`. The key must stay behind the `#`, so that it never reaches the server. One page serves every room: `vercel.json` does that live, `astro.config.ts` while developing.
6. **Lost spaces.** Astro drops a line break next to a tag, like JSX does. Write `{" "}` where the space matters.

## Verifying

- `bun run verify` checks types, lint and format. `.astro` files are only checked by `bun run build`, so run that too.
- Look at UI changes on a phone and a desktop width before handing back: start the site with `bun run dev --background`, then `bun run shot / /docs` saves both to `.shots/`. Stop it with `bun run astro dev stop`.
- After changing the hero, run `bun run generate:og`. After changing `public/favicon.svg`, run `bun run generate:icons`.

## Taste

- Colors are named in `src/styles/global.css` after the app icon: night, pane, line, frost, haze, ice. Use those.
- Put images in `src/assets/` and render them with Astro's `Image`.
- Respect `prefers-reduced-motion`.
