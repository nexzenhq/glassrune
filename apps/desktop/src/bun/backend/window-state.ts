// Port of Writer's per-window `WorkspaceState` (state.rs). JavaScript is
// single threaded, so Writer's locks become plain fields; the workspace
// epoch still guards work that crosses an `await`.

import { dirname } from "node:path";
import type { PendingOpenPayload } from "../../shared/rpc";
import { readWorkspaceLayer, type Settings } from "./config";
import { WorkspaceIgnore } from "./ignore";

export interface IndexedFile {
  path: string;
  relativePath: string;
  name: string;
  modifiedAt: number;
}

export interface CancelToken {
  cancelled: boolean;
}

/** Anything workspace-owned that must be released on close/switch (the
 *  file watcher). */
export interface Disposable {
  dispose(): void;
}

export class WindowState {
  workspaceRoot: string | null = null;
  workspaceEpoch = 0;
  fileIndex: IndexedFile[] = [];
  fileIndexRevision = 0;
  private recentFilesCache: IndexedFile[] | null = null;
  dirsWithMarkdown = new Set<string>();
  indexReady = false;
  watcher: Disposable | null = null;
  /** path -> time of our own write, so the watcher can drop the echo. */
  recentWrites = new Map<string, number>();
  workspaceIgnore: WorkspaceIgnore | null = null;
  cancelIndex: CancelToken = { cancelled: false };
  startupOpen: PendingOpenPayload | null = null;
  startupOpenTaken = false;
  pendingOpen: PendingOpenPayload[] = [];
  standaloneFile: string | null = null;

  constructor(readonly settings: Settings) {}

  private resetWorkspaceRuntime() {
    this.cancelIndex.cancelled = true;
    this.standaloneFile = null;
    this.fileIndex = [];
    this.fileIndexRevision++;
    this.recentFilesCache = null;
    this.dirsWithMarkdown = new Set();
    this.indexReady = false;
    this.recentWrites = new Map();
    this.workspaceIgnore = null;
    this.settings.clearWorkspace();
    this.watcher?.dispose();
    this.watcher = null;
  }

  /** Single reset funnel for open and close. Returns the new epoch and the
   *  cancel token for the background index walk. */
  transitionToWorkspace(root: string): { epoch: number; cancel: CancelToken } {
    const layer = readWorkspaceLayer(root);
    this.resetWorkspaceRuntime();
    this.workspaceEpoch++;
    this.workspaceRoot = root;
    this.cancelIndex = { cancelled: false };
    this.workspaceIgnore = WorkspaceIgnore.bootstrap();
    this.settings.installWorkspaceLayer(layer);
    return { epoch: this.workspaceEpoch, cancel: this.cancelIndex };
  }

  workspaceSnapshot(): { root: string; epoch: number } | null {
    return this.workspaceRoot === null
      ? null
      : { root: this.workspaceRoot, epoch: this.workspaceEpoch };
  }

  isCurrent(root: string, epoch: number): boolean {
    return this.workspaceRoot === root && this.workspaceEpoch === epoch;
  }

  /** Clear the workspace only if `expectedRoot` is still the one hosted. */
  clearWorkspaceIfCurrent(expectedRoot: string): boolean {
    if (this.workspaceRoot !== expectedRoot) return false;
    this.workspaceEpoch++;
    this.workspaceRoot = null;
    this.resetWorkspaceRuntime();
    return true;
  }

  /** Bump the epoch for a standalone single-file window. */
  beginStandaloneFile(file: string): number {
    this.workspaceEpoch++;
    this.standaloneFile = file;
    this.watcher?.dispose();
    this.watcher = null;
    return this.workspaceEpoch;
  }

  setStartupOpen(payload: PendingOpenPayload) {
    this.startupOpen = payload;
  }

  /** Seed the startup slot only while `get_startup_state` hasn't read it
   *  and nothing else claimed it (Writer's `try_set_startup_open`). */
  trySetStartupOpen(payload: PendingOpenPayload): boolean {
    if (this.startupOpenTaken || this.startupOpen !== null) return false;
    this.startupOpen = payload;
    return true;
  }

  takeStartupOpen(): PendingOpenPayload | null {
    const payload = this.startupOpen;
    this.startupOpen = null;
    this.startupOpenTaken = true;
    return payload;
  }

  pushPendingOpen(payload: PendingOpenPayload) {
    const last = this.pendingOpen[this.pendingOpen.length - 1];
    if (last && last.workspace === payload.workspace && last.file === payload.file) return;
    this.pendingOpen.push(payload);
  }

  popPendingOpen(): PendingOpenPayload | null {
    return this.pendingOpen.shift() ?? null;
  }

  installIndex(files: IndexedFile[]) {
    this.fileIndex = files;
    this.recentFilesCache = null;
    this.dirsWithMarkdown = rebuildDirsFromIndex(files, this.workspaceRoot ?? "");
    this.fileIndexRevision++;
    this.indexReady = true;
  }

  invalidateRecentFilesCache() {
    this.recentFilesCache = null;
  }

  recentFilesSlice(offset: number, limit: number): IndexedFile[] {
    if (!this.recentFilesCache) {
      this.recentFilesCache = [...this.fileIndex].sort(
        (a, b) =>
          b.modifiedAt - a.modifiedAt ||
          (a.relativePath < b.relativePath ? -1 : a.relativePath > b.relativePath ? 1 : 0),
      );
    }
    return this.recentFilesCache.slice(offset, offset + limit);
  }

  updateIndexModifiedAt(path: string, modifiedAt: number) {
    const file = this.fileIndex.find((f) => f.path === path);
    if (file && file.modifiedAt !== modifiedAt) {
      file.modifiedAt = modifiedAt;
      this.fileIndexRevision++;
      this.invalidateRecentFilesCache();
    }
  }

  /** Window teardown: stop the watcher and any index walk. */
  dispose() {
    this.cancelIndex.cancelled = true;
    this.workspaceEpoch++;
    this.watcher?.dispose();
    this.watcher = null;
  }

  hasPendingWorkspace(path: string): boolean {
    const matches = (p: PendingOpenPayload) => p.workspace === path;
    return (this.startupOpen !== null && matches(this.startupOpen)) || this.pendingOpen.some(matches);
  }

  hasPendingFile(path: string): boolean {
    const matches = (p: PendingOpenPayload) => p.workspace === null && p.file === path;
    return (this.startupOpen !== null && matches(this.startupOpen)) || this.pendingOpen.some(matches);
  }
}

/** Register every ancestor directory of `filePath` up to `root`. */
export function registerAncestors(dirs: Set<string>, filePath: string, root: string) {
  let dir = dirname(filePath);
  for (;;) {
    if (dirs.has(dir)) break;
    dirs.add(dir);
    if (dir === root) break;
    const parent = dirname(dir);
    if (parent === dir) break;
    dir = parent;
  }
}

export function rebuildDirsFromIndex(files: IndexedFile[], root: string): Set<string> {
  const dirs = new Set<string>();
  for (const file of files) registerAncestors(dirs, file.path, root);
  return dirs;
}
