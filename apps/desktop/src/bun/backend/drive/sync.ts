// One sync pass between a workspace and its Drive folder.
//
// Each file has three versions: the local one, the one in Drive, and `base`, the
// version both sides last agreed on. Whichever side differs from base changed; if
// both did, both are kept. Every step can be repeated, so a pass that dies halfway
// is finished by the next one.
//
// Drive's file list can lag behind, so a file is looked up by id before anything
// is done about a difference. Taking the list's word could delete a new note.

import { z } from "zod";
import type { DriveApi, RemoteFile } from "./client";
import { DriveError } from "./errors";
import {
	isWritablePath,
	keyOf,
	md5Of,
	withLabel,
	type LocalFile,
	type LocalFiles,
} from "./local-files";

const PARALLEL = 4;

/** What both sides last agreed on. `mtimeMs` and `size` belong to the local file
 *  and are 0 when it was not hashed yet. */
const baseEntrySchema = z.object({
	path: z.string(),
	id: z.string(),
	parentId: z.string().nullable(),
	md5: z.string(),
	mtimeMs: z.number(),
	size: z.number(),
});
export const baseSchema = z.record(z.string(), baseEntrySchema);
export type Base = z.infer<typeof baseSchema>;

export interface SyncOptions {
	api: DriveApi;
	rootId: string;
	files: LocalFiles;
	/** Changed in place. Save it after the pass, also when the pass throws. */
	base: Base;
	trash(absolutePath: string): void;
	/** Show new content in the editors that have the file open. Null when one has
	 *  unsaved typing, and then the file waits for a later pass. Otherwise call the
	 *  result once the file is written. */
	updateEditors(
		absolutePath: string,
		expected: Buffer,
		next: Buffer,
	): Promise<(() => void) | null>;
	signal: AbortSignal;
	now?: () => Date;
}

export interface SyncResult {
	conflicts: string[];
	/** Files left out of this pass, and why. */
	problems: { path: string; reason: string }[];
}

interface RemoteEntry {
	path: string;
	file: RemoteFile;
}

