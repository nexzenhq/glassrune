import {
	mkdirSync,
	mkdtempSync,
	readdirSync,
	readFileSync,
	realpathSync,
	rmSync,
	symlinkSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { beforeEach, describe, expect, test } from "vitest";
import { isWritablePath, LocalFiles } from "../../src/bun/backend/drive/local-files";
import { syncOnce, type Base, type SyncOptions } from "../../src/bun/backend/drive/sync";
import { FakeDrive, ROOT_ID } from "../helpers/fake-drive";

let drive: FakeDrive;
beforeEach(() => {
	drive = new FakeDrive();
});

/** A computer with its own workspace, syncing with the shared `drive`. */
function device() {
	const root = realpathSync(mkdtempSync(join(tmpdir(), "glassrune-drive-")));
	const base: Base = {};
	const trashed: string[] = [];
	return {
		root,
		trashed,
		write(path: string, content: string) {
			mkdirSync(dirname(join(root, path)), { recursive: true });
			writeFileSync(join(root, path), content);
		},
		remove: (path: string) => rmSync(join(root, path), { recursive: true }),
		contents: () =>
			Object.fromEntries(
				readdirSync(root, { recursive: true, withFileTypes: true })
					.filter((entry) => entry.isFile())
					.map((entry) => join(entry.parentPath, entry.name))
					.map((path) => [
						path.slice(root.length + 1).replaceAll("\\", "/"),
						readFileSync(path, "utf8"),
					])
					.sort(),
			),
		sync: (overrides: Partial<SyncOptions> = {}) =>
			syncOnce({
				api: drive,
				rootId: ROOT_ID,
				files: new LocalFiles(root),
				base,
				trash: (path) => {
					trashed.push(path.slice(root.length + 1));
					rmSync(path);
				},
				updateEditors: async () => () => {},
				signal: new AbortController().signal,
				now: () => new Date(2026, 11, 27, 14, 30, 5),
				...overrides,
			}),
	};
}

/** Two devices that agree on `note.md` and `sub/other.md`. */
async function pair() {
	const a = device();
	const b = device();
	a.write("note.md", "one");
	a.write("sub/other.md", "other");
	await a.sync();
	await b.sync();
	return { a, b };
}

const CONFLICT = "note (Drive conflict 2026-12-27 14.30.05).md";

describe("syncing two devices", () => {
	test("new files, edits and deletions reach the other device", async () => {
		const { a, b } = await pair();
		expect(b.contents()).toEqual({ "note.md": "one", "sub/other.md": "other" });

		a.write("note.md", "two");
		a.remove("sub");
		await a.sync();
		await b.sync();
		expect(b.contents()).toEqual({ "note.md": "two" });
		expect(b.trashed).toEqual([join("sub", "other.md")]);
		expect(drive.contents()).toEqual({ "note.md": "two" });
	});

	test("edits on both sides keep both versions, everywhere", async () => {
		const { a, b } = await pair();
		a.write("note.md", "from a");
		b.write("note.md", "from b");
		await a.sync();
		expect((await b.sync()).conflicts).toEqual([CONFLICT]);
		await b.sync();
		await a.sync();

		const both = { "note.md": "from b", [CONFLICT]: "from a", "sub/other.md": "other" };
		expect(b.contents()).toEqual(both);
		expect(a.contents()).toEqual(both);
	});

	test("an edit wins over a deletion on the other side", async () => {
		const { a, b } = await pair();
		a.remove("note.md");
		b.write("note.md", "edited");
		await a.sync();
		await b.sync();
		await a.sync();
		expect(a.contents()).toMatchObject({ "note.md": "edited" });
		expect(b.trashed).toEqual([]);

		a.write("note.md", "edited again");
		await a.sync();
		b.remove("note.md");
		await b.sync();
		expect(b.contents()).toMatchObject({ "note.md": "edited again" });
	});

	test("the same new note made on both devices at once ends up as two notes", async () => {
		const a = device();
		const b = device();
		a.write("new.md", "from a");
		b.write("new.md", "from b");
		drive.freezeList();
		await a.sync();
		await b.sync();
		drive.thawList();
		for (const each of [a, b, a, b]) await each.sync();

		expect(Object.values(a.contents()).sort()).toEqual(["from a", "from b"]);
		expect(b.contents()).toEqual(a.contents());
		expect(drive.contents()).toEqual(a.contents());
	});

	test("a folder renamed in Drive moves instead of being copied", async () => {
		const { a } = await pair();
		await drive.rename(drive.find("sub").id, "renamed");
		await a.sync();
		expect(a.contents()).toEqual({ "note.md": "one", "renamed/other.md": "other" });
		expect(drive.contents()).toEqual(a.contents());
	});
});

describe("not losing anything", () => {
	test("a file list that lags behind neither deletes nor reverts", async () => {
		const a = device();
		a.write("note.md", "one");
		drive.freezeList();
		await a.sync();
		await a.sync();
		expect(a.contents()).toEqual({ "note.md": "one" });

		drive.thawList();
		drive.freezeList();
		a.write("note.md", "two");
		await a.sync();
		await a.sync();
		expect(a.contents()).toEqual({ "note.md": "two" });
		expect(drive.contents()).toEqual({ "note.md": "two" });
		expect(a.trashed).toEqual([]);
	});

	test("a file with unsaved typing waits", async () => {
		const { a, b } = await pair();
		a.write("note.md", "two");
		await a.sync();
		await b.sync({ updateEditors: async () => null });
		expect(b.contents()).toMatchObject({ "note.md": "one" });
		await b.sync();
		expect(b.contents()).toMatchObject({ "note.md": "two" });
	});

	test("a save that lands while Drive answers is not overwritten", async () => {
		const { a, b } = await pair();
		a.write("note.md", "from a");
		await a.sync();
		await b.sync({
			updateEditors: async () => {
				b.write("note.md", "typed just now");
				return () => {};
			},
		});
		expect(b.contents()).toMatchObject({ "note.md": "typed just now" });
		await b.sync();
		expect(b.contents()).toMatchObject({
			"note.md": "typed just now",
			[CONFLICT]: "from a",
		});
	});

	test("an emptied workspace or a deleted Drive folder stops the sync", async () => {
		const { a, b } = await pair();
		a.remove("note.md");
		a.remove("sub");
		await expect(a.sync()).rejects.toThrow("Every synced file is missing");
		expect(Object.keys(drive.contents())).toHaveLength(2);

		await drive.trash(ROOT_ID);
		await expect(b.sync()).rejects.toThrow("was deleted");
		expect(Object.keys(b.contents())).toHaveLength(2);
	});

	test("a workspace that lost its only file stops the sync", async () => {
		const a = device();
		a.write("only.md", "one");
		await a.sync();
		a.remove("only.md");
		await expect(a.sync()).rejects.toThrow("Every synced file is missing");
		expect(drive.contents()).toEqual({ "only.md": "one" });
	});

	test("a file that becomes ignored stays on both sides", async () => {
		const { a } = await pair();
		a.write(".gitignore", "sub/");
		await a.sync();
		expect(a.contents()).toHaveProperty("sub/other.md");
		expect(drive.contents()).toHaveProperty("sub/other.md");
	});
});

describe("names from Drive", () => {
	test.skipIf(process.platform === "win32")(
		"cannot write outside the workspace",
		async () => {
			const a = device();
			const outside = device();
			a.write("note.md", "one");
			symlinkSync(outside.root, join(a.root, "link"));
			const bytes = Buffer.from("escaped");
			await drive.create(ROOT_ID, ROOT_ID, "../escaped.md", bytes);
			const dots = await drive.createFolder(ROOT_ID, ROOT_ID, "..");
			await drive.create(ROOT_ID, dots.id, "escaped.md", bytes);
			const link = await drive.createFolder(ROOT_ID, ROOT_ID, "link");
			await drive.create(ROOT_ID, link.id, "escaped.md", bytes);

			expect((await a.sync()).problems).toHaveLength(2);
			expect(a.contents()).toEqual({ "note.md": "one" });
			expect(outside.contents()).toEqual({});
		},
	);

	test("that Windows cannot store are left out there", () => {
		expect(isWritablePath("a/what?.md", "win32")).toBe(false);
		expect(isWritablePath("con.md", "win32")).toBe(false);
		expect(isWritablePath("a/what?.md", "darwin")).toBe(true);
	});
});
