import Electrobun, {
	ApplicationMenu,
	BrowserView,
	BrowserWindow,
	ContextMenu,
	PATHS,
	Screen,
	Updater,
	Utils,
	type ApplicationMenuItemConfig,
} from "electrobun/main";
import { existsSync, realpathSync, statSync } from "node:fs";
import { basename, join, resolve } from "node:path";
import { APP_SCHEME } from "@glassrune/canvas-share/links";
import { releaseChannelOf, type ReleaseChannel } from "../shared/release";
import type {
	AppRPC,
	PendingOpenPayload,
	WebviewMessages,
	WebviewRequests,
} from "../shared/rpc";
import {
	closeSiteViews,
	hasActiveSiteView,
	hasWindowsSiteViews,
	installDockMenu,
	installDropHandler,
	installSiteViews,
	nativeFontFamilies,
	reloadSiteView,
	setDockMenuItems,
	snapshotSiteView,
	syncSiteViews,
	toggleSiteVideo,
} from "./app-integration";
import { startAssetServer } from "./backend/assets";
import { cliStatus, installCli, uninstallCli } from "./backend/cli-install";
import { Settings } from "./backend/config";
import { resolveDataDir } from "./backend/data-dir";
import { GoogleAuth } from "./backend/drive/auth";
import { DriveClient } from "./backend/drive/client";
import { DriveService } from "./backend/drive/service";
import { AppError } from "./backend/errors";
import { modifiedTime } from "./backend/fs-ops";
import { listSystemFonts } from "./backend/fonts";
import { fileUrlToPath, resolvePath } from "./backend/open-target";
import { AppDataStore } from "./backend/store";
import { UpdateRecovery } from "./backend/update-recovery";
import { ChannelSwitch, ChannelUpdate, openAfterExit, Updates } from "./backend/updates";
import { WindowState } from "./backend/window-state";
import {
	routeOpen,
	WindowRegistry,
	type RegisteredWindow,
} from "./backend/window-registry";
import { recordWrite, startFileWatcher, startWorkspaceWatcher } from "./backend/watcher";
import { toWebviewPaths } from "./backend/wire-paths";
import { WorkspaceService } from "./backend/workspace";
import { createHandlers, type AppBridge, type NativeBridge } from "./handlers";
import {
	allowTransparentWebView,
	canUseAcrylic,
	createBackdrop,
	keepMaximizedInWorkArea,
	setContentMinSize,
	setHasShadow,
	titleBarDoubleClick,
} from "./window-effects";

const isMac = process.platform === "darwin";
const isWindows = process.platform === "win32";
const ALWAYS_TRANSPARENT_KEY = "appearance.always-transparent";

const DEV_SERVER_PORT = 5173;
const DEV_SERVER_URL = `http://localhost:${DEV_SERVER_PORT}`;

// Writer's tauri.conf.json: 1200x800, min 800x500, hidden until the
// frontend reports its first render.
const WINDOW_SIZE = { width: 1200, height: 800 };
const MIN_SIZE = { width: 800, height: 500 };
const SHOW_FALLBACK_MS = 3000;
const FLUSH_TIMEOUT_MS = 3000;
const REMOTE_EDIT_TIMEOUT_MS = 3000;

// Traffic lights, absolute (close button's top-left, in points from the
// window's top-left). Writer's Tauri `trafficLightPosition {x: 20, y: 29}`
// centers the 14pt buttons on the 56px chrome row (App.css:
// --chrome-control-height 32 + 2 * --chrome-control-padding 12), the same
// row the sidebar toggle is centered in: center 28 -> top 28 - 7 = 21.
// Electrobun's `trafficLightOffset` is relative to the macOS default (9, 9),
// so the absolute setter is used instead; it is re-applied on resize and
// fullscreen changes.
const TRAFFIC_LIGHTS = { x: 20, y: 21 };

const CLI_MENU_INSTALL_LABEL = "Install 'glassrune' Command Line Tool…";
const CLI_MENU_UNINSTALL_LABEL = "Uninstall 'glassrune' Command Line Tool…";

