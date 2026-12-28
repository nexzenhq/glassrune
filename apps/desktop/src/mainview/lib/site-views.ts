/** Direct bridge to native/macos/site_views.m for live sites behind the page. */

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

const getHandler = () =>
	typeof window === "undefined"
		? undefined
		: window.webkit?.messageHandlers?.glassruneSites;

export const hasSiteViews = () => getHandler() !== undefined;
const send = async (request: SiteRequest) => getHandler()?.postMessage(request);
const fire = (request: SiteRequest) =>
	void send(request).catch((cause) =>
		console.error("A live site request failed.", cause),
	);

export const syncSites = (sync: Omit<Extract<SiteRequest, { type: "sync" }>, "type">) =>
	fire({ type: "sync", ...sync });

export const closeSites = () =>
	syncSites({
		views: [],
		clip: { x: 0, y: 0, width: 0, height: 0 },
		active: null,
		covered: [],
	});

export const reloadSite = (id: string) => fire({ type: "reload", id });
export const toggleVideo = (id: string) => fire({ type: "toggle-video", id });
export const takeDroppedImages = (on: boolean) => fire({ type: "take-images", on });

export const snapshotSite = async (id: string, width: number) => {
	const result = await send({ type: "snapshot", id, width });
	return typeof result === "string" ? result : null;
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
	return () => window.removeEventListener("glassrune-site", handle);
};
