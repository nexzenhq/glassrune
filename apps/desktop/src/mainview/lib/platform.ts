export type Platform = "macos" | "windows" | "linux";

/** Detect the desktop platform from the webview user agent. */
export function detectPlatform(): Platform {
	if (typeof navigator === "undefined") return "linux";
	const ua = navigator.userAgent;
	if (/Mac|iPhone|iPad|iPod/i.test(ua)) return "macos";
	if (/Win/i.test(ua)) return "windows";
	return "linux";
}

export const isMac = detectPlatform() === "macos";

/** Shortcut hint for the platform's main modifier: `⌘P` on macOS, `Ctrl+P` elsewhere. */
export const shortcutHint = (key: string) => (isMac ? `⌘${key}` : `Ctrl+${key}`);

/** macOS draws its traffic lights over the page. Elsewhere the page draws its
 *  own window buttons (components/window-controls.tsx). */
export const HAS_WINDOW_CONTROLS = !isMac;

/** Space the chrome row leaves for window buttons on each side, in pixels. */
export const CHROME_INSET = isMac ? { left: 92, right: 12 } : { left: 12, right: 150 };

/** Set by the main process when the window has no blur behind it (Windows 10). */
export const IS_SOLID_WINDOW =
	typeof location !== "undefined" && new URLSearchParams(location.search).has("solid");