// Finder / Dock opens can arrive before the main window is built (cold
// launch). The SDK emits them without replay, so the listener is attached
// before the first await below and buffers until boot finishes.
const earlyUrls: string[] = [];
let booted = false;
Electrobun.events.on("open-url", (event: { data: { url: string } }) => {
	if (booted) handleOpenUrl(event.data.url);
	else earlyUrls.push(event.data.url);
});

// -- App-wide services --

const localInfo = await Updater.getLocalInfo();
const releaseChannel = releaseChannelOf(localInfo.channel);
const dataDir = resolveDataDir(Utils.paths.userData, releaseChannel !== null);
const store = new AppDataStore(dataDir);
console.log(`App data: ${dataDir}`);
const assets = startAssetServer();

/** The `glassrune` shell launcher shipped in the bundle (cli/glassrune).
 *  It is a macOS shell script, so other platforms go without. */
const cliSource = (() => {
	if (!isMac) return null;
	const path = resolve(PATHS.RESOURCES_FOLDER, "app/cli/glassrune");
	return existsSync(path) ? path : null;
})();

// Check if Vite dev server is running for HMR
async function getMainViewUrl(): Promise<string> {
	if (localInfo.channel === "dev") {
		try {
			await fetch(DEV_SERVER_URL, { method: "HEAD" });
			console.log(`HMR enabled: Using Vite dev server at ${DEV_SERVER_URL}`);
			return DEV_SERVER_URL;
		} catch {
			console.log(
				"Vite dev server not running. Run 'hutch run dev:hmr' for HMR support.",
			);
		}
	}
	return "views://mainview/index.html";
}

const acrylic = canUseAcrylic();
const winSiteViews = isWindows && hasWindowsSiteViews();
// Transparent WebView2 is needed for Acrylic on Win 11 and for behind-the-page
// live sites on both Win 10 and Win 11 (Win 10 still paints solid outside site holes).
if (acrylic || winSiteViews) allowTransparentWebView();
/** Without a blur to show (Windows 10), the page paints a solid background. */
const isTransparent = isMac || acrylic;

const baseUrl = await getMainViewUrl();
/** The webview reads these synchronously: `assetBase` for `convertFileSrc`,
 *  `solid` for the theme, `siteViews` when Windows native live sites are available. */
const viewParams = new URLSearchParams({
	assetBase: assets.base,
	...(isTransparent ? {} : { solid: "1" }),
	...(winSiteViews ? { siteViews: "1" } : {}),
});
const viewUrl = `${baseUrl}?${viewParams}`;

// -- Window registry (Writer's AppState + per-window labels) --

type AcceptRemoteEdit = WebviewRequests["accept_remote_edit"];

interface AppWindow extends RegisteredWindow {
	win: BrowserWindow;
	emit<K extends keyof WebviewMessages>(name: K, payload: WebviewMessages[K]): void;
	/** Write pending edits; false when the page failed to or took too long. */
	flush(): Promise<boolean>;
	/** Offer the editor a synced version of a file. */
	acceptRemoteEdit(
		edit: AcceptRemoteEdit["params"],
	): Promise<AcceptRemoteEdit["response"]>;
	/** Re-read the settings that live on the native window. */
	syncBackdrop(): void;
}

const windows = new WindowRegistry<AppWindow>();
let focusedId: number | null = null;
/** Set once pending edits are written and the quit goes ahead, so
 *  hide-on-close never vetoes it. */
let quitting = false;
/** Settles when the quit in progress went ahead or was cancelled. */
let pendingQuit: Promise<void> | null = null;

/** Showing a window while the others are being saved for a quit would let it take
 *  edits that nobody saves, so that waits until the quit is cancelled. */
function unlessQuitting(show: () => void) {
	if (!pendingQuit) return show();
	void pendingQuit.then(() => {
		if (!quitting) show();
	});
}

// Context-menu clicks are app-global in Electrobun; route them to the window
// that opened the menu.
let contextMenuOwner: ((action: string) => void) | null = null;
ContextMenu.on("context-menu-clicked", (event) => {
	const { action } = (event as { data: { action: string } }).data;
	contextMenuOwner?.(action);
});

/** A native dialog. macOS never shows `detail`, so there it goes into the message.
 *  Windows shows the message as a heading and `detail` as the text below it. */
