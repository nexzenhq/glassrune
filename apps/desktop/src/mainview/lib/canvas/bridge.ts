/**
 * The only code reaching past Excalidraw's public API (pinned to 0.18.1), plus
 * font asset path setup, canvas cut-outs for sites, and lazy context-menu icons.
 */
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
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

const SELECT_ALL_SVG =
	"<path d='M12.034 12.681a.498.498 0 0 1 .647-.647l9 3.5a.5.5 0 0 1-.033.943l-3.444 1.068a1 1 0 0 0-.66.66l-1.067 3.443a.5.5 0 0 1-.943.033z'/><path d='M5 3a2 2 0 0 0-2 2'/><path d='M19 3a2 2 0 0 1 2 2'/><path d='M5 21a2 2 0 0 1-2-2'/><path d='M9 3h1'/><path d='M9 21h2'/><path d='M14 3h1'/><path d='M3 9v1'/><path d='M21 9v2'/><path d='M3 14v1'/>";

const MENU_ICONS: Record<string, string> = {
	".context-menu-item.checkmark": "<path d='M20 6 9 17l-5-5'/>",
	reloadSite:
		"<path d='M21 12a9 9 0 1 1-9-9c2.52 0 4.93 1 6.74 2.74L21 8'/><path d='M21 3v5h-5'/>",
	cut: "<circle cx='6' cy='6' r='3'/><path d='M8.12 8.12 12 12'/><path d='M20 4 8.12 15.88'/><circle cx='6' cy='18' r='3'/><path d='M14.8 14.8 20 20'/>",
	copy: "<rect width='14' height='14' x='8' y='8' rx='2' ry='2'/><path d='M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'/>",
	paste:
		"<path d='M11 14h10'/><path d='M16 4h2a2 2 0 0 1 2 2v1.344'/><path d='m17 18 4-4-4-4'/><path d='M8 4H6a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h12a2 2 0 0 0 1.793-1.113'/><rect x='8' y='2' width='8' height='4' rx='1'/>",
	pastePlainText:
		"<rect width='8' height='4' x='8' y='2' rx='1'/><path d='M16 4h2a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2H6a2 2 0 0 1-2-2V6a2 2 0 0 1 2-2h2'/><path d='M9 12v-1h6v1'/><path d='M11 17h2'/><path d='M12 11v6'/>",
	copyText:
		"<path d='M6 22a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h8a2.4 2.4 0 0 1 1.704.706l3.588 3.588A2.4 2.4 0 0 1 20 8v12a2 2 0 0 1-2 2z'/><path d='M14 2v5a1 1 0 0 0 1 1h5'/><path d='M10 9H8'/><path d='M16 13H8'/><path d='M16 17H8'/>",
	selectAll: SELECT_ALL_SVG,
	selectAllElementsInFrame: SELECT_ALL_SVG,
	unlockAllElements:
		"<rect width='18' height='11' x='3' y='11' rx='2' ry='2'/><path d='M7 11V7a5 5 0 0 1 9.9-1'/>",
	wrapSelectionInFrame:
		"<line x1='22' x2='2' y1='6' y2='6'/><line x1='22' x2='2' y1='18' y2='18'/><line x1='6' x2='6' y1='2' y2='22'/><line x1='18' x2='18' y1='2' y2='22'/>",
	removeAllElementsFromFrame:
		"<path d='m16 17 5-5-5-5'/><path d='M21 12H9'/><path d='M9 21H5a2 2 0 0 1-2-2V5a2 2 0 0 1 2-2h4'/>",
	cropEditor: "<path d='M6 2v14a2 2 0 0 0 2 2h14'/><path d='M18 22V8a2 2 0 0 0-2-2H2'/>",
	copyStyles:
		"<path d='m14.622 17.897-10.68-2.913'/><path d='M18.376 2.622a1 1 0 1 1 3.002 3.002L17.36 9.643a.5.5 0 0 0 0 .707l.944.944a2.41 2.41 0 0 1 0 3.408l-.944.944a.5.5 0 0 1-.707 0L8.354 7.348a.5.5 0 0 1 0-.707l.944-.944a2.41 2.41 0 0 1 3.408 0l.944.944a.5.5 0 0 0 .707 0z'/><path d='M9 8c-1.804 2.71-3.97 3.46-6.583 3.948a.507.507 0 0 0-.302.819l7.32 8.883a1 1 0 0 0 1.185.204C12.735 20.405 16 16.792 16 15'/>",
	pasteStyles:
		"<rect width='16' height='6' x='2' y='2' rx='2'/><path d='M10 16v-2a2 2 0 0 1 2-2h8a2 2 0 0 0 2-2V7a2 2 0 0 0-2-2h-2'/><rect width='4' height='6' x='8' y='16' rx='1'/>",
	group:
		"<path d='M3 7V5c0-1.1.9-2 2-2h2'/><path d='M17 3h2c1.1 0 2 .9 2 2v2'/><path d='M21 17v2c0 1.1-.9 2-2 2h-2'/><path d='M7 21H5c-1.1 0-2-.9-2-2v-2'/><rect width='7' height='5' x='7' y='7' rx='1'/><rect width='7' height='5' x='10' y='12' rx='1'/>",
	ungroup:
		"<rect x='11' y='14' width='10' height='7' rx='2'/><rect x='3' y='3' width='10' height='7' rx='2'/>",
	autoResize:
		"<path d='M12 3H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2v-7'/><path d='M14 15H9v-5'/><path d='M16 3h5v5'/><path d='M21 3 9 15'/>",
	bindText:
		"<path d='M12 20h-1a2 2 0 0 1-2-2 2 2 0 0 1-2 2H6'/><path d='M13 8h7a2 2 0 0 1 2 2v4a2 2 0 0 1-2 2h-7'/><path d='M5 16H4a2 2 0 0 1-2-2v-4a2 2 0 0 1 2-2h1'/><path d='M6 4h1a2 2 0 0 1 2 2 2 2 0 0 1 2-2h1'/><path d='M9 6v12'/>",
	unbindText:
		"<path d='m18.84 12.25 1.72-1.71h-.02a5.004 5.004 0 0 0-.12-7.07 5.006 5.006 0 0 0-6.95 0l-1.72 1.71'/><path d='m5.17 11.75-1.71 1.71a5.004 5.004 0 0 0 .12 7.07 5.006 5.006 0 0 0 6.95 0l1.71-1.71'/><line x1='8' x2='8' y1='2' y2='5'/><line x1='2' x2='5' y1='8' y2='8'/><line x1='16' x2='16' y1='19' y2='22'/><line x1='19' x2='22' y1='16' y2='16'/>",
	wrapTextInContainer:
		"<path d='M12 4v16'/><path d='M4 7V5a1 1 0 0 1 1-1h14a1 1 0 0 1 1 1v2'/><path d='M9 20h6'/>",
	sendBackward: "<path d='m6 9 6 6 6-6'/>",
	bringForward: "<path d='m18 15-6-6-6 6'/>",
	sendToBack: "<path d='M12 17V3'/><path d='m6 11 6 6 6-6'/><path d='M19 21H5'/>",
	bringToFront: "<path d='M5 3h14'/><path d='m18 13-6-6-6 6'/><path d='M12 7v14'/>",
	flipHorizontal:
		"<path d='M8 3H5a2 2 0 0 0-2 2v14c0 1.1.9 2 2 2h3'/><path d='M16 3h3a2 2 0 0 1 2 2v14a2 2 0 0 1-2 2h-3'/><path d='M12 20v2'/><path d='M12 14v2'/><path d='M12 8v2'/><path d='M12 2v2'/>",
	flipVertical:
		"<path d='M21 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v3'/><path d='M21 16v3a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-3'/><path d='M4 12H2'/><path d='M10 12H8'/><path d='M16 12h-2'/><path d='M22 12h-2'/>",
	toggleLinearEditor:
		"<circle cx='19' cy='5' r='2'/><circle cx='5' cy='19' r='2'/><path d='M5 17A12 12 0 0 1 17 5'/>",
	hyperlink:
		"<path d='M10 13a5 5 0 0 0 7.54.54l3-3a5 5 0 0 0-7.07-7.07l-1.72 1.71'/><path d='M14 11a5 5 0 0 0-7.54-.54l-3 3a5 5 0 0 0 7.07 7.07l1.71-1.71'/>",
	duplicateSelection:
		"<line x1='15' x2='15' y1='12' y2='18'/><line x1='12' x2='18' y1='15' y2='15'/><rect width='14' height='14' x='8' y='8' rx='2' ry='2'/><path d='M4 16c-1.1 0-2-.9-2-2V4c0-1.1.9-2 2-2h10c1.1 0 2 .9 2 2'/>",
	toggleElementLock:
		"<rect width='18' height='11' x='3' y='11' rx='2' ry='2'/><path d='M7 11V7a5 5 0 0 1 10 0v4'/>",
	deleteSelectedElements:
		"<path d='M10 11v6'/><path d='M14 11v6'/><path d='M19 6v14a2 2 0 0 1-2 2H7a2 2 0 0 1-2-2V6'/><path d='M3 6h18'/><path d='M8 6V4a2 2 0 0 1 2-2h4a2 2 0 0 1 2 2v2'/>",
	gridMode:
		"<rect width='18' height='18' x='3' y='3' rx='2'/><path d='M3 9h18'/><path d='M3 15h18'/><path d='M9 3v18'/><path d='M15 3v18'/>",
	objectsSnapMode:
		"<path d='m12 15 4 4'/><path d='M2.352 10.648a1.205 1.205 0 0 0 0 1.704l2.296 2.296a1.205 1.205 0 0 0 1.704 0l6.029-6.029a1 1 0 1 1 3 3l-6.029 6.029a1.205 1.205 0 0 0 0 1.704l2.296 2.296a1.205 1.205 0 0 0 1.704 0l6.365-6.367A1 1 0 0 0 8.716 4.282z'/><path d='m5 8 4 4'/>",
};

