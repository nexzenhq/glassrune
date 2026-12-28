/** Per-board Zustand UI store and single-pass selection/style derivation. */
import { createContext, use } from "react";
import { create, createStore, useStore, type StoreApi } from "zustand";
import { persist } from "zustand/middleware";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { AppState } from "@excalidraw/excalidraw/types";
import type { BoardLibrary } from "../../../shared/rpc";
import type { CanvasHistoryState } from "./bridge";
import type { CanvasSession } from "./controller";
import { PLACEHOLDER_FILE_ID } from "./media";
import { toSite, type SiteData } from "./site-data";

export type SiteStatus = "loading" | "loaded" | "reloading" | "failed";
export type CanvasController = CanvasSession["controller"];
export type LibraryNote = BoardLibrary["notes"][number];
export type Point = { clientX: number; clientY: number };

export const CANVAS_TOOLS = [
	"selection",
	"hand",
	"rectangle",
	"diamond",
	"ellipse",
	"arrow",
	"line",
	"freedraw",
	"text",
	"eraser",
	"frame",
] as const;
export type CanvasTool = (typeof CANVAS_TOOLS)[number];

const DRAWING_TOOLS = new Set([
	"rectangle",
	"diamond",
	"ellipse",
	"arrow",
	"line",
	"freedraw",
	"text",
]);
type Linear = Extract<ExcalidrawElement, { type: "arrow" | "line" }>;
type TextEl = Extract<ExcalidrawElement, { type: "text" }>;

export interface CanvasSelection {
	ids: string[];
	types: string[];
	grouped: boolean;
	locked: boolean;
	site?: SiteData;
	imageFileId?: string;
}

const EMPTY_SELECTION: CanvasSelection = {
	ids: [],
	types: [],
	grouped: false,
	locked: false,
};

export const describeUi = (
	elements: readonly ExcalidrawElement[],
	appState: AppState,
) => {
	const selIds = appState.selectedElementIds;
	let anySelected = false;
	for (const id in selIds) {
		if (selIds[id]) {
			anySelected = true;
			break;
		}
	}

	const selected: ExcalidrawElement[] = [];
	const styled: ExcalidrawElement[] = [];
	if (anySelected) {
		const selectedSet = new Set<string>();
		for (const el of elements) {
			if (!el.isDeleted && selIds[el.id]) {
				selected.push(el);
				styled.push(el);
				selectedSet.add(el.id);
			}
		}
		for (const el of elements) {
			if (
				el.type === "text" &&
				!el.isDeleted &&
				el.containerId &&
				selectedSet.has(el.containerId) &&
				!selectedSet.has(el.id)
			)
				styled.push(el);
		}
	}

	const first = selected[0];
	const single = selected.length === 1 ? first : undefined;
	const site = single && toSite(single);
	const image = single?.type === "image" ? single.fileId : null;
	const groupId = first?.groupIds.at(-1);
	const selectedTypes = styled.length > 0 ? [...new Set(styled.map((e) => e.type))] : [];
	const selection: CanvasSelection = !anySelected
		? EMPTY_SELECTION
		: {
				ids: selected.map((e) => e.id),
				types: selectedTypes,
				grouped:
					selected.length > 1 &&
					groupId !== undefined &&
					selected.every((e) => e.groupIds.includes(groupId)),
				locked: selected.length > 0 && selected.every((e) => e.locked),
				...(site ? { site } : {}),
				...(image && image !== PLACEHOLDER_FILE_ID ? { imageFileId: image } : {}),
			};

	const tool = appState.activeTool.type;
	const types =
		selectedTypes.length > 0 ? selectedTypes : DRAWING_TOOLS.has(tool) ? [tool] : [];
	if (types.length === 0) return { selection, style: null };

	let drawn: ExcalidrawElement | undefined;
	let shape: ExcalidrawElement | undefined;
	let text: TextEl | undefined;
	let linear: Linear | undefined;
	for (const el of styled) {
		if (!drawn && DRAWING_TOOLS.has(el.type)) drawn = el;
		if (!shape && el.type !== "text") shape = el;
		if (!text && el.type === "text") text = el;
		if (!linear && (el.type === "arrow" || el.type === "line")) linear = el;
	}
	drawn ??= styled[0];
	shape ??= drawn;
	const elbowed = linear !== undefined && "elbowed" in linear && linear.elbowed === true;
	return {
		selection,
		style: {
			types,
			strokeColor: drawn?.strokeColor ?? appState.currentItemStrokeColor,
			backgroundColor: shape?.backgroundColor ?? appState.currentItemBackgroundColor,
			fillStyle: shape?.fillStyle ?? appState.currentItemFillStyle,
			strokeWidth: shape?.strokeWidth ?? appState.currentItemStrokeWidth,
			strokeStyle: shape?.strokeStyle ?? appState.currentItemStrokeStyle,
			roughness: shape?.roughness ?? appState.currentItemRoughness,
			round: shape ? shape.roundness !== null : appState.currentItemRoundness === "round",
			opacity: styled[0]?.opacity ?? appState.currentItemOpacity,
			fontFamily: text?.fontFamily ?? appState.currentItemFontFamily,
			fontSize: text?.fontSize ?? appState.currentItemFontSize,
			textAlign: text?.textAlign ?? appState.currentItemTextAlign,
			arrowType: linear
				? elbowed
					? ("elbow" as const)
					: linear.roundness
						? ("round" as const)
						: ("sharp" as const)
				: appState.currentItemArrowType,
			startArrowhead: linear ? linear.startArrowhead : appState.currentItemStartArrowhead,
			endArrowhead: linear ? linear.endArrowhead : appState.currentItemEndArrowhead,
		},
	};
};
export type CanvasStyle = NonNullable<ReturnType<typeof describeUi>["style"]>;

