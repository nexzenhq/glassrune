import { deleteEntry, fileExists, createFile, readFile, writeFile } from "@/lib/ipc";
import type { BoardLibrary } from "../../shared/rpc";
import { BOARD_EXTENSION } from "../../shared/board-file";

type LibraryNote = BoardLibrary["notes"][number];

/** Notes to put on a new board once it is open, by its path. */
const pendingNotes = new Map<string, readonly LibraryNote[]>();

/** Hands over a new board's notes, once. */
export function takePendingNotes(path: string) {
	const notes = pendingNotes.get(path);
	pendingNotes.delete(path);
	return notes;
}

/** Make an empty "Canvas", "Canvas 2", ... in `dir` and return its path. */
export async function createBoard(
	dir: string,
	{ name = "Canvas", notes }: { name?: string; notes?: readonly LibraryNote[] } = {},
) {
	for (let n = 1; ; n++) {
		const file = n === 1 ? name : `${name} ${n}`;
		const path = `${dir.replace(/\/$/, "")}/${file}${BOARD_EXTENSION}`;
		if (await fileExists(path)) continue;
		await createFile(path);
		if (notes) pendingNotes.set(path, notes);
		return path;
	}
}

/** Move a board to the Trash. The result puts it back. */
export async function deleteBoard(path: string) {
	const { content } = await readFile(path);
	await deleteEntry(path);
	return async () => {
		if (await fileExists(path)) return;
		await createFile(path);
		await writeFile(path, content);
	};
}
