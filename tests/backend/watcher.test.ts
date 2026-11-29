// Ported from Writer's src-tauri/src/watcher.rs tests, plus batch-level and
// live fs.watch tests for the Glassrune watcher.
import { mkdirSync, mkdtempSync, realpathSync, renameSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { FileChangeEvent, WorkspaceIdentity } from "../../src/shared/rpc";
import { Settings, WORKSPACE_CONFIG_DIR } from "../../src/bun/backend/config";
import { indexWorkspace } from "../../src/bun/backend/indexer";
import {
  applyBatch,
  isSelfWrite,
  mergeIntoIndex,
  recordWrite,
  removeFromIndex,
  SELF_WRITE_TTL_MS,
  shouldIgnore,
  startWorkspaceWatcher,
} from "../../src/bun/backend/watcher";
import { WindowState } from "../../src/bun/backend/window-state";

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "glassrune-watch-")));

describe("shouldIgnore", () => {
  const root = "/workspace";
  test("ignores .git, .DS_Store and hidden entries", () => {
    expect(shouldIgnore("/workspace/.git/config", root)).toBe(true);
    expect(shouldIgnore("/workspace/.git/refs/heads/main", root)).toBe(true);
    expect(shouldIgnore("/workspace/.DS_Store", root)).toBe(true);
    expect(shouldIgnore("/workspace/.hidden/file.md", root)).toBe(true);
  });
  test("keeps normal files, .gitignore and the workspace config", () => {
    expect(shouldIgnore("/workspace/notes/hello.md", root)).toBe(false);
    expect(shouldIgnore("/workspace/readme.md", root)).toBe(false);
    expect(shouldIgnore("/workspace/.gitignore", root)).toBe(false);
    expect(shouldIgnore(`/workspace/${WORKSPACE_CONFIG_DIR}/config`, root)).toBe(false);
  });
  test("a dot-directory workspace root does not filter its own paths", () => {
    const dotRoot = "/Users/joel/.notes";
    expect(shouldIgnore(`${dotRoot}/foo.md`, dotRoot)).toBe(false);
    expect(shouldIgnore(`${dotRoot}/docs/bar.md`, dotRoot)).toBe(false);
    expect(shouldIgnore(`${dotRoot}/.cache/x`, dotRoot)).toBe(true);
    expect(shouldIgnore(`${dotRoot}/.git/HEAD`, dotRoot)).toBe(true);
  });
  test("paths outside the root are not filtered here", () => {
    expect(shouldIgnore("/elsewhere/.cache/file", root)).toBe(false);
  });
});

describe("self-write suppression", () => {
  const state = () => new WindowState(new Settings(tmp()));
  test("every match within the TTL is suppressed and the entry survives", () => {
    const s = state();
    expect(isSelfWrite(s, "/test/file.md")).toBe(false);
    recordWrite(s, "/test/file.md");
    expect(isSelfWrite(s, "/test/file.md")).toBe(true);
    expect(isSelfWrite(s, "/test/file.md")).toBe(true);
    expect(s.recentWrites.size).toBe(1);
  });
  test("expires after the TTL", () => {
    const s = state();
    s.recentWrites.set("/test/file.md", Date.now() - SELF_WRITE_TTL_MS - 50);
    expect(isSelfWrite(s, "/test/file.md")).toBe(false);
  });
  test("recordWrite cleans up stale entries", () => {
    const s = state();
    s.recentWrites.set("/old.md", Date.now() - SELF_WRITE_TTL_MS - 50);
    recordWrite(s, "/new.md");
    expect([...s.recentWrites.keys()]).toEqual(["/new.md"]);
  });
});

