// RPC request handlers for one window. Each BrowserWindow gets its own
// WindowState (Writer kept a WorkspaceState per Tauri window label).

import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import type { ApplicationMenuItemConfig } from "electrobun/main";
import type {
	BunRequestName,
	CliInstallStatus,
	BunRequestParams,
	BunRequestResponse,
	NativeMenuItem,
	UpdateState,
	WebviewMessages,
} from "../shared/rpc";
import type { ReleaseChannel } from "../shared/release";
import { fromJson, mapToObject, toJson } from "./backend/config";
import { fetchImage, readBoardLibrary, saveToDownloads } from "./backend/board-library";
import { InstallError } from "./backend/cli-install";
import { AppError, toAppError } from "./backend/errors";
import * as fsOps from "./backend/fs-ops";
import { saveClipboardImage } from "./backend/images";
import { findFileByName, fuzzySearch, indexWorkspace } from "./backend/indexer";
import type { DriveService } from "./backend/drive/service";
import type { AppDataStore } from "./backend/store";
import type { WindowState } from "./backend/window-state";
import { recordWrite } from "./backend/watcher";
import { fromWebviewPaths, toWebviewPaths } from "./backend/wire-paths";
import type { WorkspaceService } from "./backend/workspace";

export type Handlers = {
	[K in BunRequestName]: (
		params: BunRequestParams<K>,
	) => BunRequestResponse<K> | Promise<BunRequestResponse<K>>;
};

/** Native capabilities the handlers need, injected so they stay testable. */
export interface NativeBridge {
	moveToTrash(path: string): void;
	openPath(path: string): void;
	openExternal(url: string): void;
	clipboardReadText(): string | null;
	clipboardWriteText(text: string): void;
	clipboardWriteImage(png: Uint8Array): void;
	openFileDialog(opts: {
		startingFolder: string;
		allowedFileTypes: string;
		canChooseFiles: boolean;
		canChooseDirectory: boolean;
		allowsMultipleSelection: boolean;
	}): Promise<string[]>;
	showContextMenu(items: ApplicationMenuItemConfig[]): void;
	closeWindow(): void;
	minimizeWindow(): void;
	toggleMaximizeWindow(): void;
	snapshotSiteView?(id: string, width: number): Promise<string | null>;
}

/** App-level operations that reach across windows (src/bun/index.ts). */
export interface AppBridge {
	openWorkspaceWindow(path: string, file: string | null): void;
	openStandaloneWindow(path: string): void;
	cliStatus(): CliInstallStatus;
	installCli(): Promise<CliInstallStatus>;
	uninstallCli(): Promise<CliInstallStatus>;
	listSystemFonts(): string[];
	updateState(): UpdateState;
	checkForUpdates(): Promise<void>;
	installUpdate(): Promise<void>;
	/** Asks the user first. */
	switchReleaseChannel(channel: ReleaseChannel): Promise<void>;
	/** Recents changed: rebuild the Dock menu. */
	recentWorkspacesChanged(): void;
	/** A global setting changed: apply the ones that live on the native window. */
	globalSettingsChanged(): void;
	/** Quit the app (the webview already ran the quit-shortcut guard). */
	quit(): void;
}

export interface HandlerContext {
	store: AppDataStore;
	workspace: WorkspaceService;
	native: NativeBridge;
	app: AppBridge;
	drive: DriveService;
	emit<K extends keyof WebviewMessages>(name: K, payload: WebviewMessages[K]): void;
}

/** Writer's CLI commands rejected with `InstallError`'s Display text, not an
 *  AppError. */
async function cliCommand(
	run: () => Promise<CliInstallStatus>,
): Promise<CliInstallStatus> {
	try {
		return await run();
	} catch (error) {
		if (error instanceof InstallError) throw error;
		throw new InstallError(error instanceof Error ? error.message : String(error));
	}
}

function toElectrobunMenu(items: NativeMenuItem[]): ApplicationMenuItemConfig[] {
	return items.map((item) => {
		if (item.type === "separator") return { type: "divider" };
		return {
			label: item.label,
			action: item.action,
			enabled: item.enabled,
			checked: item.checked,
			accelerator: item.accelerator,
			...(item.submenu ? { submenu: toElectrobunMenu(item.submenu) } : {}),
		};
	});
}

/** `["md", "txt"]` filters -> Electrobun's comma-separated extension list. */
function allowedFileTypes(filters: { extensions: string[] }[] | undefined): string {
	const exts = filters?.flatMap((f) => f.extensions) ?? [];
	return exts.length > 0 ? exts.join(",") : "*";
}