export interface BoardUi {
	controller: CanvasController | null;
	nativeUi: boolean;
	tool: string;
	toolLocked: boolean;
	zoom: number;
	grid: boolean;
	empty: boolean;
	background: string;
	history: CanvasHistoryState;
	selection: CanvasSelection;
	style: CanvasStyle | null;
	sites: Record<string, SiteStatus>;
	interactiveId: string;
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
		selection: EMPTY_SELECTION,
		style: null,
		sites: {},
		interactiveId: "",
		hintId: "",
	}));
export type BoardStore = StoreApi<BoardUi>;

const sameArr = (a: readonly string[], b: readonly string[]) =>
	a.length === b.length && a.every((v, i) => v === b[i]);

const sameShallow = (a: Record<string, unknown>, b: Record<string, unknown>) => {
	const ka = Object.keys(a);
	if (ka.length !== Object.keys(b).length) return false;
	for (const k of ka) {
		const va = a[k];
		const vb = b[k];
		if (va === vb) continue;
		if (Array.isArray(va) && Array.isArray(vb) && sameArr(va, vb)) continue;
		if (
			va &&
			vb &&
			typeof va === "object" &&
			typeof vb === "object" &&
			sameShallow(va as Record<string, unknown>, vb as Record<string, unknown>)
		)
			continue;
		return false;
	}
	return true;
};

export const syncBoard = (store: BoardStore, next: Partial<BoardUi>) => {
	const cur = store.getState();
	let patch: Partial<BoardUi> | undefined;
	for (const key of Object.keys(next) as (keyof BoardUi)[]) {
		const a = cur[key];
		const b = next[key];
		if (
			a !== b &&
			!(
				a &&
				b &&
				typeof a === "object" &&
				typeof b === "object" &&
				sameShallow(a as Record<string, unknown>, b as Record<string, unknown>)
			)
		) {
			patch ??= {};
			(patch as Record<string, unknown>)[key] = b;
		}
	}
	if (patch) store.setState(patch);
};

export const BoardContext = createContext<BoardStore | null>(null);
export const useBoard = <T>(select: (board: BoardUi) => T) => {
	const store = use(BoardContext);
	if (!store) throw new Error("useBoard needs a BoardContext.");
	return useStore(store, select);
};

export const useCanvasPrefs = create(
	persist(() => ({ live: false as boolean, trayOpen: false as boolean }), {
		name: "glassrune.canvas",
	}),
);