export async function syncOnce(options: SyncOptions): Promise<SyncResult> {
	const { api, rootId, files, base, signal, now = () => new Date() } = options;
	const result: SyncResult = { conflicts: [], problems: [] };

	const [root, listed] = await Promise.all([api.get(rootId), api.list(rootId)]);
	if (!root || root.trashed)
		throw new DriveError("folder", "The folder in Google Drive was deleted.");

	const { files: local, tooBig } = files.scan((key) => base[key]);
	// An unmounted disk leaves an empty folder behind. Better to stop than to empty
	// the Drive folder as well.
	if (local.size === 0 && Object.keys(base).length > 0)
		throw new DriveError(
			"folder",
			"Every synced file is missing from this folder, so nothing was changed in Google Drive.",
		);

	const { remote, folders, duplicates } = buildTree(rootId, listed);

	const keyById = new Map([...remote].map(([key, { file }]) => [file.id, key]));

	/** Folder ids by key, created on demand. Holds promises, so files that sync at
	 *  the same time share one folder. */
	const folderIds = new Map([...folders].map(([key, id]) => [key, Promise.resolve(id)]));
	const folderId = (path: string): Promise<string> => {
		if (path === "") return Promise.resolve(rootId);
		const key = keyOf(path);
		const known = folderIds.get(key);
		if (known) return known;
		const created = folderId(parentOf(path))
			.then((parent) => api.createFolder(rootId, parent, nameOf(path)))
			.then(({ id }) => id);
		folderIds.set(key, created);
		return created;
	};

	const agree = (path: string, file: RemoteFile, md5: string, known?: LocalFile) => {
		base[keyOf(path)] = {
			path,
			id: file.id,
			parentId: file.parentId,
			md5,
			mtimeMs: known?.md5 === md5 ? known.mtimeMs : 0,
			size: known?.md5 === md5 ? known.size : 0,
		};
	};

	const upload = async (path: string, existing: RemoteFile | null) => {
		const bytes = files.read(path);
		const file = existing
			? await api.update(existing.id, bytes)
			: await api.create(rootId, await folderId(parentOf(path)), nameOf(path), bytes);
		agree(path, file, md5Of(bytes));
	};

	const fetchRemote = async (file: RemoteFile) => {
		const bytes = Buffer.from(await api.download(file.id));
		// Changed again since the lookup, or cut short. The next pass gets it.
		return md5Of(bytes) === file.md5 ? bytes : null;
	};

	const download = async (path: string, file: RemoteFile, known?: LocalFile) => {
		const bytes = await fetchRemote(file);
		if (!bytes) return;
		let written: (() => void) | null = null;
		if (known) {
			const current = files.read(path);
			if (md5Of(current) !== known.md5) return;
			written = await options.updateEditors(files.absolute(path), current, bytes);
			if (!written) return;
		}
		if (!files.replace(path, known?.md5 ?? null, bytes)) return;
		written?.();
		agree(path, file, md5Of(bytes));
	};

	const keepBoth = async (path: string, file: RemoteFile) => {
		const bytes = await fetchRemote(file);
		if (!bytes) return;
		const copy = files.conflictPath(path, now());
		if (!files.replace(copy, null, bytes)) return;
		result.conflicts.push(copy);
		// The Drive version is safe in the copy, so the local one can go up.
		await upload(path, file);
	};

	/** The file in Drive right now, or null when it is not at this path any more.
	 *  "unclear" when the list is behind; the next pass sees more. */
	const lookUp = async (
		listed: RemoteEntry | undefined,
		known: Base[string] | undefined,
	) => {
		const id = listed?.file.id ?? known?.id;
		if (!id) return null;
		// Listed under another path: its folder was renamed or moved.
		if (!listed && keyById.has(id)) return null;
		const file = await api.get(id);
		if (!file || file.trashed) return listed ? "unclear" : null;
		const expected = listed
			? listed.file
			: { name: nameOf(known?.path ?? ""), parentId: known?.parentId };
		const isInPlace =
			file.parentId === expected.parentId && keyOf(file.name) === keyOf(expected.name);
		return isInPlace ? file : listed ? "unclear" : null;
	};

	const syncFile = async (key: string) => {
		const ours = local.get(key);
		const listed = remote.get(key);
		const known = base[key];
		if (
			ours &&
			known &&
			ours.md5 === known.md5 &&
			listed?.file.id === known.id &&
			listed.file.md5 === known.md5
		) {
			agree(ours.path, listed.file, known.md5, ours);
			return;
		}

		const theirs = await lookUp(listed, known);
		if (theirs === "unclear") return;
		if (theirs && !theirs.md5) return;

		if (ours && theirs) {
			if (ours.md5 === theirs.md5) agree(ours.path, theirs, ours.md5, ours);
			else if (known && theirs.md5 === known.md5) await upload(ours.path, theirs);
			else if (known && ours.md5 === known.md5) await download(ours.path, theirs, ours);
			else await keepBoth(ours.path, theirs);
			return;
		}
		if (ours) {
			// Deleted in Drive. An edit made here since then wins over the deletion.
			if (!known || ours.md5 !== known.md5) return upload(ours.path, null);
			if (files.hash(ours.path) !== known.md5) return;
			options.trash(files.absolute(ours.path));
			delete base[key];
			return;
		}
		const path = listed?.path ?? known?.path;
		if (!path) return;
		if (theirs) {
			// Deleted here. An edit made in Drive since then wins over the deletion.
			if (!known || theirs.md5 !== known.md5) return download(path, theirs);
			if (files.hash(path) !== null) return;
			await api.trash(theirs.id);
		}
		delete base[key];
	};

	const keys = new Set([...local.keys(), ...remote.keys(), ...Object.keys(base)]);
	const queue: { path: string; run: () => Promise<void> }[] = [];
	for (const key of keys) {
		const path = local.get(key)?.path ?? remote.get(key)?.path ?? base[key]?.path ?? key;
		if (files.isIgnored(path)) continue;
		if (tooBig.has(key)) {
			result.problems.push({ path, reason: "It is larger than 50 MB." });
			continue;
		}
		if (!local.has(key) && !isWritablePath(path)) {
			result.problems.push({ path, reason: "This computer cannot use its name." });
			continue;
		}
		queue.push({ path, run: () => syncFile(key) });
	}
	for (const { kept, extra } of duplicates)
		queue.push({ path: extra.path, run: () => separate(api, kept, extra) });

	const work = async () => {
		for (let next = queue.pop(); next; next = queue.pop()) {
			signal.throwIfAborted();
			try {
				await next.run();
			} catch (error) {
				// Only this file's trouble. Anything bigger would fail for the rest too.
				if (error instanceof DriveError && error.kind !== "request") {
					queue.length = 0;
					throw error;
				}
				const reason = error instanceof Error ? error.message : String(error);
				result.problems.push({ path: next.path, reason });
			}
		}
	};
	// Every worker has stopped by the time this settles, so `base` is final.
	const outcomes = await Promise.allSettled(Array.from({ length: PARALLEL }, work));
	for (const outcome of outcomes) if (outcome.status === "rejected") throw outcome.reason;
	return result;
}

