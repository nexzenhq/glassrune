// What a canvas board can hold from its workspace (the Add tray), and the
// image files that go in and out of a board.

import { closeSync, existsSync, openSync, readSync, writeFileSync } from "node:fs";
import { homedir } from "node:os";
import { basename, extname, join } from "node:path";
import { parse } from "yaml";
import type { BoardLibrary } from "../../shared/rpc";
import { isBoardPath } from "../../shared/board-file";
import { AppError } from "./errors";
import { extractTitle } from "./fs-ops";
import { walk } from "./indexer";
import type { IndexedFile } from "./window-state";

const IMAGE_FILE = /\.(avif|bmp|gif|jpe?g|png|svg|webp)$/i;
const MAX_IMAGE_BYTES = 25 * 1024 * 1024;
const FETCH_TIMEOUT_MS = 20_000;
/** Frontmatter longer than this is cut off, and has no tags for us. */
const HEAD_BYTES = 4096;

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
			const buffer = Buffer.alloc(HEAD_BYTES);
			return buffer.toString("utf8", 0, readSync(fd, buffer, 0, HEAD_BYTES, 0));
		} finally {
			closeSync(fd);
		}
	} catch {
		return "";
	}
}

/** `files` is the workspace's index, which holds its notes and boards. */
export async function readBoardLibrary(
	root: string,
	files: readonly IndexedFile[],
): Promise<BoardLibrary> {
	const images: BoardLibrary["images"] = [];
	await walk(root, { cancelled: false }, (path, name) => {
		if (IMAGE_FILE.test(name)) images.push({ path, name });
	});
	return {
		boards: files.filter(({ path }) => isBoardPath(path)).map(({ path }) => path),
		notes: files
			.filter(({ path }) => !isBoardPath(path))
			.toSorted((a, b) => b.modifiedAt - a.modifiedAt)
			.map(({ path, name }) => ({
				path,
				title: extractTitle(path) ?? basename(name, extname(name)),
				tags: parseTags(readHead(path)),
			})),
		images,
	};
}

/** An image from the web, which the page itself may not read. */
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
		if (existsSync(path)) continue;
		writeFileSync(path, Buffer.from(base64, "base64"), { flag: "wx" });
		return path;
	}
}
