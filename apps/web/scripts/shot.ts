// Screenshots routes of a running dev server at phone and desktop widths, and
// reports each page's HTTP status plus any console or page errors.
// Usage: bun run shot / /docs [--base http://localhost:4322]
// Start `bun run dev --background` first. Images land in .shots/ (gitignored).
import { join } from "node:path";
import { parseArgs } from "node:util";
import { chromium } from "playwright-core";

const VIEWPORTS = {
	mobile: { width: 390, height: 844 },
	desktop: { width: 1440, height: 900 },
};
const OUT_DIR = join(import.meta.dirname, "../.shots");

const { values, positionals } = parseArgs({
	args: Bun.argv.slice(2),
	allowPositionals: true,
	options: { base: { type: "string", default: "http://localhost:4321" } },
});
const routes = positionals.length > 0 ? positionals : ["/"];

const isServerUp = await fetch(values.base, { method: "HEAD" }).then(
	() => true,
	() => false,
);
if (!isServerUp) {
	console.error(
		`Nothing is running at ${values.base}. Start \`bun run dev --background\` first, or pass --base.`,
	);
	process.exit(1);
}

// The installed Chrome first, so no browser download is needed.
const browser = await chromium
	.launch({ channel: "chrome" })
	.catch(() => chromium.launch())
	.catch(() => {
		console.error(
			"No browser found. Install Chrome, or run `bunx playwright install chromium`.",
		);
		process.exit(1);
	});

for (const route of routes) {
	const slug = route.replace(/^\/|\/$/g, "").replaceAll(/[^\w-]+/g, "_") || "index";

	for (const [name, viewport] of Object.entries(VIEWPORTS)) {
		// Reduced motion shows the settled page instead of half an animation.
		const page = await browser.newPage({ viewport, reducedMotion: "reduce" });
		const errors: string[] = [];
		page.on("console", (message) => {
			if (message.type() === "error") errors.push(message.text());
		});
		page.on("pageerror", (error) => errors.push(error.message));

		const response = await page.goto(new URL(route, values.base).href, {
			waitUntil: "networkidle",
		});
		const status = response?.status() ?? 0;
		await page.addStyleTag({
			content: "astro-dev-toolbar { display: none !important; }",
		});
		// A full-page capture includes offscreen images Chrome has yet to request.
		await page.evaluate(() =>
			Promise.all(
				Array.from(document.images, (image) => {
					image.loading = "eager";
					return image.decode();
				}),
			),
		);
		const file = join(OUT_DIR, `${slug}-${name}.png`);
		await page.screenshot({ path: file, fullPage: true });
		await page.close();

		if (status >= 400 || errors.length > 0) process.exitCode = 1;
		console.log(`${status} ${route} (${name}) -> ${file}`);
		for (const error of errors) console.log(`  error: ${error}`);
	}
}

await browser.close();
