// App-level macOS integrations (dock menu, Finder drops, font families, live
// sites), backed by native/macos/app_integration.m and site_views.m in the same dylib as
// window-effects.ts.

import { CString, dlopen, FFIType, JSCallback, type Pointer } from "bun:ffi";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { PATHS, type BrowserWindow } from "electrobun/main";

const symbols = {
	glassrune_free: { args: [FFIType.ptr], returns: FFIType.void },
	glassrune_font_families: { args: [], returns: FFIType.ptr },
	glassrune_dock_menu_install: { args: [FFIType.function], returns: FFIType.bool },
	glassrune_dock_menu_set_items: {
		args: [FFIType.cstring, FFIType.cstring],
		returns: FFIType.void,
	},
	glassrune_install_drop_handler: {
		args: [FFIType.ptr, FFIType.function],
		returns: FFIType.bool,
	},
	glassrune_install_site_views: { args: [FFIType.ptr], returns: FFIType.bool },
} as const;

type Lib = ReturnType<typeof dlopen<typeof symbols>>["symbols"];
let lib: Lib | null | undefined;

function load(): Lib | null {
	if (lib !== undefined) return lib;
	if (process.platform !== "darwin") {
		lib = null;
		return lib;
	}
	const path = resolve(PATHS.RESOURCES_FOLDER, "app/native/libglassrune.dylib");
	if (!existsSync(path)) {
		console.warn(`app-integration: ${path} not found; native integrations disabled`);
		lib = null;
		return lib;
	}
	lib = dlopen(path, symbols).symbols;
	return lib;
}

const cstr = (value: string) => Buffer.from(`${value}\0`, "utf8");

/** Read and free a strdup'd string handed over by the dylib. */
function takeString(native: Lib, ptr: Pointer): string {
	try {
		return new CString(ptr).toString();
	} finally {
		native.glassrune_free(ptr);
	}
}

/** GDI+ knows every installed family. Runs once per launch (backend/fonts.ts caches it). */
function windowsFontFamilies(): string[] {
	const { stdout } = Bun.spawnSync([
		"powershell.exe",
		"-NoProfile",
		"-Command",
		"[Console]::OutputEncoding = [Text.Encoding]::UTF8; Add-Type -AssemblyName System.Drawing; (New-Object System.Drawing.Text.InstalledFontCollection).Families.Name",
	]);
	return stdout.toString().split(/\r?\n/).filter(Boolean);
}

/** Installed font family names, unsorted (see backend/fonts.ts). */
export function nativeFontFamilies(): string[] {
	if (process.platform === "win32") return windowsFontFamilies();
	const native = load();
	if (!native) return [];
	const ptr = native.glassrune_font_families();
	if (!ptr) return [];
	return takeString(native, ptr as Pointer)
		.split("\n")
		.filter((name) => name !== "");
}

// JSCallbacks must outlive the native code holding them.
let dockCallback: JSCallback | null = null;
let dropCallback: JSCallback | null = null;
let dropHandler: ((windowPtr: number, paths: string[]) => void) | null = null;

/** Writer's dock_menu.rs: recent workspaces above the built-in Dock items. */
export function installDockMenu(onOpen: (path: string) => void): boolean {
	const native = load();
	if (!native) return false;
	dockCallback ??= new JSCallback(
		(pathPtr: Pointer) => onOpen(takeString(native, pathPtr)),
		{ args: [FFIType.ptr], returns: FFIType.void, threadsafe: true },
	);
	const ok = native.glassrune_dock_menu_install(dockCallback);
	if (!ok) console.warn("app-integration: Dock menu not installed (no app delegate)");
	return ok;
}

export function setDockMenuItems(items: { title: string; path: string }[]) {
	const native = load();
	if (!native) return;
	// Newlines can't appear in the payload's separators; such paths are dropped.
	const safe = items.filter(
		(item) => !item.path.includes("\n") && !item.title.includes("\n"),
	);
	native.glassrune_dock_menu_set_items(
		cstr(safe.map((item) => item.title).join("\n")),
		cstr(safe.map((item) => item.path).join("\n")),
	);
}

/** Route Finder drops on `win` to `onDrop` (Tauri's WindowEvent::DragDrop). */
export function installDropHandler(
	win: BrowserWindow,
	onDrop: (windowPtr: number, paths: string[]) => void,
): boolean {
	const native = load();
	const ptr = win.ptr;
	if (!native || !ptr) return false;
	dropHandler = onDrop;
	dropCallback ??= new JSCallback(
		(windowPtr: Pointer, pathsPtr: Pointer) => {
			let paths: string[] = [];
			try {
				const parsed: unknown = JSON.parse(takeString(native, pathsPtr));
				if (Array.isArray(parsed))
					paths = parsed.filter((p): p is string => typeof p === "string");
			} catch (error) {
				console.error("app-integration: bad drop payload", error);
			}
			dropHandler?.(Number(windowPtr), paths);
		},
		{ args: [FFIType.ptr, FFIType.ptr], returns: FFIType.void, threadsafe: true },
	);
	return native.glassrune_install_drop_handler(ptr, dropCallback);
}

/** Let the page of `win` show live sites behind its boards (lib/site-views.ts). */
export function installSiteViews(win: BrowserWindow): boolean {
	const native = load();
	if (!native || !win.ptr) return false;
	return native.glassrune_install_site_views(win.ptr);
}
