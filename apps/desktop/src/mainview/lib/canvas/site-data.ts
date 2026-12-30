/**
 * Sites, embedded players (YouTube / X), resize/post-fit math, live-site
 * budget, dark-mode backdrop color inversion, and even-odd `clip-path` holes.
 */
import type {
	ExcalidrawElement,
	OrderedExcalidrawElement,
} from "@excalidraw/excalidraw/element/types";
import type { Box, BoxSize } from "./layout";

export const DEFAULT_SITE_WIDTH = 1440;
const MIN_SITE_WIDTH = 240;
const MAX_SITE_WIDTH = 3840;
const MIN_POST_WIDTH = 250;
const MAX_POST_WIDTH = 550;

export type SiteMode = "auto" | "live" | "static";
export interface SiteData {
	kind: "site";
	url: string;
	title: string;
	siteWidth: number;
	mode: SiteMode;
}

export interface Player {
	provider: "youtube" | "x";
	src: (dark: boolean) => string;
	thumbnail?: string;
	size: BoxSize;
}

/** YouTube plays only for apps that identify themselves via Referer. */
export const PLAYER_REFERRER = "https://dev.ardzero.glassrune";
const YOUTUBE_HOST = /^(?:(?:www|m|music)\.)?youtube\.com$/;
const X_HOST = /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/;

const toWebUrl = (value: unknown) => {
	const url = typeof value === "string" ? value.trim() : "";
	return /^https?:\/\//i.test(url) && URL.canParse(url) ? url : "";
};

const clampWidth = (width: number) =>
	Math.round(Math.min(MAX_SITE_WIDTH, Math.max(MIN_SITE_WIDTH, width)));

const parseSiteObject = (raw: unknown): SiteData | null => {
	if (!raw || typeof raw !== "object") return null;
	const o = raw as Record<string, unknown>;
	const url = o.kind === "site" ? toWebUrl(o.url) : "";
	if (!url) return null;
	const num = Number(o.siteWidth);
	return {
		kind: "site",
		url,
		title: typeof o.title === "string" ? o.title : "",
		siteWidth: Number.isFinite(num) ? clampWidth(num) : DEFAULT_SITE_WIDTH,
		mode: o.mode === "live" || o.mode === "static" ? o.mode : "auto",
	};
};

/** `moodmark` is on sites copied from a Moodmark canvas. */
export const toSiteData = (customData: unknown): SiteData | null => {
	if (!customData || typeof customData !== "object") return null;
	const rec = customData as Record<string, unknown>;
	return parseSiteObject(rec.glassrune) ?? parseSiteObject(rec.moodmark);
};

export const toCustomData = (data: SiteData) => ({ glassrune: data });

export const EMBED_PROPS = {
	type: "embeddable",
	strokeColor: "transparent",
	backgroundColor: "transparent",
	roundness: { type: 3 },
} as const;

