// The webview treats every path as `/`-separated, and Windows APIs hand out
// `\`. Paths are converted once, where payloads cross the RPC boundary, so
// neither side has to know about the other's separator.

import { win32 } from "node:path";

/** Payload fields that hold a path or a list of paths, at any depth. */
const PATH_FIELDS = new Set([
	"path",
	"paths",
	"root",
	"workspace",
	"workspaceRoot",
	"file",
	"open_file",
	"recent_workspaces",
	"oldPath",
	"newPath",
	"parentPath",
	"markdownFilePath",
	"defaultPath",
	"relative_path",
	"absolute_path",
	"boards",
]);

/** Requests whose response is itself a path or a list of paths. */
const PATH_RESPONSES = new Set([
	"dialog_open",
	"find_file_by_name",
	"get_recent_workspaces",
	"save_to_downloads",
]);

type Convert = (path: string) => string;

const mapPaths = (value: unknown, convert: Convert, isPath: boolean): unknown => {
	if (typeof value === "string") return isPath ? convert(value) : value;
	if (Array.isArray(value)) return value.map((item) => mapPaths(item, convert, isPath));
	if (value === null || typeof value !== "object") return value;
	return Object.fromEntries(
		Object.entries(value).map(([key, item]) => [
			key,
			// Pasted image bytes are the one large array we send; leave them alone.
			key === "imageData" ? item : mapPaths(item, convert, PATH_FIELDS.has(key)),
		]),
	);
};

/** Windows paths in a payload for the webview: `C:\a\b.md` -> `C:/a/b.md`. */
export const toWebviewPaths = (payload: unknown, name?: string) =>
	mapPaths(
		payload,
		(path) => path.replaceAll("\\", "/"),
		name !== undefined && PATH_RESPONSES.has(name),
	);

/** Paths in a request from the webview: `C:/a/b.md` -> `C:\a\b.md`. */
export const fromWebviewPaths = (params: unknown) =>
	// `normalize("")` is ".", which would turn "no path" into the current folder.
	mapPaths(params, (path) => path && win32.normalize(path), false);
