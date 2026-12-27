/** What the bars and menus show of a board. Each open board has its own. */
import { createContext, use } from "react";
import { create, createStore, useStore, type StoreApi } from "zustand";
import { persist } from "zustand/middleware";
import type { CanvasHistoryState } from "./bridge";
import type { CanvasController, CanvasSelection, CanvasStyle } from "./controller-types";

/** A live site's page. A `failed` one can be reloaded. */
export type SiteStatus = "loading" | "loaded" | "reloading" | "failed";

export interface BoardUi {
	/** `null` until Excalidraw is ready. */
	controller: CanvasController | null;
	/** Excalidraw's internals changed: it shows its own toolbar (`bridge.ts`). */
	nativeUi: boolean;
	tool: string;
	/** Whether the tool stays after one use. */
	toolLocked: boolean;
	zoom: number;
	grid: boolean;
	empty: boolean;
	background: string;
	history: CanvasHistoryState;
	selection: CanvasSelection;
	style: CanvasStyle | null;
	/** Sites with a live page. */
	sites: Record<string, SiteStatus>;
	/** The site being used, or "". */
	interactiveId: string;
	/** The player whose middle is hovered: a click there uses it. */
	hintId: string;
}

export const createBoardStore = (background: string) =>
	createStore<BoardUi>(() => ({
		controller: null,
		nativeUi: false,
		tool: "selection",
		toolLocked: false,
		zoom: 1,
		grid: false,
		empty: false,
		background,
		history: { canUndo: false, canRedo: false },
		selection: { ids: [], types: [], grouped: false, locked: false },
		style: null,
		sites: {},
		interactiveId: "",
		hintId: "",
	}));
export type BoardStore = StoreApi<BoardUi>;

const isSame = (a: unknown, b: unknown) =>
	a === b || JSON.stringify(a) === JSON.stringify(b);

/**
 * Sets only what really differs. Excalidraw reports a change on every pointer
 * move, and the bars must not render during a drag.
 */
export const syncBoard = (store: BoardStore, next: Partial<BoardUi>) => {
	const current = store.getState();
	const changed = Object.entries(next).filter(
		([key, value]) => !isSame(current[key as keyof BoardUi], value),
	);
	if (changed.length > 0) store.setState(Object.fromEntries(changed));
};

export const BoardContext = createContext<BoardStore | null>(null);

export const useBoard = <T>(select: (board: BoardUi) => T) => {
	const store = use(BoardContext);
	if (!store) throw new Error("useBoard needs a BoardContext.");
	return useStore(store, select);
};

/** Shared by every board, and remembered. */
export const useCanvasPrefs = create(
	persist(() => ({ live: false as boolean, trayOpen: false as boolean }), {
		name: "glassrune.canvas",
	}),
);
