/** Links to a shared canvas, and what `glassrune://` links open. */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { APP_SCHEME } from "../../shared/app-scheme";

/** What a share link holds. The key never leaves the link, so only people who have
 *  it can read or join the canvas. */
export interface ShareAddress {
	room: string;
	key: string;
}

export const toShareLink = ({ room, key }: ShareAddress) =>
	`${APP_SCHEME}join/#${room}.${key}`;

export const parseShareLink = (text: string): ShareAddress | null => {
	const [, room, key] = /\/join\/?#([0-9a-f]{32})\.([\w-]{43})$/.exec(text.trim()) ?? [];
	return room && key ? { room, key } : null;
};

/** The name others see next to this person's cursor. Kept on this computer. */
export const useShareProfile = create(
	persist(() => ({ name: "" }), { name: "glassrune.share" }),
);

/** `null` while the dialog to join a canvas is closed, else the link it starts with. */
export const useJoinDialog = create<{ link: string | null }>(() => ({ link: null }));

/** Opens a `glassrune://` link from the browser or a chat. */
export const openAppLink = (link: string) => {
	if (parseShareLink(link)) return useJoinDialog.setState({ link });
	const { hostname, hash } = new URL(link);
	// A shape library picked on libraries.excalidraw.com. The canvas reads it from here.
	if (hostname === "library" && hash.startsWith("#addLibrary=")) location.hash = hash;
};
