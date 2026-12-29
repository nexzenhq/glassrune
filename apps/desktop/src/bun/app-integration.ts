// App-level native integrations (macOS dock menu, Finder drops, font families,
// and live sites on macOS via libglassrune.dylib and Windows via glassrune.dll).

import { CString, dlopen, FFIType, JSCallback, type Pointer } from "bun:ffi";
import { existsSync } from "node:fs";
import { resolve } from "node:path";
import { PATHS, type BrowserWindow } from "electrobun/main";
import type { SiteEvent, SiteSyncPayload } from "../shared/rpc";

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

const winSymbols = {
	glassrune_free: { args: [FFIType.ptr], returns: FFIType.void },
	glassrune_site_views_available: { args: [], returns: FFIType.bool },
	glassrune_site_views_has_active: { args: [FFIType.ptr], returns: FFIType.bool },
	glassrune_install_site_views: {
		args: [FFIType.ptr, FFIType.function, FFIType.function],
		returns: FFIType.bool,
	},
	glassrune_site_views_sync: {
		args: [FFIType.ptr, FFIType.cstring],
		returns: FFIType.void,
	},
	glassrune_site_views_reload: {
		args: [FFIType.ptr, FFIType.cstring],
		returns: FFIType.void,
	},
	glassrune_site_views_toggle_video: {
		args: [FFIType.ptr, FFIType.cstring],
		returns: FFIType.void,
	},
	glassrune_site_views_snapshot: {
		args: [FFIType.ptr, FFIType.cstring, FFIType.i32, FFIType.u32],
		returns: FFIType.void,
	},
	glassrune_site_views_close: { args: [FFIType.ptr], returns: FFIType.void },
} as const;

type WinLib = ReturnType<typeof dlopen<typeof winSymbols>>["symbols"];
let winLib: WinLib | null | undefined;

function loadWin(): WinLib | null {
	if (winLib !== undefined) return winLib;
	if (process.platform !== "win32") {
		winLib = null;
		return winLib;
	}
	const path = resolve(PATHS.RESOURCES_FOLDER, "app/native/glassrune.dll");
	if (!existsSync(path)) {
		console.warn(`app-integration: ${path} not found; Windows live sites disabled`);
		winLib = null;
		return winLib;
	}
	try {
		winLib = dlopen(path, winSymbols).symbols;
	} catch (error) {
		console.warn(
			`app-integration: failed to load ${path}; Windows live sites disabled`,
			error,
		);
		winLib = null;
	}
	return winLib;
}

function takeWinString(native: WinLib, ptr: Pointer | null): string | null {
	if (!ptr) return null;
	try {
		return new CString(ptr).toString();
	} finally {
		native.glassrune_free(ptr);
	}
}

function parseSiteEvent(value: unknown): SiteEvent | null {
	if (!value || typeof value !== "object") return null;
	const { type, id, title, height, playing } = value as Record<string, unknown>;
	if (typeof id !== "string") return null;
	if (type === "loaded" && typeof title === "string") return { type, id, title };
	if (type === "height" && typeof height === "number") return { type, id, height };
	if (type === "playing" && typeof playing === "boolean") return { type, id, playing };
	if (type === "failed" || type === "exit" || type === "reload") return { type, id };
	return null;
}

export function hasWindowsSiteViews(): boolean {
	const native = loadWin();
	return native !== null && native.glassrune_site_views_available();
}

export function hasActiveSiteView(win: BrowserWindow): boolean {
	const native = loadWin();
	return native !== null && !!win.ptr && native.glassrune_site_views_has_active(win.ptr);
}

// Persistent Windows FFI callbacks and routing tables.
let winEventCallback: JSCallback | null = null;
let winSnapshotCallback: JSCallback | null = null;
const winSiteEventHandlers = new Map<number, (event: SiteEvent) => void>();
const winPendingSnapshots = new Map<
	number,
	{ hwnd: number; resolve: (value: string | null) => void }
