// Phase 5: ports of Writer's open_target.rs, shell_install.rs, fonts.rs and
// state.rs window-lookup tests, plus the open-url routing and the
// standalone file watcher.
import {
  lstatSync,
  mkdirSync,
  mkdtempSync,
  readlinkSync,
  realpathSync,
  renameSync,
  symlinkSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import type { FileChangeEvent } from "../../src/shared/rpc";
import {
  classifyTarget,
  InstallError,
  trySymlinkDirect,
  uninstallCli,
} from "../../src/bun/backend/cli-install";
import { Settings } from "../../src/bun/backend/config";
import { listSystemFonts, normalizeFamilyNames } from "../../src/bun/backend/fonts";
import {
  fileUrlToPath,
  isOpenTargetError,
  resolvePath,
  validateAndResolve,
} from "../../src/bun/backend/open-target";
import { AppDataStore } from "../../src/bun/backend/store";
import { recordWrite, startFileWatcher } from "../../src/bun/backend/watcher";
import { routeOpen, WindowRegistry } from "../../src/bun/backend/window-registry";
import { WindowState } from "../../src/bun/backend/window-state";
import { WorkspaceService } from "../../src/bun/backend/workspace";

const tmp = () => realpathSync(mkdtempSync(join(tmpdir(), "glassrune-p5-")));

describe("open target", () => {
  test("directory resolves to a workspace-only payload", () => {
    const dir = tmp();
    expect(validateAndResolve(dir)).toEqual({ workspace: dir, file: null });
  });

  test("markdown file resolves to a standalone file payload", () => {
    const dir = tmp();
    const file = join(dir, "note.md");
    writeFileSync(file, "hello");
    expect(validateAndResolve(file)).toEqual({ workspace: null, file });
  });

  test("md and markdown match case-insensitively", () => {
    const dir = tmp();
    for (const name of ["a.md", "b.MD", "c.markdown", "d.MARKDOWN"]) {
      writeFileSync(join(dir, name), "");
      expect(resolvePath(join(dir, name))?.file).toBe(join(dir, name));
    }
  });

  test("non-markdown file is unsupported; missing path is not found", () => {
    const dir = tmp();
    writeFileSync(join(dir, "image.png"), "");
    const unsupported = validateAndResolve(join(dir, "image.png"));
    expect(isOpenTargetError(unsupported) && unsupported.kind).toBe("unsupported");
    const missing = validateAndResolve(join(dir, "nope.md"));
    expect(isOpenTargetError(missing) && missing.kind).toBe("notFound");
  });

  test("lenient resolver returns null for unsupported and missing", () => {
    const dir = tmp();
    writeFileSync(join(dir, "image.png"), "");
    expect(resolvePath(join(dir, "image.png"))).toBeNull();
    expect(resolvePath(join(dir, "nope"))).toBeNull();
  });

  test("symlinked paths are canonicalized", () => {
    const dir = tmp();
    mkdirSync(join(dir, "real"));
    symlinkSync(join(dir, "real"), join(dir, "link"));
    expect(resolvePath(join(dir, "link"))?.workspace).toBe(join(dir, "real"));
  });

  test("file URLs decode to paths", () => {
    expect(fileUrlToPath("file:///Users/a%20b/notes/")).toBe("/Users/a b/notes");
    expect(fileUrlToPath("file:///x/y.md")).toBe("/x/y.md");
    expect(fileUrlToPath("file:///")).toBe("/");
    expect(fileUrlToPath("https://example.com")).toBeNull();
  });
});

describe("CLI install", () => {
  // Source and target live in separate directories so they don't collide on
  // a case-insensitive filesystem (Writer's note).
  const makeSource = (dir: string, name: string) => {
    mkdirSync(join(dir, "app"), { recursive: true });
    writeFileSync(join(dir, "app", name), "");
    return join(dir, "app", name);
  };
  const targetPath = (dir: string) => join(dir, "usr/local/bin/glassrune");

  test("missing target reports missing", () => {
    expect(classifyTarget(targetPath(tmp()), null)).toBe("missing");
  });

  test("installed when the symlink matches the source", () => {
    const dir = tmp();
    const source = makeSource(dir, "glassrune-cli");
    const target = targetPath(dir);
    mkdirSync(join(target, ".."), { recursive: true });
    symlinkSync(source, target);
    expect(classifyTarget(target, source)).toBe("installed");
  });

  test("stale when the symlink points elsewhere", () => {
    const dir = tmp();
    const source = makeSource(dir, "glassrune-cli");
    const other = makeSource(dir, "old-cli");
    const target = targetPath(dir);
    mkdirSync(join(target, ".."), { recursive: true });
    symlinkSync(other, target);
    expect(classifyTarget(target, source)).toBe("stale");
  });

  test("foreign when the target is a regular file", () => {
    const dir = tmp();
    const source = makeSource(dir, "glassrune-cli");
    const target = targetPath(dir);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, "not ours");
    expect(classifyTarget(target, source)).toBe("foreign");
  });

  test("direct symlink creates the link and replaces a stale one", () => {
    const dir = tmp();
    const source = makeSource(dir, "glassrune-cli");
    const target = targetPath(dir);
    expect(trySymlinkDirect(source, target)).toBe(true);
    expect(lstatSync(target).isSymbolicLink()).toBe(true);
    expect(readlinkSync(target)).toBe(source);
    const next = makeSource(dir, "new-cli");
    expect(trySymlinkDirect(next, target)).toBe(true);
    expect(readlinkSync(target)).toBe(next);
  });

  test("refuses to replace a regular file", () => {
    const dir = tmp();
    const source = makeSource(dir, "glassrune-cli");
    const target = targetPath(dir);
    mkdirSync(join(target, ".."), { recursive: true });
    writeFileSync(target, "not ours");
    expect(() => trySymlinkDirect(source, target)).toThrow(InstallError);
    expect(() => trySymlinkDirect(source, target)).toThrow(/already exists and is not a symlink/);
  });

  test("uninstall removes our link and leaves foreign files alone", async () => {
    const dir = tmp();
    const source = makeSource(dir, "glassrune-cli");
    const target = targetPath(dir);
    trySymlinkDirect(source, target);
    expect((await uninstallCli(source, target)).state).toBe("missing");
    expect((await uninstallCli(source, target)).state).toBe("missing");
    writeFileSync(target, "not ours");
    await expect(uninstallCli(source, target)).rejects.toThrow(InstallError);
  });
});

