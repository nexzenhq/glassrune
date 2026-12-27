/**
 * A board's file. What someone didn't change is written back as it was: fields
 * and element types this version of Excalidraw doesn't know, and elements that
 * Excalidraw only filled in while loading.
 */
import { restoreElements } from "@excalidraw/excalidraw";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData, BinaryFiles } from "@excalidraw/excalidraw/types";
import { z } from "zod";
import { EMPTY_BOARD } from "../../../shared/board-file";
import { toKnownElements } from "./compat";
import { PLACEHOLDER_FILE_ID } from "./files";
import { toAdoptedData } from "./item-data";

const rawElementSchema = z.looseObject({ id: z.string(), type: z.string() });
export type RawElement = z.infer<typeof rawElementSchema>;

const boardSchema = z.looseObject({
	elements: z.array(rawElementSchema),
	appState: z.record(z.string(), z.unknown()).nullish(),
	files: z.record(z.string(), z.looseObject({ dataURL: z.string() })).nullish(),
});
export type BoardDocument = z.infer<typeof boardSchema>;

/** `null` when the text is not a board. An empty file is a new one. */
export const parseBoard = (content: string): BoardDocument | null => {
	try {
		const document: unknown = JSON.parse(content.trim() || EMPTY_BOARD);
		// Zod's own copy has the fields in another order, which a diff would show.
		return boardSchema.safeParse(document).success ? (document as BoardDocument) : null;
	} catch {
		return null;
	}
};

/** Not offered on a board, and unsafe from a file. They stay in the file. */
const BLOCKED_TYPES = new Set(["iframe", "magicframe"]);

/** The board's elements, repaired by Excalidraw. */
export const toSceneElements = (elements: readonly RawElement[]) =>
	restoreElements(
		toKnownElements(elements).filter(
			({ type }) => !BLOCKED_TYPES.has(type),
		) as unknown as Parameters<typeof restoreElements>[0],
		null,
		{ repairBindings: true },
	).map((element) => {
		const customData = toAdoptedData(element);
		return customData ? { ...element, customData } : element;
	});

/** Changes whenever Excalidraw changes the element. */
export const versionOf = ({
	version,
	versionNonce,
}: Pick<OrderedExcalidrawElement, "version" | "versionNonce">) =>
	`${version}:${versionNonce}`;

type SceneElements = readonly OrderedExcalidrawElement[];

/** A board's file, and what the scene it became looked like. */
export interface BoardBase {
	document: BoardDocument;
	/** The version of every element in the scene that came from the file. */
	versions: ReadonlyMap<string, string>;
	/** Those that aren't deleted, bottom to top. */
	order: readonly string[];
}

const toOrder = (elements: SceneElements) =>
	elements.filter(({ isDeleted }) => !isDeleted).map(({ id }) => id);

export const toBase = (document: BoardDocument, elements: SceneElements): BoardBase => ({
	document,
	versions: new Map(elements.map((element) => [element.id, versionOf(element)])),
	order: toOrder(elements),
});

/** Takes changes that are not someone's edit, so they are not a reason to save. */
export const acceptChanges = (
	base: BoardBase,
	elements: SceneElements,
	ids: ReadonlySet<string>,
): BoardBase => ({
	...base,
	versions: new Map([
		...base.versions,
		...elements
			.filter(({ id }) => ids.has(id))
			.map((element) => [element.id, versionOf(element)] as const),
	]),
});

/** Whether there is something to save. Looking around a board is not. */
export const isChanged = (
	{ document, versions, order }: BoardBase,
	{ elements, background, grid }: BoardState,
) => {
	const shown = elements.filter(({ isDeleted }) => !isDeleted);
	return (
		isGridOn(document) !== grid ||
		backgroundOf(document) !== background ||
		shown.length !== order.length ||
		shown.some(
			(element, index) =>
				element.id !== order[index] || versions.get(element.id) !== versionOf(element),
		)
	);
};

/** Excalidraw's own default is white. */
export const backgroundOf = ({ appState }: BoardDocument) =>
	typeof appState?.viewBackgroundColor === "string"
		? appState.viewBackgroundColor
		: "#ffffff";

