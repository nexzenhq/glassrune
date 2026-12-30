import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { BinaryFiles, ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";

vi.mock("@/lib/native", () => ({ invoke: vi.fn(() => Promise.resolve()) }));
vi.mock("@/lib/theme", () => ({ applyTheme: vi.fn() }));
// Needs a browser. What it repairs is not what these tests are about.
vi.mock("@excalidraw/excalidraw", () => ({
	restoreElements: (elements: unknown) => elements,
	CaptureUpdateAction: { NEVER: "NEVER" },
}));

import { invoke } from "@/lib/native";
import {
	createBoardSync,
	getBoardFile,
	parseBoard,
	serializeBoard,
	toSceneElements,
	type BoardDocument,
} from "../src/mainview/lib/canvas/board-file";
import { useEditorStore } from "../src/mainview/stores/editor-store";

const PATH = "/ws/Board.excalidraw";

const shape = (id: string, x = 0, version = 1) => ({
	id,
	type: "rectangle",
	x,
	version,
	versionNonce: version,
	isDeleted: false,
});

const board = (elements: object[], extra: object = {}) =>
	`${JSON.stringify({ type: "excalidraw", version: 2, ...extra, elements, appState: { gridSize: 20 }, files: {} }, null, 2)}\n`;

const read = (text: string): BoardDocument => {
	const document = parseBoard(text);
	if (!document) throw new Error("not a board");
	return document;
};

/** A board open in the editor, with a stand-in for Excalidraw. */
const open = async (text: string) => {
	vi.mocked(invoke).mockImplementation((command) =>
		Promise.resolve(command === "read_file" ? { content: text, modified_at: 0 } : null),
	);
	await useEditorStore.getState().openFile(PATH);
	const file = useEditorStore.getState().openFiles.get(PATH);
	if (!file) throw new Error("not open");
	const document = read(text);
	let elements = toSceneElements(
		document.elements,
	) as unknown as readonly OrderedExcalidrawElement[];
	let busy: object = { cursorButton: "up", selectedElementIds: {} };
	const onReadable = vi.fn();
	const api = {
		getSceneElementsIncludingDeleted: () => elements,
		getAppState: () => busy,
		addFiles: () => {},
		updateScene: (scene: { elements?: typeof elements }) => {
			elements = scene.elements ?? elements;
		},
	} as unknown as ExcalidrawImperativeAPI;
	const sync = createBoardSync({
		fileId: file.id,
		api,
		document,
		getBackground: () => "#ffffff",
		onBackground: () => {},
		onReadable,
	});
	const change = (next: object[], files: BinaryFiles = {}) => {
		elements = next as unknown as typeof elements;
		sync.handleChange({ elements, files, background: "#ffffff", grid: false });
	};
	return {
		sync,
		change,
		onReadable,
		hold: (id: string) => {
			busy = { cursorButton: "down", selectedElementIds: { [id]: true } };
		},
		scene: () => elements,
		shown: () =>
			elements.filter(({ isDeleted }) => !isDeleted).map(({ id, x }) => [id, x]),
		content: () => getBoardFile(file.id)?.content ?? "",
		isDirty: () => getBoardFile(file.id)?.isDirty,
		/** The watcher read a change by another program. */
		replaceFile: (next: string) => useEditorStore.getState().reloadFromDisk(PATH, next),
	};
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
	vi.runOnlyPendingTimers();
	vi.useRealTimers();
	useEditorStore.setState({ openFiles: new Map(), tabs: [], activeTabId: null });
});

describe("a board's file", () => {
	test("comes back byte for byte", () => {
		const text = board([shape("a")], { theirs: { keep: 1 } });
		expect(serializeBoard(read(text))).toBe(text);
	});

	test("is not a board when it is broken or something else", () => {
		for (const text of ["{ broken", "[]", '{"elements":{}}', '{"elements":[{"x":1}]}'])
			expect(parseBoard(text)).toBeNull();
		expect(read("").elements).toEqual([]);
	});
});

