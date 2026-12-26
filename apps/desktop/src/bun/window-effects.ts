// Native window effects Electrobun 2.0.7 doesn't expose (background blur,
// content min size, shadow on transparent windows). The macOS ones are backed
// by native/macos/window_effects.m, compiled by scripts/build-native.ts and
// copied into the bundle at app/native/libglassrune.dylib. The Windows ones
// call system DLLs directly.

import { dlopen, FFIType, type Pointer } from "bun:ffi";
import { existsSync } from "node:fs";
import { release } from "node:os";
import { resolve } from "node:path";
import { PATHS, type BrowserWindow } from "electrobun/main";

// AppKit enum values (NSVisualEffectView.h).
const VisualEffectMaterial = { HudWindow: 13 } as const;
const VisualEffectState = {
	FollowsWindowActiveState: 0,
	Active: 1,
} as const;

const symbols = {
	glassrune_apply_vibrancy: {
		args: [FFIType.ptr, FFIType.i64, FFIType.i64],
		returns: FFIType.bool,
	},
	glassrune_set_content_min_size: {
		args: [FFIType.ptr, FFIType.f64, FFIType.f64],
		returns: FFIType.void,
	},
	glassrune_set_has_shadow: {
		args: [FFIType.ptr, FFIType.bool],
		returns: FFIType.void,
	},
	glassrune_title_bar_double_click: {
		args: [FFIType.ptr],
		returns: FFIType.void,
	},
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
		console.warn(`window-effects: ${path} not found; native effects disabled`);
		lib = null;
		return lib;
	}
	lib = dlopen(path, symbols).symbols;
	return lib;
}

function withPtr(win: BrowserWindow, run: (lib: Lib, ptr: Pointer) => void) {
	const native = load();
	const ptr = win.ptr;
	if (!native || !ptr) return;
	run(native, ptr);
}

/** Writer's `minWidth` / `minHeight` (content size, in points). */
export function setContentMinSize(win: BrowserWindow, width: number, height: number) {
	withPtr(win, (native, ptr) =>
		native.glassrune_set_content_min_size(ptr, width, height),
	);
}

/** Electrobun disables the shadow on transparent windows; Tauri keeps it. */
export function setHasShadow(win: BrowserWindow, hasShadow: boolean) {
	withPtr(win, (native, ptr) => native.glassrune_set_has_shadow(ptr, hasShadow));
}

/** Title-bar double-click on a webview drag region: zoom, minimize or
 *  nothing, per the user's macOS setting. */
export function titleBarDoubleClick(win: BrowserWindow) {
	withPtr(win, (native, ptr) => native.glassrune_title_bar_double_click(ptr));
}

// -- Blur behind the window --

// Windows 11 22H2 added system backdrops (DWMWA_SYSTEMBACKDROP_TYPE).
const ACRYLIC_BUILD = 22621;
const DWMWA_SYSTEMBACKDROP_TYPE = 38;
const DWMSBT_ACRYLIC = 3;
const WM_NCACTIVATE = 0x0086;

const wide = (text: string) => Buffer.from(`${text}\0`, "utf16le");

/** True on Windows builds that can draw an Acrylic backdrop behind the window. */
export function canUseAcrylic() {
	return process.platform === "win32" && Number(release().split(".")[2]) >= ACRYLIC_BUILD;
}

/** Makes WebView2 paint a transparent page background. Must run before the
 *  first webview is created. */
export function allowTransparentWebView() {
	const kernel = dlopen("kernel32.dll", {
		SetEnvironmentVariableW: {
			args: [FFIType.ptr, FFIType.ptr],
			returns: FFIType.i32,
		},
	});
	// WebView2 reads this when it creates a webview; alpha 0 is the only
	// see-through value it allows.
	kernel.symbols.SetEnvironmentVariableW(
		wide("WEBVIEW2_DEFAULT_BACKGROUND_COLOR"),
		wide("0"),
	);
	kernel.close();
}

const openWindowsLibs = () => ({
	dwm: dlopen("dwmapi.dll", {
		DwmExtendFrameIntoClientArea: {
			args: [FFIType.ptr, FFIType.ptr],
			returns: FFIType.i32,
		},
		DwmSetWindowAttribute: {
			args: [FFIType.ptr, FFIType.u32, FFIType.ptr, FFIType.u32],
			returns: FFIType.i32,
		},
	}).symbols,
	user32: dlopen("user32.dll", {
		ClientToScreen: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
		GetClientRect: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
		GetForegroundWindow: { args: [], returns: FFIType.ptr },
		GetMonitorInfoW: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
		GetWindowRect: { args: [FFIType.ptr, FFIType.ptr], returns: FFIType.i32 },
		IsIconic: { args: [FFIType.ptr], returns: FFIType.i32 },
		IsZoomed: { args: [FFIType.ptr], returns: FFIType.i32 },
		MonitorFromWindow: { args: [FFIType.ptr, FFIType.u32], returns: FFIType.ptr },
		SetWindowPos: {
			args: [
				FFIType.ptr,
				FFIType.ptr,
				FFIType.i32,
				FFIType.i32,
				FFIType.i32,
				FFIType.i32,
				FFIType.u32,
			],
			returns: FFIType.i32,
		},
		PostMessageW: {
			args: [FFIType.ptr, FFIType.u32, FFIType.u64, FFIType.i64],
			returns: FFIType.i32,
		},
	}).symbols,
});
let windowsLibs: ReturnType<typeof openWindowsLibs> | undefined;

