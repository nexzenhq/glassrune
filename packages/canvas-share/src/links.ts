/** Links to a shared canvas, and to items on a canvas. */

/** What a share link holds. The key never leaves the link, so only people who have
 *  it can read or join the canvas. */
export interface ShareAddress {
	room: string;
	key: string;
}

/** Links that open the app. macOS sends them there, see `urlSchemes`. */
export const APP_SCHEME = "glassrune://";
const COLLAB_URL = "https://glassrune.nexzen.sh/collab";

/** Opens in any browser. Browsers never send the part with the key to the website. */
export const toShareLink = ({ room, key }: ShareAddress) =>
	`${COLLAB_URL}/${room}#${key}`;
export const toAppLink = ({ room, key }: ShareAddress) =>
	`${APP_SCHEME}join/${room}#${key}`;

export const toShareAddress = (room: string, key: string): ShareAddress | null =>
	/^[0-9a-f]{32}$/.test(room) && /^[\w-]{43}$/.test(key) ? { room, key } : null;

/** Reads both kinds of link. */
export const parseShareLink = (text: string) => {
	const [, room, key] = /\/(?:collab|join)\/(\w+)#([\w-]+)$/.exec(text.trim()) ?? [];
	return room && key ? toShareAddress(room, key) : null;
};

/** Links to an item look like excalidraw.com's own, so they work there too. */
const ELEMENT_LINK_HOST = "excalidraw.com";
export const toElementLink = (id: string) =>
	`https://${ELEMENT_LINK_HOST}/?element=${encodeURIComponent(id)}`;
export const parseElementLink = (link: string) => {
	if (!URL.canParse(link)) return null;
	const { hostname, searchParams } = new URL(link);
	return hostname === ELEMENT_LINK_HOST ? searchParams.get("element") : null;
};