function revealInFinder(path: string) {
	if (!existsSync(path)) throw AppError.notFound(path);
	const child =
		process.platform === "win32"
			? // Explorer wants `/select,"<path>"` as is, not as one quoted argument.
				spawn("explorer.exe", [`/select,"${path}"`], {
					stdio: "ignore",
					windowsVerbatimArguments: true,
				})
			: spawn("open", ["-R", path], { detached: true, stdio: "ignore" });
	child.on("error", (error) => console.error("reveal_in_file_manager:", error));
	child.unref();
}

function requireWorkspace(state: WindowState) {
	const snapshot = state.workspaceSnapshot();
	if (!snapshot) throw AppError.noWorkspace();
	return snapshot;
}

export function createHandlers(state: WindowState, ctx: HandlerContext): Handlers {
	const { store, workspace, native, app, drive } = ctx;
	const settings = state.settings;

	const handlers: Handlers = {
		// Telemetry is dropped in Glassrune: never prompt, never send.
		telemetry_should_prompt: () => false,
		telemetry_mark_prompted: () => {},
		telemetry_report_declined: () => {},

		get_startup_state: () => workspace.startupState(state),

		record_recent_file: ({ path }) => store.recordRecentFile(path),
		remove_recent_file: ({ path }) => store.removeRecentFile(path),
		get_recent_files_global: ({ limit }) => store.getRecentFilesGlobal(limit),

		cli_status: () => app.cliStatus(),
		install_cli: () => cliCommand(() => app.installCli()),
		uninstall_cli: () => cliCommand(() => app.uninstallCli()),

		get_update_state: () => app.updateState(),
		check_for_updates: () => app.checkForUpdates(),
		install_update: () => app.installUpdate(),
		switch_release_channel: ({ channel }) => app.switchReleaseChannel(channel),

		get_drive_state: () => drive.state,
		drive_connect: () => drive.connect(),
		drive_cancel_connect: () => drive.cancelConnect(),
		drive_disconnect: () => drive.disconnect(),
		drive_list_folders: () => drive.listFolders(),
		drive_link: ({ folder }) => drive.link(requireWorkspace(state).root, folder),
		drive_unlink: () => drive.unlink(requireWorkspace(state).root),
		drive_sync_now: () => drive.sync(requireWorkspace(state).root),

		save_clipboard_image: ({ markdownFilePath, imageData, format }) =>
			saveClipboardImage(markdownFilePath, imageData, format),

		read_board_library: ({ includeImages }) =>
			readBoardLibrary(
				requireWorkspace(state).root,
				state.fileIndex,
				includeImages ?? true,
			),
		fetch_image: ({ url }) => fetchImage(url),
		save_to_downloads: ({ name, base64 }) => saveToDownloads(name, base64),
		clipboard_write_image: ({ pngBase64 }) =>
			native.clipboardWriteImage(Buffer.from(pngBase64, "base64")),

		open_workspace_in_file_manager: () =>
			workspace.openInFileManager(state, native.openPath),
		close_workspace: ({ root }) => workspace.close(state, root),
		open_workspace_in_terminal: ({ path }) => workspace.openInTerminal(state, path),
		open_workspace: ({ path }) => workspace.prepare(state, path),
		restore_workspace: ({ path }) => workspace.restoreBundle(state, path),
		get_recent_workspaces: () => store.recentWorkspacesOrEmpty(),
		remove_recent_workspace: ({ path }) => {
			store.removeRecentWorkspace(path);
			app.recentWorkspacesChanged();
		},
		take_pending_open: () => state.popPendingOpen(),
		open_workspace_in_new_window: ({ path, file }) => app.openWorkspaceWindow(path, file),
		open_file_in_standalone_window: ({ path }) => app.openStandaloneWindow(path),
		watch_standalone_file: ({ path }) => workspace.watchStandaloneFile(state, path),
		save_session: ({ workspaceRoot, tabs, activeIndex }) =>
			store.saveSession(workspaceRoot, tabs, activeIndex),
		load_session: ({ workspaceRoot }) => store.loadSession(workspaceRoot),

		list_system_fonts: () => app.listSystemFonts(),

		get_settings: () => mapToObject(settings.merged()),
		get_setting: ({ key }) => toJson(settings.get(key)),
		set_setting: ({ key, value, scope }) => {
			const configValue = fromJson(value);
			if (configValue === null) throw AppError.io("Invalid value type");
			try {
				if (scope === "workspace") settings.setWorkspace(key, configValue);
				else {
					settings.setGlobal(key, configValue);
					app.globalSettingsChanged();
				}
			} catch (error) {
				throw toAppError(error);
			}
			const persisted =
				scope === "workspace" ? settings.get(key) : settings.getGlobalOrDefault(key);
			if (persisted === undefined)
				throw AppError.io(`Missing setting after write: ${key}`);
			return toJson(persisted);
		},
		reset_setting: ({ key, scope }) => {
			try {
				if (scope === "workspace") settings.resetWorkspace(key);
				else {
					settings.resetGlobal(key);
					app.globalSettingsChanged();
				}
			} catch (error) {
				throw toAppError(error);
			}
		},

		index_workspace: async () => {
			const { root, epoch } = requireWorkspace(state);
			const started = performance.now();
			const files = await indexWorkspace(root, state.cancelIndex);
			const duration_ms = Math.round(performance.now() - started);
			if (!state.isCurrent(root, epoch)) return { file_count: 0, duration_ms };
			state.installIndex(files);
			return { file_count: files.length, duration_ms };
		},
		fuzzy_search: ({ query, limit }) =>
			query === "" ? [] : fuzzySearch(query, state.fileIndex, limit ?? 50),
		find_file_by_name: ({ root, fileName }) => findFileByName(root, fileName),

		read_directory: ({ path }) => fsOps.readDirectory(path, state),
		read_file: ({ path }) => fsOps.readFile(path),
		write_file: ({ path, content }) => {
			recordWrite(state, path);
			const result = fsOps.writeFile(path, content);
			state.updateIndexModifiedAt(path, result.modified_at);
			ctx.emit("sidebar:metadata-changed", result);
			return result;
		},
		read_recent_files: ({ limit, offset }) => {
			requireWorkspace(state);
			const clamped = Math.min(100, Math.max(1, limit ?? 8));
			return fsOps.readRecentFiles(state, clamped, offset ?? 0);
		},
		read_file_entries: ({ paths }) =>
			fsOps.readFileEntries(paths, requireWorkspace(state).root),
		create_file: ({ path }) => fsOps.createFile(path),
		create_directory: ({ path }) => fsOps.createDirectory(path),
		create_sidebar_entry: ({ parentPath, kind }) => {
			const { root, epoch } = requireWorkspace(state);
			if (kind !== "file" && kind !== "canvas" && kind !== "folder")
				throw AppError.invalidPath(String(kind));
			return fsOps.createSidebarEntry(parentPath, root, kind, () => {
				if (!state.isCurrent(root, epoch)) {
					throw AppError.invalidPath(
						"Workspace changed before the sidebar entry could be created",
					);
				}
			});
		},
		rename_entry: ({ oldPath, newPath }) => fsOps.renameEntry(oldPath, newPath),
		delete_entry: ({ path }) => fsOps.deleteEntry(path, native.moveToTrash),
		file_exists: ({ path }) => fsOps.fileExists(path),
		reveal_in_file_manager: ({ path }) => revealInFinder(path),

		// -- Plugin / window replacements --
		dialog_open: async ({
			directory = false,
			multiple = false,
			defaultPath,
			filters,
		}) => {
			// Electrobun's dialog has no title option; Writer's "Open Folder" /
			// "Open File" titles are dropped.
			const paths = (
				await native.openFileDialog({
					startingFolder: defaultPath ?? "~/",
					allowedFileTypes: directory ? "*" : allowedFileTypes(filters),
					canChooseFiles: !directory,
					canChooseDirectory: directory,
					allowsMultipleSelection: multiple,
				})
			).filter((p) => p !== "");
			if (paths.length === 0) return null;
			return multiple ? paths : paths[0];
		},
		clipboard_write_text: ({ text }) => native.clipboardWriteText(text),
		clipboard_read_text: () => native.clipboardReadText(),
		store_get: ({ file, key }) => store.storeGet(file, key),
		store_set: ({ file, key, value }) => store.storeSet(file, key, value),
		opener_open_url: ({ url }) => native.openExternal(url),
		opener_open_path: ({ path }) => native.openPath(path),
		window_close: () => native.closeWindow(),
		window_minimize: () => native.minimizeWindow(),
		window_toggle_maximize: () => native.toggleMaximizeWindow(),
		app_quit: () => app.quit(),
		show_context_menu: ({ items }) => native.showContextMenu(toElectrobunMenu(items)),
		site_views_snapshot: ({ id, width }) =>
			native.snapshotSiteView ? native.snapshotSiteView(id, width) : null,
	};

	// Every rejection reaches the webview as Writer's AppError text.
	for (const name of Object.keys(handlers) as BunRequestName[]) {
		const run = handlers[name] as (params: unknown) => unknown;
		(handlers as Record<string, (params: unknown) => unknown>)[name] = async (params) => {
			try {
				if (process.platform !== "win32") return await run(params);
				return toWebviewPaths(await run(fromWebviewPaths(params)), name);
			} catch (error) {
				if (error instanceof InstallError) throw error;
				throw toAppError(error);
			}
		};
	}
	return handlers;
}
