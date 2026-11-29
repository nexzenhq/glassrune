// Port of Writer's `watcher.rs`: the per-window external file watcher.
//
// Writer used the `notify` crate (FSEvents). Glassrune uses Bun's recursive
// `fs.watch`, which on macOS is FSEvents too but reports every change as a
// `rename` with a relative path, so the event kind is classified from the
// current state of the disk and the index (Writer already trusted
// `path.exists()` over the event kind for membership changes).

import { statSync, watch, type FSWatcher } from "node:fs";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import type { FileChangeEvent, WorkspaceIdentity } from "../../shared/rpc";
import { readWorkspaceLayer, WORKSPACE_CONFIG_DIR } from "./config";
import { modifiedTime } from "./fs-ops";
import { isGitignorePath, WorkspaceIgnore } from "./ignore";
import { indexWorkspace } from "./indexer";
import type { Disposable, IndexedFile, WindowState } from "./window-state";

export const SELF_WRITE_TTL_MS = 2000;
export const DEBOUNCE_MS = 300;

export interface WatcherEvents {
  fileChanged(event: FileChangeEvent): void;
  directoryChanged(event: FileChangeEvent): void;
  settingsChanged(identity: WorkspaceIdentity): void;
}

const log = process.env.GLASSRUNE_WATCHER_LOG
  ? (...args: unknown[]) => console.error("[watcher]", ...args)
  : () => {};

/** Only the path *inside* the root is inspected, so a workspace that itself
 *  lives under a dot-directory (`~/.notes`) keeps working. Paths outside the
 *  root are kept. */
export function shouldIgnore(path: string, workspaceRoot: string): boolean {
  const rel = relative(workspaceRoot, path);
  if (rel === "" || rel === ".." || rel.startsWith(`..${sep}`)) return false;
  for (const name of rel.split(sep)) {
    if (name === ".git" || name === "node_modules" || name === ".DS_Store") return true;
    if (name === WORKSPACE_CONFIG_DIR || name === ".gitignore") continue;
    if (name.startsWith(".") && name.length > 1) return true;
  }
  return false;
}

/** `<ws>/.glassrune/config` changes reload the workspace settings layer. */
export function isConfigFile(path: string): boolean {
  return basename(path) === "config" && basename(dirname(path)) === WORKSPACE_CONFIG_DIR;
}

/** Writer's own saves fan out into several FS events; every one within the
 *  TTL is suppressed (the entry is not consumed on match). */
export function isSelfWrite(state: WindowState, path: string, now = Date.now()): boolean {
  const writtenAt = state.recentWrites.get(path);
  return writtenAt !== undefined && now - writtenAt < SELF_WRITE_TTL_MS;
}

export function recordWrite(state: WindowState, path: string, now = Date.now()) {
  state.recentWrites.set(path, now);
  for (const [p, t] of state.recentWrites) {
    if (now - t >= SELF_WRITE_TTL_MS) state.recentWrites.delete(p);
  }
}

