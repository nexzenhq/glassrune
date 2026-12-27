/**
 * Which of a board's sites are live, and where. The pages themselves are native
 * views behind the app (`lib/site-views.ts`); this leaves holes for them in
 * whatever the app paints there.
 */
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import {
	closeSites,
	getPlayingSites,
	hasSiteViews,
	listenToSites,
	reloadSite as reloadView,
	snapshotSite,
	syncSites,
	toggleVideo,
	type SiteEvent,
} from "@/lib/site-views";
import {
	syncBoard,
	useCanvasPrefs,
	type BoardStore,
	type SiteStatus,
} from "./board-store";
import { toHolePath } from "./holes";
import { chooseLiveSites, LIVE_PRIORITY } from "./live-sites";
import { getPlayer, PLAYER_REFERRER, toShownPage } from "./players";
import { getSitePicture, loadSitePictures, saveSitePicture } from "./site-pictures";
import { radiusOf, type Underlay, type UnderlaySite } from "./underlay";

const HOVER_DELAY_MS = 300;
/** Time for a site to finish its intro animations. */
const SETTLE_MS = 1_500;
const LEAVE_CAPTURE_MS = 250;
/** Shown by then even if parts of it still load. */
const SLOW_LOAD_MS = 12_000;
/** A site being reloaded is kept live no longer than this. */
const RELOAD_TIMEOUT_MS = 20_000;
const LIVE_CHECK_MS = 5_000;
const PICTURE_WIDTH = 1280;

/** Parts of the app over a site in use, which keep their own clicks. */
const OVER_SITES = "[data-over-sites]";

/** The backgrounds of the window and its panes, which are under the board's. */
const getTints = () => document.querySelectorAll<HTMLElement>("[data-window-tint]");

/** The board whose sites show. There is one set of native views per window. */
let shownBoard: object | undefined;

interface LiveSessionOptions {
	api: ExcalidrawImperativeAPI;
	/** The canvas with everything over and under it. */
	root: HTMLElement;
	/** Paints the board's color. */
	backdrop: HTMLElement;
	store: BoardStore;
	underlay: Underlay;
	isDark: () => boolean;
	onLoad: (id: string, title: string) => void;
	onPostHeight: (id: string, height: number) => void;
	/** Escape or the reload shortcut, pressed in the site in use. */
	onKey: (key: "exit" | "reload", id: string) => void;
}

