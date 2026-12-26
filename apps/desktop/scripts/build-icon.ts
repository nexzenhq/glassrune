// Turns an SVG into the app icons for every platform. Works on macOS, Windows
// and Linux (rendering is @resvg/resvg-js, no system tools needed).
//
//   bun run icon                       # re-render every assets/icon/*.svg
//   bun run icon path/to/new-icon.svg  # use your SVG; it is copied to assets/icon/icon.svg
//
// Sources: icon.svg for stable builds, nightly.svg for nightly ones.
// Outputs (wired up in electrobun.config.ts), per source:
//   assets/icon/<name>.iconset/  macOS: build.mac.icons, compiled to .icns by the build.
//                                Windows uses its icon_256x256.png (build.win.icon,
//                                converted to .ico by Hutch, which caps at 256x256)
//   assets/icon/<name>.png       Linux (build.linux.icon), 1024x1024
//
// The SVG should be square (1024x1024 is ideal). For macOS, follow Apple's
// grid: the tile sits ~100px inside the canvas with transparent corners, so it
// lines up with other Dock icons. Fonts are not loaded, so convert text to paths.
import { Resvg } from "@resvg/resvg-js";
import {
	copyFileSync,
	existsSync,
	mkdirSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { extname, join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const iconDir = join(root, "assets/icon");
const canonical = join(iconDir, "icon.svg");

function fail(message: string): never {
	console.error(`build-icon: ${message}`);
	process.exit(1);
}

const input = process.argv[2];
if (input) {
	const source = resolve(process.cwd(), input);
	if (extname(source).toLowerCase() !== ".svg")
		fail(`expected an .svg file, got ${input}`);
	if (!existsSync(source)) fail(`not found: ${source}`);
	if (source !== canonical) {
		copyFileSync(source, canonical);
		console.log(`build-icon: copied ${source} -> ${canonical}`);
	}
}
if (!existsSync(canonical))
	fail(`no SVG at ${canonical}; pass one: bun run icon path/to/icon.svg`);

function render(svg: Buffer, px: number): Buffer {
	const resvg = new Resvg(svg, {
		fitTo: { mode: "width", value: px },
		font: { loadSystemFonts: false },
	});
	const { width, height } = resvg;
	if (Math.abs(width - height) > 0.5 && px === 1024) {
		console.warn(`build-icon: warning, SVG is not square (${width}x${height})`);
	}
	return resvg.render().asPng();
}

for (const name of ["icon", "nightly"]) {
	const svg = readFileSync(join(iconDir, `${name}.svg`));
	const iconset = join(iconDir, `${name}.iconset`);
	const png = join(iconDir, `${name}.png`);

	rmSync(iconset, { recursive: true, force: true });
	mkdirSync(iconset, { recursive: true });
	for (const base of [16, 32, 128, 256, 512]) {
		writeFileSync(join(iconset, `icon_${base}x${base}.png`), render(svg, base));
		writeFileSync(join(iconset, `icon_${base}x${base}@2x.png`), render(svg, base * 2));
	}
	writeFileSync(png, render(svg, 1024));

	// On macOS, run the same conversion the build does so a bad iconset fails
	// here, not mid-build.
	if (process.platform === "darwin") {
		const out = join(tmpdir(), "glassrune-icon-check.icns");
		const check = Bun.spawnSync(["iconutil", "-c", "icns", iconset, "-o", out]);
		rmSync(out, { force: true });
		if (check.exitCode !== 0)
			fail(`iconutil rejected ${iconset}: ${check.stderr.toString().trim()}`);
	}

	console.log(`build-icon: wrote ${iconset} and ${png}`);
}
