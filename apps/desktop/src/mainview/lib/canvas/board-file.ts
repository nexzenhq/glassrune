/**
 * Board file serialization, non-destructive external merge, live sync with the
 * editor store, and per-path viewport memory.
 */
import { CaptureUpdateAction, restoreElements } from "@excalidraw/excalidraw";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
	AppState,
	BinaryFileData,
	BinaryFiles,
	ExcalidrawImperativeAPI,
} from "@excalidraw/excalidraw/types";
import { showEditorNotice } from "@/components/editor-area/editor-notice-store";
import { registerPendingEdits } from "@/lib/pending-edits";
import { useEditorStore } from "@/stores/editor-store";
import { BLOCKED_TYPES } from "@glassrune/canvas-share/channel";
import { EMPTY_BOARD } from "../../../shared/board-file";
import { PLACEHOLDER_FILE_ID } from "./media";
import { toAdoptedData } from "./site-data";

export interface RawElement {
	id: string;
	type: string;
	[key: string]: unknown;
}

export interface BoardDocument {
	elements: RawElement[];
	appState?: Record<string, unknown> | null;
	files?: Record<string, { dataURL: string; [key: string]: unknown }> | null;
	[key: string]: unknown;
}

export interface BoardState {
	elements: readonly OrderedExcalidrawElement[];
	files: BinaryFiles;
	background: string;
	grid: boolean;
}

export interface BoardSnapshot {
	content: string;
	diskContent: string;
	reloadVersion: number;
	isDirty: boolean;
}

export interface CanvasView {
	scrollX: number;
	scrollY: number;
	zoom: number;
}

type SceneElements = readonly OrderedExcalidrawElement[];
const isRecord = (v: unknown): v is Record<string, unknown> =>
	v !== null && typeof v === "object" && !Array.isArray(v);

/** `null` when text is not a valid board. Empty string starts a new board. */
export const parseBoard = (content: string): BoardDocument | null => {
	try {
		const doc: unknown = JSON.parse(content.trim() || EMPTY_BOARD);
		if (!isRecord(doc) || !Array.isArray(doc.elements)) return null;
		for (const el of doc.elements)
			if (!isRecord(el) || typeof el.id !== "string" || typeof el.type !== "string")
				return null;
		if (doc.appState != null && !isRecord(doc.appState)) return null;
		if (doc.files != null) {
			if (!isRecord(doc.files)) return null;
			for (const file of Object.values(doc.files))
				if (!isRecord(file) || typeof file.dataURL !== "string") return null;
		}
		return doc as BoardDocument;
	} catch {
		return null;
	}
};

export const toSceneElements = (elements: readonly RawElement[]) =>
	restoreElements(
		elements.filter(({ type }) => !BLOCKED_TYPES.has(type)) as unknown as Parameters<
			typeof restoreElements
		>[0],
		null,
		{ repairBindings: true },
	).map((el) => {
		const customData = toAdoptedData(el);
		return customData ? { ...el, customData } : el;
	});

export const backgroundOf = ({ appState }: BoardDocument) =>
	typeof appState?.viewBackgroundColor === "string"
		? appState.viewBackgroundColor
		: "#ffffff";
export const isGridOn = ({ appState }: BoardDocument) =>
	appState?.gridModeEnabled === true;
export const serializeBoard = (doc: BoardDocument) => `${JSON.stringify(doc, null, 2)}\n`;
export const toBinaryFiles = ({ files }: BoardDocument) =>
	Object.values(files ?? {}) as unknown as BinaryFileData[];

/** Packs (version, versionNonce) into one number without allocating strings. */
const versionKey = (el: Pick<OrderedExcalidrawElement, "version" | "versionNonce">) =>
	el.version * 4294967296 + (el.versionNonce >>> 0);

interface BoardBase {
	document: BoardDocument;
	versions: Map<string, number>;
	order: string[];
}

const toOrder = (elements: SceneElements) => {
	const out: string[] = [];
	for (const el of elements) if (!el.isDeleted) out.push(el.id);
	return out;
};

const toBase = (document: BoardDocument, elements: SceneElements): BoardBase => {
	const versions = new Map<string, number>();
	for (const el of elements) versions.set(el.id, versionKey(el));
	return { document, versions, order: toOrder(elements) };
};