describe("an open board", () => {
	test("isn't written when nothing was drawn", async () => {
		const { change, sync, isDirty } = await open(board([shape("a")]));
		change([shape("a")]);
		sync.commit();
		expect(isDirty()).toBe(false);
	});

	test("writes only what changed, and keeps what it doesn't know", async () => {
		const unknown = { ...shape("later"), type: "hologram", beam: [1, 2] };
		const { change, sync, content } = await open(
			board([{ ...shape("a"), theirs: 1 }, shape("b"), unknown], { theirs: true }),
		);
		// Excalidraw drops fields of its own accord. That is no edit.
		change([shape("a"), shape("b"), unknown]);
		change([shape("a"), shape("b", 90, 2), unknown]);
		sync.commit();
		const saved = read(content());
		expect(saved).toMatchObject({ theirs: true });
		expect(saved.elements).toEqual([
			{ ...shape("a"), theirs: 1 },
			shape("b", 90, 2),
			unknown,
		]);
	});

	test("saves a picture that comes in after its element", async () => {
		const { change, sync, content } = await open(board([]));
		const image = { ...shape("a"), type: "image", fileId: "pic" };
		change([]);
		change([image]);
		sync.commit();
		const file = { id: "pic", mimeType: "image/png", dataURL: "data:image/png;base64," };
		change([image], { pic: file } as unknown as BinaryFiles);
		sync.commit();
		expect(read(content()).files).toEqual({ pic: file });
	});

	test("saves what was put on it as it opened", async () => {
		const { change, sync, content } = await open(board([]));
		change([shape("note")]);
		sync.commit();
		expect(read(content()).elements).toEqual([shape("note")]);
	});

	test("saves the last change when its tab closes", async () => {
		const { change, sync, content } = await open(board([shape("a")]));
		change([shape("a")]);
		change([shape("a", 5, 2)]);
		sync.destroy();
		expect(read(content()).elements).toEqual([shape("a", 5, 2)]);
	});
});