describe("index maintenance", () => {
  test("merge is idempotent and registers ancestors", () => {
    const s = new WindowState(new Settings(tmp()));
    s.workspaceRoot = "/ws";
    const file = { path: "/ws/note.md", relativePath: "", name: "note.md", modifiedAt: 1 };
    mergeIntoIndex(s, "/ws", [file]);
    mergeIntoIndex(s, "/ws", [file]);
    expect(s.fileIndex).toHaveLength(1);
    expect(s.fileIndex[0].relativePath).toBe("note.md");
    expect(s.dirsWithMarkdown.has("/ws")).toBe(true);
  });

  test("subtree walk indexes Markdown descendants of a real directory", async () => {
    const root = tmp();
    const nested = join(root, "nested");
    mkdirSync(join(nested, "deeper"), { recursive: true });
    writeFileSync(join(nested, "a.md"), "# a");
    writeFileSync(join(nested, "deeper", "b.md"), "# b");
    writeFileSync(join(nested, "ignored.txt"), "x");
    const s = new WindowState(new Settings(tmp()));
    s.workspaceRoot = root;
    mergeIntoIndex(s, root, await indexWorkspace(nested, { cancelled: false }));
    expect(s.fileIndex.map((f) => f.path).sort()).toEqual(
      [join(nested, "a.md"), join(nested, "deeper", "b.md")].sort(),
    );
    expect(s.dirsWithMarkdown.has(join(nested, "deeper"))).toBe(true);
    expect(s.dirsWithMarkdown.has(root)).toBe(true);
  });

  test("remove drops only matching descendants", () => {
    const s = new WindowState(new Settings(tmp()));
    s.workspaceRoot = "/ws";
    s.installIndex(
      ["/ws/a/x.md", "/ws/a/y/z.md", "/ws/ab/keep.md", "/ws/b.md"].map((path) => ({
        path,
        relativePath: path.slice(4),
        name: path.split("/").pop()!,
        modifiedAt: 1,
      })),
    );
    removeFromIndex(s, "/ws/a");
    expect(s.fileIndex.map((f) => f.path)).toEqual(["/ws/ab/keep.md", "/ws/b.md"]);
    expect(s.dirsWithMarkdown.has("/ws/a")).toBe(false);
  });
});

function recorder() {
  const files: FileChangeEvent[] = [];
  const dirs: FileChangeEvent[] = [];
  const settings: WorkspaceIdentity[] = [];
  return {
    files,
    dirs,
    settings,
    events: {
      fileChanged: (e: FileChangeEvent) => files.push(e),
      directoryChanged: (e: FileChangeEvent) => dirs.push(e),
      settingsChanged: (e: WorkspaceIdentity) => settings.push(e),
    },
  };
}

async function openWorkspace(root: string) {
  const state = new WindowState(new Settings(tmp()));
  const { epoch } = state.transitionToWorkspace(root);
  state.installIndex(await indexWorkspace(root, { cancelled: false }));
  return { state, epoch };
}