const isChanged = (
	{ document, versions, order }: BoardBase,
	{ elements, files, background, grid }: BoardState,
) => {
	if (isGridOn(document) !== grid || backgroundOf(document) !== background) return true;
	let idx = 0;
	for (const el of elements) {
		if (el.isDeleted) continue;
		if (
			idx >= order.length ||
			el.id !== order[idx] ||
			versions.get(el.id) !== versionKey(el)
		)
			return true;
		// On a shared canvas a picture can come in after its element.
		if (el.type === "image" && el.fileId && el.fileId !== PLACEHOLDER_FILE_ID)
			if (el.fileId in files && !(el.fileId in (document.files ?? {}))) return true;
		idx++;
	}
	return idx !== order.length;
};

const toDocument = (
	{ document, versions }: BoardBase,
	{ elements, files, background, grid }: BoardState,
): BoardDocument => {
	const originals = new Map(document.elements.map((el) => [el.id, el]));
	const known = new Set<string>();
	const written: RawElement[] = [];
	for (const el of elements) {
		known.add(el.id);
		if (el.isDeleted) continue;
		const orig = originals.get(el.id);
		written.push(orig && versions.get(el.id) === versionKey(el) ? orig : { ...el });
	}
	for (const el of document.elements)
		if (!el.isDeleted && !known.has(el.id) && !versions.has(el.id)) written.push(el);
	const outFiles: NonNullable<BoardDocument["files"]> = {};
	for (const el of written) {
		const fid = el.fileId;
		if (typeof fid !== "string" || fid === PLACEHOLDER_FILE_ID || fid in outFiles)
			continue;
		const file = document.files?.[fid] ?? files[fid];
		if (file) outFiles[fid] = { ...file };
	}
	return {
		...document,
		elements: written,
		appState: {
			...document.appState,
			...(grid !== isGridOn(document) && { gridModeEnabled: grid }),
			...(background !== backgroundOf(document) && { viewBackgroundColor: background }),
		},
		files: outFiles,
	};
};

const mergeScene = (
	local: SceneElements,
	base: BoardBase,
	next: BoardDocument,
	busyIds: ReadonlySet<string>,
) => {
	const before = new Map(base.document.elements.map((el) => [el.id, JSON.stringify(el)]));
	const after = new Map(next.elements.map((el) => [el.id, JSON.stringify(el)]));
	const localById = new Map(local.map((el) => [el.id, el]));
	const sameInFile = (id: string) => before.has(id) && before.get(id) === after.get(id);
	const incoming = toSceneElements(next.elements).map((el) => {
		const own = localById.get(el.id);
		const isSameVersion =
			own !== undefined &&
			versionKey(own) === versionKey(el) &&
			versionKey(own) === base.versions.get(el.id);
		// Changed without a newer version, as by hand. Others on a shared canvas need one.
		return isSameVersion && !sameInFile(el.id) ? { ...el, version: el.version + 1 } : el;
	});
	const incomingById = new Map(incoming.map((el) => [el.id, el]));

	const merged = local.map((el) => {
		if (
			busyIds.has(el.id) ||
			base.versions.get(el.id) !== versionKey(el) ||
			sameInFile(el.id)
		)
			return el;
		return incomingById.get(el.id) ?? { ...el, isDeleted: true };
	});
	const added = incoming.filter(({ id }) => !localById.has(id) && !base.versions.has(id));
	const all = [...merged, ...added];

	const incomingOrder = toOrder(incoming);
	const order = new Map(incomingOrder.map((id, i) => [id, i]));
	let lastIdx = -1;
	let reordered = false;
	for (const el of all) {
		if (el.isDeleted) continue;
		const pos = order.get(el.id);
		if (pos === undefined) continue;
		if (pos < lastIdx) {
			reordered = true;
			break;
		}
		lastIdx = pos;
	}
	const sameOrder =
		base.order.length === incomingOrder.length &&
		base.order.every((id, i) => id === incomingOrder[i]);
	const versions = new Map<string, number>();
	for (const el of incoming)
		versions.set(
			el.id,
			(sameInFile(el.id) ? base.versions.get(el.id) : undefined) ?? versionKey(el),
		);
	return {
		elements:
			reordered && !sameOrder
				? all.toSorted(
						(a, b) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size),
					)
				: all,
		base: { document: next, versions, order: incomingOrder } satisfies BoardBase,
	};
};

// Board sync with editor store

/** Debounces multi-MB board serialization; flushed immediately on save/tab-switch/close. */
const COMMIT_DELAY_MS = 1_200;
const pathCache = new Map<number, string>();

export const getBoardFile = (fileId: number) => {
	const { openFiles } = useEditorStore.getState();
	const cached = pathCache.get(fileId);
	if (cached) {
		const hit = openFiles.get(cached);
		if (hit?.id === fileId) return hit;
	}
	for (const file of openFiles.values()) {
		if (file.id === fileId) {
			pathCache.set(fileId, file.path);
			return file;
		}
	}
	pathCache.delete(fileId);
	return undefined;
};