function windowsBackdrop(win: BrowserWindow) {
	windowsLibs ??= openWindowsLibs();
	const { dwm, user32 } = windowsLibs;
	let keepWhenInactive = false;
	if (win.ptr) {
		// Margins of -1 extend the frame over the whole window, so the backdrop
		// shows through the page.
		dwm.DwmExtendFrameIntoClientArea(win.ptr, new Int32Array([-1, -1, -1, -1]));
		const failed = dwm.DwmSetWindowAttribute(
			win.ptr,
			DWMWA_SYSTEMBACKDROP_TYPE,
			new Int32Array([DWMSBT_ACRYLIC]),
			4,
		);
		if (failed) console.warn(`window-effects: Acrylic not applied (HRESULT ${failed})`);
	}
	// Windows swaps Acrylic for a solid color once the frame turns inactive.
	// Marking the frame active again keeps the system blur, with no timer or
	// redraw of our own. Minimizing also blurs, and doing this then would leave
	// the restored window drawn as inactive.
	const setFrameActive = (active: boolean) => {
		if (win.ptr && !user32.IsIconic(win.ptr))
			user32.PostMessageW(win.ptr, WM_NCACTIVATE, active ? 1 : 0, 0);
	};
	win.on("blur", () => {
		if (keepWhenInactive) setFrameActive(true);
	});
	return (always: boolean) => {
		const changed = always !== keepWhenInactive;
		keepWhenInactive = always;
		// The setting can change from another window. A window already in the
		// background gets no blur event, so redraw its frame now.
		if (changed && user32.GetForegroundWindow() !== win.ptr) setFrameActive(always);
	};
}

const MONITOR_DEFAULTTONEAREST = 2;
const SWP_NOZORDER = 0x0004;
const SWP_NOACTIVATE = 0x0010;
// Posts the move to the window's own thread instead of waiting on it.
const SWP_ASYNCWINDOWPOS = 0x4000;

/** Electrobun maximizes the frameless Windows window to the whole monitor,
 *  over the taskbar. Fits a maximized window's client area back into the
 *  monitor's work area; the window stays maximized and restores as before. */
export function keepMaximizedInWorkArea(win: BrowserWindow) {
	if (process.platform !== "win32") return;
	windowsLibs ??= openWindowsLibs();
	const { user32 } = windowsLibs;
	win.on("resize", () => {
		const hwnd = win.ptr;
		if (!hwnd || !user32.IsZoomed(hwnd)) return;
		// MONITORINFO: cbSize, rcMonitor, rcWork, dwFlags.
		const monitor = new Int32Array(10);
		monitor[0] = monitor.byteLength;
		const found = user32.GetMonitorInfoW(
			user32.MonitorFromWindow(hwnd, MONITOR_DEFAULTTONEAREST),
			monitor,
		);
		const outer = new Int32Array(4);
		const client = new Int32Array(4);
		const origin = new Int32Array(2);
		if (
			!found ||
			!user32.GetWindowRect(hwnd, outer) ||
			!user32.GetClientRect(hwnd, client) ||
			!user32.ClientToScreen(hwnd, origin)
		)
			return;
		const [workLeft, workTop, workRight, workBottom] = monitor.subarray(5, 9);
		const [left, top] = origin;
		const right = left + client[2];
		const bottom = top + client[3];
		if (left >= workLeft && top >= workTop && right <= workRight && bottom <= workBottom)
			return;
		// Keep the invisible frame the window has around its client area.
		const x = workLeft - (left - outer[0]);
		const y = workTop - (top - outer[1]);
		user32.SetWindowPos(
			hwnd,
			null,
			x,
			y,
			workRight + (outer[2] - right) - x,
			workBottom + (outer[3] - bottom) - y,
			SWP_NOZORDER | SWP_NOACTIVATE | SWP_ASYNCWINDOWPOS,
		);
	});
}

function macBackdrop(win: BrowserWindow) {
	return (always: boolean) =>
		withPtr(win, (native, ptr) => {
			const state = always
				? VisualEffectState.Active
				: VisualEffectState.FollowsWindowActiveState;
			if (!native.glassrune_apply_vibrancy(ptr, VisualEffectMaterial.HudWindow, state)) {
				console.warn("window-effects: vibrancy not applied (no content view)");
			}
		});
}

/** Blurs what is behind `win`: vibrancy on macOS, Acrylic on Windows 11.
 *  The returned setter says whether the blur stays while the window is in the
 *  background; call it once to apply the starting state. */
export function createBackdrop(win: BrowserWindow): (always: boolean) => void {
	if (process.platform === "darwin") return macBackdrop(win);
	return canUseAcrylic() ? windowsBackdrop(win) : () => {};
}