export const toLink = (url: string) => new URL(url).href.replace(/&+#/g, "#");

export const toPastedLinks = (text: string) => {
	const lines = text.split(/\s+/).filter(Boolean);
	return lines.every(toWebUrl) ? lines : [];
};

interface SiteElement {
	type: string;
	width: number;
	link?: unknown;
	customData?: unknown;
}

export const toSite = ({
	type,
	width,
	link,
	customData,
}: SiteElement): SiteData | null => {
	if (type !== "embeddable") return null;
	const url = toWebUrl(link);
	if (!url) return null;
	const data = toSiteData(customData);
	const normalized = toLink(url);
	if (data && toLink(data.url) === normalized) return data;
	return {
		kind: "site",
		url: normalized,
		title: "",
		siteWidth: data?.siteWidth ?? clampWidth(width),
		mode: data?.mode ?? "auto",
	};
};

export const isSite = (element: SiteElement) => toSite(element) !== null;

export const toAdoptedData = (element: SiteElement) => {
	const site = toSite(element);
	if (!site) return null;
	const data = toSiteData(element.customData);
	if (data && toLink(data.url) === toLink(site.url)) return null;
	const { moodmark: _, ...rest } = (element.customData ?? {}) as Record<string, unknown>;
	return { ...rest, ...toCustomData(site) };
};

/** Whether a website runs is up to the person at this computer, not to who shares it. */
export const withOwnSiteMode = (local: readonly OrderedExcalidrawElement[]) => {
	const own = new Map(local.map((el) => [el.id, el]));
	return (el: OrderedExcalidrawElement): OrderedExcalidrawElement => {
		const site = toSite(el);
		if (!site) return el;
		const known = own.get(el.id);
		const ownSite = known && toSite(known);
		const mode = ownSite?.url === site.url ? ownSite.mode : "auto";
		return {
			...el,
			customData: { ...el.customData, ...toCustomData({ ...site, mode }) },
		};
	};
};

const toSeconds = (time: string | null) => {
	const m = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(time ?? "");
	return Number(m?.[1] ?? 0) * 3600 + Number(m?.[2] ?? 0) * 60 + Number(m?.[3] ?? 0);
};

const playerCache = new Map<string, Player | null>();

export const getPlayer = (address: string): Player | null => {
	if (!address) return null;
	const cached = playerCache.get(address);
	if (cached !== undefined) return cached;
	let result: Player | null = null;
	if (URL.canParse(address)) {
		const { hostname, pathname, searchParams } = new URL(address);
		const [first = "", second = ""] = pathname.split("/").slice(1);
		const isShort = hostname.replace(/^www\./, "") === "youtu.be";
		if (isShort || YOUTUBE_HOST.test(hostname)) {
			const list = searchParams.get("list") ?? "";
			if (
				!isShort &&
				(first === "playlist" || (first === "embed" && second === "videoseries")) &&
				/^[\w-]+$/.test(list)
			) {
				const src = `https://www.youtube.com/embed/videoseries?list=${list}&`;
				result = {
					provider: "youtube",
					src: () => src,
					size: { width: 560, height: 315 },
				};
			} else {
				const id = isShort
					? first
					: first === "watch"
						? searchParams.get("v")
						: first === "embed" || first === "shorts" || first === "live"
							? second
							: null;
				if (id && /^[\w-]{11}$/.test(id)) {
					const start = toSeconds(searchParams.get("t") ?? searchParams.get("start"));
					const src = `https://www.youtube.com/embed/${id}?${start ? `&start=${start}` : ""}`;
					result = {
						provider: "youtube",
						src: () => src,
						thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`,
						size:
							first === "shorts"
								? { width: 315, height: 560 }
								: { width: 560, height: 315 },
					};
				}
			}
		} else if (X_HOST.test(hostname)) {
			const post = /^\/[^/]+(?:\/web)?\/status\/(\d+)/.exec(pathname)?.[1];
			if (post) {
				result = {
					provider: "x",
					src: (dark) =>
						`https://platform.twitter.com/embed/Tweet.html?id=${post}&dnt=true&theme=${dark ? "dark" : "light"}`,
					size: { width: 480, height: 480 },
				};
			}
		}
	}
	if (playerCache.size >= 256) playerCache.clear();
	playerCache.set(address, result);
	return result;
};

export const toShownPage = ({ url, siteWidth }: SiteData, dark: boolean) => ({
	url: getPlayer(url)?.src(dark) ?? url,
	siteWidth,
});

export const radiusOf = ({ url }: SiteData) =>
	getPlayer(url)?.provider === "x" ? 12 : 6;

type TurnedBox = Box & { angle: number };

export const fitPost = (
	box: TurnedBox,
	cardHeight: number | undefined,
	from: TurnedBox = box,
	handle: unknown = "se",
): Box => {
	const sides = typeof handle === "string" ? handle : "se";
	const width = Math.min(MAX_POST_WIDTH, Math.max(MIN_POST_WIDTH, box.width));
	const height = cardHeight ?? box.height;
	const dx = (sides.includes("w") ? 0.5 : -0.5) * (from.width - width);
	const dy = (sides.includes("n") ? 0.5 : -0.5) * (from.height - height);
	const cos = Math.cos(from.angle);
	const sin = Math.sin(from.angle);
	return {
		x: from.x + from.width / 2 + dx * cos - dy * sin - width / 2,
		y: from.y + from.height / 2 + dx * sin + dy * cos - height / 2,
		width,
		height,
	};
};

type ResizeStart = Pick<ExcalidrawElement, "type" | "link" | "width" | "customData">;

export const resizeSiteData = (start: ResizeStart, width: number, scaled: boolean) => {
	const data = toSite(start);
	if (!data || getPlayer(data.url)) return null;
	const ratio = scaled || start.width <= 0 ? 1 : width / start.width;
	return {
		...start.customData,
		...toCustomData({ ...data, siteWidth: clampWidth(data.siteWidth * ratio) }),
	};
};

/**
 * Matches Excalidraw's dark-mode `filter: invert(93%) hue-rotate(180deg)` for a
 * `#rrggbb` color in JS so the full-viewport backdrop needs no GPU filter pass.
 */
export const toBackdropColor = (color: string, dark: boolean) => {
	if (!dark || !/^#[0-9a-f]{6}$/i.test(color)) return color;
	const inv = (hex: string) => {
		const v = parseInt(hex, 16) / 255;
		return v * (1 - 0.93) + (1 - v) * 0.93;
	};
	const r = inv(color.slice(1, 3));
	const g = inv(color.slice(3, 5));
	const b = inv(color.slice(5, 7));
	// W3C Filter Effects hue-rotate(180deg) matrix
	const clamp = (n: number) => Math.max(0, Math.min(255, Math.round(n * 255)));
	const rr = clamp(-0.574 * r + 1.43 * g + 0.144 * b);
	const gg = clamp(0.426 * r + 0.43 * g + 0.144 * b);
	const bb = clamp(0.426 * r + 1.43 * g - 0.856 * b);
	return `rgb(${rr} ${gg} ${bb})`;
};

// Live-site budget

export const LIVE_SITE_LIMIT = 4;
export const IDLE_UNLOAD_MS = 60_000;
export const OFFSCREEN_UNLOAD_MS = 30_000;

export const LIVE_PRIORITY = {
	none: 0,
	toggle: 1,
	pinned: 2,
	hovered: 3,
	selected: 4,
	interactive: 5,
} as const;

export interface LiveSiteState {
	id: string;
	visible: boolean;
	priority: number;
}
export type LiveSites = ReadonlyMap<string, number>;

export const chooseLiveSites = (
	sites: readonly LiveSiteState[],
	current: LiveSites,
	now: number,
	limit = LIVE_SITE_LIMIT,
): Map<string, number> => {
	const candidates: { id: string; priority: number; live: boolean; wantedAt: number }[] =
		[];
	for (const site of sites) {
		const wantedAt = current.get(site.id);
		if (site.priority > LIVE_PRIORITY.none)
			candidates.push({
				id: site.id,
				priority: site.priority,
				live: wantedAt !== undefined,
				wantedAt: now,
			});
		else if (
			wantedAt !== undefined &&
			now - wantedAt < (site.visible ? IDLE_UNLOAD_MS : OFFSCREEN_UNLOAD_MS)
		)
			candidates.push({ id: site.id, priority: 0, live: true, wantedAt });
	}
	candidates.sort(
		(a, b) =>
			b.priority - a.priority ||
			Number(b.live) - Number(a.live) ||
			b.wantedAt - a.wantedAt,
	);
	const next = new Map<string, number>();
	for (let i = 0; i < Math.min(limit, candidates.length); i++)
		next.set(candidates[i]!.id, candidates[i]!.wantedAt);
	return next;
};

// Clip-path holes

export interface Hole extends Box {
	radius: number;
}
type Project = (x: number, y: number) => readonly [number, number];

const overlap = (a: Box, b: Box) =>
	a.x < b.x + b.width &&
	b.x < a.x + a.width &&
	a.y < b.y + b.height &&
	b.y < a.y + a.height;

/** Splits overlapping holes into disjoint rects so evenodd fill doesn't refill overlaps. */
export const toDisjointHoles = (holes: readonly Hole[]): readonly Hole[] => {
	let apart = true;
	for (let i = 0; i < holes.length && apart; i++)
		for (let j = i + 1; j < holes.length; j++)
			if (overlap(holes[i]!, holes[j]!)) {
				apart = false;
				break;
			}
	if (apart) return holes;
	const xs = [...new Set(holes.flatMap((h) => [h.x, h.x + h.width]))].sort(
		(a, b) => a - b,
	);
	const ys = [...new Set(holes.flatMap((h) => [h.y, h.y + h.height]))].sort(
		(a, b) => a - b,
	);
	const out: Hole[] = [];
	for (let r = 1; r < ys.length; r++) {
		for (let c = 1; c < xs.length; c++) {
			const box = {
				x: xs[c - 1]!,
				y: ys[r - 1]!,
				width: xs[c]! - xs[c - 1]!,
				height: ys[r]! - ys[r - 1]!,
			};
			if (holes.some((h) => overlap(h, box))) out.push({ ...box, radius: 0 });
		}
	}
	return out;
};

const FAR = 100_000;

export const toHolePath = (
	holes: readonly Hole[],
	clip: Box | null,
	project: Project = (x, y) => [x, y],
	scale = 1,
	alreadyDisjoint = false,
) => {
	if (holes.length === 0) return "";
	let inner = "";
	const pt = (x: number, y: number) => {
		const [px, py] = project(x, y);
		return `${px.toFixed(2)} ${py.toFixed(2)}`;
	};
	const arc = (r: number) => `A${r * scale} ${r * scale} 0 0 1 `;
	for (const h of alreadyDisjoint ? holes : toDisjointHoles(holes)) {
		const c = clip ?? h;
		const l = Math.max(h.x, c.x);
		const t = Math.max(h.y, c.y);
		const r = Math.min(h.x + h.width, c.x + c.width);
		const b = Math.min(h.y + h.height, c.y + c.height);
		if (l >= r || t >= b) continue;
		const rad = Math.min(h.radius, (r - l) / 2, (b - t) / 2);
		const tl = t > h.y || l > h.x ? 0 : rad;
		const tr = t > h.y || r < h.x + h.width ? 0 : rad;
		const br = b < h.y + h.height || r < h.x + h.width ? 0 : rad;
		const bl = b < h.y + h.height || l > h.x ? 0 : rad;
		if (tl === 0 && tr === 0 && br === 0 && bl === 0) {
			// Project all 4 corners so rotated underlay projections stay exact while skipping arc commands.
			inner += `M${pt(l, t)}L${pt(r, t)}L${pt(r, b)}L${pt(l, b)}Z`;
		} else {
			inner +=
				`M${pt(l + tl, t)}L${pt(r - tr, t)}${arc(tr)}${pt(r, t + tr)}` +
				`L${pt(r, b - br)}${arc(br)}${pt(r - br, b)}` +
				`L${pt(l + bl, b)}${arc(bl)}${pt(l, b - bl)}` +
				`L${pt(l, t + tl)}${arc(tl)}${pt(l + tl, t)}Z`;
		}
	}
	return inner ? `path(evenodd, "M${-FAR} ${-FAR}H${FAR}V${FAR}H${-FAR}Z${inner}")` : "";
};