const nameOf = (path: string) => path.slice(path.lastIndexOf("/") + 1);
const parentOf = (path: string) => path.slice(0, Math.max(0, path.lastIndexOf("/")));

/** Two files in one Drive folder can share a name, for example when two devices
 *  create the same note offline. Every device keeps the same one and gives the
 *  other its own name, so it arrives as a separate file. */
async function separate(api: DriveApi, kept: RemoteEntry, extra: RemoteEntry) {
	const [first, second] = await Promise.all([
		api.get(kept.file.id),
		api.get(extra.file.id),
	]);
	if (!first || first.trashed || !second || second.trashed) return;
	if (first.parentId !== kept.file.parentId || second.parentId !== extra.file.parentId)
		return;
	if (keyOf(first.name) !== keyOf(second.name)) return;
	if (first.md5 !== null && first.md5 === second.md5) await api.trash(second.id);
	else
		await api.rename(
			second.id,
			withLabel(second.name, `Drive conflict ${second.id.slice(-6)}`),
		);
}

function buildTree(rootId: string, listed: RemoteFile[]) {
	// The same order on every device, so all of them keep the same duplicate.
	const ordered = [...listed].sort(
		(a, b) => a.createdTime.localeCompare(b.createdTime) || (a.id < b.id ? -1 : 1),
	);
	const folderById = new Map(ordered.filter((f) => f.isFolder).map((f) => [f.id, f]));

	/** Null when the file was moved out of the synced folder. */
	const pathOf = (file: RemoteFile) => {
		const names = [file.name];
		const seen = new Set<string>();
		let parentId = file.parentId;
		while (parentId !== rootId) {
			const parent = parentId === null ? undefined : folderById.get(parentId);
			if (!parent || seen.has(parent.id)) return null;
			seen.add(parent.id);
			names.unshift(parent.name);
			parentId = parent.parentId;
		}
		// Drive allows `/` in a name. Joined into a path it would become a folder.
		return names.some((name) => name.includes("/")) ? null : names.join("/");
	};

	const remote = new Map<string, RemoteEntry>();
	const folders = new Map<string, string>();
	const duplicates: { kept: RemoteEntry; extra: RemoteEntry }[] = [];
	for (const file of ordered) {
		const path = pathOf(file);
		if (path === null) continue;
		const key = keyOf(path);
		if (file.isFolder) {
			if (!folders.has(key)) folders.set(key, file.id);
			continue;
		}
		const kept = remote.get(key);
		if (kept) duplicates.push({ kept, extra: { path, file } });
		else remote.set(key, { path, file });
	}
	return { remote, folders, duplicates };
}