const showDialog = ({
	message,
	detail,
	...options
}: Parameters<typeof Utils.showMessageBox>[0] & { message: string; detail: string }) =>
	Utils.showMessageBox(
		isMac
			? { ...options, message: `${message}\n\n${detail}` }
			: { ...options, message, detail },
	);

/** Some edits did not reach the disk. True when the user gives them up. */
async function confirmDiscard(action: "Close" | "Quit") {
	const { response } = await showDialog({
		type: "warning",
		title: "Unsaved edits",
		message: "Some edits could not be saved.",
		detail: `Glassrune could not write every change to disk. If you ${action.toLowerCase()} now, those edits are lost.`,
		buttons: ["Cancel", `${action} Anyway`],
		defaultId: 0,
		cancelId: 0,
	});
	return response === 1;
}

/** Show a window and bring it forward (`activate` alone does nothing for a
 *  window hidden by the last Cmd+W). */
function revealWindow(entry: AppWindow) {
	unlessQuitting(() => {
		entry.win.show();
		entry.win.activate();
	});
}

/** Queue an open on one window and nudge its frontend to drain it. */
function queueOpenEvent(entry: AppWindow, payload: PendingOpenPayload) {
	entry.state.pushPendingOpen(payload);
	entry.emit("open:from-drop", payload);
}

function isVisible(entry: AppWindow): boolean {
	try {
		return entry.win.isVisible();
	} catch {
		return false;
	}
}

/** Writer's `emit_to_focused_window`: focused window, else the main window
 *  if visible, else any visible window. */
function focusedWindow(): AppWindow | undefined {
	const focused = focusedId === null ? undefined : windows.get(focusedId);
	if (focused) return focused;
	const main = windows.main();
	if (main && isVisible(main)) return main;
	return windows.all().find(isVisible);
}

function canonical(path: string): string {
	try {
		return realpathSync(path);
	} catch (error) {
		throw AppError.io(error instanceof Error ? error.message : String(error));
	}
}

function isDirectory(path: string) {
	try {
		return statSync(path).isDirectory();
	} catch {
		return false;
	}
}

function isRegularFile(path: string) {
	try {
		return statSync(path).isFile();
	} catch {
		return false;
	}
}

/** Writer's `open_new_workspace_window`: focus the window already hosting
 *  the workspace, else build a new one seeded with a startup open. */
function openWorkspaceWindow(path: string, file: string | null) {
	if (!isDirectory(path)) throw AppError.notFound(path);
	const workspace = canonical(path);
	const existing = windows.findByWorkspace(workspace);
	if (existing) {
		revealWindow(existing);
		queueOpenEvent(existing, { workspace, file });
		return;
	}
	createAppWindow({ startupOpen: { workspace, file } });
}

/** Writer's `open_standalone_file_window`. */
function openStandaloneWindow(path: string) {
	if (!isRegularFile(path)) throw AppError.notFound(path);
	const file = canonical(path);
	const existing = windows.findByStandaloneFile(file);
	if (existing) {
		revealWindow(existing);
		return;
	}
	createAppWindow({ startupOpen: { workspace: null, file } });
}

function openPayloadInNewWindow(payload: PendingOpenPayload) {
	if (payload.workspace) openWorkspaceWindow(payload.workspace, payload.file);
	else if (payload.file) openStandaloneWindow(payload.file);
}

/** Writer's `RunEvent::Opened`: Finder double-click, drag to the Dock icon,
 *  `open -a Glassrune <path>` and the `glassrune` CLI. Also `glassrune://` links. */
function handleOpenUrl(url: string) {
	if (url.startsWith(APP_SCHEME)) {
		const open = focusedWindow() ?? windows.main();
		queueOpenEvent(open ?? createAppWindow(), { workspace: null, file: null, link: url });
		if (open) revealWindow(open);
		return;
	}
	const path = fileUrlToPath(url);
	const payload = path ? resolvePath(path) : null;
	if (!payload) return;
	const route = routeOpen(windows, payload, isVisible);
	try {
		switch (route.action) {
			case "queue":
			case "queueMain": {
				const entry = windows.get(route.windowId);
				if (entry) queueOpenEvent(entry, payload);
				break;
			}
			case "reveal": {
				const entry = windows.get(route.windowId);
				if (entry) revealWindow(entry);
				break;
			}
			case "newWindow":
				openPayloadInNewWindow(payload);
				break;
			case "startup":
			case "none":
				break;
		}
	} catch (error) {
		console.error(`failed to open ${url}:`, error);
	}
}

