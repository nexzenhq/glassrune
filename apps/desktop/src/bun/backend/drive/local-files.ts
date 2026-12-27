// The local side of sync: listing a workspace and changing it without losing
// anything that was written in the meantime.

import { createHash, randomUUID } from "node:crypto";
import {
	existsSync,
	lstatSync,
	mkdirSync,
	readdirSync,
	readFileSync,
	renameSync,
	rmSync,
	statSync,
	writeFileSync,
} from "node:fs";
import { basename, dirname, join } from "node:path";
import { WorkspaceIgnore } from "../ignore";

/** Bigger files stay local. Sync reads whole files into memory. */
export const MAX_FILE_BYTES = 50 * 1024 * 1024;

export interface LocalFile {
	/** Relative to the workspace, always with `/`. */
	path: string;
	md5: string;
	mtimeMs: number;
	size: number;
}

export const md5Of = (bytes: Uint8Array) => createHash("md5").update(bytes).digest("hex");

/** macOS and Windows treat these spellings as one file, so sync does too. */
export const keyOf = (path: string) => path.normalize("NFC").toLowerCase();

const WINDOWS_RESERVED = /[\\:*?"<>|]|[. ]$|^(con|prn|aux|nul|com\d|lpt\d)(\.|$)/i;

/** Names come from Drive, where anything goes, so `../` must not get through. */
export function isWritablePath(path: string, platform = process.platform) {
	return path.split("/").every(
		(name) =>
			// Also covers "." and "..": the app hides dotfiles, and sync skips them.
			name !== "" &&
			!name.startsWith(".") &&
			// oxlint-disable-next-line no-control-regex
			!/[\u0000-\u001f]/.test(name) &&
			(platform !== "win32" || !WINDOWS_RESERVED.test(name)),
	);
}

export class LocalFiles {
	private ignore = WorkspaceIgnore.bootstrap();

	constructor(readonly root: string) {}

	absolute(path: string) {
		return join(this.root, ...path.split("/"));
	}

	/** Every file sync covers. Throws when a folder cannot be read: a file that is
	 *  merely unreadable must never look deleted. `known` saves hashing again. */
	scan(known: (key: string) => Omit<LocalFile, "path"> | undefined) {
		this.ignore = WorkspaceIgnore.load(this.root);
		const files = new Map<string, LocalFile>();
		const tooBig = new Set<string>();

		const visit = (folder: string) => {
			const entries = readdirSync(this.absolute(folder), { withFileTypes: true });
			for (const entry of entries) {
				const path = folder ? `${folder}/${entry.name}` : entry.name;
				if (entry.name.startsWith(".") || this.isIgnored(path, entry.isDirectory()))
					continue;
				if (entry.isDirectory()) visit(path);
				// Links are left alone: they can point outside the workspace.
				if (!entry.isFile()) continue;
				const key = keyOf(path);
				const { mtimeMs, size } = statSync(this.absolute(path));
				if (size > MAX_FILE_BYTES) {
					tooBig.add(key);
					continue;
				}
				const last = known(key);
				const md5 =
					last?.mtimeMs === mtimeMs && last.size === size
						? last.md5
						: md5Of(readFileSync(this.absolute(path)));
				files.set(key, { path, md5, mtimeMs, size });
			}
		};
		visit("");
		return { files, tooBig };
	}

	/** By the rules read in the last scan. */
	isIgnored(path: string, isFolder = false) {
		const parts = path.split("/");
		return parts.some((_, i) =>
			this.ignore.isIgnored(
				this.absolute(parts.slice(0, i + 1).join("/")),
				i < parts.length - 1 || isFolder,
			),
		);
	}

	read(path: string) {
		return readFileSync(this.absolute(path));
	}

	/** Null when there is no file. */
	hash(path: string) {
		return existsSync(this.absolute(path)) ? md5Of(this.read(path)) : null;
	}

	/** Write only while the file still holds `expected` (null: does not exist).
	 *  No `await` between the check and the rename, so our own saves cannot land in
	 *  between. False when it changed. */
	replace(path: string, expected: string | null, bytes: Uint8Array) {
		this.makeParent(path);
		const target = this.absolute(path);
		const temp = join(dirname(target), `.~${randomUUID()}`);
		writeFileSync(temp, bytes);
		try {
			if (this.hash(path) !== expected) return false;
			renameSync(temp, target);
			return true;
		} finally {
			rmSync(temp, { force: true });
		}
	}

	/** `a/note.md` -> `a/note (Drive conflict 2026-12-27 14.30.05).md` */
	conflictPath(path: string, now: Date) {
		const pad = (value: number) => String(value).padStart(2, "0");
		const day = [now.getFullYear(), pad(now.getMonth() + 1), pad(now.getDate())].join(
			"-",
		);
		const time = [now.getHours(), now.getMinutes(), now.getSeconds()].map(pad).join(".");
		for (let n = 1; ; n++) {
			const label = `Drive conflict ${day} ${time}${n === 1 ? "" : ` ${n}`}`;
			const candidate = withLabel(path, label);
			if (!existsSync(this.absolute(candidate))) return candidate;
		}
	}

	private makeParent(path: string) {
		let folder = this.root;
		for (const name of path.split("/").slice(0, -1)) {
			folder = join(folder, name);
			if (!existsSync(folder)) mkdirSync(folder);
			// A link here would send the write somewhere outside the workspace.
			if (!lstatSync(folder).isDirectory())
				throw new Error(`${basename(folder)} is not a folder`);
		}
	}
}

/** `note.md` -> `note (label).md` */
export function withLabel(path: string, label: string) {
	const slash = path.lastIndexOf("/") + 1;
	const dot = path.lastIndexOf(".");
	const end = dot > slash ? dot : path.length;
	return `${path.slice(0, end)} (${label})${path.slice(end)}`;
}
