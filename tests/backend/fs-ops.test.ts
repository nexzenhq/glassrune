// Ported from Writer's src-tauri/src/commands/fs.rs and search.rs tests.
import {
  existsSync,
  mkdirSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import sidebarEntryKinds from "../../shared/sidebar-entry-kinds.json";
import { Settings } from "../../src/bun/backend/config";
import { AppError } from "../../src/bun/backend/errors";
import {
  createDirectory,
  createFile,
  createSidebarEntry,
  deleteEntry,
  directoryIsSidebarVisible,
  extractTitle,
  readDirectory,
  readFile,
  readFileEntries,
  readRecentFiles,
  renameEntry,
  writeFile,
} from "../../src/bun/backend/fs-ops";
import { findFileByName, fuzzySearch, indexWorkspace } from "../../src/bun/backend/indexer";
import { rebuildDirsFromIndex, WindowState } from "../../src/bun/backend/window-state";

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "glassrune-fs-")));
const newState = () => new WindowState(new Settings(tmp()));

function kindOf(run: () => unknown): string | undefined {
  try {
    run();
  } catch (error) {
    return error instanceof AppError ? error.kind : "other";
  }
  return undefined;
}

function setupTestDir() {
  const dir = tmp();
  writeFileSync(join(dir, "hello.md"), "# Hello");
  writeFileSync(join(dir, "world.md"), "# World");
  writeFileSync(join(dir, "readme.txt"), "text");
  mkdirSync(join(dir, "notes"));
  writeFileSync(join(dir, "notes", "note.md"), "# Note");
  mkdirSync(join(dir, "empty"));
  writeFileSync(join(dir, "empty", "data.txt"), "data");
  return dir;
}

describe("readDirectory", () => {
  test("sorts dirs first, then files alphabetically, with titles", () => {
    const result = readDirectory(setupTestDir(), null);
    expect(result[0]).toMatchObject({ is_dir: true, name: "notes", title: null });
    expect(result[1]).toMatchObject({ is_dir: false, name: "hello.md", title: "Hello" });
    expect(result[2]).toMatchObject({ is_dir: false, name: "world.md", title: "World" });
  });

  test("keeps empty folder trees, hides folders with only non-Markdown files", () => {
    const dir = setupTestDir();
    mkdirSync(join(dir, "drafts", "nested"), { recursive: true });
    writeFileSync(join(dir, "drafts", ".DS_Store"), "hidden");
    const result = readDirectory(dir, null);
    expect(result).toHaveLength(4);
    expect(result.some((e) => e.name === "drafts" && e.is_dir)).toBe(true);
    expect(result.some((e) => e.name === "empty")).toBe(false);
    for (const entry of result) expect(entry.is_dir || entry.is_markdown).toBe(true);
  });

  test("uses the index when ready", async () => {
    const dir = setupTestDir();
    mkdirSync(join(dir, "drafts", "nested"), { recursive: true });
    const state = newState();
    state.workspaceRoot = dir;
    state.installIndex(await indexWorkspace(dir, { cancelled: false }));
    const result = readDirectory(dir, state);
    expect(result).toHaveLength(4);
    expect(result.some((e) => e.name === "drafts" && e.is_dir)).toBe(true);
    expect(result.some((e) => e.name === "empty")).toBe(false);
    expect(result[0].is_dir).toBe(true);
  });

  test("directory visibility surfaces read errors", () => {
    expect(kindOf(() => directoryIsSidebarVisible(join(tmp(), "missing"), null))).toBe("io");
  });
});