describe("system fonts", () => {
  test("family names are sorted, deduplicated and hide internal families", () => {
    expect(normalizeFamilyNames(["Menlo", ".SF NS", "Arial", "menlo", "Menlo"])).toEqual([
      "Arial",
      "Menlo",
      "menlo",
    ]);
  });

  test("an empty enumeration is an error", () => {
    expect(() => listSystemFonts(() => [".Hidden"])).toThrow("No installed font families");
  });
});

function registryWith(...entries: { id: number; isMain?: boolean; state?: WindowState }[]) {
  const registry = new WindowRegistry<{ id: number; isMain: boolean; state: WindowState }>();
  for (const e of entries) {
    registry.add({
      id: e.id,
      isMain: e.isMain ?? false,
      state: e.state ?? new WindowState(new Settings(tmp())),
    });
  }
  return registry;
}

describe("window lookups", () => {
  test("find by workspace matches hosted and pending workspaces", () => {
    const hosting = new WindowState(new Settings(tmp()));
    hosting.workspaceRoot = "/tmp/hosted";
    const pending = new WindowState(new Settings(tmp()));
    pending.setStartupOpen({ workspace: "/tmp/pending", file: null });
    const registry = registryWith({ id: 1, state: hosting }, { id: 2, state: pending });
    expect(registry.findByWorkspace("/tmp/hosted")?.id).toBe(1);
    expect(registry.findByWorkspace("/tmp/pending")?.id).toBe(2);
    expect(registry.findByWorkspace("/tmp/other")).toBeUndefined();
  });

  test("find by standalone file matches hosted and pending files", () => {
    const hosting = new WindowState(new Settings(tmp()));
    hosting.standaloneFile = "/tmp/hosted.md";
    const pending = new WindowState(new Settings(tmp()));
    pending.pushPendingOpen({ workspace: null, file: "/tmp/pending.md" });
    const registry = registryWith({ id: 1, state: hosting }, { id: 2, state: pending });
    expect(registry.findByStandaloneFile("/tmp/hosted.md")?.id).toBe(1);
    expect(registry.findByStandaloneFile("/tmp/pending.md")?.id).toBe(2);
    expect(registry.findByStandaloneFile("/tmp/other.md")).toBeUndefined();
  });

  test("a workspace+file payload does not match the standalone lookup", () => {
    const state = new WindowState(new Settings(tmp()));
    state.setStartupOpen({ workspace: "/tmp/workspace", file: "/tmp/workspace/a.md" });
    expect(registryWith({ id: 1, state }).findByStandaloneFile("/tmp/workspace/a.md")).toBeUndefined();
  });
});

