/**
 * Live sites behind the page, drawn by native/macos/site_views.m. This is the
 * one thing the page asks of the system without going through Bun: positions
 * change on every frame of a pan. Both sides of the contract are here and in
 * that file.
 */
import { z } from "zod";

export interface SiteView {
	id: string;
	url: string;
	referrer?: string;
	/** Where it shows, in the window's CSS pixels. */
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
			/** Bottom to top. A site that is missing closes. */
			views: SiteView[];
			/** Sites show only here. */
			clip: Rect;
			/** The site in use. It gets the keyboard, and the mouse above it. */
			active: string | null;
			/** Parts of the page over the active site that keep their clicks. */
			covered: Rect[];
	  }
	| { type: "snapshot"; id: string; width: number }
	| { type: "playing" }
	| { type: "reload" | "toggle-video"; id: string }
	/** Whether images dropped from Finder go to the page. */
	| { type: "take-images"; on: boolean };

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

/** Only macOS has them. */
export const hasSiteViews = () => getHandler() !== undefined;

const send = async (request: SiteRequest) => getHandler()?.postMessage(request);

const report = (cause: unknown) => console.error("A live site request failed.", cause);

export const syncSites = (sync: Omit<Extract<SiteRequest, { type: "sync" }>, "type">) =>
	void send({ type: "sync", ...sync }).catch(report);

export const closeSites = () =>
	syncSites({
		views: [],
		clip: { x: 0, y: 0, width: 0, height: 0 },
		active: null,
		covered: [],
	});

export const reloadSite = (id: string) => void send({ type: "reload", id }).catch(report);
export const toggleVideo = (id: string) =>
	void send({ type: "toggle-video", id }).catch(report);
export const takeDroppedImages = (on: boolean) =>
	void send({ type: "take-images", on }).catch(report);

/** A picture of a loaded site as a `data:` URL, or `null`. */
export const snapshotSite = async (id: string, width: number) =>
	z
		.string()
		.nullable()
		.catch(null)
		.parse(await send({ type: "snapshot", id, width }));

/** The sites that play sound or video now. */
export const getPlayingSites = async () =>
	z
		.array(z.string())
		.catch([])
		.parse(await send({ type: "playing" }));

const eventSchema = z.discriminatedUnion("type", [
	z.object({ type: z.literal("loaded"), id: z.string(), title: z.string() }),
	/** `exit` and `reload`: Escape and the reload shortcut, pressed in the site. */
	z.object({ type: z.enum(["failed", "exit", "reload"]), id: z.string() }),
	/** An X post's card. */
	z.object({ type: z.literal("height"), id: z.string(), height: z.number() }),
]);
export type SiteEvent = z.infer<typeof eventSchema>;

export const listenToSites = (listener: (event: SiteEvent) => void) => {
	const handle = (event: Event) => {
		const parsed = eventSchema.safeParse((event as CustomEvent<unknown>).detail);
		if (parsed.success) listener(parsed.data);
	};
	window.addEventListener("glassrune-site", handle);
	return () => window.removeEventListener("glassrune-site", handle);
};
