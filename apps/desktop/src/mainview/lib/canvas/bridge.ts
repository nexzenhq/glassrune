/**
 * The only code reaching past Excalidraw's public API (pinned to a preview build),
 * plus font asset path setup and canvas cut-outs for sites.
 */
import type { ReactNode } from "react";
import { viewportCoordsToSceneCoords } from "@excalidraw/excalidraw";
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
	AppState,
	BinaryFiles,
	ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";
import { getPlaceholderImage, PLACEHOLDER_FILE_ID } from "./media";
import { toSite } from "./site-data";

declare global {
	interface Window {
		EXCALIDRAW_ASSET_PATH?: string | string[];
	}
}
if (typeof window !== "undefined")
	window.EXCALIDRAW_ASSET_PATH = new URL("assets/excalidraw/", location.href).href;

const cutOutsInstalled = Symbol.for("glassrune.canvas-cut-outs");
const installCutOuts = () => {
	if (typeof CanvasRenderingContext2D === "undefined") return;
	const proto = CanvasRenderingContext2D.prototype;
	if (cutOutsInstalled in proto) return;
	Object.defineProperty(proto, cutOutsInstalled, { value: true });
	const rawDraw = proto.drawImage;
	const placeholder = getPlaceholderImage();
	const cutOuts = new WeakSet<object>();
	let hasCutOuts = false;

	proto.drawImage = function (
		this: CanvasRenderingContext2D,
		source: CanvasImageSource,
		...args: number[]
	) {
		if (source === placeholder) {
			const n = args.length;
			cutOuts.add(this.canvas);
			hasCutOuts = true;
			this.save();
			this.globalAlpha = 1;
			this.fillStyle = "#000";
			this.beginPath();
			this.roundRect(
				args[n - 4] ?? 0,
				args[n - 3] ?? 0,
				args[n - 2] ?? 0,
				args[n - 1] ?? 0,
				6,
			);
			this.fill();
			this.restore();
			return;
		}
		if (!hasCutOuts || !cutOuts.has(source)) {
			(rawDraw as (...a: unknown[]) => void).apply(
				this,
				arguments as unknown as unknown[],
			);
			return;
		}
		this.save();
		this.globalCompositeOperation = "destination-out";
		this.globalAlpha = 1;
		(rawDraw as (...a: unknown[]) => void).apply(this, arguments as unknown as unknown[]);
		this.restore();
	} as typeof proto.drawImage;
};

/** Styles, whose controls show in our own popovers. */
const STYLE_ACTIONS = [
	"changeStrokeColor",
	"changeBackgroundColor",
	"changeFillStyle",
	"changeStrokeWidth",
	"changeStrokeStyle",
	"changeSloppiness",
	"changeRoundness",
	"changeOpacity",
	"changeFontFamily",
	"changeFontSize",
	"changeTextAlign",
	"changeArrowType",
	"changeArrowhead",
	"changeBucketFillBackgroundColor",
	"changeFreedrawMode",
	"changeVerticalAlign",
] as const;
const REQUIRED_ACTIONS = [
	"undo",
	"redo",
	"sendToBack",
	"sendBackward",
	"bringForward",
	"bringToFront",
	"cropEditor",
	"searchMenu",
	"alignLeft",
	"alignHorizontallyCentered",
	"alignRight",
	"alignTop",
	"alignVerticallyCentered",
	"alignBottom",
	"distributeHorizontally",
	"distributeVertically",
	"group",
	"ungroup",
] as const;

/** Settings of the canvas that a menu shows with a check mark. */
const TOGGLES = [
	"gridMode",
	"objectsSnapMode",
	"arrowBinding",
	"midpointSnapping",
	"minimap",
	"stats",
	"zenMode",
	"viewMode",
] as const;

export type CanvasToggle = (typeof TOGGLES)[number];
export type CanvasToggles = Record<CanvasToggle, boolean>;
/** Actions done our way, wherever they are started from. */
const REPLACED = ["copyAsPng", "copyAsSvg", "clearCanvas", "saveFileToDisk"] as const;
type Replacements = Record<(typeof REPLACED)[number], () => void>;
/** By editor, as every editor shares the same actions. */
const replacements = new WeakMap<object, Replacements>();

