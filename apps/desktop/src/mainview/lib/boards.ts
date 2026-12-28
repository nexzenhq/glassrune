import { createFile, deleteEntry, fileExists, readFile, writeFile } from "@/lib/ipc";
import type { BoardLibrary } from "../../shared/rpc";
import { BOARD_EXTENSION } from "../../shared/board-file";

type LibraryNote = BoardLibrary["notes"][number];
const pendingNotes = new Map<string, readonly LibraryNote[]>();

export function takePendingNotes(path: string) {
	const notes = pendingNotes.get(path);
	pendingNotes.delete(path);
	return notes;
}

export async function createBoard(
	dir: string,
	{ name = "Canvas", notes }: { name?: string; notes?: readonly LibraryNote[] } = {},
) {
	const base = dir.replace(/\/$/, "");
	for (let n = 1; ; n++) {
		const path = `${base}/${n === 1 ? name : `${name} ${n}`}${BOARD_EXTENSION}`;
		if (await fileExists(path)) continue;
		await createFile(path);
		if (notes) pendingNotes.set(path, notes);
		return path;
	}
}

export async function deleteBoard(path: string) {
	const { content } = await readFile(path);
	await deleteEntry(path);
	return async () => {
		if (await fileExists(path)) return;
		await createFile(path);
		await writeFile(path, content);
	};
}