export const isGridOn = ({ appState }: BoardDocument) =>
	appState?.gridModeEnabled === true;

export interface BoardState {
	elements: readonly OrderedExcalidrawElement[];
	files: BinaryFiles;
	background: string;
	grid: boolean;
}

/** The document for a board as it is now, from the one it was read from. */
export const toDocument = (
	{ document, versions }: BoardBase,
	{ elements, files, background, grid }: BoardState,
): BoardDocument => {
	const originals = new Map(document.elements.map((element) => [element.id, element]));
	const known = new Set(elements.map(({ id }) => id));
	const written: RawElement[] = [
		...elements
			.filter(({ isDeleted }) => !isDeleted)
			.map((element) => {
				const original = originals.get(element.id);
				return original && versions.get(element.id) === versionOf(element)
					? original
					: { ...element };
			}),
		...document.elements.filter(
			({ id, isDeleted }) => !isDeleted && !known.has(id) && !versions.has(id),
		),
	];
	return {
		...document,
		elements: written,
		appState: {
			...document.appState,
			...(grid !== isGridOn(document) && { gridModeEnabled: grid }),
			...(background !== backgroundOf(document) && { viewBackgroundColor: background }),
		},
		files: Object.fromEntries(
			written.flatMap(({ fileId }) => {
				if (typeof fileId !== "string" || fileId === PLACEHOLDER_FILE_ID) return [];
				const file = document.files?.[fileId] ?? files[fileId];
				return file ? [[fileId, { ...file }]] : [];
			}),
		),
	};
};

export const serializeBoard = (document: BoardDocument) =>
	`${JSON.stringify(document, null, 2)}\n`;

export const toBinaryFiles = ({ files }: BoardDocument) =>
	Object.values(files ?? {}) as unknown as BinaryFileData[];

/**
 * The scene once `next` has replaced the file `base` came from, and its new
 * base. What was changed or drawn here since stays; everything else follows the
 * file. `busyIds` are being edited right now, so they stay too.
 */
export const mergeScene = (
	local: SceneElements,
	base: BoardBase,
	next: BoardDocument,
	busyIds: ReadonlySet<string> = new Set(),
) => {
	const jsonOf = (elements: readonly RawElement[]) =>
		new Map(elements.map((element) => [element.id, JSON.stringify(element)]));
	const before = jsonOf(base.document.elements);
	const after = jsonOf(next.elements);
	const incoming = toSceneElements(next.elements);
	const incomingById = new Map(incoming.map((element) => [element.id, element]));
	const localIds = new Set(local.map(({ id }) => id));
	const isSameInFile = (id: string) => before.has(id) && before.get(id) === after.get(id);

	const merged = local.map((element) => {
		const { id } = element;
		const isChangedHere = busyIds.has(id) || base.versions.get(id) !== versionOf(element);
		if (isChangedHere || isSameInFile(id)) return element;
		// Gone from the file: deleted here too, which undo can still reach.
		return incomingById.get(id) ?? { ...element, isDeleted: true };
	});
	const added = incoming.filter(
		// Known before and not here any more: it was deleted here.
		({ id }) => !localIds.has(id) && !base.versions.has(id),
	);

	const order = new Map(toOrder(incoming).map((id, index) => [id, index]));
	const shared = toOrder([...merged, ...added]).filter((id) => order.has(id));
	const isReordered = shared.some(
		(id, index) => index > 0 && order.get(id)! < order.get(shared[index - 1]!)!,
	);
	const isSameOrder = base.order.join() === toOrder(incoming).join();
	const all = [...merged, ...added];
	return {
		// The file's order; what the file lacks stays on top, as when drawn.
		elements:
			isReordered && !isSameOrder
				? all.toSorted(
						(a, b) => (order.get(a.id) ?? order.size) - (order.get(b.id) ?? order.size),
					)
				: all,
		base: {
			document: next,
			// Elements the file didn't change are still those of the scene.
			versions: new Map(
				incoming.map((element) => [
					element.id,
					(isSameInFile(element.id) && base.versions.get(element.id)) ||
						versionOf(element),
				]),
			),
			order: toOrder(incoming),
		} satisfies BoardBase,
	};
};