export type CanvasActionName =
	| (typeof REQUIRED_ACTIONS)[number]
	| (typeof STYLE_ACTIONS)[number]
	| CanvasToggle;
export type CanvasHistoryState = { canUndo: boolean; canRedo: boolean };
/** An extra right-click menu entry. */
export interface CanvasMenuItem {
	name: string;
	/** A key of Excalidraw's own texts; other labels come from `canvas.css`. */
	label?: string;
	icon: ReactNode;
	/** Follows this built-in entry; without it, leads the menu of an item. */
	after?: string;
	isShown?: () => boolean;
	onSelect: () => void;
}

type Renderable = { visibleElements: readonly ExcalidrawElement[] };
type Internals = {
	actionManager: {
		actions: Record<string, unknown>;
		executeAction: (action: unknown, source: "ui", value: unknown) => void;
		renderAction: (name: string, data?: unknown) => ReactNode;
	};
	history: { isUndoStackEmpty: boolean; isRedoStackEmpty: boolean };
	contextMenu: { getItems: (type: unknown) => unknown[] };
	selectionTool: {
		maybeHandleResize: (
			state: {
				originalElements: ReadonlyMap<string, ExcalidrawElement>;
				resize: { handleType: unknown };
			},
			event: Pick<KeyboardEvent, "shiftKey" | "altKey" | "ctrlKey" | "metaKey">,
		) => unknown;
	};
	clipboard: { addTextFromPaste: (text: string, plain: boolean) => void };
	store: { scheduleCapture: () => void };
	renderer: { getRenderableElements: (opts: unknown) => Renderable };
	addElementsFromPasteOrLibrary: (scene: {
		elements: readonly ExcalidrawElement[];
		files: BinaryFiles;
		position: { clientX: number; clientY: number } | "center";
		retainSeed: boolean;
		preserveFrameChildrenOrder: boolean;
	}) => void;
	imageCache: Map<string, unknown>;
	state: { activeTool: { type: string }; viewModeEnabled: boolean };
	lastPointerDownEvent: PointerEvent | null;
	lastPointerUpEvent: PointerEvent | null;
	getElementLinkAtPosition: (...args: unknown[]) => ExcalidrawElement | undefined;
	getElementAtPosition: (x: number, y: number) => ExcalidrawElement | null;
	isIframeLikeElementCenter: (
		el: ExcalidrawElement | null,
		...args: unknown[]
	) => boolean;
	handleIframeLikeCenterClick: () => boolean;
	renderEmbeddables: () => unknown;
};

const originals = new WeakMap<object, Record<string, unknown>>();
const wrapMethod = <O extends object, K extends keyof O & string>(
	owner: O,
	name: K,
	wrap: (original: O[K]) => O[K],
) => {
	const own = originals.get(owner) ?? {};
	originals.set(owner, own);
	own[name] ??= owner[name];
	owner[name] = wrap(own[name] as O[K]);
};

const isRec = (v: unknown): v is Record<string, unknown> =>
	v !== null && typeof v === "object";
const APP_METHODS = [
	"getElementAtPosition",
	"getElementLinkAtPosition",
	"isIframeLikeElementCenter",
	"handleIframeLikeCenterClick",
	"renderEmbeddables",
	"addElementsFromPasteOrLibrary",
] as const;
const PART_METHODS = [
	["actionManager", "executeAction"],
	["actionManager", "renderAction"],
	["contextMenu", "getItems"],
	["selectionTool", "maybeHandleResize"],
	["clipboard", "addTextFromPaste"],
	["store", "scheduleCapture"],
	["renderer", "getRenderableElements"],
] as const;
/** A press longer or further than this is a drag, as Excalidraw sees it. */
const CLICK_MS = 300;
const CLICK_DISTANCE = 10;

const PLACEHOLDER_PROPS = {
	type: "image",
	fileId: PLACEHOLDER_FILE_ID,
	status: "saved",
	scale: [1, 1],
	crop: null,
	link: null,
	roundness: null,
} as const;

