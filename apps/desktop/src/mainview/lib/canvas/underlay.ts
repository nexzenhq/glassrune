/**
 * Positions the sites that sit under the drawing canvas. Each is a transparent
 * Excalidraw element with a DOM node beneath it, so drawings can go on top.
 *
 * Runs outside React: nodes are laid out once in scene coordinates, and panning
 * or zooming only changes the one transform on their parent.
 */
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { EVERYWHERE, toHolePath, type Hole } from "./holes";
import { toSite, type SiteData } from "./item-data";
import { getPlayer } from "./players";
import type { CanvasView } from "./view-memory";

export interface UnderlaySite {
	id: string;
	data: SiteData;
}

export type Placement = Pick<
	ExcalidrawElement,
	"x" | "y" | "width" | "height" | "angle" | "opacity"
>;

/** Smaller than this on screen, a site is not worth loading. Players always are. */
const MIN_LIVE_SCREEN_WIDTH = 120;

/** Matches the cards in `site-card.tsx`. A post's own card is rounder. */
export const radiusOf = ({ url }: SiteData) =>
	getPlayer(url)?.provider === "x" ? 12 : 6;

const isSameSite = (previous: ExcalidrawElement | undefined, next: ExcalidrawElement) =>
	previous?.customData === next.customData && previous?.link === next.link;

const isPlacedLike = (previous: ExcalidrawElement | undefined, next: ExcalidrawElement) =>
	previous !== undefined &&
	previous.x === next.x &&
	previous.y === next.y &&
	previous.width === next.width &&
	previous.height === next.height &&
	previous.angle === next.angle &&
	previous.opacity === next.opacity &&
	isSameSite(previous, next);

/** A scene point in an element's own coordinates, from its middle, rotation undone. */
const toLocal = (
	{ x, y, width, height, angle }: Placement,
	pointX: number,
	pointY: number,
) => {
	const cos = Math.cos(-angle);
	const sin = Math.sin(-angle);
	const dx = pointX - x - width / 2;
	const dy = pointY - y - height / 2;
	return { x: dx * cos - dy * sin, y: dx * sin + dy * cos };
};

/** Whether a scene point is inside an element, rotation included. */
export const isInside = (placement: Placement, pointX: number, pointY: number) => {
	const { x, y } = toLocal(placement, pointX, pointY);
	return Math.abs(x) <= placement.width / 2 && Math.abs(y) <= placement.height / 2;
};

