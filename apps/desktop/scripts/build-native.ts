// Electrobun preBuild hook: compile native/macos/*.m into a universal dylib
// that src/bun/window-effects.ts and src/bun/app-integration.ts load with
// bun:ffi.
import { mkdirSync } from "node:fs";
import { resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const out = resolve(root, "native/out/libglassrune.dylib");
mkdirSync(resolve(root, "native/out"), { recursive: true });

if (process.platform !== "darwin") {
  console.log("build-native: not macOS, skipping");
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
    "-o",
    out,
    resolve(root, "native/macos/window_effects.m"),
    resolve(root, "native/macos/app_integration.m"),
  ],
  { stdout: "inherit", stderr: "inherit" },
);
if (proc.exitCode !== 0) {
  console.error("build-native: clang failed");
  process.exit(proc.exitCode ?? 1);
}
console.log(`build-native: ${out}`);