describe("open routing (RunEvent::Opened)", () => {
  const visible = () => true;
  const hidden = () => false;

  test("cold start seeds the main window's startup slot", () => {
    const main = new WindowState(new Settings(tmp()));
    const registry = registryWith({ id: 1, isMain: true, state: main });
    const payload = { workspace: "/ws", file: null };
    expect(routeOpen(registry, payload, hidden)).toEqual({ action: "startup" });
    expect(main.startupOpen).toEqual(payload);
  });

  test("after startup: new window when main is visible, else queue on main", () => {
    const main = new WindowState(new Settings(tmp()));
    main.takeStartupOpen();
    const registry = registryWith({ id: 1, isMain: true, state: main });
    const payload = { workspace: "/ws", file: null };
    expect(routeOpen(registry, payload, visible)).toEqual({ action: "newWindow" });
    expect(routeOpen(registry, payload, hidden)).toEqual({ action: "queueMain", windowId: 1 });
  });

  test("an already-open workspace is queued on its window; a file window is raised", () => {
    const ws = new WindowState(new Settings(tmp()));
    ws.workspaceRoot = "/ws";
    const lone = new WindowState(new Settings(tmp()));
    lone.standaloneFile = "/lone.md";
    const registry = registryWith({ id: 1, isMain: true }, { id: 2, state: ws }, { id: 3, state: lone });
    expect(routeOpen(registry, { workspace: "/ws", file: "/ws/a.md" }, visible)).toEqual({
      action: "queue",
      windowId: 2,
    });
    expect(routeOpen(registry, { workspace: null, file: "/lone.md" }, visible)).toEqual({
      action: "reveal",
      windowId: 3,
    });
  });
});

describe("standalone file", () => {
  const waitFor = async (check: () => boolean) => {
    for (let i = 0; i < 40 && !check(); i++) await new Promise((r) => setTimeout(r, 50));
  };

  test("startup state prefetches the file and starts its watcher", async () => {
    const dir = tmp();
    const file = join(dir, "lone.md");
    writeFileSync(file, "# Lone\n");
    const started: string[] = [];
    const service = new WorkspaceService(
      new AppDataStore(tmp()),
      { directoryChanged() {}, indexComplete() {} },
      {
        startFileWatcher: (_state, path) => {
          started.push(path);
          return { dispose() {} };
        },
      },
    );
    const state = new WindowState(new Settings(tmp()));
    state.setStartupOpen({ workspace: null, file });
    const startup = await service.startupState(state);
    expect(startup.restore_bundle).toBeNull();
    expect(startup.standalone_file?.path).toBe(file);
    expect(startup.standalone_file?.content).toBe("# Lone\n");
    expect(started).toEqual([file]);
    expect(state.standaloneFile).toBe(file);
    expect(state.watcher).not.toBeNull();
  });

  test("watch_standalone_file rejects a missing path", () => {
    const service = new WorkspaceService(new AppDataStore(tmp()), {
      directoryChanged() {},
      indexComplete() {},
    });
    const state = new WindowState(new Settings(tmp()));
    expect(() => service.watchStandaloneFile(state, join(tmp(), "nope.md"))).toThrow(
      "Not found:",
    );
  });

  test("external writes and atomic replaces are delivered; own saves and siblings are not", async () => {
    const dir = tmp();
    const file = join(dir, "lone.md");
    writeFileSync(file, "a");
    const state = new WindowState(new Settings(tmp()));
    const epoch = state.beginStandaloneFile(file);
    const events: FileChangeEvent[] = [];
    const watcher = startFileWatcher(state, file, epoch, { fileChanged: (e) => events.push(e) });
    try {
      await new Promise((r) => setTimeout(r, 150));
      writeFileSync(join(dir, "sibling.md"), "x");
      writeFileSync(`${file}.tmp`, "b");
      renameSync(`${file}.tmp`, file);
      await waitFor(() => events.length > 0);
      expect(events).toEqual([{ path: file, kind: "modified", workspace: null }]);

      recordWrite(state, file);
      writeFileSync(file, "c");
      await new Promise((r) => setTimeout(r, 600));
      expect(events).toHaveLength(1);
    } finally {
      watcher.dispose();
    }
  });
});
