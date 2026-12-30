/** Trims Excalidraw at build time and bundles its fonts locally (no CDN). Does nothing
 *  in a build without Excalidraw, such as that of the website's static pages. */
import { readdirSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import path from "node:path";
import type { Plugin } from "vite";

const packageDir = path.resolve(
	path.dirname(createRequire(import.meta.url).resolve("@excalidraw/excalidraw")),
	"../..",
);
const FONTS_URL = "assets/excalidraw/fonts";
/** Xiaolai (Chinese handwriting) is 12 MB; system font stands in. */
const SKIPPED_FONTS = new Set(["Xiaolai"]);
const CDN_FALLBACK = /[\w$]+\.push\(new URL\([\w$]+,\s*[\w$]+\.ASSETS_FALLBACK_URL\)\)/;
const EMPTY_MODULE = "\0glassrune-excalidraw-empty";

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

export const excalidraw = (): Plugin[] => {
	let isUsed = false;
	let removedFallback = false;
	return [
		{
			name: "glassrune:excalidraw-fonts",
			configureServer(server) {
				const sources = new Map(
					fontFiles().map(({ url, source }) => [`/${url}`, source]),
				);
				server.middlewares.use((req, res, next) => {
					const source = sources.get(req.url?.split("?")[0] ?? "");
					if (!source) return next();
					res.setHeader("Content-Type", "font/woff2");
					res.end(readFileSync(source));
				});
			},
			generateBundle() {
				if (!isUsed) return;
				for (const { url, source } of fontFiles())
					this.emitFile({ type: "asset", fileName: url, source: readFileSync(source) });
			},
		},
		{
			name: "glassrune:trim-excalidraw",
			apply: "build",
			enforce: "pre",
			resolveId(source, importer) {
				// The app is in English.
				const isOtherLanguage =
					importer?.includes("@excalidraw/excalidraw") &&
					/^\.\/locales\/(?!en-|percentages-)/.test(source);
				return isOtherLanguage ? EMPTY_MODULE : undefined;
			},
			load: (id) => (id === EMPTY_MODULE ? "export default {};" : undefined),
			transform(code, id) {
				if (!id.includes("@excalidraw/excalidraw/dist")) return undefined;
				isUsed = true;
				if (!code.includes("ASSETS_FALLBACK_URL")) return undefined;
				const next = code.replace(CDN_FALLBACK, "void 0");
				if (next === code) this.error("Excalidraw's CDN font fallback changed.");
				removedFallback = true;
				return { code: next, map: null };
			},
			buildEnd(error) {
				if (!error && isUsed && !removedFallback)
					this.error("Excalidraw's CDN font fallback was not removed.");
			},
		},
	];
};
