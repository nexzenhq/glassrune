import {
	closeCurrentWindow,
	invoke,
	notifyReady,
	open as openDialog,
	quitApp as quitAppNative,
} from "@/lib/native";
import sidebarEntryKinds from "@shared/sidebar-entry-kinds.json";
import type {
	BoardLibrary,
	DriveFolder,
	DriveState,
	ImageSaveResult,
	PendingOpenPayload,
	RecentFile,
	RestoreWorkspaceResponse,
	SessionData,
	SessionTabData,
	StartupState,
	UpdateState,
} from "../../shared/rpc";
import type { ReleaseChannel } from "../../shared/release";
import type {
	DirEntry,
	FileContent,
	IndexStats,
	SearchResult,
	WriteResult,
	WorkspaceInfo,
} from "@/types/fs";

// Wire types are defined once, next to the RPC contract.
export type {
	DriveFolder,
	DriveLink,
	DriveState,
	IndexCompleteEvent,
	PendingOpenPayload,
	RecentFile,
	RestoreWorkspaceResponse,
	SerializedLocationData,
	SessionData,
	SessionTabData,
	StartupState,
	UpdateState,
} from "../../shared/rpc";

// Filesystem commands
export function readDirectory(path: string): Promise<DirEntry[]> {
	return invoke("read_directory", { path });
}

export function readRecentFiles(limit: number, offset: number): Promise<DirEntry[]> {
	return invoke("read_recent_files", { limit, offset });
}

export function readFileEntries(paths: string[]): Promise<DirEntry[]> {
	return invoke("read_file_entries", { paths });
}

export function readFile(path: string): Promise<FileContent> {
	return invoke("read_file", { path });
}

export function writeFile(path: string, content: string): Promise<WriteResult> {
	return invoke("write_file", { path, content });
}

export function createFile(path: string): Promise<FileContent> {
	return invoke("create_file", { path });
}

export function createDirectory(path: string): Promise<DirEntry> {
	return invoke("create_directory", { path });
}

export type SidebarEntryKind = keyof typeof sidebarEntryKinds;

export function createSidebarEntry(
	parentPath: string,
	kind: SidebarEntryKind,
): Promise<DirEntry> {
	return invoke("create_sidebar_entry", { parentPath, kind });
}

export function renameEntry(oldPath: string, newPath: string): Promise<void> {
	return invoke("rename_entry", { oldPath, newPath });
}

export function deleteEntry(path: string): Promise<void> {
	return invoke("delete_entry", { path });
}

export function fileExists(path: string): Promise<boolean> {
	return invoke("file_exists", { path });
}

/** Case-insensitive basename lookup across the workspace (gitignore-aware
 *  walk; shortest path wins on duplicates). Used by wiki image embeds. */
export function findFileByName(root: string, fileName: string): Promise<string | null> {
	return invoke("find_file_by_name", { root, fileName });
}

export function revealInFileManager(path: string): Promise<void> {
	return invoke("reveal_in_file_manager", { path });
}

// Workspace commands
export function openWorkspace(path: string): Promise<WorkspaceInfo> {
	return invoke("open_workspace", { path });
}

export function closeWorkspace(root: string): Promise<void> {
	return invoke("close_workspace", { root });
}

export function openWorkspaceInFileManager(): Promise<void> {
	return invoke("open_workspace_in_file_manager");
}

export function openDirectoryInTerminal(path: string | null): Promise<void> {
	return invoke("open_workspace_in_terminal", { path });
}

/** Open a new in-process window for the given workspace. Each window owns
 *  its own per-window `WorkspaceState` on the Rust side (watcher, file
 *  index, settings layer) so two windows hosting different workspaces don't
 *  share file events or search results. Pass `file` to have the new window
 *  focus a specific markdown file inside the workspace. If another window
 *  already hosts `path`, that window is focused instead. */
export function openWorkspaceInNewWindow(
	path: string,
	file?: string | null,
): Promise<void> {
	return invoke("open_workspace_in_new_window", { path, file: file ?? null });
}

export function restoreWorkspace(path: string): Promise<RestoreWorkspaceResponse> {
	return invoke("restore_workspace", { path });
}

export async function pickWorkspace(): Promise<string | null> {
	const selected = await openDialog({
		directory: true,
		multiple: false,
		title: "Open Folder",
	});
	return selected;
}

export async function pickFile(): Promise<string | null> {
	const selected = await openDialog({
		directory: false,
		multiple: false,
		title: "Open File",
		filters: [
			{ name: "Documents", extensions: ["md", "mdx", "markdown", "txt", "excalidraw"] },
		],
	});
	return selected;
}

export function getRecentWorkspaces(): Promise<string[]> {
	return invoke("get_recent_workspaces");
}

export function removeRecentWorkspace(path: string): Promise<void> {
	return invoke("remove_recent_workspace", { path });
}

/** Open a markdown file in a standalone compact window (no workspace). If a
 *  standalone window already hosts the file, it is focused instead. */
export function openFileInStandaloneWindow(path: string): Promise<void> {
	return invoke("open_file_in_standalone_window", { path });
}