/** Place a secondary window at a random spot inside the work area of the
 *  display under the cursor (Writer's `position_new_window`), so stacked
 *  windows are obviously separate. Fail-soft. */
function positionNewWindow(win: BrowserWindow) {
	try {
		const cursor = Screen.getCursorScreenPoint();
		const displays = Screen.getAllDisplays();
		const display =
			displays.find(
				(d) =>
					cursor.x >= d.bounds.x &&
					cursor.x < d.bounds.x + d.bounds.width &&
					cursor.y >= d.bounds.y &&
					cursor.y < d.bounds.y + d.bounds.height,
			) ?? Screen.getPrimaryDisplay();
		const area = display.workArea;
		if (area.width <= 0 || area.height <= 0) return;
		const spanX = Math.max(0, area.width - WINDOW_SIZE.width);
		const spanY = Math.max(0, area.height - WINDOW_SIZE.height);
		win.setPosition(
			Math.round(area.x + spanX * Math.random()),
			Math.round(area.y + spanY * Math.random()),
		);
	} catch (error) {
		console.warn("positionNewWindow:", error);
	}
}

function createAppWindow({
	isMain = false,
	startupOpen = null,
}: { isMain?: boolean; startupOpen?: PendingOpenPayload | null } = {}): AppWindow {
	const state = new WindowState(new Settings(dataDir));
	if (startupOpen) state.setStartupOpen(startupOpen);
	let win: BrowserWindow | null = null;

	const emit = <K extends keyof WebviewMessages>(
		name: K,
		payload: WebviewMessages[K],
	) => {
		if (name.startsWith("fs:") || name === "sidebar:metadata-changed") {
			if (state.workspaceRoot) drive.noteLocalChange(state.workspaceRoot);
		}
		(rpc.send as unknown as Record<string, (p: unknown) => void>)[name](
			isWindows ? toWebviewPaths(payload) : payload,
		);
	};

	const toggleMaximizeWindow = () => {
		if (win?.isMaximized()) win.unmaximize();
		else win?.maximize();
	};

	const native: NativeBridge = {
		moveToTrash: (path) => Utils.moveToTrash(path),
		openPath: (path) => {
			Utils.openPath(path);
		},
		openExternal: (url) => {
			Utils.openExternal(url);
		},
		clipboardReadText: () => Utils.clipboardReadText(),
		clipboardWriteText: (text) => Utils.clipboardWriteText(text),
		clipboardWriteImage: (png) => Utils.clipboardWriteImage(png),
		openFileDialog: (opts) => Utils.openFileDialog(opts),
		showContextMenu: (items) => {
			contextMenuOwner = (action) => emit("context_menu_clicked", { action });
			ContextMenu.showContextMenu(items);
		},
		// Goes through windowShouldClose, so the main window hides instead.
		closeWindow: () => win?.requestClose(),
		minimizeWindow: () => win?.minimize(),
		toggleMaximizeWindow,
		snapshotSiteView: (id, width) =>
			win ? snapshotSiteView(win, id, width) : Promise.resolve(null),
	};

	const watcherEvents = {
		fileChanged: (event: WebviewMessages["fs:file-changed"]) =>
			emit("fs:file-changed", event),
		directoryChanged: (event: WebviewMessages["fs:directory-changed"]) =>
			emit("fs:directory-changed", event),
		settingsChanged: (identity: WebviewMessages["settings:changed"]) =>
			emit("settings:changed", identity),
	};
	const workspace = new WorkspaceService(
		store,
		{
			directoryChanged: watcherEvents.directoryChanged,
			indexComplete: (event) => emit("index:complete", event),
		},
		{
			onWorkspaceOpened: (windowState, root, epoch) => {
				windowState.watcher = startWorkspaceWatcher(
					windowState,
					root,
					epoch,
					watcherEvents,
				);
				refreshDockMenu();
				void drive.sync(root);
			},
			startFileWatcher: (windowState, file, epoch) =>
				startFileWatcher(windowState, file, epoch, watcherEvents),
		},
	);

	let shown = false;
	let loaded = false;
	// Writer's `showMainWindow` is `getCurrentWindow().show()`: the frontend
	// calls it after first render and again when a runtime open lands in a
	// window the last Cmd+W hid.
	const show = (reason: "ready" | "fallback") => {
		if (!win) return;
		if (reason === "fallback" && shown) return;
		if (!shown) console.log(`Showing window ${win.id} (${reason})`);
		shown = true;
		unlessQuitting(() => {
			win?.show();
			win?.activate();
		});
	};

	const rpc = BrowserView.defineRPC<AppRPC>({
		maxRequestTime: Infinity,
		handlers: {
			requests: createHandlers(state, {
				store,
				workspace,
				native,
				app: appBridge,
				drive,
				emit,
			}),
			messages: {
				ready: () => {
					loaded = true;
					show("ready");
					updates.ready();
				},
				title_bar_double_click: () => {
					if (!isMac) toggleMaximizeWindow();
					else if (win) titleBarDoubleClick(win);
				},
				site_views_sync: (payload) => {
					if (win) syncSiteViews(win, payload);
				},
				site_views_reload: ({ id }) => {
					if (win) reloadSiteView(win, id);
				},
				site_views_toggle_video: ({ id }) => {
					if (win) toggleSiteVideo(win, id);
				},
			},
		},
	});

	win = new BrowserWindow({
		// The taskbar and Alt+Tab show this off macOS; an empty title reads "New Window".
		title: isMac ? "" : "Glassrune",
		url: viewUrl,
		rpc,
		// Inset traffic lights on macOS. Elsewhere this drops the system title bar,
		// and the page draws its own window buttons.
		titleBarStyle: "hiddenInset",
		transparent: isTransparent || winSiteViews,
		hidden: true,
		frame: { ...WINDOW_SIZE },
	});
	if (isMain) win.center();
	else positionNewWindow(win);
	if (isMac) win.setWindowButtonPosition(TRAFFIC_LIGHTS.x, TRAFFIC_LIGHTS.y);
	const setBackdrop = createBackdrop(win);
	const syncBackdrop = () => {
		state.settings.reloadGlobal();
		setBackdrop(state.settings.getGlobalOrDefault(ALWAYS_TRANSPARENT_KEY) === true);
	};
	syncBackdrop();
	setHasShadow(win, true);
	setContentMinSize(win, MIN_SIZE.width, MIN_SIZE.height);
	keepMaximizedInWorkArea(win);
	if (isMac && !installDropHandler(win, onWindowDrop))
		console.warn(`window ${win.id}: file drops not routed`);
	if (
		(isMac || winSiteViews) &&
		!installSiteViews(win, (event) => emit("site_views:event", event))
	)
		console.warn(`window ${win.id}: no live sites`);
	setTimeout(() => show("fallback"), SHOW_FALLBACK_MS);

	const flush = async () => {
		// Nothing can be typed before the page has loaded, or answer us.
		if (!loaded) return true;
		// macOS puts the page of a window that has been covered or hidden for a few
		// minutes to sleep. A message alone does not wake it, but running a script does.
		win?.webview.executeJavascript("void 0");
		return Promise.race([
			rpc.request.flush_saves().catch(() => false),
			Bun.sleep(FLUSH_TIMEOUT_MS).then(() => false),
		]);
	};
	const acceptRemoteEdit = async (edit: AcceptRemoteEdit["params"]) => {
		// A page that is still starting reads the file soon, but maybe not soon enough.
		if (!loaded) return "busy";
		// Wakes a sleeping page, as in `flush`.
		win?.webview.executeJavascript("void 0");
		return Promise.race([
			rpc.request
				.accept_remote_edit(
					isWindows ? { ...edit, path: edit.path.replaceAll("\\", "/") } : edit,
				)
				.catch(() => "busy" as const),
			Bun.sleep(REMOTE_EDIT_TIMEOUT_MS).then(() => "busy" as const),
		]);
	};
	const entry: AppWindow = {
		id: win.id,
		isMain,
		state,
		win,
		emit,
		flush,
		acceptRemoteEdit,
		syncBackdrop,
	};
	windows.add(entry);

	const id = win.id;
	win.on("focus", () => {
		focusedId = id;
		// Windows gives keyboard focus to the host window, not the webview in it,
		// so keys typed after Alt+Tab or a taskbar click went nowhere. activate()
		// hands focus to the webview, unless an interactive live site owns focus.
		if (isWindows && !(win && winSiteViews && hasActiveSiteView(win))) win?.activate();
	});
	win.on("blur", () => {
		if (focusedId === id) focusedId = null;
	});
	// macOS: the main window hides instead of closing, keeping its workspace,
	// so a Dock click brings it straight back (Writer's CloseRequested).
	// Any other window writes its pending edits first, then closes for real.
	let closing = false;
	let canClose = false;
	win.on("will-close", (event) => {
		if (quitting || canClose) return;
		(event as { response?: { allow: boolean } }).response = { allow: false };
		if (isMain && isMac) {
			win?.hide();
			return;
		}
		if (closing) return;
		closing = true;
		void flush().then(async (saved) => {
			canClose = saved || (await confirmDiscard("Close"));
			closing = false;
			if (canClose) win?.requestClose();
			else emit("input:resume", undefined);
		});
	});
	win.on("close", () => {
		if (win && winSiteViews) closeSiteViews(win);
		windows.remove(id)?.state.dispose();
		if (focusedId === id) focusedId = null;
	});
	return entry;
}