function statOrNull(path: string) {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

function replaceIndex(state: WindowState, files: IndexedFile[]) {
  state.installIndex(files);
}

/** Merge `found` into the index, skipping paths it already holds. */
export function mergeIntoIndex(state: WindowState, root: string, found: IndexedFile[]): boolean {
  const known = new Set(state.fileIndex.map((f) => f.path));
  const additions = found
    .filter((f) => !known.has(f.path))
    .map((f) => ({ ...f, relativePath: relative(root, f.path) }));
  if (additions.length === 0) return false;
  replaceIndex(state, [...state.fileIndex, ...additions]);
  return true;
}

/** Drop `path` and everything under it from the index. */
export function removeFromIndex(state: WindowState, path: string): boolean {
  const prefix = path.endsWith(sep) ? path : path + sep;
  const kept = state.fileIndex.filter((f) => f.path !== path && !f.path.startsWith(prefix));
  if (kept.length === state.fileIndex.length) return false;
  replaceIndex(state, kept);
  return true;
}

/** Process one debounced batch of absolute paths for `root` at `epoch`. */
export async function applyBatch(
  state: WindowState,
  root: string,
  epoch: number,
  paths: Iterable<string>,
  events: WatcherEvents,
  now = Date.now(),
) {
  if (!state.isCurrent(root, epoch)) return;
  const workspace = { root, epoch };
  let rebuildIgnore = false;

  for (const path of paths) {
    if (!state.isCurrent(root, epoch)) return;
    if (shouldIgnore(path, root)) {
      log("filter[should_ignore]", path);
      continue;
    }
    if (isGitignorePath(path)) {
      rebuildIgnore = true;
      continue;
    }

    const st = statOrNull(path);
    const exists = st !== null;
    // A deleted path can't be stat-ed; treat it as a folder when the index
    // knew it as one (Writer read that from the Remove(Folder) event kind).
    const isDir = st ? st.isDirectory() : state.dirsWithMarkdown.has(path);

    if (state.workspaceIgnore?.isIgnored(path, isDir)) {
      log("filter[workspace_ignore]", path);
      continue;
    }
    if (isSelfWrite(state, path, now)) {
      log("self-write suppressed", path);
      continue;
    }

    const isMd = !isDir && extname(path) === ".md";
    const indexed = state.fileIndex.find((f) => f.path === path);
    const kind: FileChangeEvent["kind"] = !exists
      ? "deleted"
      : indexed || (isDir && state.dirsWithMarkdown.has(path))
        ? "modified"
        : "created";

    // Index maintenance from ground truth.
    if (isMd && exists) {
      const modifiedAt = modifiedTime(path);
      if (indexed) {
        state.updateIndexModifiedAt(path, modifiedAt);
      } else {
        mergeIntoIndex(state, root, [
          { path, relativePath: "", name: basename(path), modifiedAt },
        ]);
      }
    } else if (isDir && exists) {
      const found = await indexWorkspace(path, { cancelled: false });
      if (!state.isCurrent(root, epoch)) return;
      mergeIntoIndex(state, root, found);
    } else if (!exists) {
      removeFromIndex(state, path);
    }

    const payload: FileChangeEvent = { path, kind, workspace };
    if (isDir) {
      log("emit fs:directory-changed", kind, path);
      events.directoryChanged(payload);
      continue;
    }
    if (isConfigFile(path)) {
      state.settings.installWorkspaceLayer(readWorkspaceLayer(root));
      log("emit settings:changed", path);
      events.settingsChanged(workspace);
      continue;
    }
    log("emit fs:file-changed", kind, path);
    events.fileChanged(payload);

    // Always refresh the parent listing: besides membership changes, an
    // external edit can change a cached sidebar title or modified-time order.
    events.directoryChanged({ path: dirname(path), kind: "modified", workspace });
  }

  if (rebuildIgnore) {
    setTimeout(() => {
      const matcher = WorkspaceIgnore.load(root);
      if (!state.isCurrent(root, epoch)) return;
      state.workspaceIgnore = matcher;
      events.directoryChanged({ path: root, kind: "modified", workspace });
    }, 0);
  }
}

/** Writer's `start_file_watcher`: a standalone (compact mode) window watches
 *  its file's *parent directory* non-recursively, because atomic temp+rename
 *  saves replace the inode and a watch on the file itself would die with it.
 *  Only events for the watched file are forwarded; no index, no ignore
 *  matching, no directory fan-out. */
export function startFileWatcher(
  state: WindowState,
  file: string,
  epoch: number,
  events: Pick<WatcherEvents, "fileChanged">,
): Disposable {
  const name = basename(file);
  let timer: ReturnType<typeof setTimeout> | null = null;
  let fsWatcher: FSWatcher | null = null;

  const flush = () => {
    timer = null;
    if (state.workspaceEpoch !== epoch || state.standaloneFile !== file) return;
    if (isSelfWrite(state, file)) {
      log("self-write suppressed (standalone)", file);
      return;
    }
    const exists = statOrNull(file) !== null;
    const kind: FileChangeEvent["kind"] = exists ? "modified" : "deleted";
    log("emit fs:file-changed (standalone)", kind, file);
    events.fileChanged({ path: file, kind, workspace: null });
  };

  try {
    fsWatcher = watch(dirname(file), (_type, filename) => {
      if (filename?.toString() !== name) return;
      timer ??= setTimeout(flush, DEBOUNCE_MS);
    });
    fsWatcher.on("error", (error) => console.error("Failed to watch file:", error));
  } catch (error) {
    throw new Error(error instanceof Error ? error.message : String(error));
  }

  return {
    dispose() {
      if (timer) clearTimeout(timer);
      fsWatcher?.close();
      fsWatcher = null;
    },
  };
}

/** Recursive watcher on `root`, debounced to one batch per DEBOUNCE_MS. */
export function startWorkspaceWatcher(
  state: WindowState,
  root: string,
  epoch: number,
  events: WatcherEvents,
): Disposable {
  const pending = new Set<string>();
  let timer: ReturnType<typeof setTimeout> | null = null;
  let running = Promise.resolve();
  let fsWatcher: FSWatcher | null = null;

  const flush = () => {
    timer = null;
    const batch = [...pending];
    pending.clear();
    running = running.then(() => applyBatch(state, root, epoch, batch, events)).catch((error) => {
      console.error("watcher batch failed:", error);
    });
  };

  try {
    fsWatcher = watch(root, { recursive: true }, (_type, filename) => {
      if (!filename) return;
      pending.add(join(root, filename.toString()));
      timer ??= setTimeout(flush, DEBOUNCE_MS);
    });
    fsWatcher.on("error", (error) => console.error("Failed to watch workspace:", error));
  } catch (error) {
    console.error("Failed to start file watcher:", error);
  }

  return {
    dispose() {
      if (timer) clearTimeout(timer);
      pending.clear();
      fsWatcher?.close();
      fsWatcher = null;
    },
  };
}
