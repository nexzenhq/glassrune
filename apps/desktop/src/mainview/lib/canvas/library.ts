/** Keeps the shape library on this computer, shared by every canvas. */
import { restoreLibraryItems } from "@excalidraw/excalidraw";
import type { LibraryPersistenceAdapter } from "@excalidraw/excalidraw/data/library";
import type { LibraryItems } from "@excalidraw/excalidraw/types";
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
