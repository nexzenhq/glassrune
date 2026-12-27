/**
 * Excalidraw loads its fonts from here (`scripts/vite-excalidraw.ts`) instead of
 * a CDN. Must be imported before Excalidraw, which reads it when it registers
 * its fonts.
 */
declare global {
	interface Window {
		EXCALIDRAW_ASSET_PATH?: string | string[];
	}
}

window.EXCALIDRAW_ASSET_PATH = new URL("assets/excalidraw/", location.href).href;

export {};
