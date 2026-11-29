import type { ElectrobunConfig } from "electrobun";

export default {
	app: {
		name: "Glassrune",
		identifier: "dev.ardzero.glassrune",
		version: "0.1.0",
	},
	scripts: {
		preBuild: "scripts/build-native.ts",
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
			// Native window effects (vibrancy, min size), built by preBuild.
			"native/out/libglassrune.dylib": "native/libglassrune.dylib",
		},
		// Ignore Vite output in watch mode — HMR handles view rebuilds separately
		watchIgnore: ["dist/**", "native/out/**"],
		mac: {
			bundleCEF: false,
		},
		linux: {
			bundleCEF: false,
		},
		win: {
			bundleCEF: false,
		},
	},
} satisfies ElectrobunConfig;
