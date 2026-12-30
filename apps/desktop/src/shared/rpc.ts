// Typed RPC contract between the Bun main process and the webview.
//
// `bun.requests` mirrors Writer's 44 `#[tauri::command]`s one to one: the
// request name is the Tauri command name and `params` is the object the
// frontend used to pass to `invoke()` (camelCase keys, exactly as the call
// sites in `src/mainview/lib/ipc.ts` send them). Responses follow the Rust
// return types after serde serialization.
//
// The Tauri plugins Writer used (dialog, clipboard-manager, store, opener),
// window controls and native context menus are mapped to extra requests,
// prefixed by area (`dialog_`, `clipboard_`, ...).
//
// `webview.messages` are the events Rust used to `emit_to` a window;
// `bun.messages` are fire-and-forget notifications from the webview.

import type { RPCSchema } from "electrobun/view";
import type {
	DirEntry,
	FileContent,
	IndexStats,
	SearchResult,
	WorkspaceInfo,
	WriteResult,
} from "../mainview/types/fs";
import type { ReleaseChannel } from "./release";

// -- Wire types (serde shapes of Writer's Rust structs) --

export interface WorkspaceIdentity {
	root: string;
	epoch: number;
}

export interface SerializedLocationData {
	kind: string;
	[key: string]: unknown;
}

export interface SessionTabData {
	location: SerializedLocationData;
	back: SerializedLocationData[];
	forward: SerializedLocationData[];
}

export interface SessionData {
	tabs?: SessionTabData[];
	active_index?: number | null;
}

/** Bundled startup-restore IPC. Returns workspace info, root directory
 *  entries, the recents list, the persisted session, and (when available)
 *  the active tab's file content in a single round trip. */
export interface RestoreWorkspaceResponse {
	workspace: WorkspaceInfo;
	entries: DirEntry[];
	recent_workspaces: string[];
	session: SessionData | null;
	active_file: FileContent | null;
	open_file: string | null;
}

export interface StartupState {
	settings: Record<string, unknown>;
	recent_workspaces: string[];
	restore_bundle: RestoreWorkspaceResponse | null;
	/** Standalone compact-mode open (CLI arg / drag-drop of a markdown file).
	 *  Mutually exclusive with `restore_bundle`; the single-file watcher is
	 *  already running by the time this returns. */
	standalone_file: FileContent | null;
}

export interface RecentFile {
	path: string;
	name: string;
	title: string | null;
	/** Unix seconds; `0` marks a legacy entry whose open time is unknown. */
	opened_at: number;
}

/** Pending open queue entry (drag-drop / CLI arg / dock open). A folder open
 *  carries `workspace`; a markdown-file open carries only `file`. */
export interface PendingOpenPayload {
	workspace: string | null;
	file: string | null;
	/** A `glassrune://` link, on its own. */
	link?: string;
}

/** `commands/shell_install.rs::CliInstallStatus` (serde camelCase). */
export interface CliInstallStatus {
	target: string;
	source: string | null;
	installed: boolean;
	state: "missing" | "installed" | "stale" | "foreign";
}

export interface ImageSaveResult {
	relative_path: string;
	absolute_path: string;
}

export interface UpdateState {
	/** The running build. Dev builds have no channel. */
	version: string;
	channel: ReleaseChannel | null;
	/** False for builds that were not made by the Release workflow. */
	isEnabled: boolean;
	canSwitch: boolean;
	/** Windows must not take input while "installing": everything is saved and
	 *  the app is about to restart. */
	phase: "idle" | "checking" | "downloading" | "installing";
	/** Version of a newer build, once a check found one. */
	available: string | null;
	/** Set while installing another channel's build. */
	switchingTo: ReleaseChannel | null;
	/** The last check found nothing newer. */
	isUpToDate: boolean;
	error: string | null;
}

/** A workspace that syncs with a folder in Google Drive. */
export interface DriveLink {
	root: string;
	folderName: string;
	isSyncing: boolean;
	/** Milliseconds; null until the first pass finished. */
	lastSyncedAt: number | null;
	error: string | null;
	/** Files the last pass left out, and why. */
	problems: { path: string; reason: string }[];
	/** Copies made since launch because both sides had changed. */
	conflicts: string[];
}

export interface DriveState {
	/** False for builds made without a Google client id. */
	isAvailable: boolean;
	/** The email of the signed-in account. */
	account: string | null;
	isConnecting: boolean;
	error: string | null;
	links: DriveLink[];
}

export interface DriveFolder {
	id: string;
	name: string;
}

/** What the open workspace has to put on a canvas board. */
export interface BoardLibrary {
	/** Paths of the workspace's boards. */
	boards: string[];
	/** Newest first. */
	notes: { path: string; title: string; tags: string[] }[];
	images: { path: string; name: string }[];
}