/** Point this window's watcher at a single standalone file (parent-dir,
 *  non-recursive). Call whenever the standalone compact window switches
 *  files. */
export function watchStandaloneFile(path: string): Promise<void> {
	return invoke("watch_standalone_file", { path });
}

// Global recents (persisted across workspaces in the app data dir)
export function recordRecentFile(path: string): Promise<void> {
	return invoke("record_recent_file", { path });
}

export function removeRecentFile(path: string): Promise<void> {
	return invoke("remove_recent_file", { path });
}

export function getRecentFilesGlobal(limit?: number): Promise<RecentFile[]> {
	return invoke("get_recent_files_global", { limit: limit ?? null });
}

// Session commands
export function saveSession(
	workspaceRoot: string,
	tabs: SessionTabData[],
	activeIndex: number | null,
): Promise<void> {
	return invoke("save_session", { workspaceRoot, tabs, activeIndex });
}

export function loadSession(workspaceRoot: string): Promise<SessionData | null> {
	return invoke("load_session", { workspaceRoot });
}

// Search commands
export function indexWorkspace(): Promise<IndexStats> {
	return invoke("index_workspace");
}

export function fuzzySearch(query: string, limit?: number): Promise<SearchResult[]> {
	return invoke("fuzzy_search", { query, limit });
}

// Font commands
export function listSystemFonts(): Promise<string[]> {
	return invoke("list_system_fonts");
}

// Settings commands
export function getSettings(): Promise<Record<string, unknown>> {
	return invoke("get_settings");
}

export function getSetting(key: string): Promise<unknown> {
	return invoke("get_setting", { key });
}

export function setSetting(
	key: string,
	value: unknown,
	scope: "global" | "workspace" = "global",
): Promise<unknown> {
	return invoke("set_setting", { key, value, scope });
}

export function resetSetting(
	key: string,
	scope: "global" | "workspace" = "global",
): Promise<void> {
	return invoke("reset_setting", { key, scope });
}

// Pending open queue (drag-drop / CLI arg / dock open). A folder open
// carries `workspace`; a markdown-file open carries only `file` and opens
// standalone (compact window, no workspace).
export function takePendingOpen(): Promise<PendingOpenPayload | null> {
	return invoke("take_pending_open");
}

// Startup state (single IPC call for all initialization data). The settings
// schema is NOT included — it's a build-time constant that the frontend
// imports statically from `@/lib/settings-schema` rather than fetching over
// IPC. Rust still uses the JSON internally (config.rs::settings_schema) for
// defaults; the IPC just doesn't expose it to TS.
export function getStartupState(): Promise<StartupState> {
	return invoke("get_startup_state");
}

// Window commands
export function showMainWindow(): Promise<void> {
	return notifyReady();
}

/** Request a close of this window. Goes through the close-requested event,
 *  so the main window is hidden rather than destroyed (Writer's `lib.rs`). */
export function closeWindow(): Promise<void> {
	return closeCurrentWindow();
}

/** Quit the whole app, skipping hide-on-close. */
export function quitApp(): Promise<void> {
	return quitAppNative();
}

// Update commands. Progress arrives as "update:state" events.
export function getUpdateState(): Promise<UpdateState> {
	return invoke("get_update_state");
}

export function checkForUpdates(): Promise<void> {
	return invoke("check_for_updates");
}

export function installUpdate(): Promise<void> {
	return invoke("install_update");
}

export function switchReleaseChannel(channel: ReleaseChannel): Promise<void> {
	return invoke("switch_release_channel", { channel });
}

// Google Drive commands. Progress arrives as "drive:state" events.
export function getDriveState(): Promise<DriveState> {
	return invoke("get_drive_state");
}

export function connectDrive(): Promise<void> {
	return invoke("drive_connect");
}

export function cancelDriveConnect(): Promise<void> {
	return invoke("drive_cancel_connect");
}

export function disconnectDrive(): Promise<void> {
	return invoke("drive_disconnect");
}

export function listDriveFolders(): Promise<DriveFolder[]> {
	return invoke("drive_list_folders");
}

export function linkDrive(folder: DriveFolder | null): Promise<void> {
	return invoke("drive_link", { folder });
}

export function unlinkDrive(): Promise<void> {
	return invoke("drive_unlink");
}

export function syncDriveNow(): Promise<void> {
	return invoke("drive_sync_now");
}

// Image commands
export function saveClipboardImage(
	markdownFilePath: string,
	imageData: number[],
	format: string,
): Promise<ImageSaveResult> {
	return invoke("save_clipboard_image", { markdownFilePath, imageData, format });
}

// Canvas commands
export function readBoardLibrary(includeImages = true): Promise<BoardLibrary> {
	return invoke("read_board_library", { includeImages });
}

export function fetchImage(url: string): Promise<{ type: string; base64: string }> {
	return invoke("fetch_image", { url });
}

export function saveToDownloads(name: string, base64: string): Promise<string> {
	return invoke("save_to_downloads", { name, base64 });
}

export function copyImage(pngBase64: string): Promise<void> {
	return invoke("clipboard_write_image", { pngBase64 });
}