const toBusyIds = (s: AppState) => {
	const ids = new Set<string>();
	for (const el of [
		s.editingTextElement,
		s.newElement,
		s.resizingElement,
		s.multiElement,
	])
		if (el) ids.add(el.id);
	if (s.cursorButton === "down")
		for (const id in s.selectedElementIds) if (s.selectedElementIds[id]) ids.add(id);
	return ids;
};

const MAX_COMMITTED = 4;

const toDiskBase = (diskText: string | undefined, localBase: BoardBase): BoardBase => {
	const diskDoc = diskText === undefined ? null : parseBoard(diskText);
	if (!diskDoc) return { document: { elements: [] }, versions: new Map(), order: [] };
	const localRaw = new Map(
		localBase.document.elements.map((el) => [el.id, JSON.stringify(el)]),
	);
	const versions = new Map<string, number>();
	const order: string[] = [];
	for (const raw of diskDoc.elements) {
		if (raw.isDeleted !== true && !BLOCKED_TYPES.has(raw.type)) order.push(raw.id);
		const localVer = localBase.versions.get(raw.id);
		if (localVer !== undefined && localRaw.get(raw.id) === JSON.stringify(raw)) {
			versions.set(raw.id, localVer);
		} else {
			const v = typeof raw.version === "number" ? raw.version : 0;
			const n = typeof raw.versionNonce === "number" ? raw.versionNonce : 0;
			const key = v * 4294967296 + (n >>> 0);
			versions.set(raw.id, key === localVer ? Number.NaN : key);
		}
	}
	return { document: diskDoc, versions, order };
};