export const connectBridge = (api: ExcalidrawImperativeAPI, container: HTMLElement) => {
	installCutOuts();
	let app: unknown;
	api.registerAction({
		name: "glassruneBridge",
		label: "",
		trackEvent: false,
		perform: () => false,
		keyTest: (_e: unknown, _s: unknown, _el: unknown, instance: unknown) => {
			app = instance;
			return false;
		},
	} as unknown as Parameters<ExcalidrawImperativeAPI["registerAction"]>[0]);
	container.dispatchEvent(new KeyboardEvent("keydown", { key: "F24", bubbles: true }));

	const found = app;
	if (
		!isRec(found) ||
		!PART_METHODS.every(([part, method]) => {
			const owner = found[part];
			return isRec(owner) && typeof owner[method] === "function";
		}) ||
		!APP_METHODS.every((method) => typeof found[method] === "function") ||
		!isRec(found.history) ||
		typeof found.history.isUndoStackEmpty !== "boolean" ||
		typeof found.history.isRedoStackEmpty !== "boolean" ||
		!(found.imageCache instanceof Map) ||
		![...REQUIRED_ACTIONS, ...STYLE_ACTIONS, ...TOGGLES, ...REPLACED].every((name) =>
			isRec((found as unknown as Internals).actionManager.actions[name]),
		)
	) {
		console.error("Excalidraw's internals changed; showing its own toolbar instead.");
		return null;
	}
	const internals = found as unknown as Internals;
	const { actionManager, history } = internals;
	const styleActions = new Set<string>(STYLE_ACTIONS);
	let renderAction = actionManager.renderAction;
	// Its own style panel is hidden, but its color picker would still pop up.
	wrapMethod(actionManager, "renderAction", (original) => {
		renderAction = original;
		return (name, data) => (styleActions.has(name) ? null : original(name, data));
	});

	return {
		run: (name: CanvasActionName, value: unknown = null) =>
			actionManager.executeAction(actionManager.actions[name], "ui", value),
		/** Excalidraw's own controls for a style; shown inside its React tree only. */
		renderPanel: (name: CanvasActionName) => renderAction(name),
		getToggles: (appState: AppState) =>
			Object.fromEntries(
				TOGGLES.map((name) => {
					const action = actionManager.actions[name] as {
						checked?: (state: AppState) => boolean;
					};
					return [name, action.checked?.(appState) === true];
				}),
			) as CanvasToggles,
		replaceActions: (own: Replacements) => {
			replacements.set(internals, own);
			for (const name of REPLACED)
				wrapMethod(
					actionManager.actions[name] as { perform: (...args: unknown[]) => unknown },
					"perform",
					(perform) =>
						function (this: unknown, ...args) {
							const instead = replacements.get(args[3] as object)?.[name];
							if (!instead) return perform.apply(this, args);
							instead();
							return false;
						},
				);
		},
		getHistory: (): CanvasHistoryState => ({
			canUndo: !history.isUndoStackEmpty,
			canRedo: !history.isRedoStackEmpty,
		}),
		getElementAt: (x: number, y: number) => internals.getElementAtPosition(x, y),
		pasteText: (text: string) => internals.clipboard.addTextFromPaste(text, true),
		/** Adds a copy of another board, centered on a point of the screen. */
		addScene: (
			elements: readonly ExcalidrawElement[],
			files: BinaryFiles,
			position?: { clientX: number; clientY: number },
		) =>
			internals.addElementsFromPasteOrLibrary({
				elements,
				files,
				position: position ?? "center",
				retainSeed: true,
				preserveFrameChildrenOrder: true,
			}),
		captureNextChange: () => internals.store.scheduleCapture(),
		setResizeHandler: (
			onResize: (
				orig: ReadonlyMap<string, ExcalidrawElement>,
				handle: unknown,
				shiftKey: boolean,
			) => void,
		) => {
			const { selectionTool } = internals;
			wrapMethod(selectionTool, "maybeHandleResize", (resize) => (state, event) => {
				const resized = resize.call(selectionTool, state, event);
				if (resized)
					onResize(state.originalElements, state.resize.handleType, event.shiftKey);
				return resized;
			});
		},
		takeOverItems: ({
			isItem,
			isPlayer,
			onPlayerClick,
		}: {
			isItem: (el: ExcalidrawElement) => boolean;
			isPlayer: (el: ExcalidrawElement) => boolean;
			onPlayerClick: (id: string) => void;
		}) => {
			const views = new WeakMap<
				ExcalidrawElement,
				{ version: number; el: ExcalidrawElement }
			>();
			const toView = (el: ExcalidrawElement): ExcalidrawElement => {
				if (el.type !== "embeddable") return el;
				const known = views.get(el);
				if (known?.version === el.version) return known.el;
				if (!toSite(el)) {
					views.set(el, { version: el.version, el });
					return el;
				}
				const img = { ...el, ...PLACEHOLDER_PROPS } as ExcalidrawElement;
				const prev = known?.el;
				const view =
					prev?.type === "image" && prev.width === img.width && prev.height === img.height
						? Object.assign(prev, img)
						: img;
				views.set(el, { version: el.version, el: view });
				return view;
			};
			internals.imageCache.set(PLACEHOLDER_FILE_ID, { image: getPlaceholderImage() });
			wrapMethod(internals.renderer, "getRenderableElements", (getRenderable) => {
				let from: Renderable | undefined;
				let shown: Renderable | undefined;
				return (opts) => {
					const next = getRenderable(opts);
					if (!shown || from !== next)
						shown = { ...next, visibleElements: next.visibleElements.map(toView) };
					from = next;
					return shown;
				};
			});
			wrapMethod(internals, "getElementLinkAtPosition", (fn) => (...args) => {
				const el = fn.apply(internals, args);
				return el && isItem(el) ? undefined : el;
			});
			wrapMethod(
				internals,
				"isIframeLikeElementCenter",
				(fn) =>
					(el, ...args) =>
						(!el || !isItem(el) || isPlayer(el)) && fn.call(internals, el, ...args),
			);
			wrapMethod(internals, "handleIframeLikeCenterClick", (fn) => () => {
				const { lastPointerDownEvent: down, lastPointerUpEvent: up, state } = internals;
				if (!down || !up) return fn.call(internals);
				const { x, y } = viewportCoordsToSceneCoords(down, api.getAppState());
				const el = internals.getElementAtPosition(x, y);
				if (!el || !isItem(el)) return fn.call(internals);
				const end = viewportCoordsToSceneCoords(up, api.getAppState());
				const isClick =
					down.button === 0 &&
					state.activeTool.type === "selection" &&
					up.timeStamp - down.timeStamp <= CLICK_MS &&
					Math.hypot(end.x - x, end.y - y) <= CLICK_DISTANCE;
				if (
					!isClick ||
					!isPlayer(el) ||
					!(
						state.viewModeEnabled ||
						internals.isIframeLikeElementCenter(el, up, end.x, end.y)
					)
				)
					return false;
				onPlayerClick(el.id);
				return true;
			});
			internals.renderEmbeddables = () => null;
		},
		addMenuItems: (items: readonly CanvasMenuItem[]) => {
			const toAct = ({ name, label = "", icon, isShown, onSelect }: CanvasMenuItem) => ({
				name,
				label,
				icon,
				trackEvent: false,
				predicate: isShown,
				perform: () => {
					onSelect();
					return false;
				},
			});
			const { contextMenu } = internals;
			const lead = items.filter(({ after }) => !after).map(toAct);
			wrapMethod(contextMenu, "getItems", (getItems) => (type) => {
				const menu = getItems.call(contextMenu, type).flatMap((own) => {
					if (!isRec(own)) return [own];
					return [own, ...items.filter(({ after }) => after === own.name).map(toAct)];
				});
				return type === "element" ? [...lead, ...menu] : menu;
			});
		},
	};
};

export type CanvasBridge = NonNullable<ReturnType<typeof connectBridge>>;
