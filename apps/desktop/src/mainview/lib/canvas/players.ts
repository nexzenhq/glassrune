/**
 * YouTube videos and X posts are shown with their site's own embed, as other
 * Excalidraws show them, rather than as a whole page.
 */
import type { BoxSize } from "./geometry";
import type { SiteData } from "./item-data";

export interface Player {
	provider: "youtube" | "x";
	src: (dark: boolean) => string;
	thumbnail?: string;
	/** On-canvas size of a new one, as it is in Excalidraw. */
	size: BoxSize;
}

/** YouTube plays only for apps that say who they are, by their bundle id. */
export const PLAYER_REFERRER = "https://dev.ardzero.glassrune";

const YOUTUBE_ORIGIN = "https://www.youtube.com";
const X_EMBED_ORIGIN = "https://platform.twitter.com";
const YOUTUBE_HOST = /^(?:(?:www|m|music)\.)?youtube\.com$/;
const X_HOST = /^(?:(?:www|mobile)\.)?(?:x|twitter)\.com$/;

/** `90`, `90s` or `1h2m3s`, as seconds. */
const toSeconds = (time: string | null) => {
	const match = /^(?:(\d+)h)?(?:(\d+)m)?(?:(\d+)s?)?$/.exec(time ?? "");
	const [hours = 0, minutes = 0, seconds = 0] = (match ?? [])
		.slice(1)
		.map((part) => Number(part ?? 0));
	return hours * 3600 + minutes * 60 + seconds;
};

const toYoutube = ({ hostname, pathname, searchParams }: URL) => {
	const [first = "", second = ""] = pathname.split("/").slice(1);
	const isShort = hostname.replace(/^www\./, "") === "youtu.be";
	if (!isShort && !YOUTUBE_HOST.test(hostname)) return null;
	const list = searchParams.get("list") ?? "";
	const isList = first === "playlist" || (first === "embed" && second === "videoseries");
	if (!isShort && isList && /^[\w-]+$/.test(list))
		return { path: `videoseries?list=${list}&`, start: 0 };
	const id = isShort
		? first
		: first === "watch"
			? searchParams.get("v")
			: ["embed", "shorts", "live"].includes(first)
				? second
				: null;
	if (!id || !/^[\w-]{11}$/.test(id)) return null;
	const time = searchParams.get("t") ?? searchParams.get("start");
	return {
		id,
		path: `${id}?`,
		start: toSeconds(time),
		portrait: first === "shorts",
	};
};

/** The embed an address has, if it is a video or post. */
export const getPlayer = (address: string): Player | null => {
	if (!URL.canParse(address)) return null;
	const url = new URL(address);
	const youtube = toYoutube(url);
	if (youtube) {
		const { id, path, start, portrait } = youtube;
		const src = `${YOUTUBE_ORIGIN}/embed/${path}${start ? `&start=${start}` : ""}`;
		return {
			provider: "youtube",
			src: () => src,
			...(id && { thumbnail: `https://i.ytimg.com/vi/${id}/hqdefault.jpg` }),
			size: portrait ? { width: 315, height: 560 } : { width: 560, height: 315 },
		};
	}
	const post = X_HOST.test(url.hostname)
		? /^\/[^/]+(?:\/web)?\/status\/(\d+)/.exec(url.pathname)?.[1]
		: undefined;
	if (!post) return null;
	return {
		provider: "x",
		src: (dark) =>
			`${X_EMBED_ORIGIN}/embed/Tweet.html?id=${post}&dnt=true&theme=${dark ? "dark" : "light"}`,
		size: { width: 480, height: 480 },
	};
};

/** The page a site shows, and how wide it is laid out. A player's is its embed. */
export const toShownPage = ({ url, siteWidth }: SiteData, dark: boolean) => ({
	url: getPlayer(url)?.src(dark) ?? url,
	siteWidth,
});