describe("recent files and entries", () => {
  const indexed = (root: string, name: string, modifiedAt: number) => ({
    path: join(root, name),
    relativePath: name,
    name,
    modifiedAt,
  });

  test("read_recent_files sorts by index mtime and pages", () => {
    const dir = tmp();
    for (const n of ["old", "new", "middle"]) writeFileSync(join(dir, `${n}.md`), `# ${n}`);
    const state = newState();
    state.fileIndex = [indexed(dir, "old.md", 1), indexed(dir, "new.md", 3), indexed(dir, "middle.md", 2)];
    expect(readRecentFiles(state, 2, 0).map((e) => e.name)).toEqual(["new.md", "middle.md"]);
    expect(readRecentFiles(state, 2, 2).map((e) => e.name)).toEqual(["old.md"]);
  });

  test("recent files cache invalidates on mtime update", () => {
    const dir = tmp();
    writeFileSync(join(dir, "old.md"), "# Old");
    writeFileSync(join(dir, "new.md"), "# New");
    const state = newState();
    state.fileIndex = [indexed(dir, "old.md", 1), indexed(dir, "new.md", 2)];
    expect(readRecentFiles(state, 1, 0)[0].name).toBe("new.md");
    state.updateIndexModifiedAt(join(dir, "old.md"), 5);
    expect(readRecentFiles(state, 1, 0)[0].name).toBe("old.md");
  });

  test("read_file_entries filters missing, non-Markdown and outside-root paths", () => {
    const dir = tmp();
    const outside = tmp();
    writeFileSync(join(dir, "kept.md"), "# Kept");
    writeFileSync(join(dir, "note.txt"), "not markdown");
    writeFileSync(join(outside, "outside.md"), "# Outside");
    const entries = readFileEntries(
      [join(dir, "kept.md"), join(dir, "missing.md"), join(dir, "note.txt"), join(outside, "outside.md")],
      dir,
    );
    expect(entries.map((e) => e.name)).toEqual(["kept.md"]);
  });
});

