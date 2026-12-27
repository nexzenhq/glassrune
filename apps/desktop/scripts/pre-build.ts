// Electrobun preBuild hook. Bundles the update watchdog, which runs outside the
// app, and on macOS compiles native/macos/*.m into a universal dylib that
// src/bun/window-effects.ts and src/bun/app-integration.ts load with bun:ffi.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const out = resolve(root, "native/out/libglassrune.dylib");
mkdirSync(resolve(root, "native/out"), { recursive: true });

await Bun.build({
	entrypoints: [resolve(root, "src/bun/update-watchdog.ts")],
	outdir: resolve(root, "native/out"),
	target: "bun",
});

if (process.platform !== "darwin") {
	console.log("pre-build: not macOS, skipping the native library");
	process.exit(0);
}

const proc = Bun.spawnSync(
	[
		"clang",
		"-dynamiclib",
		"-fobjc-arc",
		"-O2",
		"-mmacosx-version-min=14.0",
		"-arch",
		"arm64",
		"-arch",
		"x86_64",
		"-framework",
		"Cocoa",
		"-framework",
		"WebKit",
		"-framework",
		"QuartzCore",
		"-framework",
		"UniformTypeIdentifiers",
		"-o",
		out,
		resolve(root, "native/macos/window_effects.m"),
		resolve(root, "native/macos/app_integration.m"),
		resolve(root, "native/macos/site_views.m"),
	],
	{ stdout: "inherit", stderr: "inherit" },
);
if (proc.exitCode !== 0) {
	console.error("pre-build: clang failed");
	process.exit(proc.exitCode ?? 1);
}
console.log(`pre-build: ${out}`);
