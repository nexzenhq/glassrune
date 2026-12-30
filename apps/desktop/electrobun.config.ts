import type { ElectrobunConfig } from "electrobun";
import { RELEASE_CHANNELS } from "./src/shared/release";
import { version } from "./src/shared/version";

// `build:canary` sets GLASSRUNE_CHANNEL=nightly for the nightly icon. The
// Release workflow also sets GLASSRUNE_RELEASE=1, and only those builds update.
const channel = process.env.GLASSRUNE_CHANNEL === "nightly" ? "nightly" : "stable";
const icon = `assets/icon/${channel === "nightly" ? "nightly" : "icon"}`;
const releaseUrl = process.env.GLASSRUNE_RELEASE ? RELEASE_CHANNELS[channel].url : "";

/** Baked into the main process. Without them it reads the environment, which is
 *  how dev builds get theirs. Desktop client ids are public by design. */
const googleClient = Object.fromEntries(
	["GLASSRUNE_GOOGLE_CLIENT_ID", "GLASSRUNE_GOOGLE_CLIENT_SECRET"].flatMap((name) => {
		const value = process.env[name];
		return value ? [[`process.env.${name}`, JSON.stringify(value)]] : [];
	}),
);

export default {
	app: {
		name: "Glassrune",
		identifier: "dev.ardzero.glassrune",
		version,
		// Writer's bundle fileAssociations (folders are added to Info.plist by
		// scripts/post-wrap.ts; Electrobun only takes extensions).
		fileAssociations: [
			{ ext: ["md", "markdown"], name: "Markdown Document", role: "Editor" },
			{ ext: ["excalidraw"], name: "Excalidraw Canvas", role: "Editor" },
		],
		// Links to shared canvases, and shape libraries picked in the browser. macOS only.
		urlSchemes: ["glassrune"],
	},
	release: {
		baseUrl: releaseUrl,
		updateAuthority: releaseUrl ? "direct" : "none",
	},
	runtime: {
		// macOS: the main window hides on close and the app stays in the Dock.
		exitOnLastWindowClosed: process.platform !== "darwin",
	},
	scripts: {
		preBuild: "scripts/pre-build.ts",
		postBuild: "scripts/post-build.ts",
	},
	build: {
		mainProcess: "bun",
		bun: {
			entrypoint: "src/bun/index.ts",
			define: googleClient,
		},
		// Vite builds to dist/, we copy from there
		copy: {
			"dist/index.html": "views/mainview/index.html",
			"dist/assets": "views/mainview/assets",
			"native/out/update-watchdog.js": "worker/update-watchdog.js",
			...(process.platform === "darwin"
				? {
						// Native window effects (vibrancy, min size), built by preBuild.
						"native/out/libglassrune.dylib": "native/libglassrune.dylib",
						// The `glassrune` shell launcher (Writer's writer_cli.rs).
						"cli/glassrune": "cli/glassrune",
					}
				: process.platform === "win32"
					? {
							// Native live site views (DirectComposition + WebView2), built by preBuild.
							// Copied as a directory so local builds without MSVC still succeed cleanly.
							"native/out/win": "native",
						}
					: {}),
		},
		// Ignore Vite output in watch mode — HMR handles view rebuilds separately
		watchIgnore: ["dist/**", "native/out/**"],
		mac: {
			bundleCEF: false,
			// Rendered from assets/icon/*.svg by `bun run icon`.
			icons: `${icon}.iconset`,
		},
		linux: {
			bundleCEF: false,
			icon: `${icon}.png`,
		},
		win: {
			bundleCEF: false,
			// The .ico conversion takes at most 256x256.
			icon: `${icon}.iconset/icon_256x256.png`,
		},
	},
} satisfies ElectrobunConfig;