describe("applyBatch", () => {
  test("external create, modify and delete of a Markdown file", async () => {
    const root = tmp();
    writeFileSync(join(root, "old.md"), "# old");
    const { state, epoch } = await openWorkspace(root);
    const rec = recorder();

    writeFileSync(join(root, "new.md"), "# new");
    await applyBatch(state, root, epoch, [join(root, "new.md")], rec.events);
    expect(rec.files.at(-1)).toMatchObject({ path: join(root, "new.md"), kind: "created" });
    expect(rec.dirs.at(-1)).toMatchObject({ path: root });
    expect(state.fileIndex.some((f) => f.path === join(root, "new.md"))).toBe(true);

    const dirCount = rec.dirs.length;
    writeFileSync(join(root, "old.md"), "# changed");
    await applyBatch(state, root, epoch, [join(root, "old.md")], rec.events);
    expect(rec.files.at(-1)).toMatchObject({ path: join(root, "old.md"), kind: "modified" });
    // A plain modify still refreshes the parent (titles and mtime order).
    expect(rec.dirs.length).toBe(dirCount + 1);
    expect(rec.dirs.at(-1)).toMatchObject({ path: root, kind: "modified" });

    rmSync(join(root, "new.md"));
    await applyBatch(state, root, epoch, [join(root, "new.md")], rec.events);
    expect(rec.files.at(-1)).toMatchObject({ path: join(root, "new.md"), kind: "deleted" });
    expect(state.fileIndex.some((f) => f.path === join(root, "new.md"))).toBe(false);
  });

  test("own saves, hidden files and stale epochs are dropped", async () => {
    const root = tmp();
    writeFileSync(join(root, "a.md"), "# a");
    const { state, epoch } = await openWorkspace(root);
    const rec = recorder();
    recordWrite(state, join(root, "a.md"));
    writeFileSync(join(root, ".~tmp"), "x");
    await applyBatch(state, root, epoch, [join(root, "a.md"), join(root, ".~tmp")], rec.events);
    expect(rec.files).toEqual([]);

    await applyBatch(state, root, epoch + 1, [join(root, "a.md")], rec.events);
    expect(rec.files).toEqual([]);
  });

  test("a folder moved in is indexed; moved out is pruned", async () => {
    const root = tmp();
    const outside = tmp();
    mkdirSync(join(outside, "pack", "deep"), { recursive: true });
    writeFileSync(join(outside, "pack", "deep", "x.md"), "# x");
    const { state, epoch } = await openWorkspace(root);
    const rec = recorder();

    renameSync(join(outside, "pack"), join(root, "pack"));
    await applyBatch(state, root, epoch, [join(root, "pack")], rec.events);
    expect(rec.dirs.at(-1)).toMatchObject({ path: join(root, "pack"), kind: "created" });
    expect(state.fileIndex.map((f) => f.relativePath)).toEqual([join("pack", "deep", "x.md")]);

    renameSync(join(root, "pack"), join(outside, "pack-back"));
    await applyBatch(state, root, epoch, [join(root, "pack")], rec.events);
    expect(rec.dirs.at(-1)).toMatchObject({ path: join(root, "pack"), kind: "deleted" });
    expect(state.fileIndex).toEqual([]);
  });

  test("workspace config edits reload settings", async () => {
    const root = tmp();
    const { state, epoch } = await openWorkspace(root);
    const rec = recorder();
    mkdirSync(join(root, WORKSPACE_CONFIG_DIR));
    writeFileSync(join(root, WORKSPACE_CONFIG_DIR, "config"), "editor.font-size = 21\n");
    await applyBatch(state, root, epoch, [join(root, WORKSPACE_CONFIG_DIR, "config")], rec.events);
    expect(rec.settings).toEqual([{ root, epoch }]);
    expect(state.settings.get("editor.font-size")).toBe(21);
  });

  test(".gitignore edits rebuild the matcher and refresh the root", async () => {
    const root = tmp();
    mkdirSync(join(root, "drafts"));
    writeFileSync(join(root, "drafts", "d.md"), "# d");
    const { state, epoch } = await openWorkspace(root);
    const rec = recorder();
    writeFileSync(join(root, ".gitignore"), "drafts/\n");
    await applyBatch(state, root, epoch, [join(root, ".gitignore")], rec.events);
    await new Promise((r) => setTimeout(r, 20));
    expect(state.workspaceIgnore?.isIgnored(join(root, "drafts"), true)).toBe(true);
    expect(rec.dirs.at(-1)).toMatchObject({ path: root });
  });
});

describe("startWorkspaceWatcher (live fs.watch)", () => {
  test("an external write is delivered as fs:file-changed", async () => {
    const root = tmp();
    writeFileSync(join(root, "note.md"), "# note");
    const { state, epoch } = await openWorkspace(root);
    const rec = recorder();
    const watcher = startWorkspaceWatcher(state, root, epoch, rec.events);
    try {
      await new Promise((r) => setTimeout(r, 300));
      writeFileSync(join(root, "external.md"), "# external");
      for (let i = 0; i < 40 && !rec.files.some((e) => e.path === join(root, "external.md")); i++) {
        await new Promise((r) => setTimeout(r, 100));
      }
      expect(rec.files.some((e) => e.path === join(root, "external.md") && e.kind === "created")).toBe(
        true,
      );
    } finally {
      watcher.dispose();
    }
  });
});
