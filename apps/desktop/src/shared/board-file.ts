// A canvas board is a plain Excalidraw file, so excalidraw.com and the Obsidian
// and VS Code plugins open the same file.

export const BOARD_EXTENSION = ".excalidraw";

export const isBoardPath = (path: string) => path.toLowerCase().endsWith(BOARD_EXTENSION);

/** What a new board's file holds. Its background is the window's own glass. */
export const EMPTY_BOARD = `${JSON.stringify(
	{
		type: "excalidraw",
		version: 2,
		source: "https://excalidraw.com",
		elements: [],
		appState: { viewBackgroundColor: "transparent" },
		files: {},
	},
	null,
	2,
)}\n`;
