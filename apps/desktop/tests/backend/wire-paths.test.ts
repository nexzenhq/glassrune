import { expect, test } from "vitest";
import { fromWebviewPaths, toWebviewPaths } from "../../src/bun/backend/wire-paths";

test("path fields convert at any depth and other text is left alone", () => {
	expect(
		toWebviewPaths({
			workspace: { root: "C:\\notes", name: "notes" },
			entries: [{ path: "C:\\notes\\a.md", title: "a\\b" }],
			recent_workspaces: ["C:\\notes"],
			content: "keep \\n this",
		}),
	).toEqual({
		workspace: { root: "C:/notes", name: "notes" },
		entries: [{ path: "C:/notes/a.md", title: "a\\b" }],
		recent_workspaces: ["C:/notes"],
		content: "keep \\n this",
	});
});

test("requests that answer with a bare path convert it", () => {
	expect(toWebviewPaths(["C:\\a"], "dialog_open")).toEqual(["C:/a"]);
	expect(toWebviewPaths("C:\\a", "clipboard_read_text")).toBe("C:\\a");
});

test("request paths go back to Windows form, and missing ones stay missing", () => {
	expect(fromWebviewPaths({ path: "C:/notes/a.md", content: "a/b", file: null })).toEqual(
		{
			path: "C:\\notes\\a.md",
			content: "a/b",
			file: null,
		},
	);
	expect(fromWebviewPaths({ path: "" })).toEqual({ path: "" });
});
