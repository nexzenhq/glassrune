/**
 * Keeps a board and its file the same. Edits go to the editor store, which saves
 * them like a note's; changes to the file by anything else are merged in.
 */
import { CaptureUpdateAction } from "@excalidraw/excalidraw";
import type { AppState, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { showEditorNotice } from "@/components/editor-area/editor-notice-store";
import { registerPendingEdits } from "@/lib/pending-edits";
import { useEditorStore } from "@/stores/editor-store";
import {
	acceptChanges,
	backgroundOf,
	isGridOn,
	isChanged,
	mergeScene,
	parseBoard,
	serializeBoard,
	toBase,
	toBinaryFiles,
	toDocument,
	versionOf,
	type BoardDocument,
	type BoardState,
} from "./board-document";

const COMMIT_DELAY_MS = 500;

/** An open board's entry in the editor store, whatever it is called by now. */
export const getBoardFile = (fileId: number) =>
	[...useEditorStore.getState().openFiles.values()].find(({ id }) => id === fileId);

interface BoardSyncOptions {
	fileId: number;
	api: ExcalidrawImperativeAPI;
	document: BoardDocument;
	getBackground: () => string;
	/** The file got another background elsewhere. */
	onBackground: (color: string) => void;
	/** Whether the file still holds a board, after a change elsewhere. */
	onReadable: (readable: boolean) => void;
}

/** What is being typed, dragged or drawn right now. */
const toBusyIds = (appState: AppState) =>
	new Set(
		[
			appState.editingTextElement,
			appState.newElement,
			appState.resizingElement,
			appState.multiElement,
			...(appState.cursorButton === "down"
				? Object.keys(appState.selectedElementIds).map((id) => ({ id }))
				: []),
		].flatMap((element) => (element ? [element.id] : [])),
	);

export const createBoardSync = ({
	fileId,
	api,
	document,
	getBackground,
	onBackground,
	onReadable,
}: BoardSyncOptions) => {
	const opened = getBoardFile(fileId);
	/** The board as last put in, or taken from, the editor store. */
	let base = toBase(document, []);
	let content = opened?.content;
	/** The same for the file on disk, which edits reach a little later. */
	let diskBase = base;
	let diskContent = opened?.diskContent;
	let reloadVersion = opened?.reloadVersion;
	let saveError = opened?.saveError;
	let started = false;
	let readable = true;
	let timer: ReturnType<typeof setTimeout> | undefined;

	/**
	 * As of the last change. Excalidraw drops its scene when it unmounts, so the
	 * commit on leaving can't read it from there.
	 */
	let latest: BoardState | undefined;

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
		useEditorStore.getState().updateContent(file.path, content);
	};

	const schedule = () => {
		if (!hasEdits()) return;
		timer ??= setTimeout(() => {
			timer = undefined;
			// Writing out a large board takes a moment, so not during a stroke.
			if (api.getAppState().cursorButton === "down") schedule();
			else commit();
		}, COMMIT_DELAY_MS);
	};

	const takeFile = (text: string, from: typeof base) => {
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
		// What the file didn't change about the board is as it is here.
		const isGridChanged = isGridOn(from.document) !== isGridOn(next);
		base = merged.base;
		latest = {
			elements: merged.elements,
			files: latest.files,
			background: getBackground(),
			grid: isGridChanged ? isGridOn(next) : latest.grid,
		};
		api.addFiles(toBinaryFiles(next));
		api.updateScene({
			elements: merged.elements,
			appState: { gridModeEnabled: latest.grid },
			captureUpdate: CaptureUpdateAction.NEVER,
		});
	};

	const stopWatching = useEditorStore.subscribe(() => {
		const file = getBoardFile(fileId);
		if (!file || !started) return;
		if (file.saveError && file.saveError !== saveError)
			showEditorNotice(`This canvas couldn't be saved. ${file.saveError}`);
		saveError = file.saveError;

		const isReloaded = file.reloadVersion !== reloadVersion;
		const isSaved = file.diskContent !== diskContent;
		if (!isReloaded && !isSaved && file.content === content) return;
		const from = isReloaded ? diskBase : base;
		const isNew = isReloaded || file.content !== content;
		reloadVersion = file.reloadVersion;
		diskContent = file.diskContent;
		content = file.content;
		if (isNew) takeFile(file.content, from);
		if (!file.isDirty) diskBase = base;
		schedule();
	});

	const unregister = registerPendingEdits({
		getPath: () => getBoardFile(fileId)?.path ?? "",
		hasEdits,
		commit,
	});

	return {
		handleChange: (state: BoardState) => {
			if (!started) {
				// Now loaded. What Excalidraw fixed up on the way is not an edit, but
				// what the file didn't have is: notes put on a board as it opens.
				const fromFile = new Set(document.elements.map(({ id }) => id));
				base = toBase(
					document,
					state.elements.filter(({ id }) => fromFile.has(id)),
				);
				diskBase = base;
				started = true;
			}
			latest = state;
			schedule();
		},
		/** Applies changes that are ours, such as fitting a post to its card. */
		applyQuietly: (
			elements: Parameters<typeof acceptChanges>[1],
			ids: ReadonlySet<string>,
		) => {
			const before = new Map(
				api
					.getSceneElementsIncludingDeleted()
					.map((element) => [element.id, versionOf(element)]),
			);
			const accept = (from: typeof base) => {
				const untouched = [...ids].filter(
					(id) => from.versions.get(id) === before.get(id),
				);
				return acceptChanges(from, elements, new Set(untouched));
			};
			base = accept(base);
			diskBase = accept(diskBase);
			api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
		},
		commit,
		destroy: () => {
			commit();
			unregister();
			stopWatching();
		},
	};
};