/** Writer's per-window DragDrop handler: the first droppable path opens in
 *  the window it was dropped on. */
function onWindowDrop(windowPtr: number, paths: string[]) {
	const entry = windows.all().find((w) => Number(w.win.ptr) === windowPtr);
	if (!entry) return;
	for (const path of paths) {
		const payload = resolvePath(path);
		if (payload) {
			queueOpenEvent(entry, payload);
			return;
		}
	}
}

// -- Google Drive --

const googleClientId = process.env.GLASSRUNE_GOOGLE_CLIENT_ID;
const google = (() => {
	if (!googleClientId) return null;
	const token = { service: localInfo.identifier, name: "google-drive" };
	const auth = new GoogleAuth(
		{ id: googleClientId, secret: process.env.GLASSRUNE_GOOGLE_CLIENT_SECRET },
		{
			get: () => Bun.secrets.get(token),
			set: (value) => Bun.secrets.set({ ...token, value }),
			delete: () => Bun.secrets.delete(token),
		},
		(url) => {
			Utils.openExternal(url);
		},
	);
	return { auth, client: new DriveClient(auth) };
})();

const drive = new DriveService({
	dir: join(dataDir, "drive"),
	google,
	openRoots: () => windows.all().flatMap(({ state }) => state.workspaceRoot ?? []),
	trash: (path) => Utils.moveToTrash(path),
	updateEditors: async (path, expected, next) => {
		// The types an editor can open, see `pickFile`.
		if (!/\.(md|mdx|markdown|txt|excalidraw)$/i.test(path)) return () => {};
		const edit = { path, expected: expected.toString(), next: next.toString() };
		const accepted: AppWindow[] = [];
		for (const entry of windows.all()) {
			const answer = await entry.acceptRemoteEdit(edit);
			if (answer === "accepted") accepted.push(entry);
			if (answer !== "busy") continue;
			// The file stays as it is for now, so put the others back, unless someone
			// typed there since.
			const undo = { path, expected: edit.next, next: edit.expected };
			for (const other of accepted) await other.acceptRemoteEdit(undo);
			return null;
		}
		return () => {
			const modified_at = modifiedTime(path);
			for (const { state, emit } of accepted) {
				// They show it already. Reloading would cancel a save of newer typing.
				recordWrite(state, path);
				state.updateIndexModifiedAt(path, modified_at);
				emit("sidebar:metadata-changed", { path, modified_at });
			}
		};
	},
	onChange: (state) => {
		for (const entry of windows.all()) entry.emit("drive:state", state);
	},
});

