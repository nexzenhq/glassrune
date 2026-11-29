// App-data JSON stores, ported from Writer: recent files (`recents.rs`),
// recent workspaces and sessions (`workspace.rs`), and the plugin-store
// `preferences.json` the frontend used through `@tauri-apps/plugin-store`.

import { existsSync, mkdirSync, readFileSync, realpathSync, renameSync, statSync, writeFileSync } from "node:fs";
import { extname, join } from "node:path";
import type { RecentFile, SessionData, SessionTabData } from "../../shared/rpc";
import { AppError } from "./errors";
import { markdownFileEntry } from "./fs-ops";

const MAX_RECENT_FILES = 30;
const MAX_RECENT_WORKSPACES = 10;

function ensureDir(dir: string) {
  mkdirSync(dir, { recursive: true });
}

function readJson(path: string): unknown {
  if (!existsSync(path)) return undefined;
  return JSON.parse(readFileSync(path, "utf8"));
}

/** serde_json::to_string_pretty uses two-space indents. */
function pretty(value: unknown): string {
  return JSON.stringify(value, null, 2);
}

function writeAtomic(path: string, data: string) {
  const tmp = `${path}.tmp`;
  writeFileSync(tmp, data);
  renameSync(tmp, path);
}

// -- Recent files --

export interface RecentEntry {
  path: string;
  opened_at: number;
}

export function pushRecent(recents: RecentEntry[], path: string, openedAt: number): RecentEntry[] {
  return [{ path, opened_at: openedAt }, ...recents.filter((e) => e.path !== path)].slice(
    0,
    MAX_RECENT_FILES,
  );
}

export class AppDataStore {
  constructor(readonly dir: string) {}

  private path(name: string): string {
    ensureDir(this.dir);
    return join(this.dir, name);
  }

  loadRecentFiles(): RecentEntry[] {
    let data: unknown;
    try {
      data = readJson(this.path("recent_files.json"));
    } catch (error) {
      console.error(`[recents] failed to read recent files list: ${error}`);
      return [];
    }
    if (data === undefined) return [];
    if (Array.isArray(data) && data.every((e) => typeof e === "string")) {
      // Legacy format: plain array of paths.
      return data.map((path) => ({ path, opened_at: 0 }));
    }
    if (Array.isArray(data) && data.every((e) => e && typeof e.path === "string")) {
      return data.map((e) => ({ path: e.path, opened_at: Number(e.opened_at) || 0 }));
    }
    console.error("[recents] recent files list is corrupt; starting over");
    return [];
  }

  private saveRecentFiles(recents: RecentEntry[]) {
    writeAtomic(this.path("recent_files.json"), pretty(recents));
  }

  /** Non-Markdown and missing paths are ignored, as in Writer. */
  recordRecentFile(path: string, now = Math.floor(Date.now() / 1000)) {
    let isMd = false;
    try {
      isMd = statSync(path).isFile() && extname(path).toLowerCase() === ".md";
    } catch {
      isMd = false;
    }
    if (!isMd) return;
    let canonical = path;
    try {
      canonical = realpathSync(path);
    } catch {
      // keep as given
    }
    this.saveRecentFiles(pushRecent(this.loadRecentFiles(), canonical, now));
  }

  removeRecentFile(path: string) {
    const recents = this.loadRecentFiles();
    const next = recents.filter((e) => e.path !== path);
    if (next.length !== recents.length) this.saveRecentFiles(next);
  }

  /** Entries that can't be stat-ed now are skipped but kept on disk (they
   *  may be transiently unavailable, e.g. iCloud eviction). */
  getRecentFilesGlobal(limit: number | null): RecentFile[] {
    const max = Math.max(1, limit ?? MAX_RECENT_FILES);
    const out: RecentFile[] = [];
    for (const entry of this.loadRecentFiles()) {
      const file = markdownFileEntry(entry.path);
      if (!file) continue;
      out.push({ path: file.path, name: file.name, title: file.title, opened_at: entry.opened_at });
      if (out.length >= max) break;
    }
    return out;
  }