describe("file operations", () => {
  test("read_file returns content / not found", () => {
    const dir = tmp();
    writeFileSync(join(dir, "test.md"), "# Test Content");
    expect(readFile(join(dir, "test.md")).content).toBe("# Test Content");
    expect(kindOf(() => readFile("/nonexistent/file.md"))).toBe("notFound");
  });

  test("write_file is atomic and leaves no temp file", () => {
    const dir = tmp();
    const path = join(dir, "output.md");
    writeFileSync(path, "old");
    expect(writeFile(path, "new content").path).toBe(path);
    expect(readFileSync(path, "utf8")).toBe("new content");
    expect(readDirectory(dir, null).map((e) => e.name)).toEqual(["output.md"]);
  });

  test("create_file / create_directory refuse to overwrite", () => {
    const dir = tmp();
    writeFileSync(join(dir, "exists.md"), "do not overwrite");
    expect(kindOf(() => createFile(join(dir, "exists.md")))).toBe("alreadyExists");
    expect(readFileSync(join(dir, "exists.md"), "utf8")).toBe("do not overwrite");
    mkdirSync(join(dir, "exists"));
    expect(kindOf(() => createDirectory(join(dir, "exists")))).toBe("alreadyExists");
  });

  test("create_sidebar_entry numbers past collisions without overwriting", () => {
    const dir = tmp();
    writeFileSync(join(dir, "Untitled.md"), "existing content");
    const created = createSidebarEntry(dir, dir, "file");
    expect(created.name).toBe("Untitled 2.md");
    expect(readFileSync(join(dir, "Untitled.md"), "utf8")).toBe("existing content");
    expect(readFileSync(created.path, "utf8")).toBe("# ");
  });

  test("create_sidebar_entry has no 999 name ceiling", () => {
    const dir = tmp();
    for (let i = 1; i < 1000; i++) {
      writeFileSync(join(dir, i === 1 ? "Untitled.md" : `Untitled ${i}.md`), "occupied");
    }
    expect(createSidebarEntry(dir, dir, "file").name).toBe("Untitled 1000.md");
  });

  test("create_sidebar_entry folders and outside-workspace parents", () => {
    const dir = tmp();
    mkdirSync(join(dir, "Untitled Folder"));
    expect(createSidebarEntry(dir, dir, "folder").name).toBe("Untitled Folder 2");
    expect(() => createSidebarEntry(tmp(), tmp(), "folder")).toThrow();
  });

  test("sidebar entry kinds match the shared contract", () => {
    expect(Object.keys(sidebarEntryKinds).sort()).toEqual(["file", "folder"]);
  });

  test("create_sidebar_entry rejects a stale workspace before mutating", () => {
    const root = tmp();
    const stale = () => {
      throw AppError.invalidPath("Workspace changed before the sidebar entry could be created");
    };
    expect(kindOf(() => createSidebarEntry(root, root, "file", stale))).toBe("invalidPath");
    expect(existsSync(join(root, "Untitled.md"))).toBe(false);
  });

  test("create_sidebar_entry rejects a replaced workspace root", () => {
    const parent = tmp();
    const workspace = join(parent, "workspace");
    mkdirSync(workspace);
    const root = realpathSync(workspace);
    let first = true;
    const swapRoot = () => {
      if (!first) return;
      first = false;
      renameSync(workspace, join(parent, "moved-workspace"));
      const outside = tmp();
      symlinkSync(outside, workspace);
    };
    expect(kindOf(() => createSidebarEntry(workspace, root, "file", swapRoot))).toBe("invalidPath");
  });

  test("delete moves to trash via the injected trash function", () => {
    const dir = tmp();
    const path = join(dir, "to_delete.md");
    writeFileSync(path, "delete me");
    deleteEntry(path, (p) => rmSync(p));
    expect(existsSync(path)).toBe(false);
    expect(kindOf(() => deleteEntry(path, () => {}))).toBe("notFound");
  });

  test("rename: success, not found, already exists", () => {
    const dir = tmp();
    writeFileSync(join(dir, "old.md"), "content");
    renameEntry(join(dir, "old.md"), join(dir, "new.md"));
    expect(readFileSync(join(dir, "new.md"), "utf8")).toBe("content");
    expect(kindOf(() => renameEntry("/nonexistent/old.md", "/nonexistent/new.md"))).toBe("notFound");
    writeFileSync(join(dir, "other.md"), "other");
    expect(kindOf(() => renameEntry(join(dir, "other.md"), join(dir, "new.md")))).toBe("alreadyExists");
  });

  test("error messages match Writer's serialized AppError strings", () => {
    expect(AppError.io("test error").message).toBe("IO error: test error");
    expect(AppError.notFound("file.md").message).toBe("Not found: file.md");
    expect(AppError.noWorkspace().message).toBe("No workspace is open");
  });
});

describe("extractTitle", () => {
  const titleOf = (content: string) => {
    const path = join(tmp(), "doc.md");
    writeFileSync(path, content);
    return extractTitle(path);
  };
  test("variants", () => {
    expect(titleOf("# My Document\n\nSome content")).toBe("My Document");
    expect(titleOf("---\ntitle: Front Title\n---\n\nBody")).toBe("Front Title");
    expect(titleOf('---\ntitle: "Quoted Title"\n---\n\nBody')).toBe("Quoted Title");
    expect(titleOf("---\ntitle: FM Title\n---\n\n# Heading")).toBe("FM Title");
    expect(titleOf("---\ndate: 2025-01-01\n---\n\n# Fallback Heading")).toBe("Fallback Heading");
    expect(titleOf("")).toBeNull();
    expect(titleOf("Just a paragraph.\nAnother line.")).toBeNull();
  });
});