export const createBoardSync = ({
	fileId,
	api,
	document,
	snapshot,
	getBackground,
	onBackground,
	onReadable,
}: {
	fileId: number;
	api: ExcalidrawImperativeAPI;
	document: BoardDocument;
	snapshot?: BoardSnapshot;
	getBackground: () => string;
	onBackground: (color: string) => void;
	onReadable: (readable: boolean) => void;
}) => {
	const opened = snapshot ?? getBoardFile(fileId);
	let base = toBase(document, []);
	let content = opened?.content;
	let diskBase = base;
	let diskContent = opened?.diskContent;
	let reloadVersion = opened?.reloadVersion;
	let saveError = getBoardFile(fileId)?.saveError;
	const initialDirty = opened?.isDirty ?? false;
	const committed: { content: string; base: BoardBase }[] = [];
	let started = false;
	let readable = true;
	let timer: ReturnType<typeof setTimeout> | undefined;
	let latest: BoardState | undefined;

	const rememberCommit = (nextContent: string, nextBase: BoardBase) => {
		if (committed.at(-1)?.content === nextContent) return;
		committed.push({ content: nextContent, base: nextBase });
		if (committed.length > MAX_COMMITTED) committed.shift();
	};

	const hasEdits = () =>
		started && readable && latest !== undefined && isChanged(base, latest);

	const commit = () => {
		clearTimeout(timer);
		timer = undefined;
		const file = getBoardFile(fileId);
		if (!file || !latest || !hasEdits()) return;
		const next = toDocument(base, latest);
		base = toBase(next, latest.elements);
		content = serializeBoard(next);
		rememberCommit(content, base);
		useEditorStore.getState().updateContent(file.path, content);
	};

	const schedule = () => {
		if (timer !== undefined || !hasEdits()) return;
		timer = setTimeout(() => {
			timer = undefined;
			if (api.getAppState().cursorButton === "down") schedule();
			else commit();
		}, COMMIT_DELAY_MS);
	};

	const takeFile = (text: string, from: BoardBase) => {
		const next = parseBoard(text);
		readable = next !== null;
		onReadable(readable);
		if (!next || !latest) return;
		if (backgroundOf(next) !== backgroundOf(from.document))
			onBackground(backgroundOf(next));
		const merged = mergeScene(
			api.getSceneElementsIncludingDeleted(),
			from,
			next,
			toBusyIds(api.getAppState()),
		);
		const gridChanged = isGridOn(from.document) !== isGridOn(next);
		base = merged.base;
		latest = {
			elements: merged.elements,
			files: latest.files,
			background: getBackground(),
			grid: gridChanged ? isGridOn(next) : latest.grid,
		};
		api.addFiles(toBinaryFiles(next));
		api.updateScene({
			elements: merged.elements,
			appState: { gridModeEnabled: latest.grid },
			captureUpdate: CaptureUpdateAction.NEVER,
		});
	};

	const syncFromStore = () => {
		const file = getBoardFile(fileId);
		if (!file) return;
		if (!started) {
			if (file.reloadVersion === reloadVersion) diskContent = file.diskContent;
			return;
		}
		if (file.saveError && file.saveError !== saveError)
			showEditorNotice(`This canvas couldn't be saved. ${file.saveError}`);
		saveError = file.saveError;
		const reloaded = file.reloadVersion !== reloadVersion;
		const saved = file.diskContent !== diskContent;
		if (!reloaded && !saved && file.content === content) return;
		const from = reloaded ? diskBase : base;
		const isNew = reloaded || file.content !== content;
		reloadVersion = file.reloadVersion;
		diskContent = file.diskContent;
		content = file.content;
		if (isNew) takeFile(file.content, from);
		if (reloaded) {
			if (readable) {
				diskBase = base;
				committed.length = 0;
			}
		} else if (saved) {
			// Match the exact base that was written to disk even when newer commits are still dirty.
			const idx = committed.findLastIndex((entry) => entry.content === file.diskContent);
			if (idx >= 0) {
				diskBase = committed[idx]!.base;
				committed.splice(0, idx + 1);
			} else if (readable && !file.isDirty) {
				diskBase = base;
				committed.length = 0;
			} else {
				// Evicted from the queue or an older in-flight save after remount: derive from diskContent.
				diskBase = toDiskBase(file.diskContent, base);
			}
		} else if (readable && !file.isDirty) {
			diskBase = base;
			committed.length = 0;
		}
		schedule();
	};

	const stopWatching = useEditorStore.subscribe(syncFromStore);

	const unregister = registerPendingEdits({
		getPath: () => getBoardFile(fileId)?.path ?? "",
		hasEdits,
		commit,
	});

	return {
		handleChange: (state: BoardState) => {
			latest = state;
			if (!started) {
				const fromFile = new Set(document.elements.map((el) => el.id));
				base = toBase(
					document,
					state.elements.filter((el) => fromFile.has(el.id)),
				);
				// When reopening a dirty file, anchor diskBase to diskContent so unsaved edits aren't treated as saved.
				diskBase =
					initialDirty || content !== diskContent ? toDiskBase(diskContent, base) : base;
				if (content !== undefined && content !== diskContent)
					rememberCommit(content, base);
				started = true;
				syncFromStore();
			}
			schedule();
		},
		applyQuietly: (elements: SceneElements, ids: ReadonlySet<string>) => {
			const before = new Map(
				api.getSceneElementsIncludingDeleted().map((el) => [el.id, versionKey(el)]),
			);
			const accept = (from: BoardBase): BoardBase => {
				const versions = new Map(from.versions);
				for (const el of elements)
					if (ids.has(el.id) && from.versions.get(el.id) === before.get(el.id))
						versions.set(el.id, versionKey(el));
				return { ...from, versions };
			};
			base = accept(base);
			diskBase = accept(diskBase);
			for (const entry of committed) entry.base = accept(entry.base);
			api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
		},
		commit,
		destroy: () => {
			commit();
			unregister();
			stopWatching();
			pathCache.delete(fileId);
		},
	};
};

// Viewport memory (cached in RAM to avoid repeated localStorage JSON parses)

const VIEWS_KEY = "glassrune.canvas-views";
const MAX_VIEWS = 100;
let cachedViews: Map<string, CanvasView> | undefined;

const getViews = () => {
	if (cachedViews) return cachedViews;
	cachedViews = new Map();
	try {
		const raw: unknown = JSON.parse(localStorage.getItem(VIEWS_KEY) ?? "[]");
		if (Array.isArray(raw)) {
			for (const entry of raw) {
				if (!Array.isArray(entry) || typeof entry[0] !== "string" || !isRecord(entry[1]))
					continue;
				const { scrollX, scrollY, zoom } = entry[1];
				if (
					typeof scrollX === "number" &&
					typeof scrollY === "number" &&
					typeof zoom === "number" &&
					zoom >= 0.1 &&
					zoom <= 30
				)
					cachedViews.set(entry[0], { scrollX, scrollY, zoom });
			}
		}
	} catch {
		// ignore corrupt storage
	}
	return cachedViews;
};

export const recallView = (path: string) => getViews().get(path);

export const rememberView = (path: string, view: CanvasView) => {
	const views = getViews();
	views.delete(path);
	views.set(path, view);
	while (views.size > MAX_VIEWS) {
		const oldest = views.keys().next().value;
		if (oldest !== undefined) views.delete(oldest);
	}
	try {
		localStorage.setItem(VIEWS_KEY, JSON.stringify([...views]));
	} catch {
		// storage full or unavailable
	}
};
