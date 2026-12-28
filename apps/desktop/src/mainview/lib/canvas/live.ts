/**
 * Unified site underlay, native live-site lifecycle, and player click/hint
 * manager. One `Map<id, SiteEntry>` owns geometry, DOM nodes, live status and
 * deadlines: one board-wide timer, zero polling, zero pan-time layout reflows.
 */
import type {
	ExcalidrawElement,
	OrderedExcalidrawElement,
} from "@excalidraw/excalidraw/element/types";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { useEditorNoticeStore } from "@/components/editor-area/editor-notice-store";
import {
	closeSites,
	hasSiteViews,
	listenToSites,
	reloadSite as reloadView,
	snapshotSite,
	syncSites,
	toggleVideo,
	type SiteEvent,
	type SiteView,
} from "@/lib/site-views";
import type { CanvasView } from "./board-file";
import {
	syncBoard,
	useCanvasPrefs,
	type BoardStore,
	type SiteStatus,
} from "./board-store";
import {
	chooseLiveSites,
	getPlayer,
	IDLE_UNLOAD_MS,
	LIVE_PRIORITY,
	OFFSCREEN_UNLOAD_MS,
	PLAYER_REFERRER,
	radiusOf,
	toAdoptedData,
	toDisjointHoles,
	toHolePath,
	toShownPage,
	toSite,
	type Hole,
	type Player,
	type SiteData,
} from "./site-data";
import {
	acquireSitePictures,
	getSitePicture,
	releaseSitePictures,
	saveSitePicture,
} from "./site-pictures";

export interface UnderlaySite {
	id: string;
	data: SiteData;
}

interface SiteEntry extends UnderlaySite {
	x: number;
	y: number;
	width: number;
	height: number;
	angle: number;
	opacity: number;
	link: string | null;
	customData: Record<string, unknown> | undefined;
	layer: number;
	player: Player | null;
	nodes: Set<HTMLElement>;
	status?: SiteStatus;
	liveUrl?: string;
	leaving?: boolean;
	capturedAt?: number;
	reloadOnLoad?: boolean;
	pictureReady: boolean;
	/** Numeric deadlines (epoch ms, 0 = inactive), driven by one shared board timer. */
	slowAt: number;
	reloadUntil: number;
	captureAt: number;
}

const MIN_LIVE_WIDTH = 120;
const PICTURE_WIDTH = 960;

const toLocal = (p: SiteEntry, px: number, py: number) => {
	const dx = px - p.x - p.width / 2;
	const dy = py - p.y - p.height / 2;
	if (!p.angle) return { x: dx, y: dy };
	const c = Math.cos(-p.angle);
	const s = Math.sin(-p.angle);
	return { x: dx * c - dy * s, y: dx * s + dy * c };
};

const setClip = (el: HTMLElement, path: string, cache: WeakMap<HTMLElement, string>) => {
	if (cache.get(el) === path) return;
	cache.set(el, path);
	el.style.clipPath = path;
};

const sameViews = (a: readonly SiteView[], b: readonly SiteView[]) =>
	a.length === b.length &&
	a.every((x, i) => {
		const y = b[i]!;
		return (
			x.id === y.id &&
			x.url === y.url &&
			Math.abs(x.x - y.x) < 0.25 &&
			Math.abs(x.y - y.y) < 0.25 &&
			Math.abs(x.width - y.width) < 0.25 &&
			Math.abs(x.height - y.height) < 0.25 &&
			Math.abs(x.scale - y.scale) < 0.002 &&
			Math.abs(x.radius - y.radius) < 0.25
		);
	});

/** One set of native WKWebViews per window; tracks which board owns them. */
let shownBoard: object | undefined;

