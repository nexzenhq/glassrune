// Port of Writer's `open_target.rs`: shared path -> open-payload resolution
// for drag-drop, Finder/Dock opens (`open-url`) and the `glassrune` CLI.
//
// - `resolvePath` is lenient (drag-drop / open-url): unsupported paths are
//   ignored so the first valid one of several opens.
// - `validateAndResolve` is strict and reports why a path can't open.

import { realpathSync, statSync } from "node:fs";
import { extname } from "node:path";
import type { PendingOpenPayload } from "../../shared/rpc";

export type OpenTargetError =
	| { kind: "notFound"; path: string }
	| { kind: "unsupported"; path: string }
	| { kind: "io"; message: string };

export function openTargetErrorMessage(error: OpenTargetError): string {
	switch (error.kind) {
		case "notFound":
			return `path does not exist: ${error.path}`;
		case "unsupported":
			return `not a directory or markdown file: ${error.path}`;
		case "io":
			return error.message;
	}
}

export function isMarkdown(path: string): boolean {
	const ext = extname(path).toLowerCase();
	return ext === ".md" || ext === ".markdown";
}

function canonical(path: string): string {
	try {
		return realpathSync(path);
	} catch {
		return path;
	}
}

function classify(path: string): PendingOpenPayload | OpenTargetError {
	let st;
	try {
		st = statSync(path);
	} catch (error) {
		return {
			kind: "io",
			message: error instanceof Error ? error.message : String(error),
		};
	}
	if (st.isDirectory()) return { workspace: canonical(path), file: null };
	if (st.isFile() && isMarkdown(path)) return { workspace: null, file: canonical(path) };
	return { kind: "unsupported", path };
}

function isError(value: PendingOpenPayload | OpenTargetError): value is OpenTargetError {
	return "kind" in value;
}

/** Lenient: `null` for anything that isn't a directory or Markdown file. */
export function resolvePath(path: string): PendingOpenPayload | null {
	const result = classify(path);
	return isError(result) ? null : result;
}

/** Strict: a typed reason when the path can't be opened. */
export function validateAndResolve(path: string): PendingOpenPayload | OpenTargetError {
	try {
		statSync(path);
	} catch {
		return { kind: "notFound", path };
	}
	return classify(path);
}

export function isOpenTargetError(
	value: PendingOpenPayload | OpenTargetError,
): value is OpenTargetError {
	return isError(value);
}

/** `file:///a%20b/c.md` -> `/a b/c.md`; `null` for non-file URLs. */
export function fileUrlToPath(url: string): string | null {
	if (!url.startsWith("file://")) return null;
	try {
		const path = decodeURIComponent(new URL(url).pathname).replace(/(.)\/$/, "$1");
		// `file:///C:/a.md` has the pathname `/C:/a.md`.
		return path.replace(/^\/([A-Za-z]:)/, "$1");
	} catch {
		return null;
	}
}