export const createLiveSession = ({
	api,
	root,
	backdrop,
	store,
	underlay,
	isDark,
	onLoad,
	onPostHeight,
	onKey,
}: LiveSessionOptions) => {
	const self = {};
	let active = false;
	let destroyed = false;
	/** Without its pictures, every post would load to get one. */
	let hasPictures = false;
	let hasViews = false;
	const setHasViews = (has: boolean) => {
		hasViews = has;
		// For the cards over them (`App.css`).
		document.documentElement.toggleAttribute("data-live-sites", has);
	};
	let frame: number | undefined;
	let checking = false;

	/** The live sites, and when each was last wanted. */
	let live: ReadonlyMap<string, number> = new Map();
	/** Sites kept a moment longer, so their last state can be captured. */
	const leaving = new Set<string>();
	const statuses = new Map<string, SiteStatus>();
	/** The address each was opened with. A post's follows the theme. */
	const addresses = new Map<string, string>();
	/** Videos started here, and those of them that play. */
	const usedVideos = new Set<string>();
	let playing: ReadonlySet<string> = new Set();
	let hoveredId: string | undefined;
	let hoverCandidate: string | undefined;
	let hoverTimer: ReturnType<typeof setTimeout> | undefined;
	/** Sites being reloaded, and when to give up on them. */
	const reloads = new Map<string, ReturnType<typeof setTimeout>>();
	/** Those that must load before they can be reloaded past the cache. */
	const reloadsOnLoad = new Set<string>();
	const slowTimers = new Map<string, ReturnType<typeof setTimeout>>();
	const captureTimers = new Map<string, ReturnType<typeof setTimeout>>();

	const getInteractiveId = () => store.getState().interactiveId;

	const setStatus = (id: string, status: SiteStatus | undefined) => {
		if (status) statuses.set(id, status);
		else statuses.delete(id);
		syncBoard(store, { sites: Object.fromEntries(statuses) });
	};

	const isShown = (id: string) => {
		const status = statuses.get(id);
		return status === "loaded" || status === "reloading";
	};

	/** A native view can't be turned or see-through. Its picture can. */
	const canBeLive = (id: string) => {
		const placement = underlay.getPlacement(id);
		return hasSiteViews() && placement?.angle === 0 && placement.opacity === 100;
	};

	const priorityOf = (
		{ id, data }: UnderlaySite,
		visible: boolean,
		selectedIds: AppState["selectedElementIds"],
	) => {
		if (!canBeLive(id)) return LIVE_PRIORITY.none;
		if (getInteractiveId() === id) return LIVE_PRIORITY.interactive;
		if (reloads.has(id)) return LIVE_PRIORITY.selected;
		const player = getPlayer(data.url);
		if (player?.provider === "youtube") {
			if (!usedVideos.has(id)) return LIVE_PRIORITY.none;
			return visible || playing.has(id) ? LIVE_PRIORITY.pinned : LIVE_PRIORITY.none;
		}
		if (!visible) return LIVE_PRIORITY.none;
		if (player) {
			const hasPicture = getSitePicture(id, toShownPage(data, isDark()));
			return hasPicture || !hasPictures ? LIVE_PRIORITY.none : LIVE_PRIORITY.toggle;
		}
		if (data.mode === "static") return LIVE_PRIORITY.none;
		if (selectedIds[id]) return LIVE_PRIORITY.selected;
		if (hoveredId === id) return LIVE_PRIORITY.hovered;
		if (data.mode === "live") return LIVE_PRIORITY.pinned;
		return useCanvasPrefs.getState().live ? LIVE_PRIORITY.toggle : LIVE_PRIORITY.none;
	};

	const capture = async (id: string) => {
		const data = underlay.getSite(id)?.data;
		const placement = underlay.getPlacement(id);
		const player = data && getPlayer(data.url);
		// A video goes back to its thumbnail.
		if (!data || !placement || !isShown(id) || player?.thumbnail) return;
		const page = toShownPage(data, isDark());
		const width = player ? placement.width * 2 : PICTURE_WIDTH;
		const src = await snapshotSite(id, Math.round(width)).catch(() => null);
		if (src) await saveSitePicture({ ...page, id, src, takenAt: Date.now() });
	};

	/** After a site loads or is left, once it has settled. */
	const captureLater = (id: string, delay: number) => {
		clearTimeout(captureTimers.get(id));
		captureTimers.set(
			id,
			setTimeout(() => {
				captureTimers.delete(id);
				// In use: it is captured when it is left.
				if (getInteractiveId() !== id) void capture(id).then(schedule);
			}, delay),
		);
	};

	const forget = (id: string) => {
		clearTimeout(slowTimers.get(id));
		slowTimers.delete(id);
		leaving.delete(id);
		setStatus(id, undefined);
	};

	/** Puts the native views, and the holes for them, where the sites are now. */
	const place = () => {
		const { scrollX, scrollY, zoom } = underlay.getView();
		const pane = root.getBoundingClientRect();
		const views = underlay
			.getStack()
			.filter(({ id }) => statuses.has(id))
			.flatMap(({ id, data }) => {
				const placement = underlay.getPlacement(id);
				if (!placement) return [];
				const page = toShownPage(data, isDark());
				const isPlayer = getPlayer(data.url) !== null;
				const width = placement.width * zoom;
				return [
					{
						id,
						url: page.url,
						...(isPlayer && { referrer: PLAYER_REFERRER }),
						x: pane.left + (placement.x + scrollX) * zoom,
						y: pane.top + (placement.y + scrollY) * zoom,
						width,
						height: placement.height * zoom,
						scale: isPlayer ? zoom : width / page.siteWidth,
						radius: radiusOf(data) * zoom,
					},
				];
			});
		const shown = new Set(views.map(({ id }) => id).filter(isShown));
		underlay.setShown(shown);
		const holes = underlay.getHoles();
		const surfaces = [backdrop, ...getTints()].map((surface) => ({
			surface,
			at: surface.getBoundingClientRect(),
		}));
		for (const { surface, at } of surfaces)
			surface.style.clipPath = toHolePath(
				holes,
				{
					x: -scrollX,
					y: -scrollY,
					width: pane.width / zoom,
					height: pane.height / zoom,
				},
				(x, y) => [
					pane.left - at.left + (x + scrollX) * zoom,
					pane.top - at.top + (y + scrollY) * zoom,
				],
				zoom,
			);
		if (views.length === 0) {
			if (hasViews) closeSites();
			setHasViews(false);
			return;
		}
		setHasViews(true);
		syncSites({
			views,
			clip: { x: pane.x, y: pane.y, width: pane.width, height: pane.height },
			active: getInteractiveId() || null,
			covered: getInteractiveId()
				? [...document.querySelectorAll(OVER_SITES)].map((part) => {
						const { x, y, width, height } = part.getBoundingClientRect();
						return { x, y, width, height };
					})
				: [],
		});
	};

	/** Decides what is live. A site no longer live is captured, then closed. */
	const choose = () => {
		const { width, height, selectedElementIds } = api.getAppState();
		const visible = underlay.getVisibleIds({ width, height });
		const states = underlay
			.getStack()
			// A site set to static closes at once, rather than staying warm.
			.filter(
				({ id, data }) =>
					data.mode !== "static" || reloads.has(id) || getInteractiveId() === id,
			)
			.filter(({ id }) => canBeLive(id))
			.map((site) => ({
				id: site.id,
				visible: visible.has(site.id),
				priority: priorityOf(site, visible.has(site.id), selectedElementIds),
			}));
		live = chooseLiveSites(states, live, Date.now());

		for (const id of live.keys()) {
			leaving.delete(id);
			const data = underlay.getSite(id)?.data;
			const { url } = data ? toShownPage(data, isDark()) : { url: "" };
			if (statuses.has(id) && addresses.get(id) === url) continue;
			forget(id);
			addresses.set(id, url);
			setStatus(id, "loading");
			slowTimers.set(
				id,
				setTimeout(() => {
					if (statuses.get(id) !== "loading") return;
					setStatus(id, "loaded");
					schedule();
				}, SLOW_LOAD_MS),
			);
		}
		for (const id of statuses.keys()) {
			if (live.has(id) || leaving.has(id)) continue;
			if (!underlay.getSite(id) || !canBeLive(id) || !isShown(id)) {
				forget(id);
				continue;
			}
			leaving.add(id);
			void capture(id).finally(() => {
				if (!leaving.has(id)) return;
				forget(id);
				schedule();
			});
		}
	};

	const update = () => {
		frame = undefined;
		if (destroyed || !active) return;
		if (checking) choose();
		checking = false;
		place();
	};

	/** At most once a frame, however many things changed. */
	const schedule = () => {
		checking = true;
		frame ??= requestAnimationFrame(update);
	};

	const endReload = (id: string) => {
		clearTimeout(reloads.get(id));
		reloads.delete(id);
		reloadsOnLoad.delete(id);
		if (statuses.get(id) === "reloading") setStatus(id, "loaded");
		// Closes a site that is kept as a picture.
		schedule();
	};

	const endReloadLater = (id: string, delay: number) => {
		clearTimeout(reloads.get(id));
		reloads.set(
			id,
			setTimeout(() => endReload(id), delay),
		);
	};

	const reload = (id: string) => {
		if (!canBeLive(id)) return;
		endReloadLater(id, RELOAD_TIMEOUT_MS);
		const status = statuses.get(id);
		if (status === undefined || status === "loading") reloadsOnLoad.add(id);
		else {
			setStatus(id, isShown(id) ? "reloading" : "loading");
			reloadView(id);
		}
		schedule();
	};

	const handleLoad = (id: string, title: string) => {
		clearTimeout(slowTimers.get(id));
		if (reloadsOnLoad.delete(id)) {
			setStatus(id, "reloading");
			reloadView(id);
			schedule();
			return;
		}
		setStatus(id, "loaded");
		onLoad(id, title);
		// Kept until its new picture is taken.
		if (reloads.has(id)) endReloadLater(id, SETTLE_MS * 2);
		captureLater(id, SETTLE_MS);
		schedule();
	};

	const handleEvent = (event: SiteEvent) => {
		if (!active || !statuses.has(event.id)) return;
		if (event.type === "loaded") handleLoad(event.id, event.title);
		else if (event.type === "height") onPostHeight(event.id, event.height);
		else if (event.type === "failed") {
			setStatus(event.id, "failed");
			schedule();
		} else onKey(event.type, event.id);
	};

	const setHoverCandidate = (id: string | undefined) => {
		if (id === hoverCandidate) return;
		hoverCandidate = id;
		clearTimeout(hoverTimer);
		if (hoveredId !== undefined) {
			hoveredId = undefined;
			schedule();
		}
		if (id === undefined) return;
		hoverTimer = setTimeout(() => {
			hoveredId = id;
			schedule();
		}, HOVER_DELAY_MS);
	};

	const checkTimer = setInterval(async () => {
		if (!active || document.hidden) return;
		if (usedVideos.size > 0) playing = new Set(await getPlayingSites().catch(() => []));
		schedule();
	}, LIVE_CHECK_MS);
	const stopListening = listenToSites(handleEvent);
	const stopPrefs = useCanvasPrefs.subscribe(({ live: on }, before) => {
		if (on === before.live) return;
		// Turning it off closes what only the toggle kept alive.
		if (!on) live = new Map();
		schedule();
	});
	// Also when the pane moves without the board knowing, as the sidebar opens.
	const resizing = new ResizeObserver(() => schedule());
	resizing.observe(root);

	const stop = () => {
		if (!active) return;
		active = false;
		for (const id of statuses.keys()) forget(id);
		live = new Map();
		setHoverCandidate(undefined);
		underlay.setShown(new Set());
		backdrop.style.clipPath = "";
		// Another board may show its own already.
		if (shownBoard !== self) return;
		shownBoard = undefined;
		for (const tint of getTints()) tint.style.clipPath = "";
		setHasViews(false);
		closeSites();
	};

	return {
		schedule,
		canBeLive,
		reload,
		/** Takes a new picture of a site once its new size has settled. */
		recapture: (id: string) => {
			if (statuses.has(id)) captureLater(id, SETTLE_MS);
			// Kept as a picture: live until a new one is taken.
			else if (underlay.getSite(id)?.data.mode === "static") reload(id);
		},
		loadPictures: async (ids: readonly string[]) => {
			await loadSitePictures(ids);
			hasPictures = true;
			schedule();
		},
		setHoverCandidate,
		/** Plays or pauses. A video that isn't live yet plays once it is. */
		toggleVideo: (id: string) => {
			usedVideos.add(id);
			choose();
			place();
			toggleVideo(id);
		},
		interact: (id: string) => {
			setHoverCandidate(undefined);
			store.setState({ interactiveId: id });
			if (getPlayer(underlay.getSite(id)?.data.url ?? "")) usedVideos.add(id);
			schedule();
		},
		stopInteracting: () => {
			const id = getInteractiveId();
			if (!id) return false;
			store.setState({ interactiveId: "" });
			captureLater(id, LEAVE_CAPTURE_MS);
			schedule();
			return true;
		},
		setActive: (next: boolean) => {
			if (!next) {
				stop();
				return;
			}
			active = true;
			shownBoard = self;
			schedule();
		},
		destroy: () => {
			stop();
			destroyed = true;
			clearInterval(checkTimer);
			clearTimeout(hoverTimer);
			for (const timers of [reloads, slowTimers, captureTimers])
				for (const timer of timers.values()) clearTimeout(timer);
			if (frame !== undefined) cancelAnimationFrame(frame);
			stopListening();
			stopPrefs();
			resizing.disconnect();
		},
	};
};