// -- Updates --

/** The installed app: Glassrune.app on macOS, the folder with bin and Resources
 *  on Windows. */
const installedApp = resolve(PATHS.RESOURCES_FOLDER, isMac ? "../.." : "..");
// Two installs, say stable next to nightly, each get their own folder.
const updatesDir = join(dataDir, "updates", Bun.hash(installedApp).toString(36));

async function flushAll() {
	const saved = await Promise.all(windows.all().map((entry) => entry.flush()));
	return saved.every(Boolean);
}

const updates = new Updates({
	version: localInfo.version,
	hash: localInfo.hash,
	channel: releaseChannel,
	source:
		localInfo.updateAuthority === "direct"
			? new ChannelUpdate(Updater, localInfo.version)
			: null,
	// Windows can't move a running app out of the way.
	switchTo: isMac
		? (channel) =>
				new ChannelSwitch({
					channel,
					identifier: localInfo.identifier,
					app: installedApp,
					staging: `${updatesDir}-switch`,
					relaunch: () => {
						openAfterExit(installedApp);
						Utils.quit();
					},
				})
		: null,
	recovery: new UpdateRecovery(
		installedApp,
		updatesDir,
		resolve(PATHS.RESOURCES_FOLDER, "app/worker/update-watchdog.js"),
	),
	flush: flushAll,
	setQuitting: (value) => {
		quitting = value;
	},
	onChange: (state) => {
		for (const entry of windows.all()) entry.emit("update:state", state);
	},
});

