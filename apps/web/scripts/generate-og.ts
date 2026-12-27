// Photographs the landing page hero into src/assets/og.webp at 2x.
// Usage: bun run generate:og [--base http://localhost:4322]
// Start `bun run dev --background` first.
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";
import sharp from "sharp";

const { values } = parseArgs({
	args: Bun.argv.slice(2),
	options: { base: { type: "string", default: "http://localhost:4321" } },
});

// Keeps the headline, the runes and the window, and drops what only makes sense on the page.
const OG_STYLES = `
	astro-dev-toolbar, header, footer, .hero-glow + section > :not(h1), [data-glass-control] {
		display: none !important;
	}
	body { overflow: hidden; }
	.hero-glow { height: 850px !important; }
	:has(> .hero-glow) { padding-top: 44px !important; }
	h1 { max-width: 760px; margin-inline: auto; font-size: 92px !important; }
	.hero-glow ~ svg { margin-top: 34px !important; }
	:has(> .glass) { padding-top: 106px !important; }
`;

const browser = await chromium.launch({ channel: "chrome" });
const page = await browser.newPage({
	viewport: { width: 1200, height: 630 },
	deviceScaleFactor: 2,
	reducedMotion: "reduce",
});
await page.goto(values.base, { waitUntil: "networkidle" });
await page.addStyleTag({ content: OG_STYLES });
await page.evaluate(() => document.fonts.ready);
const png = await page.screenshot();
await browser.close();

const out = join(import.meta.dirname, "../src/assets/og.webp");
const { width, height, size } = await sharp(png).webp({ quality: 90 }).toFile(out);
console.log(
	`Wrote src/assets/og.webp (${width}x${height}, ${Math.round(size / 1024)} KB)`,
);