export const createUnderlay = () => {
	/** Each site has a node per layer: itself, and its link above the canvas. */
	const nodes = new Map<string, Set<HTMLElement>>();
	const unclipped = new WeakSet<HTMLElement>();
	const worlds = new Set<HTMLElement>();
	/** Excalidraw mutates elements in place, so copies are compared. */
	const placed = new Map<string, ExcalidrawElement>();
	const layers = new Map<string, number>();
	let view: CanvasView = { scrollX: 0, scrollY: 0, zoom: 1 };
	let sites: ReadonlyMap<string, UnderlaySite> = new Map();
	/** Sites whose live page shows, from behind the app's own page. */
	let shown: ReadonlySet<string> = new Set();

	const layerOf = (id: string) => layers.get(id) ?? 0;

	const toHole = (id: string): Hole[] => {
		const placement = placed.get(id);
		const data = sites.get(id)?.data;
		if (!placement || !data) return [];
		const { x, y, width, height } = placement;
		return [{ x, y, width, height, radius: radiusOf(data) }];
	};

	const placeNode = (id: string) => {
		const element = placed.get(id);
		if (!element) return;
		const { x, y, width, height, angle, opacity } = element;
		for (const { style } of nodes.get(id) ?? []) {
			style.left = `${x}px`;
			style.top = `${y}px`;
			style.width = `${width}px`;
			style.height = `${height}px`;
			style.transform = angle ? `rotate(${angle}rad)` : "";
			style.opacity = String(opacity / 100);
			style.zIndex = String(layerOf(id));
		}
	};

	/** Cuts live sites out of the pictures below them. */
	const placeHoles = () => {
		for (const [id, element] of placed) {
			const above = [...shown]
				.filter((other) => layerOf(other) > layerOf(id))
				.flatMap(toHole);
			const path = toHolePath(above, EVERYWHERE, (x, y) => {
				const point = toLocal(element, x, y);
				return [point.x + element.width / 2, point.y + element.height / 2];
			});
			for (const node of nodes.get(id) ?? [])
				if (!unclipped.has(node)) node.style.clipPath = path;
		}
	};

	const placeWorld = () => {
		const { scrollX, scrollY, zoom } = view;
		for (const { style } of worlds) {
			style.transform = `scale(${zoom}) translate(${scrollX}px, ${scrollY}px)`;
			style.setProperty("--zoom", String(zoom));
		}
	};

	return {
		/** A layer in scene coordinates, moved by every pan and zoom. */
		addLayer: (element: HTMLElement) => {
			worlds.add(element);
			placeWorld();
			return () => {
				worlds.delete(element);
			};
		},
		setNode: (id: string, node: HTMLElement, { isClipped = true } = {}) => {
			if (!isClipped) unclipped.add(node);
			const own = nodes.get(id) ?? new Set();
			nodes.set(id, own.add(node));
			placeNode(id);
			placeHoles();
			return () => {
				own.delete(node);
				if (own.size === 0 && nodes.get(id) === own) nodes.delete(id);
			};
		},
		setView: (next: CanvasView) => {
			view = next;
			placeWorld();
		},
		setShown: (ids: ReadonlySet<string>) => {
			if (ids.size === shown.size && [...ids].every((id) => shown.has(id))) return;
			shown = ids;
			placeHoles();
		},
		/**
		 * Moves the nodes to match the scene. Returns the sites when they changed
		 * (added, removed, or their data edited), else `null`.
		 */
		setElements: (elements: readonly ExcalidrawElement[]) => {
			const next: UnderlaySite[] = [];
			const seen = new Set<string>();
			let changed = false;
			let moved = false;
			for (const element of elements) {
				if (element.isDeleted || element.type !== "embeddable") continue;
				const { id } = element;
				const previous = placed.get(id);
				const known = sites.get(id);
				const isPlaced = isPlacedLike(previous, element);
				if (isPlaced && !known) continue;
				const data =
					known && isSameSite(previous, element) ? known.data : toSite(element);
				if (!data) continue;
				const site = known?.data === data ? known : { id, data };
				if (site !== known) changed = true;
				seen.add(id);
				next.push(site);
				const isSameLayer = layers.get(id) === next.length;
				if (isPlaced && isSameLayer) continue;
				moved = true;
				placed.set(id, { ...element });
				layers.set(id, next.length);
				placeNode(id);
			}
			for (const id of placed.keys()) {
				if (seen.has(id)) continue;
				placed.delete(id);
				layers.delete(id);
				changed = true;
			}
			if (changed) sites = new Map(next.map((site) => [site.id, site]));
			if ((changed || moved) && shown.size > 0) placeHoles();
			// A stable order, so React never moves a node that is already there.
			return changed ? next.toSorted((a, b) => (a.id < b.id ? -1 : 1)) : null;
		},
		getView: () => view,
		getSite: (id: string) => sites.get(id),
		/** Every site, bottom to top. */
		getStack: () => [...sites.values()].toSorted((a, b) => layerOf(a.id) - layerOf(b.id)),
		getPlacement: (id: string): Placement | undefined => placed.get(id),
		getHoles: () => [...shown].flatMap(toHole),
		/** The topmost site at a scene point. Drawings above it don't count. */
		getSiteAt: (x: number, y: number) => {
			let found: string | undefined;
			for (const [id, element] of placed) {
				if (found !== undefined && layerOf(id) < layerOf(found)) continue;
				if (isInside(element, x, y)) found = id;
			}
			return found;
		},
		/** Sites on screen and, unless they are players, big enough to be worth loading. */
		getVisibleIds: ({ width, height }: { width: number; height: number }) => {
			const { scrollX, scrollY, zoom } = view;
			return new Set(
				[...sites.values()].flatMap(({ id, data }) => {
					const element = placed.get(id);
					if (!element) return [];
					const isSmall = element.width * zoom < MIN_LIVE_SCREEN_WIDTH;
					if (isSmall && !getPlayer(data.url)) return [];
					const left = (element.x + scrollX) * zoom;
					const top = (element.y + scrollY) * zoom;
					const isOut =
						left > width ||
						top > height ||
						left + element.width * zoom < 0 ||
						top + element.height * zoom < 0;
					return isOut ? [] : [id];
				}),
			);
		},
	};
};

export type Underlay = ReturnType<typeof createUnderlay>;