export const createSitesManager = () => {
	const entries = new Map<string, SiteEntry>();
	const unclipped = new WeakSet<HTMLElement>();
	const clipCache = new WeakMap<HTMLElement, string>();
	const worlds = new Set<HTMLElement>();
	let stack: SiteEntry[] = [];
	let shown: ReadonlySet<string> = new Set();
	let disjointHoles: readonly Hole[] = [];
	let view: CanvasView = { scrollX: 0, scrollY: 0, zoom: 1 };
	let lastZoom = -1;

	const toHole = (e: SiteEntry): Hole => ({
		x: e.x,
		y: e.y,
		width: e.width,
		height: e.height,
		radius: radiusOf(e.data),
	});

	const placeNode = (e: SiteEntry) => {
		const t = `translate3d(${e.x}px, ${e.y}px, 0)${e.angle ? ` rotate(${e.angle}rad)` : ""}`;
		const opacity = String(e.opacity / 100);
		const z = String(e.layer);
		for (const { style } of e.nodes) {
			style.width = `${e.width}px`;
			style.height = `${e.height}px`;
			style.transform = t;
			style.opacity = opacity;
			style.zIndex = z;
		}
	};

	const rebuildHoles = () => {
		const shownItems: { hole: Hole; layer: number }[] = [];
		let highestShown = 0;
		for (const id of shown) {
			const e = entries.get(id);
			if (!e) continue;
			shownItems.push({ hole: toHole(e), layer: e.layer });
			if (e.layer > highestShown) highestShown = e.layer;
		}
		disjointHoles =
			shownItems.length > 0 ? toDisjointHoles(shownItems.map((item) => item.hole)) : [];
		for (const e of stack) {
			let path = "";
			if (e.layer < highestShown) {
				const above = shownItems
					.filter((item) => item.layer > e.layer)
					.map((item) => item.hole);
				if (above.length > 0) {
					path = toHolePath(above, null, (x, y) => {
						const pt = toLocal(e, x, y);
						return [pt.x + e.width / 2, pt.y + e.height / 2];
					});
				}
			}
			for (const node of e.nodes)
				if (!unclipped.has(node)) setClip(node, path, clipCache);
		}
	};

	const placeWorld = (forceZoom = false) => {
		const { scrollX, scrollY, zoom } = view;
		const zoomChanged = forceZoom || zoom !== lastZoom;
		lastZoom = zoom;
		const t = `scale(${zoom}) translate(${scrollX}px, ${scrollY}px)`;
		for (const { style } of worlds) {
			style.transform = t;
			// Skip --zoom during pure pan so SiteLinks avoid CSS calc recalculation.
			if (zoomChanged) style.setProperty("--zoom", String(zoom));
		}
	};

	let bound: {
		api: ExcalidrawImperativeAPI;
		root: HTMLElement;
		backdrop: HTMLElement;
		store: BoardStore;
		isDark: () => boolean;
		onLoad: (id: string, title: string) => void;
		onPostHeight: (id: string, height: number) => void;
		onKey: (key: "exit" | "reload", id: string) => void;
		getElementAt: (x: number, y: number) => ExcalidrawElement | null;
		onInteract: (id: string) => void;
	} | null = null;

	const self = {};
	let active = false;
	let destroyed = false;
	let hasViews = false;
	let liveCount = 0;
	let frame: number | undefined;
	let wakeTimer: ReturnType<typeof setTimeout> | undefined;
	let needChoose = false;
	let lastChooseAt = 0;

	// Session-wide deadlines (0 = inactive), all served by `wakeTimer`.
	let chooseAt = 0;
	let hoverAt = 0;
	let openAt = 0;
	let openId = "";

	// `[data-window-tint]` only lives on static shell elements, so resize invalidation is exact.
	let paneRect: DOMRect | null = null;
	let surfaceRects: { surface: HTMLElement; rect: DOMRect }[] | null = null;
	// Safe without comparing `clip` because `invalidateRects()` clears `lastSent` on every resize.
	let lastSent: { views: SiteView[]; active: string | null; coveredLen: number } | null =
		null;

	let live: ReadonlyMap<string, number> = new Map();
	const ownedPictures = new Set<string>();
	const usedVideos = new Set<string>();
	const playing = new Set<string>();
	let hoveredId: string | undefined;
	let hoverCandidate: string | undefined;
	let pressedAt = { clientX: 0, clientY: 0 };
	let dragged = false;
	let activatedAt = 0;
	let cleanupBound: (() => void) | undefined;

	const getInteractiveId = () => bound?.store.getState().interactiveId ?? "";
	const isShown = (e: SiteEntry) => e.status === "loaded" || e.status === "reloading";
	const canBeLive = (id: string) => {
		const e = entries.get(id);
		return hasSiteViews() && e?.angle === 0 && e.opacity === 100;
	};
	const syncStatuses = () => {
		if (!bound) return;
		const out: Record<string, SiteStatus> = {};
		let count = 0;
		for (const e of entries.values()) {
			if (!e.status) continue;
			out[e.id] = e.status;
			count++;
		}
		liveCount = count;
		syncBoard(bound.store, { sites: out });
	};
	const setHasViews = (has: boolean) => {
		if (has === hasViews) return;
		hasViews = has;
		document.documentElement.toggleAttribute("data-live-sites", has);
	};
	const invalidateRects = () => {
		paneRect = null;
		surfaceRects = null;
		lastSent = null;
	};
	const clearEntryLive = (e: SiteEntry, publish = true) => {
		const had = e.status !== undefined;
		e.status = e.liveUrl = e.capturedAt = undefined;
		e.leaving = e.reloadOnLoad = false;
		e.slowAt = e.reloadUntil = e.captureAt = 0;
		playing.delete(e.id);
		if (had && publish) syncStatuses();
	};

	const capture = async (id: string, force = false) => {
		const e = entries.get(id);
		if (!bound || !e || !isShown(e) || e.player?.thumbnail) return;
		if (!force && Date.now() - (e.capturedAt ?? 0) < 3_000) return;
		const page = toShownPage(e.data, bound.isDark());
		const w = Math.round(e.player ? Math.min(e.width * 2, PICTURE_WIDTH) : PICTURE_WIDTH);
		const dataUrl = await snapshotSite(id, w).catch(() => null);
		if (destroyed || !dataUrl) return;
		e.capturedAt = Date.now();
		await saveSitePicture({ ...page, id, dataUrl, takenAt: Date.now() });
	};

	const armWake = () => {
		clearTimeout(wakeTimer);
		wakeTimer = undefined;
		if (!active || destroyed) return;
		let next = Infinity;
		const consider = (at: number) => {
			if (at > 0 && at < next) next = at;
		};
		consider(chooseAt);
		consider(hoverAt);
		consider(openAt);
		for (const e of entries.values()) {
			consider(e.slowAt);
			consider(e.reloadUntil);
			consider(e.captureAt);
		}
		const now = Date.now();
		for (const t of live.values()) {
			const off = t + OFFSCREEN_UNLOAD_MS;
			consider(off > now ? off : t + IDLE_UNLOAD_MS);
		}
		if (Number.isFinite(next))
			wakeTimer = setTimeout(onWake, Math.max(16, next - now + 10));
	};

	const onWake = () => {
		wakeTimer = undefined;
		if (!active || destroyed) return;
		const now = Date.now();
		let dirty = false;
		let statusDirty = false;
		if (openAt > 0 && now >= openAt) {
			const target = openId;
			openAt = 0;
			openId = "";
			if (target) bound?.onInteract(target);
		}
		if (hoverAt > 0 && now >= hoverAt) {
			hoverAt = 0;
			hoveredId = hoverCandidate;
			dirty = true;
		}
		if (chooseAt > 0 && now >= chooseAt) {
			chooseAt = 0;
			dirty = true;
		}
		for (const e of entries.values()) {
			if (e.slowAt > 0 && now >= e.slowAt) {
				e.slowAt = 0;
				if (e.status === "loading") {
					e.status = "loaded";
					statusDirty = dirty = true;
				}
			}
			if (e.reloadUntil > 0 && now >= e.reloadUntil) {
				e.reloadUntil = 0;
				e.reloadOnLoad = false;
				if (e.status === "reloading") {
					e.status = "loaded";
					statusDirty = true;
				}
				dirty = true;
			}
			if (e.captureAt > 0 && now >= e.captureAt) {
				e.captureAt = 0;
				if (getInteractiveId() !== e.id)
					void capture(e.id, true).then(() => schedule(true));
			}
		}
		for (const t of live.values()) if (now - t >= OFFSCREEN_UNLOAD_MS) dirty = true;
		if (statusDirty) syncStatuses();
		if (dirty) runOrSchedule();
		else armWake();
	};

	const priorityOf = (
		e: SiteEntry,
		visible: boolean,
		sel: AppState["selectedElementIds"],
	) => {
		if (!bound || !canBeLive(e.id)) return LIVE_PRIORITY.none;
		if (document.hidden)
			return e.player?.provider === "youtube" && usedVideos.has(e.id) && playing.has(e.id)
				? LIVE_PRIORITY.pinned
				: LIVE_PRIORITY.none;
		if (getInteractiveId() === e.id) return LIVE_PRIORITY.interactive;
		if (e.reloadUntil > 0) return LIVE_PRIORITY.selected;
		if (e.player?.provider === "youtube")
			return usedVideos.has(e.id) && (visible || playing.has(e.id))
				? LIVE_PRIORITY.pinned
				: LIVE_PRIORITY.none;
		if (!visible) return LIVE_PRIORITY.none;
		if (e.player)
			return getSitePicture(e.id, toShownPage(e.data, bound.isDark())) || !e.pictureReady
				? LIVE_PRIORITY.none
				: LIVE_PRIORITY.toggle;
		if (e.data.mode === "static") return LIVE_PRIORITY.none;
		if (sel[e.id]) return LIVE_PRIORITY.selected;
		if (hoveredId === e.id) return LIVE_PRIORITY.hovered;
		if (e.data.mode === "live") return LIVE_PRIORITY.pinned;
		return useCanvasPrefs.getState().live ? LIVE_PRIORITY.toggle : LIVE_PRIORITY.none;
	};

	const place = () => {
		if (!bound || (liveCount === 0 && !hasViews)) return;
		const { scrollX, scrollY, zoom } = view;
		if (!paneRect || !surfaceRects) {
			paneRect = bound.root.getBoundingClientRect();
			surfaceRects = [
				bound.backdrop,
				...document.querySelectorAll<HTMLElement>("[data-window-tint]"),
			].map((surface) => ({ surface, rect: surface.getBoundingClientRect() }));
		}
		const pane = paneRect;
		const dark = bound.isDark();
		const views: SiteView[] = [];
		const shownIds = new Set<string>();
		for (const e of stack) {
			if (!e.status) continue;
			const page = toShownPage(e.data, dark);
			const width = e.width * zoom;
			views.push({
				id: e.id,
				url: page.url,
				...(e.player && { referrer: PLAYER_REFERRER }),
				x: pane.left + (e.x + scrollX) * zoom,
				y: pane.top + (e.y + scrollY) * zoom,
				width,
				height: e.height * zoom,
				scale: e.player ? zoom : width / page.siteWidth,
				radius: radiusOf(e.data) * zoom,
			});
			if (isShown(e)) shownIds.add(e.id);
		}
		if (shownIds.size !== shown.size || [...shownIds].some((id) => !shown.has(id))) {
			shown = shownIds;
			rebuildHoles();
		}
		const clipBox = {
			x: -scrollX,
			y: -scrollY,
			width: pane.width / zoom,
			height: pane.height / zoom,
		};
		// Deduplicate clip-path strings across surfaces sharing the same screen origin.
		const pathsByOrigin = new Map<string, string>();
		for (const { surface, rect } of surfaceRects) {
			let path = "";
			if (disjointHoles.length > 0) {
				const ox = pane.left - rect.left;
				const oy = pane.top - rect.top;
				const key = `${ox},${oy}`;
				if (pathsByOrigin.has(key)) path = pathsByOrigin.get(key)!;
				else {
					path = toHolePath(
						disjointHoles,
						clipBox,
						(x, y) => [ox + (x + scrollX) * zoom, oy + (y + scrollY) * zoom],
						zoom,
						true,
					);
					pathsByOrigin.set(key, path);
				}
			}
			setClip(surface, path, clipCache);
		}
		if (views.length === 0) {
			if (hasViews) closeSites();
			setHasViews(false);
			lastSent = null;
			return;
		}
		setHasViews(true);
		const activeId = getInteractiveId() || null;
		const covered = activeId
			? [...document.querySelectorAll("[data-over-sites]")].map((p) => {
					const r = p.getBoundingClientRect();
					return { x: r.x, y: r.y, width: r.width, height: r.height };
				})
			: [];
		if (
			!activeId &&
			lastSent &&
			lastSent.active === null &&
			lastSent.coveredLen === 0 &&
			sameViews(lastSent.views, views)
		)
			return;
		lastSent = { views, active: activeId, coveredLen: covered.length };
		syncSites({
			views,
			clip: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
			active: activeId,
			covered,
		});
	};

	const choose = () => {
		if (!bound || (stack.length === 0 && liveCount === 0)) return;
		lastChooseAt = Date.now();
		const { width, height, selectedElementIds } = bound.api.getAppState();
		const { scrollX, scrollY, zoom } = view;
		const states = [];
		for (const e of stack) {
			if (e.data.mode === "static" && !e.reloadUntil && getInteractiveId() !== e.id)
				continue;
			if (!canBeLive(e.id)) continue;
			const l = (e.x + scrollX) * zoom;
			const t = (e.y + scrollY) * zoom;
			const vis =
				(e.width * zoom >= MIN_LIVE_WIDTH || e.player !== null) &&
				l <= width &&
				t <= height &&
				l + e.width * zoom >= 0 &&
				t + e.height * zoom >= 0;
			states.push({
				id: e.id,
				visible: vis,
				priority: priorityOf(e, vis, selectedElementIds),
			});
		}
		live = chooseLiveSites(states, live, lastChooseAt);
		let statusDirty = false;
		const dark = bound.isDark();
		for (const id of live.keys()) {
			const e = entries.get(id);
			if (!e) continue;
			e.leaving = false;
			const url = toShownPage(e.data, dark).url;
			if (e.status && e.liveUrl === url) continue;
			e.status = "loading";
			e.liveUrl = url;
			e.capturedAt = undefined;
			e.captureAt = 0;
			e.slowAt = lastChooseAt + 12_000;
			statusDirty = true;
		}
		for (const e of entries.values()) {
			if (!e.status || live.has(e.id) || e.leaving) continue;
			if (!canBeLive(e.id) || !isShown(e)) {
				clearEntryLive(e, false);
				statusDirty = true;
				continue;
			}
			e.leaving = true;
			let snapTimeout: ReturnType<typeof setTimeout> | undefined;
			const finishLeave = () => {
				clearTimeout(snapTimeout);
				if (destroyed || !active || !e.leaving) return;
				clearEntryLive(e);
				runOrSchedule();
			};
			// Guard against WebKit stalling snapshot callbacks in hidden windows.
			snapTimeout = setTimeout(finishLeave, 2_000);
			void capture(e.id).finally(finishLeave);
		}
		if (statusDirty) syncStatuses();
		armWake();
	};

	const update = () => {
		frame = undefined;
		if (destroyed || !active) return;
		if (needChoose) {
			needChoose = false;
			choose();
		}
		place();
	};

	const schedule = (recheck = true) => {
		if (!active || (stack.length === 0 && liveCount === 0 && !hasViews)) return;
		if (recheck) needChoose = true;
		frame ??= requestAnimationFrame(update);
	};

	const runOrSchedule = () => {
		if (destroyed || !active) return;
		// Hidden pages pause requestAnimationFrame in WebKit; run directly when hidden.
		if (document.hidden) {
			needChoose = false;
			choose();
			place();
		} else schedule(true);
	};

	const reload = (id: string) => {
		const e = entries.get(id);
		if (!bound || !e || !canBeLive(id)) return;
		const prev = e.status;
		const now = Date.now();
		e.reloadUntil = now + 20_000;
		if (!prev || prev === "loading") {
			e.status = "loading";
			e.liveUrl ??= toShownPage(e.data, bound.isDark()).url;
			e.reloadOnLoad = true;
			e.slowAt = now + 12_000;
		} else {
			e.status = isShown(e) ? "reloading" : "loading";
			if (e.status === "loading") e.slowAt = now + 12_000;
			reloadView(id);
		}
		syncStatuses();
		armWake();
		schedule(true);
	};

	const hideHint = () => bound && syncBoard(bound.store, { hintId: "" });
	const cancelOpening = () => {
		openAt = 0;
		openId = "";
	};
	const setHoverCandidate = (id: string | undefined) => {
		if (id === hoverCandidate) return;
		hoverCandidate = id;
		hoverAt = 0;
		if (hoveredId !== undefined) {
			hoveredId = undefined;
			schedule(true);
		}
		if (id !== undefined) {
			hoverAt = Date.now() + 300;
			armWake();
		}
	};

	const stop = () => {
		if (!active) return;
		active = false;
		clearTimeout(wakeTimer);
		wakeTimer = undefined;
		chooseAt = hoverAt = openAt = 0;
		openId = "";
		for (const e of entries.values()) clearEntryLive(e, false);
		syncStatuses();
		live = new Map();
		hoverCandidate = hoveredId = undefined;
		shown = new Set();
		rebuildHoles();
		if (bound) setClip(bound.backdrop, "", clipCache);
		invalidateRects();
		if (shownBoard !== self) return;
		shownBoard = undefined;
		for (const tint of document.querySelectorAll<HTMLElement>("[data-window-tint]"))
			setClip(tint, "", clipCache);
		setHasViews(false);
		closeSites();
	};

	return {
		addLayer: (el: HTMLElement) => {
			worlds.add(el);
			placeWorld(true);
			return () => {
				worlds.delete(el);
			};
		},
		setNode: (id: string, node: HTMLElement, { isClipped = true } = {}) => {
			if (!isClipped) unclipped.add(node);
			const e = entries.get(id);
			if (!e) return;
			e.nodes.add(node);
			placeNode(e);
			if (shown.size > 0 && isClipped) rebuildHoles();
			return () => {
				e.nodes.delete(node);
			};
		},
		connect: (opts: NonNullable<typeof bound>) => {
			bound = opts;
			const onPress = ({ clientX, clientY }: PointerEvent) => {
				cancelOpening();
				pressedAt = { clientX, clientY };
				dragged = false;
			};
			const onResize = () => {
				invalidateRects();
				schedule(true);
			};
			const onVisibility = () => runOrSchedule();
			const onEvent = (event: SiteEvent) => {
				const e = active ? entries.get(event.id) : undefined;
				if (!e?.status) return;
				if (event.type === "loaded") {
					e.slowAt = 0;
					playing.delete(event.id);
					if (e.reloadOnLoad) {
						e.reloadOnLoad = false;
						e.status = "reloading";
						syncStatuses();
						reloadView(event.id);
						schedule(true);
						return;
					}
					e.status = "loaded";
					syncStatuses();
					opts.onLoad(event.id, event.title);
					if (e.reloadUntil > 0) e.reloadUntil = Date.now() + 3_000;
					e.captureAt = Date.now() + 1_500;
					armWake();
					schedule(true);
				} else if (event.type === "playing") {
					if (event.playing) playing.add(event.id);
					else playing.delete(event.id);
					runOrSchedule();
				} else if (event.type === "height") opts.onPostHeight(event.id, event.height);
				else if (event.type === "failed") {
					playing.delete(event.id);
					e.status = "failed";
					syncStatuses();
					schedule(true);
				} else opts.onKey(event.type, event.id);
			};

			opts.root.addEventListener("pointerdown", onPress, true);
			window.addEventListener("resize", onResize);
			document.addEventListener("visibilitychange", onVisibility);
			const stopListening = listenToSites(onEvent);
			const stopPrefs = useCanvasPrefs.subscribe(({ live: on }, before) => {
				if (on === before.live) return;
				if (!on) live = new Map();
				schedule(true);
			});
			const stopNotices = useEditorNoticeStore.subscribe((next, prev) => {
				if (next.message !== prev.message && getInteractiveId()) schedule(false);
			});
			const resizing = new ResizeObserver(onResize);
			resizing.observe(opts.root);
			cleanupBound = () => {
				opts.root.removeEventListener("pointerdown", onPress, true);
				window.removeEventListener("resize", onResize);
				document.removeEventListener("visibilitychange", onVisibility);
				stopListening();
				stopPrefs();
				stopNotices();
				resizing.disconnect();
			};
		},
		setElements: (elements: readonly OrderedExcalidrawElement[]) => {
			const nextStack: SiteEntry[] = [];
			const seen = new Set<string>();
			const addedPics: string[] = [];
			const adopt: {
				el: OrderedExcalidrawElement;
				data: Record<string, unknown>;
				editedLink: boolean;
			}[] = [];
			let listChanged = false;
			let moved = false;
			for (const el of elements) {
				if (el.isDeleted || el.type !== "embeddable") continue;
				const prev = entries.get(el.id);
				const sameMeta = prev?.customData === el.customData && prev?.link === el.link;
				if (!sameMeta) {
					const adopted = toAdoptedData(el);
					if (adopted)
						adopt.push({
							el,
							data: adopted,
							editedLink: prev !== undefined && prev.link !== el.link,
						});
				}
				const samePos =
					prev !== undefined &&
					sameMeta &&
					prev.x === el.x &&
					prev.y === el.y &&
					prev.width === el.width &&
					prev.height === el.height &&
					prev.angle === el.angle &&
					prev.opacity === el.opacity;
				const data = prev && sameMeta ? prev.data : toSite(el);
				if (!data) continue;
				seen.add(el.id);
				const layer = nextStack.length + 1;
				if (prev && samePos && prev.layer === layer) {
					nextStack.push(prev);
					continue;
				}
				if (!prev || prev.data !== data) listChanged = true;
				moved = true;
				const player = prev && sameMeta ? prev.player : getPlayer(data.url);
				const entry: SiteEntry = prev
					? Object.assign(prev, {
							data,
							x: el.x,
							y: el.y,
							width: el.width,
							height: el.height,
							angle: el.angle,
							opacity: el.opacity,
							link: el.link,
							customData: el.customData,
							layer,
							player,
						})
					: {
							id: el.id,
							data,
							x: el.x,
							y: el.y,
							width: el.width,
							height: el.height,
							angle: el.angle,
							opacity: el.opacity,
							link: el.link,
							customData: el.customData,
							layer,
							player,
							nodes: new Set<HTMLElement>(),
							pictureReady: false,
							slowAt: 0,
							reloadUntil: 0,
							captureAt: 0,
						};
				if (!prev) {
					entries.set(el.id, entry);
					if (!ownedPictures.has(el.id)) {
						ownedPictures.add(el.id);
						addedPics.push(el.id);
					}
				}
				nextStack.push(entry);
				placeNode(entry);
			}
			const removedPics: string[] = [];
			for (const [id, e] of entries) {
				if (seen.has(id)) continue;
				clearEntryLive(e, false);
				entries.delete(id);
				usedVideos.delete(id);
				if (ownedPictures.delete(id)) removedPics.push(id);
				listChanged = true;
			}
			if (addedPics.length > 0)
				void acquireSitePictures(addedPics).then(() => {
					for (const id of addedPics) {
						const e = entries.get(id);
						if (e) e.pictureReady = true;
					}
					schedule(true);
				});
			if (removedPics.length > 0) releaseSitePictures(removedPics);

			const hadNone = stack.length === 0;
			stack = nextStack;
			if (hadNone && stack.length > 0) placeWorld(true);
			if ((listChanged || moved) && shown.size > 0) rebuildHoles();
			if (listChanged) syncStatuses();
			return {
				moved: listChanged || moved,
				adopt,
				sites: listChanged
					? stack
							.map(({ id, data }) => ({ id, data }))
							.toSorted((a, b) => (a.id < b.id ? -1 : 1))
					: null,
			};
		},
		setView: (next: CanvasView) => {
			if (
				next.scrollX === view.scrollX &&
				next.scrollY === view.scrollY &&
				next.zoom === view.zoom
			)
				return;
			view = next;
			if (stack.length === 0) return;
			placeWorld();
			hideHint();
			if (liveCount > 0 || hasViews) frame ??= requestAnimationFrame(update);
			if (Date.now() - lastChooseAt >= 150) schedule(true);
			else {
				chooseAt = Date.now() + 150;
				armWake();
			}
		},
		hasSites: () => stack.length > 0,
		getView: () => view,
		getSite: (id: string) => entries.get(id),
		canBeLive,
		schedule,
		reload,
		hideHint,
		cancelOpening,
		setHoverCandidate,
		recapture: (id: string) => {
			const e = entries.get(id);
			if (e?.status) {
				e.captureAt = Date.now() + 1_500;
				armWake();
			} else if (e?.data.mode === "static") reload(id);
		},
		toggleVideo: (id: string) => {
			usedVideos.add(id);
			choose();
			place();
			toggleVideo(id);
		},
		interact: (id: string) => {
			if (!bound) return;
			setHoverCandidate(undefined);
			bound.store.setState({ interactiveId: id });
			if (entries.get(id)?.player) usedVideos.add(id);
			schedule(true);
		},
		stopInteracting: () => {
			const id = getInteractiveId();
			if (!bound || !id) return false;
			bound.store.setState({ interactiveId: "" });
			const e = entries.get(id);
			if (e) {
				e.captureAt = Date.now() + 250;
				armWake();
			}
			schedule(true);
			return true;
		},
		handlePlayerClick: (id: string) => {
			if (!bound || dragged || Date.now() - activatedAt < 300) return;
			activatedAt = Date.now();
			if (entries.get(id)?.player?.provider === "youtube" && canBeLive(id)) {
				usedVideos.add(id);
				choose();
				place();
				toggleVideo(id);
			}
			hideHint();
			openId = id;
			openAt = Date.now() + 300;
			armWake();
		},
		handlePointerMove: (event: PointerEvent) => {
			if (!bound || stack.length === 0) return;
			if (event.buttons !== 0) {
				setHoverCandidate(undefined);
				hideHint();
				dragged ||=
					Math.hypot(
						event.clientX - pressedAt.clientX,
						event.clientY - pressedAt.clientY,
					) > 4;
				return;
			}
			const pane = (paneRect ??= bound.root.getBoundingClientRect());
			const x = (event.clientX - pane.left) / view.zoom - view.scrollX;
			const y = (event.clientY - pane.top) / view.zoom - view.scrollY;
			let hit: SiteEntry | undefined;
			for (let i = stack.length - 1; i >= 0; i--) {
				const e = stack[i]!;
				const pt = toLocal(e, x, y);
				if (Math.abs(pt.x) <= e.width / 2 && Math.abs(pt.y) <= e.height / 2) {
					hit = e;
					break;
				}
			}
			setHoverCandidate(hit?.id);
			if (
				!hit?.player ||
				event.altKey ||
				event.shiftKey ||
				event.metaKey ||
				event.ctrlKey ||
				openAt > 0 ||
				getInteractiveId() !== "" ||
				!(event.target instanceof HTMLCanvasElement) ||
				bound.api.getAppState().activeTool.type !== "selection" ||
				Math.abs(x - hit.x - hit.width / 2) > hit.width / 6 ||
				Math.abs(y - hit.y - hit.height / 2) > hit.height / 6
			) {
				hideHint();
				return;
			}
			const top = bound.getElementAt(x, y);
			syncBoard(bound.store, { hintId: top?.id === hit.id ? hit.id : "" });
		},
		setActive: (next: boolean) => {
			if (!next) return stop();
			active = true;
			shownBoard = self;
			invalidateRects();
			schedule(true);
		},
		destroy: () => {
			stop();
			destroyed = true;
			if (frame !== undefined) cancelAnimationFrame(frame);
			cleanupBound?.();
			if (ownedPictures.size > 0) releaseSitePictures(ownedPictures);
			ownedPictures.clear();
		},
	};
};

export type SitesManager = ReturnType<typeof createSitesManager>;