describe("a change by another program", () => {
	test("joins what was drawn here and isn't saved yet", async () => {
		const { change, sync, shown, content, replaceFile } = await open(
			board([shape("a"), shape("b"), shape("c")]),
		);
		change([shape("a"), shape("b"), shape("c")]);
		change([shape("a", 7, 2), shape("b"), shape("c"), shape("new")]);
		replaceFile(board([shape("a"), shape("b", 40, 2), shape("theirs")], { theirs: 1 }));
		const both = [
			["a", 7],
			["b", 40],
			["new", 0],
			["theirs", 0],
		];
		expect(shown().toSorted()).toEqual(both);
		sync.commit();
		const saved = read(content());
		expect(saved).toMatchObject({ theirs: 1 });
		expect(saved.elements.map(({ id, x }) => [id, x]).toSorted()).toEqual(both);
	});

	test("doesn't bring back what was deleted here", async () => {
		const { change, shown, replaceFile } = await open(board([shape("a"), shape("b")]));
		change([shape("a"), shape("b")]);
		change([shape("a"), { ...shape("b", 0, 2), isDeleted: true }]);
		replaceFile(board([shape("a", 9, 2), shape("b")]));
		expect(shown()).toEqual([["a", 9]]);
	});

	test("leaves what is being dragged alone", async () => {
		const { change, hold, shown, replaceFile } = await open(board([shape("a")]));
		change([shape("a")]);
		hold("a");
		replaceFile(board([shape("a", 99, 2)]));
		expect(shown()).toEqual([["a", 0]]);
	});

	test("that breaks the file is never written over", async () => {
		const { change, sync, content, onReadable, replaceFile } = await open(
			board([shape("a")]),
		);
		change([shape("a")]);
		replaceFile("{ broken");
		expect(onReadable).toHaveBeenLastCalledWith(false);
		change([shape("a", 5, 2)]);
		sync.commit();
		expect(content()).toBe("{ broken");

		replaceFile(board([shape("a"), shape("b")]));
		expect(onReadable).toHaveBeenLastCalledWith(true);
	});

	test("keeps an unsaved edit when the file breaks and is later fixed", async () => {
		const { change, sync, shown, replaceFile } = await open(board([shape("a")]));
		change([shape("a")]);
		change([shape("a", 5, 2)]);
		sync.commit();

		replaceFile("{ broken");
		replaceFile(board([shape("a"), shape("b")]));

		expect(shown().toSorted()).toEqual([
			["a", 5],
			["b", 0],
		]);
	});

	test("gives an external edit a newer version, without rewriting the file", async () => {
		const { change, sync, scene, content, replaceFile } = await open(board([shape("a")]));
		change([shape("a")]);
		const edited = board([shape("a", 9)]);
		replaceFile(edited);
		expect(scene()[0]).toMatchObject({ x: 9, version: 2 });
		change([...scene()]);
		sync.commit();
		expect(content()).toBe(edited);
	});

	test("keeps an external edit when an earlier save finishes with newer edits waiting", async () => {
		const { change, sync, shown, content, replaceFile } = await open(
			board([shape("a"), shape("b")]),
		);
		change([shape("a"), shape("b")]);
		change([shape("a", 5, 2), shape("b")]);
		sync.commit();
		const firstSaved = content();

		change([shape("a", 5, 2), shape("b", 7, 2)]);
		sync.commit();
		useEditorStore.getState().markSaved(PATH, firstSaved, true);

		replaceFile(board([shape("a", 99, 3), shape("b")]));
		expect(shown().toSorted()).toEqual([
			["a", 99],
			["b", 7],
		]);
	});

	test("keeps unsaved edits when reopening a dirty board before an external change", async () => {
		const { change, sync, replaceFile } = await open(board([shape("a"), shape("b")]));
		change([shape("a"), shape("b")]);
		change([shape("a", 5, 2), shape("b")]);
		sync.destroy();

		// Remount the canvas while the store still holds the dirty file (e.g. failed save).
		const file = useEditorStore.getState().openFiles.get(PATH)!;
		expect(file.isDirty).toBe(true);
		const remountDoc = read(file.content);
		let elements = toSceneElements(
			remountDoc.elements,
		) as unknown as readonly OrderedExcalidrawElement[];
		const api = {
			getSceneElementsIncludingDeleted: () => elements,
			getAppState: () => ({ cursorButton: "up", selectedElementIds: {} }),
			addFiles: () => {},
			updateScene: (scene: { elements?: typeof elements }) => {
				elements = scene.elements ?? elements;
			},
		} as unknown as ExcalidrawImperativeAPI;
		const remountSync = createBoardSync({
			fileId: file.id,
			api,
			document: remountDoc,
			snapshot: {
				content: file.content,
				diskContent: file.diskContent,
				reloadVersion: file.reloadVersion,
				isDirty: file.isDirty,
			},
			getBackground: () => "#ffffff",
			onBackground: () => {},
			onReadable: () => {},
		});
		remountSync.handleChange({ elements, files: {}, background: "#ffffff", grid: false });

		replaceFile(board([shape("a"), shape("b", 40, 2)]));
		expect(
			elements
				.filter(({ isDeleted }) => !isDeleted)
				.map(({ id, x }) => [id, x])
				.toSorted(),
		).toEqual([
			["a", 5],
			["b", 40],
		]);
		remountSync.commit();
		expect(getBoardFile(file.id)?.isDirty).toBe(true);
		remountSync.destroy();
	});

	test("merges an external reload that lands while the canvas is still opening", async () => {
		const initial = board([shape("a"), shape("b")]);
		vi.mocked(invoke).mockImplementation((command) =>
			Promise.resolve(
				command === "read_file" ? { content: initial, modified_at: 0 } : null,
			),
		);
		await useEditorStore.getState().openFile(PATH);
		const file = useEditorStore.getState().openFiles.get(PATH)!;
		const parsed = read(file.content);
		const snapshot = {
			content: file.content,
			diskContent: file.diskContent,
			reloadVersion: file.reloadVersion,
			isDirty: file.isDirty,
		};

		// External write arrives after Board parsed the file but before sync starts.
		useEditorStore
			.getState()
			.reloadFromDisk(PATH, board([shape("a"), shape("b", 40, 2), shape("theirs")]));

		let elements = toSceneElements(
			parsed.elements,
		) as unknown as readonly OrderedExcalidrawElement[];
		const api = {
			getSceneElementsIncludingDeleted: () => elements,
			getAppState: () => ({ cursorButton: "up", selectedElementIds: {} }),
			addFiles: () => {},
			updateScene: (scene: { elements?: typeof elements }) => {
				elements = scene.elements ?? elements;
			},
		} as unknown as ExcalidrawImperativeAPI;
		const sync = createBoardSync({
			fileId: file.id,
			api,
			document: parsed,
			snapshot,
			getBackground: () => "#ffffff",
			onBackground: () => {},
			onReadable: () => {},
		});
		sync.handleChange({ elements, files: {}, background: "#ffffff", grid: false });

		const edited = elements.map((el) =>
			el.id === "a" ? ({ ...el, x: 5, version: 2, versionNonce: 2 } as typeof el) : el,
		);
		elements = edited;
		sync.handleChange({ elements, files: {}, background: "#ffffff", grid: false });
		sync.commit();

		expect(
			read(getBoardFile(file.id)?.content ?? "")
				.elements.map(({ id, x }) => [id, x])
				.toSorted(),
		).toEqual([
			["a", 5],
			["b", 40],
			["theirs", 0],
		]);
		sync.destroy();
	});

	test("keeps an external edit even when 4+ commits land during a slow save", async () => {
		const { change, sync, shown, content, replaceFile } = await open(
			board([shape("a"), shape("b")]),
		);
		change([shape("a"), shape("b")]);
		change([shape("a", 5, 2), shape("b")]);
		sync.commit();
		const firstSaved = content();

		for (let i = 1; i <= 4; i++) {
			change([shape("a", 5, 2), shape("b", i * 10, i + 1)]);
			sync.commit();
		}
		useEditorStore.getState().markSaved(PATH, firstSaved, true);

		replaceFile(board([shape("a", 99, 3), shape("b")]));
		expect(shown().toSorted()).toEqual([
			["a", 99],
			["b", 40],
		]);
	});

	test("keeps an external edit when an older save finishes after a dirty remount", async () => {
		const { change, sync, content, replaceFile } = await open(
			board([shape("a"), shape("b")]),
		);
		change([shape("a"), shape("b")]);
		change([shape("a", 5, 2), shape("b")]);
		sync.commit();
		const olderSaved = content();

		change([shape("a", 5, 2), shape("b", 7, 2)]);
		sync.destroy();

		const file = useEditorStore.getState().openFiles.get(PATH)!;
		const remountDoc = read(file.content);
		let elements = toSceneElements(
			remountDoc.elements,
		) as unknown as readonly OrderedExcalidrawElement[];
		const api = {
			getSceneElementsIncludingDeleted: () => elements,
			getAppState: () => ({ cursorButton: "up", selectedElementIds: {} }),
			addFiles: () => {},
			updateScene: (scene: { elements?: typeof elements }) => {
				elements = scene.elements ?? elements;
			},
		} as unknown as ExcalidrawImperativeAPI;
		const remountSync = createBoardSync({
			fileId: file.id,
			api,
			document: remountDoc,
			snapshot: {
				content: file.content,
				diskContent: file.diskContent,
				reloadVersion: file.reloadVersion,
				isDirty: file.isDirty,
			},
			getBackground: () => "#ffffff",
			onBackground: () => {},
			onReadable: () => {},
		});
		remountSync.handleChange({ elements, files: {}, background: "#ffffff", grid: false });

		useEditorStore.getState().markSaved(PATH, olderSaved, true);
		replaceFile(board([shape("a", 99, 3), shape("b")]));
		expect(
			elements
				.filter(({ isDeleted }) => !isDeleted)
				.map(({ id, x }) => [id, x])
				.toSorted(),
		).toEqual([
			["a", 99],
			["b", 7],
		]);
		remountSync.destroy();
	});

	test("keeps an external edit when a save and reload both land before a dirty remount starts", async () => {
		const { change, sync, content, replaceFile } = await open(
			board([shape("a"), shape("b")]),
		);
		change([shape("a"), shape("b")]);
		change([shape("a", 5, 2), shape("b")]);
		sync.commit();
		const olderSaved = content();

		change([shape("a", 5, 2), shape("b", 7, 2)]);
		sync.destroy();

		const file = useEditorStore.getState().openFiles.get(PATH)!;
		const remountDoc = read(file.content);
		let elements = toSceneElements(
			remountDoc.elements,
		) as unknown as readonly OrderedExcalidrawElement[];
		const api = {
			getSceneElementsIncludingDeleted: () => elements,
			getAppState: () => ({ cursorButton: "up", selectedElementIds: {} }),
			addFiles: () => {},
			updateScene: (scene: { elements?: typeof elements }) => {
				elements = scene.elements ?? elements;
			},
		} as unknown as ExcalidrawImperativeAPI;
		const remountSync = createBoardSync({
			fileId: file.id,
			api,
			document: remountDoc,
			snapshot: {
				content: file.content,
				diskContent: file.diskContent,
				reloadVersion: file.reloadVersion,
				isDirty: file.isDirty,
			},
			getBackground: () => "#ffffff",
			onBackground: () => {},
			onReadable: () => {},
		});

		// Both the older save and an external reload land before Excalidraw's first handleChange.
		useEditorStore.getState().markSaved(PATH, olderSaved, true);
		replaceFile(board([shape("a", 99, 3), shape("b")]));
		remountSync.handleChange({ elements, files: {}, background: "#ffffff", grid: false });

		expect(
			elements
				.filter(({ isDeleted }) => !isDeleted)
				.map(({ id, x }) => [id, x])
				.toSorted(),
		).toEqual([
			["a", 99],
			["b", 7],
		]);
		remountSync.destroy();
	});
});