export type SettingScope = "global" | "workspace";

/** `watcher.rs::FileChangeEvent` (serde camelCase). */
export interface FileChangeEvent {
	path: string;
	kind: "modified" | "created" | "deleted" | "renamed";
	workspace: WorkspaceIdentity | null;
}

/** `commands/workspace.rs::IndexCompleteEvent` (serde camelCase). */
export interface IndexCompleteEvent {
	workspace: WorkspaceIdentity;
	fileCount: number;
}

// -- Plugin shapes --

export interface DialogFilter {
	name: string;
	extensions: string[];
}

export interface DialogOpenOptions {
	directory?: boolean;
	multiple?: boolean;
	title?: string;
	defaultPath?: string;
	filters?: DialogFilter[];
}

/** Serializable native context menu item. `action` is an opaque id the
 *  webview maps back to a callback when `context_menu_clicked` arrives. */
export type NativeMenuItem =
	| { type: "separator" }
	| {
			type: "item";
			label: string;
			action?: string;
			enabled?: boolean;
			checked?: boolean;
			accelerator?: string;
			submenu?: NativeMenuItem[];
	  };

export interface SiteRect {
	x: number;
	y: number;
	width: number;
	height: number;
}

export interface SiteView {
	id: string;
	url: string;
	referrer?: string;
	x: number;
	y: number;
	width: number;
	height: number;
	/** The page is laid out `width / scale` wide. */
	scale: number;
	radius: number;
}

export interface SiteSyncPayload {
	views: SiteView[];
	clip: SiteRect;
	active: string | null;
	/** Parts of the page over the active site that keep their own clicks. */
	covered: SiteRect[];
}

export type SiteEvent =
	| { type: "loaded"; id: string; title: string }
	| { type: "failed" | "exit" | "reload"; id: string }
	| { type: "height"; id: string; height: number }
	| { type: "playing"; id: string; playing: boolean };

type Req<P, R> = { params: P; response: R };
type NoParams = Record<string, never> | undefined;