/** Answers with a dialog, because the settings page needs an open folder. */
async function checkForUpdatesFromMenu() {
	await updates.check();
	const { phase, available, error, version } = updates.state;
	// Already installing; the windows show that themselves.
	if (phase !== "idle") return;
	if (available) {
		const { response } = await showDialog({
			type: "info",
			title: "Update available",
			message: `Glassrune ${available} is available.`,
			detail: `You have ${version}. Glassrune saves your files and restarts to install it.`,
			buttons: ["Update and Restart", "Later"],
			defaultId: 0,
			cancelId: 1,
		});
		if (response !== 0) return;
		await updates.install();
		const failure = updates.state.error;
		if (failure)
			await showUpdateMessage("error", "The update was not installed.", failure);
		return;
	}
	if (error) await showUpdateMessage("error", "Update check failed.", error);
	else
		await showUpdateMessage(
			"info",
			"Glassrune is up to date.",
			`You have version ${version}.`,
		);
}

const showUpdateMessage = (type: "info" | "error", message: string, detail: string) =>
	showDialog({ type, title: "Glassrune", message, detail, buttons: ["OK"] });

async function confirmChannelSwitch(channel: ReleaseChannel) {
	const name = channel === "nightly" ? "Nightly" : "Stable";
	const { response } = await showDialog({
		type: "question",
		title: "Release channel",
		message: `Switch to ${name}?`,
		detail: `${
			channel === "nightly"
				? "Nightly gets new features first and can break."
				: "Stable may be older than the build you are on."
		} Glassrune installs the ${name} build in place of this one and restarts. Your files and settings stay.`,
		buttons: ["Cancel", "Switch"],
		defaultId: 1,
		cancelId: 0,
	});
	return response === 1;
}

// -- App menu (Writer's install_app_menu) --

function buildAppMenu(): ApplicationMenuItemConfig[] {
	const cliLabel = cliStatus(cliSource).installed
		? CLI_MENU_UNINSTALL_LABEL
		: CLI_MENU_INSTALL_LABEL;
	return [
		{
			label: "Glassrune",
			submenu: [
				{ role: "about", label: "About Glassrune" },
				{ type: "divider" },
				{ label: "Preferences…", action: "preferences.open", accelerator: "CmdOrCtrl+," },
				...(updates.state.isEnabled
					? [{ label: "Check for Updates…", action: "updates.check" }]
					: []),
				{ label: cliLabel, action: "cli.toggle" },
				{ type: "divider" },
				{ role: "hide" },
				{ role: "hideOthers" },
				{ role: "showAll" },
				{ type: "divider" },
				{ role: "quit" },
			],
		},
		{
			label: "Edit",
			submenu: [
				{ role: "undo" },
				{ role: "redo" },
				{ type: "divider" },
				{ role: "cut" },
				{ role: "copy" },
				{ role: "paste" },
				{ role: "selectAll" },
			],
		},
		{
			label: "Window",
			submenu: [{ role: "minimize" }, { role: "toggleFullScreen" }, { role: "close" }],
		},
	];
}

