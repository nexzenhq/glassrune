import type { ElectrobunConfig } from "electrobun";

export default {
	app: {
		name: "Glassrune",
		identifier: "dev.ardzero.glassrune",
		version: "0.1.0",
		// Writer's bundle fileAssociations (folders are added to Info.plist by
		// scripts/post-wrap.ts; Electrobun only takes extensions).
		fileAssociations: [
			{ ext: ["md", "markdown"], name: "Markdown Document", role: "Editor" },
		],
	},
	runtime: {
		// macOS: the main window hides on close and the app stays in the Dock.
		exitOnLastWindowClosed: process.platform !== "darwin",
	},
	scripts: {
		preBuild: "scripts/build-native.ts",
		postBuild: "scripts/post-build.ts",
	},
	build: {
		mainProcess: "bun",
		bun: {
			entrypoint: "src/bun/index.ts",
		},
		// Vite builds to dist/, we copy from there
		copy: {
			"dist/index.html": "views/mainview/index.html",
			"dist/assets": "views/mainview/assets",
			...(process.platform === "darwin"
				? {
						// Native window effects (vibrancy, min size), built by preBuild.
						"native/out/libglassrune.dylib": "native/libglassrune.dylib",
						// The `glassrune` shell launcher (Writer's writer_cli.rs).
						"cli/glassrune": "cli/glassrune",
					}
				: {}),
		},
		// Ignore Vite output in watch mode — HMR handles view rebuilds separately
		watchIgnore: ["dist/**", "native/out/**"],
		mac: {
			bundleCEF: false,
			// Rendered from assets/icon/icon.svg by `bun run icon`.
			icons: "assets/icon/icon.iconset",
		},
		linux: {
			bundleCEF: false,
			icon: "assets/icon/icon.png",
		},
		win: {
			bundleCEF: false,
			// The .ico conversion takes at most 256x256.
			icon: "assets/icon/icon.iconset/icon_256x256.png",
		},
	},
} satisfies ElectrobunConfig;