export type AppRPC = {
	bun: RPCSchema<{
		requests: {
			// telemetry (dropped in Glassrune; stubs only)
			telemetry_should_prompt: Req<NoParams, boolean>;
			telemetry_mark_prompted: Req<NoParams, void>;
			telemetry_report_declined: Req<NoParams, void>;

			// startup
			get_startup_state: Req<NoParams, StartupState>;

			// recents
			record_recent_file: Req<{ path: string }, void>;
			remove_recent_file: Req<{ path: string }, void>;
			get_recent_files_global: Req<{ limit: number | null }, RecentFile[]>;

			// shell CLI install
			cli_status: Req<NoParams, CliInstallStatus>;
			install_cli: Req<NoParams, CliInstallStatus>;
			uninstall_cli: Req<NoParams, CliInstallStatus>;

			// updates
			get_update_state: Req<NoParams, UpdateState>;
			check_for_updates: Req<NoParams, void>;
			install_update: Req<NoParams, void>;
			switch_release_channel: Req<{ channel: ReleaseChannel }, void>;

			// Google Drive
			get_drive_state: Req<NoParams, DriveState>;
			drive_connect: Req<NoParams, void>;
			drive_cancel_connect: Req<NoParams, void>;
			drive_disconnect: Req<NoParams, void>;
			/** Folders that another device already syncs. */
			drive_list_folders: Req<NoParams, DriveFolder[]>;
			/** Sync the open workspace; without a folder, a new one is made in Drive. */
			drive_link: Req<{ folder: DriveFolder | null }, void>;
			drive_unlink: Req<NoParams, void>;
			drive_sync_now: Req<NoParams, void>;

			// images
			save_clipboard_image: Req<
				{ markdownFilePath: string; imageData: number[]; format: string },
				ImageSaveResult
			>;

			// canvas boards
			read_board_library: Req<{ includeImages?: boolean }, BoardLibrary>;
			fetch_image: Req<{ url: string }, { type: string; base64: string }>;
			/** Never overwrites. Returns the path of the new file. */
			save_to_downloads: Req<{ name: string; base64: string }, string>;
			clipboard_write_image: Req<{ pngBase64: string }, void>;

			// workspace
			open_workspace_in_file_manager: Req<NoParams, void>;
			close_workspace: Req<{ root: string }, void>;
			open_workspace_in_terminal: Req<{ path: string | null }, void>;
			open_workspace: Req<{ path: string }, WorkspaceInfo>;
			restore_workspace: Req<{ path: string }, RestoreWorkspaceResponse>;
			get_recent_workspaces: Req<NoParams, string[]>;
			remove_recent_workspace: Req<{ path: string }, void>;
			take_pending_open: Req<NoParams, PendingOpenPayload | null>;
			open_workspace_in_new_window: Req<{ path: string; file: string | null }, void>;
			open_file_in_standalone_window: Req<{ path: string }, void>;
			watch_standalone_file: Req<{ path: string }, void>;
			save_session: Req<
				{ workspaceRoot: string; tabs: SessionTabData[]; activeIndex: number | null },
				void
			>;
			load_session: Req<{ workspaceRoot: string }, SessionData | null>;

			// fonts
			list_system_fonts: Req<NoParams, string[]>;

			// settings
			get_settings: Req<NoParams, Record<string, unknown>>;
			get_setting: Req<{ key: string }, unknown>;
			set_setting: Req<{ key: string; value: unknown; scope: SettingScope }, unknown>;
			reset_setting: Req<{ key: string; scope: SettingScope }, void>;

			// search
			index_workspace: Req<NoParams, IndexStats>;
			fuzzy_search: Req<{ query: string; limit?: number }, SearchResult[]>;
			find_file_by_name: Req<{ root: string; fileName: string }, string | null>;

			// filesystem
			read_directory: Req<{ path: string }, DirEntry[]>;
			read_file: Req<{ path: string }, FileContent>;
			write_file: Req<{ path: string; content: string }, WriteResult>;
			read_recent_files: Req<{ limit: number; offset: number }, DirEntry[]>;
			read_file_entries: Req<{ paths: string[] }, DirEntry[]>;
			create_file: Req<{ path: string }, FileContent>;
			create_directory: Req<{ path: string }, DirEntry>;
			create_sidebar_entry: Req<{ parentPath: string; kind: string }, DirEntry>;
			rename_entry: Req<{ oldPath: string; newPath: string }, void>;
			delete_entry: Req<{ path: string }, void>;
			file_exists: Req<{ path: string }, boolean>;
			reveal_in_file_manager: Req<{ path: string }, void>;

			// -- plugin / window replacements --
			dialog_open: Req<DialogOpenOptions, string | string[] | null>;
			clipboard_write_text: Req<{ text: string }, void>;
			clipboard_read_text: Req<NoParams, string | null>;
			store_get: Req<{ file: string; key: string }, unknown>;
			store_set: Req<{ file: string; key: string; value: unknown }, void>;
			opener_open_url: Req<{ url: string }, void>;
			opener_open_path: Req<{ path: string }, void>;
			window_close: Req<NoParams, void>;
			window_minimize: Req<NoParams, void>;
			window_toggle_maximize: Req<NoParams, void>;
			app_quit: Req<NoParams, void>;
			show_context_menu: Req<{ items: NativeMenuItem[] }, void>;
			/** Windows native live-site snapshot (macOS uses WKScriptMessageHandler directly). */
			site_views_snapshot: Req<{ id: string; width: number }, string | null>;
		};
		messages: {
			/** The webview finished its first render; show the (hidden) window. */
			ready: undefined;
			/** Double-click on a drag region (zoom / minimize per macOS setting). */
			title_bar_double_click: undefined;
			/** Windows native live-site sync/control messages. */
			site_views_sync: SiteSyncPayload;
			site_views_reload: { id: string };
			site_views_toggle_video: { id: string };
		};
	}>;
	webview: RPCSchema<{
		requests: {
			/** Stop input and write pending edits before the window goes away; false if
			 *  one failed. Input stays off until `input:resume`. */
			flush_saves: Req<NoParams, boolean>;
			/** Sync is about to replace a file. "busy" when it is open here with
			 *  edits that `expected` lacks. After "accepted" the editor shows `next`. */
			accept_remote_edit: Req<
				{ path: string; expected: string; next: string },
				"accepted" | "not-open" | "busy"
			>;
		};
		messages: {
			"fs:file-changed": FileChangeEvent;
			"fs:directory-changed": FileChangeEvent;
			"index:complete": IndexCompleteEvent;
			"sidebar:metadata-changed": WriteResult;
			"settings:changed": WorkspaceIdentity;
			"open:from-drop": PendingOpenPayload;
			"menu:open-preferences": undefined;
			/** The window stays after all: take input again. */
			"input:resume": undefined;
			"update:state": UpdateState;
			"drive:state": DriveState;
			context_menu_clicked: { action: string };
			"site_views:event": SiteEvent;
		};
	}>;
};

export type BunRequests = AppRPC["bun"]["requests"];
export type BunRequestName = keyof BunRequests;
export type BunRequestParams<K extends BunRequestName> = BunRequests[K]["params"];
export type BunRequestResponse<K extends BunRequestName> = BunRequests[K]["response"];
export type BunMessages = AppRPC["bun"]["messages"];
export type BunMessageName = keyof BunMessages;
export type WebviewRequests = AppRPC["webview"]["requests"];
export type WebviewMessages = AppRPC["webview"]["messages"];
export type WebviewMessageName = keyof WebviewMessages;
