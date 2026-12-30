/** What `glassrune://` links open, and the name used on shared canvases. */
import { create } from "zustand";
import { persist } from "zustand/middleware";
import { parseShareLink } from "@glassrune/canvas-share/links";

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