describe("indexer", () => {
  function setupWorkspace() {
    const dir = tmp();
    writeFileSync(join(dir, "readme.md"), "# Readme");
    writeFileSync(join(dir, "notes.md"), "# Notes");
    writeFileSync(join(dir, "data.txt"), "not indexed");
    mkdirSync(join(dir, "docs"));
    writeFileSync(join(dir, "docs", "guide.md"), "# Guide");
    mkdirSync(join(dir, ".git"));
    writeFileSync(join(dir, ".git", "config.md"), "git");
    return dir;
  }
  const index = (dir: string) => indexWorkspace(dir, { cancelled: false });

  test("counts Markdown files and skips hidden ones", async () => {
    const files = await index(setupWorkspace());
    expect(files).toHaveLength(3);
    expect(files.some((f) => f.relativePath.includes(".git"))).toBe(false);
  });

  test("builds dirs with Markdown", async () => {
    const dir = setupWorkspace();
    const dirs = rebuildDirsFromIndex(await index(dir), dir);
    expect(dirs.has(dir)).toBe(true);
    expect(dirs.has(join(dir, "docs"))).toBe(true);
    expect(dirs.has(join(dir, ".git"))).toBe(false);
  });

  test("a pre-cancelled walk returns nothing", async () => {
    expect(await indexWorkspace(setupWorkspace(), { cancelled: true })).toEqual([]);
  });

  test("gitignore applies inside a git repo", async () => {
    const dir = setupWorkspace();
    writeFileSync(join(dir, ".gitignore"), "docs/\n");
    expect((await index(dir)).map((f) => f.name).sort()).toEqual(["notes.md", "readme.md"]);
  });

  test("fuzzy search ranking, spaces, indices, empty query, limit", async () => {
    const files = await index(setupWorkspace());
    expect(fuzzySearch("readme", files, 50)[0].filename).toBe("readme.md");
    expect(fuzzySearch("guide", files, 50)[0].match_indices.length).toBeGreaterThan(0);
    expect(fuzzySearch("", files, 50)).toEqual([]);
    expect(fuzzySearch("md", files, 1).length).toBeLessThanOrEqual(1);

    const dir = tmp();
    writeFileSync(join(dir, "No prior experience.md"), "# Note");
    expect(fuzzySearch("No prior experience", await index(dir), 50)[0].filename).toBe(
      "No prior experience.md",
    );
  });

  test("find_file_by_name: case-insensitive, shortest path, missing and hidden", async () => {
    const dir = tmp();
    mkdirSync(join(dir, "assets"));
    writeFileSync(join(dir, "assets", "Diagram.PNG"), "x");
    expect(await findFileByName(dir, "diagram.png")).toBe(join(dir, "assets", "Diagram.PNG"));

    const dir2 = tmp();
    mkdirSync(join(dir2, "a", "b"), { recursive: true });
    writeFileSync(join(dir2, "a", "b", "pic.png"), "x");
    writeFileSync(join(dir2, "pic.png"), "x");
    expect(await findFileByName(dir2, "pic.png")).toBe(join(dir2, "pic.png"));

    const dir3 = tmp();
    mkdirSync(join(dir3, ".git"));
    writeFileSync(join(dir3, ".git", "hidden.png"), "x");
    expect(await findFileByName(dir3, "nope.png")).toBeNull();
    expect(await findFileByName(dir3, "hidden.png")).toBeNull();
  });
});

describe("global git excludes", () => {
  test("core.excludesFile from ~/.gitconfig is honoured (tilde-expanded)", async () => {
    const home = tmp();
    const previous = process.env.HOME;
    process.env.HOME = home;
    try {
      writeFileSync(join(home, ".gitconfig"), "[user]\n\tname = x\n[core]\n\texcludesFile = ~/.gitignore_global\n");
      writeFileSync(join(home, ".gitignore_global"), "secret.md\n");
      const dir = tmp();
      mkdirSync(join(dir, ".git"));
      writeFileSync(join(dir, "secret.md"), "# s");
      writeFileSync(join(dir, "public.md"), "# p");
      expect((await indexWorkspace(dir, { cancelled: false })).map((f) => f.name)).toEqual(["public.md"]);
    } finally {
      process.env.HOME = previous;
    }
  });
});
