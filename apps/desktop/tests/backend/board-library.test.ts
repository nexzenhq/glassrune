import { mkdtempSync, readFileSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, test } from "vitest";
import {
	parseTags,
	readBoardLibrary,
	saveToDownloads,
} from "../../src/bun/backend/board-library";

test("reads a note's tags however they are written", () => {
	for (const tags of ["[travel, '#food']", "travel, food", "\n  - travel\n  - food"])
		expect(parseTags(`---\ntitle: x\ntags: ${tags}\n---\nText`)).toEqual([
			"travel",
			"food",
		]);
	for (const head of ["tags: a", "---\ntags: [a\n---\n", "---\ntitle: x\n---\n", ""])
		expect(parseTags(head)).toEqual([]);
});

test("a saved image never replaces another, or leaves the folder", () => {
	const folder = mkdtempSync(join(tmpdir(), "glassrune-downloads-"));
	const save = (name: string, text: string) =>
		saveToDownloads(name, Buffer.from(text).toString("base64"), folder);
	const first = save("Trips.png", "one");
	expect(basename(save("Trips.png", "two"))).toBe("Trips 2.png");
	expect(readFileSync(first, "utf8")).toBe("one");
	expect(basename(save("../a:b.png", "x"))).toBe("a-b.png");
});

test("readBoardLibrary skips image walking when includeImages is false and caches note metadata", async () => {
	const root = mkdtempSync(join(tmpdir(), "glassrune-lib-"));
	const note = join(root, "Note.md");
	writeFileSync(note, "---\ntitle: First\ntags: [one]\n---\nBody");
	writeFileSync(join(root, "pic.png"), "png");
	const files = [
		{ path: note, name: "Note.md", relativePath: "Note.md", modifiedAt: 100 },
	];

	const noImages = await readBoardLibrary(root, files, false);
	expect(noImages.images).toEqual([]);
	expect(noImages.notes).toEqual([{ path: note, title: "First", tags: ["one"] }]);

	// Cache updates when modifiedAt changes.
	writeFileSync(note, "---\ntitle: Second\ntags: [two]\n---\nBody");
	const withImages = await readBoardLibrary(
		root,
		[{ path: note, name: "Note.md", relativePath: "Note.md", modifiedAt: 200 }],
		true,
	);
	expect(withImages.images.map((i) => i.name)).toEqual(["pic.png"]);
	expect(withImages.notes).toEqual([{ path: note, title: "Second", tags: ["two"] }]);
});