>();
let nextSnapshotSeq = 1;

/** Let the page of `win` show live sites behind its boards (lib/site-views.ts). */
export function installSiteViews(
	win: BrowserWindow,
	onEvent?: (event: SiteEvent) => void,
): boolean {
	if (!win.ptr) return false;
	if (process.platform === "win32") {
		const native = loadWin();
		if (!native) return false;
		const hwndKey = Number(win.ptr);
		if (onEvent) winSiteEventHandlers.set(hwndKey, onEvent);
		winEventCallback ??= new JSCallback(
			(hwndPtr: Pointer, jsonPtr: Pointer) => {
				const raw = takeWinString(native, jsonPtr);
				if (!raw) return;
				try {
					const parsed = parseSiteEvent(JSON.parse(raw));
					if (parsed) winSiteEventHandlers.get(Number(hwndPtr))?.(parsed);
				} catch (error) {
					console.error("app-integration: bad site event payload", error);
				}
			},
			{ args: [FFIType.ptr, FFIType.ptr], returns: FFIType.void, threadsafe: true },
		);
		winSnapshotCallback ??= new JSCallback(
			(reqId: number, dataUrlPtr: Pointer | null) => {
				const key = Number(reqId);
				const pending = winPendingSnapshots.get(key);
				winPendingSnapshots.delete(key);
				const dataUrl = takeWinString(native, dataUrlPtr);
				pending?.resolve(dataUrl);
			},
			{ args: [FFIType.u32, FFIType.ptr], returns: FFIType.void, threadsafe: true },
		);
		const ok = native.glassrune_install_site_views(
			win.ptr,
			winEventCallback,
			winSnapshotCallback,
		);
		if (!ok) winSiteEventHandlers.delete(hwndKey);
		return ok;
	}
	const native = load();
	if (!native) return false;
	return native.glassrune_install_site_views(win.ptr);
}

export function syncSiteViews(win: BrowserWindow, payload: SiteSyncPayload): void {
	const native = loadWin();
	if (!native || !win.ptr) return;
	native.glassrune_site_views_sync(win.ptr, cstr(JSON.stringify(payload)));
}

export function reloadSiteView(win: BrowserWindow, id: string): void {
	const native = loadWin();
	if (!native || !win.ptr) return;
	native.glassrune_site_views_reload(win.ptr, cstr(id));
}

export function toggleSiteVideo(win: BrowserWindow, id: string): void {
	const native = loadWin();
	if (!native || !win.ptr) return;
	native.glassrune_site_views_toggle_video(win.ptr, cstr(id));
}

export function snapshotSiteView(
	win: BrowserWindow,
	id: string,
	width: number,
): Promise<string | null> {
	const native = loadWin();
	const ptr = win.ptr;
	if (!native || !ptr) return Promise.resolve(null);
	const hwnd = Number(ptr);
	const reqId = nextSnapshotSeq;
	nextSnapshotSeq = nextSnapshotSeq >= 0xffff_ffff ? 1 : nextSnapshotSeq + 1;
	return new Promise((resolve) => {
		const timer = setTimeout(() => {
			if (winPendingSnapshots.delete(reqId)) resolve(null);
		}, 5_000);
		winPendingSnapshots.set(reqId, {
			hwnd,
			resolve: (value) => {
				clearTimeout(timer);
				resolve(value);
			},
		});
		native.glassrune_site_views_snapshot(ptr, cstr(id), Math.round(width), reqId);
	});
}

export function closeSiteViews(win: BrowserWindow): void {
	const native = loadWin();
	if (!win.ptr) return;
	const hwnd = Number(win.ptr);
	winSiteEventHandlers.delete(hwnd);
	for (const [reqId, pending] of winPendingSnapshots) {
		if (pending.hwnd !== hwnd) continue;
		winPendingSnapshots.delete(reqId);
		pending.resolve(null);
	}
	native?.glassrune_site_views_close(win.ptr);
}
