// Electrobun preBuild hook. Bundles the update watchdog, which runs outside the
// app, compiles native/macos/*.m into a universal dylib on macOS, and compiles
// native/win/site_views.cpp into glassrune.dll on Windows.
import { existsSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const outDir = resolve(root, "native/out");
mkdirSync(outDir, { recursive: true });

await Bun.build({
	entrypoints: [resolve(root, "src/bun/update-watchdog.ts")],
	outdir: outDir,
	target: "bun",
});

if (process.platform === "darwin") {
	const out = resolve(outDir, "libglassrune.dylib");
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
} else if (process.platform === "win32") {
	const out = resolve(outDir, "glassrune.dll");
	const src = resolve(root, "native/win/site_views.cpp");
	const clArgs = [
		"/nologo",
		"/LD",
		"/O2",
		"/EHsc",
		"/std:c++17",
		"/DUNICODE",
		"/D_UNICODE",
		`"${src}"`,
		`/Fe:"${out}"`,
		`/Fo:"${resolve(outDir, "site_views.obj")}"`,
		"user32.lib",
		"gdi32.lib",
		"ole32.lib",
		"shell32.lib",
		"dcomp.lib",
		"dwmapi.lib",
	].join(" ");

	const vswhere = join(
		process.env["ProgramFiles(x86)"] ?? "C:\\Program Files (x86)",
		"Microsoft Visual Studio",
		"Installer",
		"vswhere.exe",
	);
	let vcvars: string | null = null;
	if (existsSync(vswhere)) {
		const found = Bun.spawnSync([
			vswhere,
			"-latest",
			"-products",
			"*",
			"-requires",
			"Microsoft.VisualStudio.Component.VC.Tools.x86.x64",
			"-property",
			"installationPath",
		]);
		const installPath = found.stdout.toString().trim();
		const candidate = installPath
			? join(installPath, "VC", "Auxiliary", "Build", "vcvars64.bat")
			: "";
		if (candidate && existsSync(candidate)) vcvars = candidate;
	}

	const bat = join(outDir, "build-native.cmd");
	const lines = [
		"@echo off",
		...(vcvars ? [`call "${vcvars}" >nul || exit /b 1`] : []),
		`cl ${clArgs}`,
	];
	writeFileSync(bat, `${lines.join("\r\n")}\r\n`);
	let proc;
	try {
		proc = Bun.spawnSync(["cmd.exe", "/d", "/c", bat], {
			stdout: "inherit",
			stderr: "inherit",
		});
	} finally {
		rmSync(bat, { force: true });
	}
	if (proc.exitCode !== 0) {
		console.error("pre-build: MSVC compilation of glassrune.dll failed");
		process.exit(proc.exitCode ?? 1);
	}
	console.log(`pre-build: ${out}`);
} else {
	console.log("pre-build: no native library for this platform");
}