// Elsewhere this would be a menu bar under the title; the page handles the same
// shortcuts there.
function refreshAppMenu() {
	if (!isMac) return;
	ApplicationMenu.setApplicationMenu(buildAppMenu());
}

async function runCliToggle() {
	const installed = cliStatus(cliSource).installed;
	try {
		const status = installed
			? await uninstallCli(cliSource)
			: await installCli(cliSource);
		refreshAppMenu();
		await Utils.showMessageBox({
			type: "info",
			title: installed ? "Glassrune CLI Removed" : "Glassrune CLI Installed",
			message: installed
				? `The \`glassrune\` command has been removed from ${status.target}.`
				: `The \`glassrune\` command is now installed at ${status.target}.\n\nRun \`glassrune .\` from any terminal to open the current folder.`,
		});
	} catch (error) {
		const message = error instanceof Error ? error.message : String(error);
		await Utils.showMessageBox({
			type: "error",
			title: "Glassrune CLI",
			message: installed
				? `Could not remove the glassrune command.\n\n${message}`
				: `Could not install the glassrune command.\n\n${message}`,
		});
	}
}

ApplicationMenu.on("application-menu-clicked", (event) => {
	const { action } = (event as { data: { action: string } }).data;
	if (action === "preferences.open")
		focusedWindow()?.emit("menu:open-preferences", undefined);
	else if (action === "updates.check") void checkForUpdatesFromMenu();
	else if (action === "cli.toggle") void runCliToggle();
});

// -- Dock menu (Writer's dock_menu.rs) --

function refreshDockMenu() {
	setDockMenuItems(
		store
			.recentWorkspacesOrEmpty()
			.filter(isDirectory)
			.map((path) => ({ title: basename(path) || path, path })),
	);
}

// -- Commands that reach across windows --

const appBridge: AppBridge = {
	openWorkspaceWindow,
	openStandaloneWindow,
	cliStatus: () => cliStatus(cliSource),
	installCli: async () => {
		const status = await installCli(cliSource);
		refreshAppMenu();
		return status;
	},
	uninstallCli: async () => {
		const status = await uninstallCli(cliSource);
		refreshAppMenu();
		return status;
	},
	listSystemFonts: () => listSystemFonts(nativeFontFamilies),
	updateState: () => updates.state,
	checkForUpdates: () => updates.check(),
	installUpdate: () => updates.install(),
	switchReleaseChannel: async (channel) => {
		if (await confirmChannelSwitch(channel)) await updates.switchChannel(channel);
	},
	recentWorkspacesChanged: refreshDockMenu,
	globalSettingsChanged: () => {
		for (const entry of windows.all()) entry.syncBackdrop();
	},
	quit: () => {
		Utils.quit();
	},
};

// -- Boot --

// Every quit (menu, Dock, shortcut, last window closed) asks here first. Hold
// it until each window has written its pending edits, then quit for real.
async function flushForQuit() {
	const entries = windows.all();
	const saved = await Promise.all(entries.map((entry) => entry.flush()));
	const unsaved = entries.find((_, i) => !saved[i]);
	if (unsaved && !(await confirmDiscard("Quit"))) {
		for (const entry of windows.all()) entry.emit("input:resume", undefined);
		revealWindow(unsaved);
		return;
	}
	quitting = true;
	Utils.quit();
}
Electrobun.events.on("before-quit", (event) => {
	if (quitting) return;
	(event as { response?: { allow: boolean } }).response = { allow: false };
	pendingQuit ??= flushForQuit().finally(() => {
		pendingQuit = null;
	});
});

// Dock click with every window hidden: bring the main window back.
Electrobun.events.on("reopen", () => {
	if (windows.all().some(isVisible)) return;
	const main = windows.main();
	if (main) revealWindow(main);
});

refreshAppMenu();
createAppWindow({ isMain: true });
drive.start();
installDockMenu((path) => {
	try {
		openWorkspaceWindow(path, null);
	} catch (error) {
		console.error("failed to open workspace from Dock menu:", error);
	}
});
refreshDockMenu();
booted = true;
for (const url of earlyUrls.splice(0)) handleOpenUrl(url);