  // -- Recent workspaces --

  loadRecentWorkspaces(): string[] {
    try {
      const data = readJson(this.path("recent_workspaces.json"));
      if (data === undefined) return [];
      if (!Array.isArray(data)) throw new Error("expected an array");
      return data.filter((p): p is string => typeof p === "string");
    } catch (error) {
      throw AppError.io(error instanceof Error ? error.message : String(error));
    }
  }

  recentWorkspacesOrEmpty(): string[] {
    try {
      return this.loadRecentWorkspaces();
    } catch {
      return [];
    }
  }

  private saveRecentWorkspaces(list: string[]) {
    writeFileSync(this.path("recent_workspaces.json"), pretty(list));
  }

  saveRecentWorkspace(path: string) {
    const list = [path, ...this.recentWorkspacesOrEmpty().filter((p) => p !== path)];
    this.saveRecentWorkspaces(list.slice(0, MAX_RECENT_WORKSPACES));
  }

  removeRecentWorkspace(path: string) {
    this.saveRecentWorkspaces(this.recentWorkspacesOrEmpty().filter((p) => p !== path));
  }

  // -- Sessions (keyed by workspace root, trailing slashes trimmed) --

  private loadAllSessions(): Record<string, SessionData> {
    try {
      const data = readJson(this.path("sessions.json"));
      return data && typeof data === "object" && !Array.isArray(data)
        ? (data as Record<string, SessionData>)
        : {};
    } catch {
      return {};
    }
  }

  saveSession(workspaceRoot: string, tabs: SessionTabData[], activeIndex: number | null) {
    const key = workspaceRoot.replace(/\/+$/, "");
    const sessions = this.loadAllSessions();
    if (tabs.length === 0 && activeIndex === null) {
      delete sessions[key];
    } else {
      sessions[key] = {
        tabs: tabs.map((tab) => ({ ...tab, back: tab.back ?? [], forward: tab.forward ?? [] })),
        active_index: activeIndex,
      };
    }
    writeFileSync(this.path("sessions.json"), pretty(sessions));
  }

  loadSession(workspaceRoot: string): SessionData | null {
    const session = this.loadAllSessions()[workspaceRoot.replace(/\/+$/, "")];
    if (!session) return null;
    // serde defaults: missing tabs -> [], missing active_index -> null.
    return {
      tabs: (session.tabs ?? []).map((tab) => ({
        ...tab,
        back: tab.back ?? [],
        forward: tab.forward ?? [],
      })),
      active_index: session.active_index ?? null,
    };
  }

  // -- plugin-store replacement (`preferences.json`, autoSave) --

  private storeFile(file: string): string {
    if (file.includes("/") || file.includes("\\") || file.startsWith(".")) {
      throw AppError.invalidPath(file);
    }
    return this.path(file);
  }

  storeGet(file: string, key: string): unknown {
    try {
      const data = readJson(this.storeFile(file));
      return data && typeof data === "object" ? ((data as Record<string, unknown>)[key] ?? null) : null;
    } catch (error) {
      if (error instanceof AppError) throw error;
      return null;
    }
  }

  storeSet(file: string, key: string, value: unknown) {
    const path = this.storeFile(file);
    let data: Record<string, unknown> = {};
    try {
      const existing = readJson(path);
      if (existing && typeof existing === "object" && !Array.isArray(existing)) {
        data = existing as Record<string, unknown>;
      }
    } catch {
      data = {};
    }
    data[key] = value;
    writeAtomic(path, pretty(data));
  }
}

/** The active tab's file path when it is a `file` location. */
export function activeSessionPath(session: SessionData | null): string | null {
  if (!session) return null;
  const idx = session.active_index;
  if (idx === null || idx === undefined) return null;
  const tab = session.tabs?.[idx];
  if (!tab || tab.location.kind !== "file") return null;
  return typeof tab.location.path === "string" ? tab.location.path : null;
}
