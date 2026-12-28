/** Bridge to native live sites behind the page (macOS WKWebView, Windows WebView2). */

import { invoke, listen, sendMessage } from "./native";

export interface SiteView {
	id: string;
	url: string;
	referrer?: string;
	x: number;
	y: number;
	width: number;
	height: number;
	/** The page is laid out `width / scale` wide. */
	scale: number;
	radius: number;
}

interface Rect {
	x: number;
	y: number;
	width: number;
	height: number;
}

type SiteRequest =
	| {
			type: "sync";
			views: SiteView[];
			clip: Rect;
			active: string | null;
			/** Parts of the page over the active site that keep their own clicks. */
			covered: Rect[];
	  }
	| { type: "snapshot"; id: string; width: number }
	| { type: "reload" | "toggle-video"; id: string }
	/** Whether images dropped from Finder go to the page. */
	| { type: "take-images"; on: boolean };

export type SiteEvent =
	| { type: "loaded"; id: string; title: string }
	| { type: "failed" | "exit" | "reload"; id: string }
	| { type: "height"; id: string; height: number }
	| { type: "playing"; id: string; playing: boolean };

declare global {
	interface Window {
		webkit?: {
			messageHandlers?: {
				glassruneSites?: { postMessage: (request: SiteRequest) => Promise<unknown> };
			};
		};
	}
}

const getMacHandler = () =>
	typeof window === "undefined"
		? undefined
		: window.webkit?.messageHandlers?.glassruneSites;

const hasWindowsBridge = () =>
	typeof location !== "undefined" &&
	new URLSearchParams(location.search).has("siteViews");

export const hasSiteViews = () => getMacHandler() !== undefined || hasWindowsBridge();

const fireMac = (request: SiteRequest) =>
	void getMacHandler()
		?.postMessage(request)
		.catch((cause) => console.error("A live site request failed.", cause));

export const syncSites = (sync: Omit<Extract<SiteRequest, { type: "sync" }>, "type">) => {
	if (getMacHandler()) fireMac({ type: "sync", ...sync });
	else if (hasWindowsBridge())
		sendMessage("site_views_sync", { json: JSON.stringify(sync) });
};

export const closeSites = () =>
	syncSites({
		views: [],
		clip: { x: 0, y: 0, width: 0, height: 0 },
		active: null,
		covered: [],
	});

export const reloadSite = (id: string) => {
	if (getMacHandler()) fireMac({ type: "reload", id });
	else if (hasWindowsBridge()) sendMessage("site_views_reload", { id });
};

export const toggleVideo = (id: string) => {
	if (getMacHandler()) fireMac({ type: "toggle-video", id });
	else if (hasWindowsBridge()) sendMessage("site_views_toggle_video", { id });
};

export const takeDroppedImages = (on: boolean) => {
	if (getMacHandler()) fireMac({ type: "take-images", on });
};

export const snapshotSite = async (id: string, width: number) => {
	const mac = getMacHandler();
	if (mac) {
		const result = await mac.postMessage({ type: "snapshot", id, width });
		return typeof result === "string" ? result : null;
	}
	if (!hasWindowsBridge()) return null;
	try {
		const result = await invoke("site_views_snapshot", { id, width });
		return typeof result === "string" ? result : null;
	} catch {
		return null;
	}
};

const parseEvent = (detail: unknown): SiteEvent | null => {
	if (!detail || typeof detail !== "object") return null;
	const { type, id, title, height, playing } = detail as Record<string, unknown>;
	if (typeof id !== "string") return null;
	if (type === "loaded" && typeof title === "string") return { type, id, title };
	if (type === "height" && typeof height === "number") return { type, id, height };
	if (type === "playing" && typeof playing === "boolean") return { type, id, playing };
	if (type === "failed" || type === "exit" || type === "reload") return { type, id };
	return null;
};

export const listenToSites = (listener: (event: SiteEvent) => void) => {
	const handle = (event: Event) => {
		const parsed = parseEvent((event as CustomEvent<unknown>).detail);
		if (parsed) listener(parsed);
	};
	window.addEventListener("glassrune-site", handle);
	let unlistenRpc: (() => void) | undefined;
	let disposed = false;
	if (hasWindowsBridge()) {
		void listen<unknown>("site_views:event", ({ payload }) => {
			const parsed = parseEvent(payload);
			if (parsed) listener(parsed);
		}).then((stop) => {
			if (disposed) stop();
			else unlistenRpc = stop;
		});
	}
	return () => {
		disposed = true;
		window.removeEventListener("glassrune-site", handle);
		unlistenRpc?.();
	};
};