const installMenuIcons = () => {
	if (
		typeof document === "undefined" ||
		document.getElementById("glassrune-canvas-icons")
	)
		return;
	const head =
		"<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'>";
	const style = document.createElement("style");
	style.id = "glassrune-canvas-icons";
	style.textContent = Object.entries(MENU_ICONS)
		.map(([k, body]) => {
			const sel = k.startsWith(".") ? k : `[data-testid="${k}"]`;
			return `.glassrune-canvas .excalidraw .context-menu ${sel}{--item-icon:url("data:image/svg+xml,${encodeURIComponent(`${head}${body}</svg>`)}")}`;
		})
		.join("");
	document.head.appendChild(style);
};

const REQUIRED_ACTIONS = [
	"undo",
	"redo",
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

export type CanvasActionName = (typeof REQUIRED_ACTIONS)[number];
export type CanvasHistoryState = { canUndo: boolean; canRedo: boolean };
export interface CanvasMenuItem {
	name: string;
	after?: string;
	isShown?: () => boolean;
	onSelect: () => void;
}

type Renderable = { visibleElements: readonly ExcalidrawElement[] };
type Internals = {
	actionManager: {
		actions: Record<string, unknown>;
		executeAction: (action: unknown, source: "ui", value: unknown) => void;
	};
	history: { isUndoStackEmpty: boolean; isRedoStackEmpty: boolean };
	getContextMenuItems?: (type: unknown) => unknown[];
	maybeHandleResize?: (
		state: {
			originalElements: ReadonlyMap<string, ExcalidrawElement>;
			resize: { handleType: unknown };
		},
		event: Pick<KeyboardEvent, "shiftKey" | "altKey" | "ctrlKey" | "metaKey">,
	) => unknown;
	addTextFromPaste?: (text: string, plain: boolean) => void;
	store?: unknown;
	renderer: {
		getRenderableElements: ((opts: unknown) => Renderable) & { clear: () => void };
	};
	imageCache: Map<string, unknown>;
	getElementLinkAtPosition: (...args: unknown[]) => ExcalidrawElement | undefined;
	getElementAtPosition: (x: number, y: number) => ExcalidrawElement | null;
	isIframeLikeElementCenter: (
		el: ExcalidrawElement | null,
		...args: unknown[]
	) => boolean;
	handleEmbeddableCenterClick: (el: ExcalidrawElement) => void;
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
const ITEM_METHODS = [
	"getElementAtPosition",
	"getElementLinkAtPosition",
	"isIframeLikeElementCenter",
	"handleEmbeddableCenterClick",
	"renderEmbeddables",
] as const;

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
	installMenuIcons();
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
		!isRec(found.actionManager) ||
		!isRec(found.history) ||
		!isRec(found.renderer) ||
		!isRec(found.actionManager.actions) ||
		typeof found.actionManager.executeAction !== "function" ||
		!REQUIRED_ACTIONS.every((n) =>
			isRec((found.actionManager as { actions: Record<string, unknown> }).actions[n]),
		) ||
		typeof found.history.isUndoStackEmpty !== "boolean" ||
		typeof found.history.isRedoStackEmpty !== "boolean" ||
		typeof found.renderer.getRenderableElements !== "function" ||
		!(found.imageCache instanceof Map) ||
		!ITEM_METHODS.every((n) => typeof found[n] === "function")
	) {
		console.error("Excalidraw's internals changed; showing its own toolbar instead.");
		return null;
	}
	const internals = found as unknown as Internals;
	const { actionManager, history } = internals;

	return {
		run: (name: CanvasActionName, value: unknown = null) =>
			actionManager.executeAction(actionManager.actions[name], "ui", value),
		getHistory: (): CanvasHistoryState => ({
			canUndo: !history.isUndoStackEmpty,
			canRedo: !history.isRedoStackEmpty,
		}),
		getElementAt: (x: number, y: number) => internals.getElementAtPosition(x, y),
		pasteText: (text: string) => internals.addTextFromPaste?.(text, true),
		captureNextChange: () => {
			const { store } = internals;
			if (isRec(store) && typeof store.shouldCaptureIncrement === "function")
				store.shouldCaptureIncrement();
		},
		setResizeHandler: (
			onResize: (
				orig: ReadonlyMap<string, ExcalidrawElement>,
				handle: unknown,
				shiftKey: boolean,
			) => void,
		) => {
			if (typeof internals.maybeHandleResize !== "function") return;
			wrapMethod(internals, "maybeHandleResize", (resize) => (state, event) => {
				const resized = resize?.call(internals, state, event);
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
				return Object.assign(
					(opts: unknown) => {
						const next = getRenderable(opts);
						if (!shown || from !== next)
							shown = { ...next, visibleElements: next.visibleElements.map(toView) };
						from = next;
						return shown;
					},
					{ clear: () => getRenderable.clear() },
				);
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
			wrapMethod(
				internals,
				"handleEmbeddableCenterClick",
				(fn) => (el) => (isItem(el) ? onPlayerClick(el.id) : fn.call(internals, el)),
			);
			internals.renderEmbeddables = () => null;
		},
		addMenuItems: (items: readonly CanvasMenuItem[]) => {
			if (typeof internals.getContextMenuItems !== "function") return;
			const toAct = ({ name, isShown, onSelect }: CanvasMenuItem) => ({
				name,
				label: "",
				trackEvent: false,
				predicate: isShown,
				perform: () => {
					onSelect();
					return false;
				},
			});
			const top = items.filter((i) => !i.after).map(toAct);
			wrapMethod(internals, "getContextMenuItems", (fn) => (type) => {
				const menu = (fn?.call(internals, type) ?? []).flatMap((own) => {
					const name = isRec(own) ? own.name : undefined;
					return [own, ...items.filter((i) => i.after === name).map(toAct)];
				});
				return type === "element" ? [...top, ...menu] : menu;
			});
		},
	};
};

export type CanvasBridge = NonNullable<ReturnType<typeof connectBridge>>;
