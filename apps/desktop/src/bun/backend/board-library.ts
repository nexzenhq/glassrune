// Workspace items for the canvas Add tray and image files going in/out of a board.

import { closeSync, openSync, readSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join } from "node:path";
import { parse } from "yaml";
import type { BoardLibrary } from "../../shared/rpc";
import { isBoardPath } from "../../shared/board-file";
import { AppError } from "./errors";
import { extractTitleFromText } from "./fs-ops";
import { walk } from "./indexer";
import type { IndexedFile } from "./window-state";

const IMAGE_FILE = /\.(avif|bmp|gif|jpe?g|png|svg|webp)$/i;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;
/** Frontmatter longer than this is cut off, and has no tags for us. */
const HEAD_BYTES = 4096;
const headBuf = Buffer.allocUnsafe(HEAD_BYTES);
/** Cached per workspace root (up to 4) so open windows do not evict each other. */
const noteCaches = new Map<
	string,
	Map<string, { mtime: number; title: string; tags: string[] }>
>();

/** The tags in a note's frontmatter: a list, or words with commas or spaces. */
export function parseTags(head: string): string[] {
	const frontmatter = /^---\r?\n([\s\S]*?)\r?\n---(?:\r?\n|$)/.exec(head)?.[1];
	if (!frontmatter) return [];
	try {
		const data: unknown = parse(frontmatter);
		if (data === null || typeof data !== "object" || !("tags" in data)) return [];
		const { tags } = data;
		const list = Array.isArray(tags)
			? tags
			: typeof tags === "string"
				? tags.split(/[,\s]+/)
				: [];
		return [
			...new Set(list.map((tag) => String(tag).trim().replace(/^#/, "")).filter(Boolean)),
		];
	} catch {
		return [];
	}
}

function readHead(path: string): string {
	try {
		const fd = openSync(path, "r");
		try {
			return headBuf.toString("utf8", 0, readSync(fd, headBuf, 0, HEAD_BYTES, 0));
		} finally {
			closeSync(fd);
		}
	} catch {
		return "";
	}
}

export async function readBoardLibrary(
	root: string,
	files: readonly IndexedFile[],
	includeImages = true,
): Promise<BoardLibrary> {
	const images: BoardLibrary["images"] = [];
	if (includeImages) {
		await walk(root, { cancelled: false }, (path, name) => {
			if (IMAGE_FILE.test(name)) images.push({ path, name });
		});
	}
	let cache = noteCaches.get(root);
	if (!cache) {
		if (noteCaches.size >= 4) {
			const oldest = noteCaches.keys().next().value;
			if (oldest !== undefined) noteCaches.delete(oldest);
		}
		noteCaches.set(root, (cache = new Map()));
	}
	const boards: string[] = [];
	const livePaths = new Set<string>();
	const notes: (BoardLibrary["notes"][number] & { mtime: number })[] = [];
	for (const { path, name, modifiedAt } of files) {
		if (isBoardPath(path)) {
			boards.push(path);
			continue;
		}
		livePaths.add(path);
		let meta = cache.get(path);
		if (!meta || meta.mtime !== modifiedAt) {
			const head = readHead(path);
			meta = {
				mtime: modifiedAt,
				title: extractTitleFromText(head) ?? basename(name, extname(name)),
				tags: parseTags(head),
			};
			cache.set(path, meta);
		}
		notes.push({ path, title: meta.title, tags: meta.tags, mtime: modifiedAt });
	}
	for (const path of cache.keys()) if (!livePaths.has(path)) cache.delete(path);
	notes.sort((a, b) => b.mtime - a.mtime);
	return {
		boards,
		notes: notes.map(({ path, title, tags }) => ({ path, title, tags })),
		images,
	};
}

export async function fetchImage(url: string) {
	if (!/^https?:\/\//i.test(url)) throw AppError.invalidPath(url);
	const response = await fetch(url, { signal: AbortSignal.timeout(FETCH_TIMEOUT_MS) });
	const type = response.headers.get("content-type")?.split(";")[0]?.trim() ?? "";
	if (!response.ok || !type.startsWith("image/") || !response.body) {
		await response.body?.cancel();
		throw AppError.io("That link is not an image.");
	}
	const chunks: Uint8Array[] = [];
	let size = 0;
	for await (const chunk of response.body) {
		size += chunk.length;
		// Leaving the loop cancels the download.
		if (size > MAX_IMAGE_BYTES) throw AppError.io("That image is too large.");
		chunks.push(chunk);
	}
	return { type, base64: Buffer.concat(chunks).toString("base64") };
}

/** Save under `name`, or "name 2" when that is taken. Returns the path. */
export function saveToDownloads(
	name: string,
	base64: string,
	folder = join(homedir(), "Downloads"),
) {
	const extension = extname(name);
	const stem = basename(name, extension).replace(/[\\/:*?"<>|]/g, "-") || "Canvas";
	for (let n = 1; ; n++) {
		const path = join(folder, `${n === 1 ? stem : `${stem} ${n}`}${extension}`);
		try {
			writeFileSync(path, Buffer.from(base64, "base64"), { flag: "wx" });
			return path;
		} catch (error) {
			if (
				typeof error === "object" &&
				error !== null &&
				"code" in error &&
				error.code === "EEXIST"
			)
				continue;
			throw error;
		}
	}
}
