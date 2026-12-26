// Port of Writer's `commands/workspace.rs` and `commands/startup.rs`:
// workspace open / restore / close, the background bootstrap (gitignore
// matcher + index walk), terminal and file-manager launches, and the
// bundled startup state.

import { spawn } from "node:child_process";
import { realpathSync, statSync } from "node:fs";
import { basename, relative, sep } from "node:path";
import type {
  FileChangeEvent,
  IndexCompleteEvent,
  RestoreWorkspaceResponse,
  StartupState,
} from "../../shared/rpc";
import type { WorkspaceInfo } from "../../mainview/types/fs";
import { mapToObject } from "./config";
import { AppError } from "./errors";
import { readDirectory, readFile } from "./fs-ops";
import { WorkspaceIgnore } from "./ignore";
import { indexWorkspace } from "./indexer";
import { activeSessionPath, type AppDataStore } from "./store";
import type { Disposable, WindowState } from "./window-state";

export const RESTORE_WORKSPACE_KEY = "window.restore-workspace";
const DEFAULT_TERMINAL_SETTING_KEY = "workspace.default-terminal";

export interface WorkspaceEvents {
  directoryChanged(event: FileChangeEvent): void;
  indexComplete(event: IndexCompleteEvent): void;
}

export interface WorkspaceHooks {
  /** Called when a workspace becomes current (starts the watcher). */
  onWorkspaceOpened?(state: WindowState, root: string, epoch: number): void;
  /** Start the single-file watcher for a standalone window. */
  startFileWatcher?(state: WindowState, file: string, epoch: number): Disposable;
}

function isFile(path: string): boolean {
  try {
    return statSync(path).isFile();
  } catch {
    return false;
  }
}

function isDir(path: string): boolean {
  try {
    return statSync(path).isDirectory();
  } catch {
    return false;
  }
}

/** Validate a directory and return its canonical form (macOS aliases
 *  `/var` -> `/private/var`; watcher events always use the canonical one). */
export function canonicalizeWorkspaceRoot(path: string): string {
  if (!isDir(path)) throw AppError.notFound(path);
  try {
    return realpathSync(path);
  } catch (error) {
    throw AppError.io(error instanceof Error ? error.message : String(error));
  }
}

export class WorkspaceService {
  constructor(
    private readonly store: AppDataStore,
    private readonly events: WorkspaceEvents,
    private readonly hooks: WorkspaceHooks = {},
  ) {}

  /** Cheap synchronous part of an open; the expensive work runs after. */
  prepare(state: WindowState, path: string): WorkspaceInfo {
    const root = canonicalizeWorkspaceRoot(path);
    const { epoch, cancel } = state.transitionToWorkspace(root);
    try {
      this.store.saveRecentWorkspace(root);
    } catch {
      // Writer ignores recents write failures here.
    }
    setTimeout(() => void this.bootstrap(state, root, epoch, cancel), 0);
    return { root, name: basename(root) || root, file_count: 0, epoch };
  }

  private async bootstrap(
    state: WindowState,
    root: string,
    epoch: number,
    cancel: { cancelled: boolean },
  ) {
    if (!state.isCurrent(root, epoch)) return;
    this.hooks.onWorkspaceOpened?.(state, root, epoch);

    const ignore = WorkspaceIgnore.load(root);
    if (!state.isCurrent(root, epoch)) return;
    state.workspaceIgnore = ignore;
    const workspace = { root, epoch };
    this.events.directoryChanged({ path: root, kind: "modified", workspace });

    const files = await indexWorkspace(root, cancel);
    if (cancel.cancelled || !state.isCurrent(root, epoch)) return;
    state.installIndex(files);
    this.events.indexComplete({ workspace, fileCount: files.length });
  }

  async restoreBundle(state: WindowState, path: string): Promise<RestoreWorkspaceResponse> {
    const workspace = this.prepare(state, path);
    const entries = readDirectory(workspace.root, state);
    const recent_workspaces = this.store.recentWorkspacesOrEmpty();
    const session = this.store.loadSession(workspace.root);
    const activePath = activeSessionPath(session);
    let active_file = null;
    if (activePath) {
      try {
        active_file = readFile(activePath);
      } catch {
        active_file = null;
      }
    }
    return { workspace, entries, recent_workspaces, session, active_file, open_file: null };
  }

  /** Writer's `watch_standalone_file_impl`: point this window's watcher at a
   *  single file. Bumps the epoch so any previous watcher goes stale. */
  watchStandaloneFile(state: WindowState, path: string) {
    if (!isFile(path)) throw AppError.notFound(path);
    let file: string;
    try {
      file = realpathSync(path);
    } catch (error) {
      throw AppError.io(error instanceof Error ? error.message : String(error));
    }
    const epoch = state.beginStandaloneFile(file);
    let watcher: Disposable | undefined;
    try {
      watcher = this.hooks.startFileWatcher?.(state, file, epoch);
    } catch (error) {
      throw AppError.io(error instanceof Error ? error.message : String(error));
    }
    if (!watcher) return;
    if (state.workspaceEpoch === epoch) state.watcher = watcher;
    else watcher.dispose();
  }

  close(state: WindowState, root: string) {
    if (!state.clearWorkspaceIfCurrent(root)) {
      throw AppError.invalidPath("Workspace changed before it could be closed");
    }
  }

