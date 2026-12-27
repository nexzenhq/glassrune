import { mkdtempSync, readFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { basename, join } from "node:path";
import { expect, test } from "vitest";
import { parseTags, saveToDownloads } from "../../src/bun/backend/board-library";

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
