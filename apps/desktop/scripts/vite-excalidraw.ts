/**
 * Trims Excalidraw at build time, so the app ships only what a canvas uses and
 * never asks a CDN for anything.
 */
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Plugin } from "vite";

const packageDir = path.resolve(
	path.dirname(createRequire(import.meta.url).resolve("@excalidraw/excalidraw")),
	"../..",
);

/** See `EXCALIDRAW_ASSET_PATH` in `lib/canvas/asset-path.ts`. */
const FONTS_URL = "assets/excalidraw/fonts";

/** Xiaolai (Chinese handwriting) is 12 MB; the system font stands in for it. */
const SKIPPED_FONTS = new Set(["Xiaolai"]);

const fontFiles = () => {
	const fontsDir = path.join(packageDir, "dist/prod/fonts");
	return readdirSync(fontsDir, { withFileTypes: true })
		.filter((entry) => entry.isDirectory() && !SKIPPED_FONTS.has(entry.name))
		.flatMap(({ name }) =>
			readdirSync(path.join(fontsDir, name)).map((file) => ({
				source: path.join(fontsDir, name, file),
				url: `${FONTS_URL}/${name}/${file}`,
			})),
		);
};

/** `r.push(new URL(n,X.ASSETS_FALLBACK_URL))`, the esm.sh font fallback. */
const CDN_FALLBACK = /\b\w+\.push\(new URL\(\w+,\s*[\w$]+\.ASSETS_FALLBACK_URL\)\)/;
const EMPTY_MODULE = "\0glassrune-excalidraw-empty";

export const excalidraw = (): Plugin[] => {
	let removedFallback = false;
	return [
		{
			name: "glassrune:excalidraw-fonts",
			configureServer(server) {
				const sources = new Map(
					fontFiles().map(({ url, source }) => [`/${url}`, source]),
				);
				server.middlewares.use((request, response, next) => {
					const source = sources.get(request.url?.split("?")[0] ?? "");
					if (!source) return next();
					response.setHeader("Content-Type", "font/woff2");
					response.end(readFileSync(source));
				});
			},
			generateBundle() {
				for (const { url, source } of fontFiles())
					this.emitFile({ type: "asset", fileName: url, source: readFileSync(source) });
			},
		},
		{
			name: "glassrune:trim-excalidraw",
			apply: "build",
			enforce: "pre",
			resolveId(source, importer) {
				if (!importer?.includes("@excalidraw/excalidraw")) return;
				// Text-to-diagram is not offered, and the app is in English.
				if (
					source === "@excalidraw/mermaid-to-excalidraw" ||
					/^\.\/locales\/(?!en-|percentages-)/.test(source)
				)
					return EMPTY_MODULE;
			},
			load(id) {
				if (id === EMPTY_MODULE) return "export default {};";
			},
			transform(code, id) {
				if (!id.includes("@excalidraw/excalidraw/dist")) return;
				if (!code.includes("ASSETS_FALLBACK_URL")) return;
				const withoutFallback = code.replace(CDN_FALLBACK, "void 0");
				if (withoutFallback === code)
					this.error("Excalidraw's CDN font fallback changed; update the plugin.");
				removedFallback = true;
				return { code: withoutFallback, map: null };
			},
			buildEnd(error) {
				if (!error && !removedFallback)
					this.error("Excalidraw's CDN font fallback was not removed.");
			},
		},
	];
};