  async startupState(state: WindowState): Promise<StartupState> {
    const merged = state.settings.merged();
    const settings = mapToObject(merged);
    const restoreEnabled = merged.get(RESTORE_WORKSPACE_KEY) !== false;
    const recent_workspaces = this.store.recentWorkspacesOrEmpty();
    const startupOpen = state.takeStartupOpen();

    // Standalone file open (CLI / Finder / drop of a Markdown file): no
    // workspace is prepared at all. Prefetch the file so the compact editor
    // mounts loaded, and start the single-file watcher.
    if (startupOpen && startupOpen.workspace === null && startupOpen.file !== null) {
      const file = startupOpen.file;
      let standalone_file = null;
      try {
        standalone_file = readFile(file);
      } catch (error) {
        // File vanished between the open event and startup: welcome screen.
        console.error(`failed to read standalone startup file ${file}:`, error);
      }
      if (standalone_file) {
        try {
          this.watchStandaloneFile(state, file);
        } catch (error) {
          console.error("failed to start standalone file watcher:", error);
        }
      }
      return { settings, recent_workspaces, restore_bundle: null, standalone_file };
    }

    const restoreTarget = startupOpen
      ? startupOpen.workspace
      : restoreEnabled && recent_workspaces[0] && isDir(recent_workspaces[0])
        ? recent_workspaces[0]
        : null;

    let restore_bundle: RestoreWorkspaceResponse | null = null;
    if (restoreTarget) {
      try {
        restore_bundle = await this.restoreBundle(state, restoreTarget);
      } catch (error) {
        console.error(`failed to prefetch restore bundle for ${restoreTarget}:`, error);
      }
    }
    if (startupOpen?.workspace && restore_bundle) {
      restore_bundle.session = null;
      restore_bundle.active_file = null;
      restore_bundle.open_file = startupOpen.file;
    }
    return { settings, recent_workspaces, restore_bundle, standalone_file: null };
  }

  /** Re-validate that the window still hosts `root` at `epoch` and that the
   *  folder on disk is still the one captured. */
  private liveRoot(state: WindowState, root: string, epoch: number, what: string): string {
    if (!state.isCurrent(root, epoch)) {
      throw AppError.invalidPath(`Workspace changed before ${what}`);
    }
    if (canonicalizeWorkspaceRoot(root) !== root) {
      throw AppError.invalidPath(`Workspace folder changed before ${what}`);
    }
    return root;
  }

  async openInFileManager(state: WindowState, openPath: (path: string) => void) {
    const snapshot = state.workspaceSnapshot();
    if (!snapshot) throw AppError.noWorkspace();
    openPath(this.liveRoot(state, snapshot.root, snapshot.epoch, "it could be opened"));
  }

  async openInTerminal(state: WindowState, path: string | null) {
    const snapshot = state.workspaceSnapshot();
    if (!snapshot) throw AppError.noWorkspace();
    const preferred = state.settings.getGlobalOrDefault(DEFAULT_TERMINAL_SETTING_KEY);
    if (typeof preferred !== "string") {
      throw AppError.io(`Setting ${DEFAULT_TERMINAL_SETTING_KEY} must be a string`);
    }
    const target = validateTerminalTarget(snapshot.root, path);
    this.liveRoot(state, snapshot.root, snapshot.epoch, "the terminal could be opened");
    if (validateTerminalTarget(snapshot.root, path) !== target) {
      throw AppError.invalidPath("Selected folder changed before the terminal could be opened");
    }
    await launchTerminal(target, preferred);
  }
}

function isWithin(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !rel.startsWith(sep));
}

export function validateTerminalTarget(capturedRoot: string, requested: string | null): string {
  const canonicalRoot = canonicalizeWorkspaceRoot(capturedRoot);
  if (canonicalRoot !== capturedRoot) throw AppError.invalidPath(capturedRoot);
  const requestedPath = requested ?? capturedRoot;
  const target = canonicalizeWorkspaceRoot(requestedPath);
  if (!isWithin(canonicalRoot, target)) throw AppError.invalidPath(requestedPath);
  return target;
}

/** macOS launch spec from Writer's `terminal_launch_specs`. */
export function terminalLaunchSpec(targetDir: string, preferred: string) {
  return { program: "open", args: ["-a", preferred || "Terminal", targetDir] };
}

function launchTerminal(targetDir: string, preferred: string): Promise<void> {
  const spec = terminalLaunchSpec(targetDir, preferred);
  return new Promise((resolve, reject) => {
    const child = spawn(spec.program, spec.args, { cwd: targetDir, stdio: ["ignore", "pipe", "pipe"] });
    let stderr = "";
    child.stderr.on("data", (chunk) => (stderr += String(chunk)));
    const fail = (reason: string) =>
      reject(
        AppError.io(
          preferred
            ? `Could not launch configured terminal ${JSON.stringify(preferred)}: ${reason}. Clear or reset Default Terminal in Preferences.`
            : reason,
        ),
      );
    child.on("error", (error) => fail(error.message));
    child.on("close", (code) => {
      if (code === 0) resolve();
      else fail(stderr.trim() || `${spec.program} exited with exit status: ${code}`);
    });
  });
}
