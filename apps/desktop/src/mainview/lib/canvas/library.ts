/** Keeps the shape library on this computer, shared by every canvas. */
import { getLibraryItemsHash, restoreLibraryItems } from "@excalidraw/excalidraw";
import type { LibraryPersistenceAdapter } from "@excalidraw/excalidraw/data/library";
import type { ExcalidrawImperativeAPI, LibraryItems } from "@excalidraw/excalidraw/types";
import { getIdbStore, idb } from "./storage";

const KEY = "items";

export const libraryAdapter: LibraryPersistenceAdapter = {
	load: async () => {
		const store = await getIdbStore("library", "readonly");
		const libraryItems = await idb<LibraryItems | undefined>(store.get(KEY));
		return libraryItems
			? { libraryItems: restoreLibraryItems(libraryItems, "unpublished") }
			: null;
	},
	save: async ({ libraryItems }) => {
		const store = await getIdbStore("library", "readwrite");
		await idb(store.put(libraryItems, KEY));
	},
};

/** Every open canvas, and whether it has loaded the library. */
const editors = new Map<ExcalidrawImperativeAPI, boolean>();
let latest = 0;

/** Each canvas holds its own copy of the library; an old one would bring back what was
 *  deleted on another. Returns a function that disconnects. */
export const connectLibrary = (api: ExcalidrawImperativeAPI) => {
	editors.set(api, false);
	return () => void editors.delete(api);
};

/** Passes a changed library on to the other open canvases. */
export const syncLibrary = (from: ExcalidrawImperativeAPI, items: LibraryItems) => {
	const hash = getLibraryItemsHash(items);
	const hasLoaded = editors.get(from);
	editors.set(from, true);
	if (hash === latest) return;
	latest = hash;
	// The first change is what it loaded, which the others have already.
	if (!hasLoaded) return;
	for (const api of editors.keys())
		if (api !== from) void api.updateLibrary({ libraryItems: items });
};
