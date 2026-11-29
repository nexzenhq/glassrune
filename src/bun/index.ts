import {
  BrowserView,
  BrowserWindow,
  ContextMenu,
  Updater,
  Utils,
} from "electrobun/main";
import type { AppRPC, WebviewMessages } from "../shared/rpc";
import { startAssetServer } from "./backend/assets";
import { Settings } from "./backend/config";
import { AppDataStore } from "./backend/store";
import { WindowState } from "./backend/window-state";
import { startWorkspaceWatcher } from "./backend/watcher";
import { WorkspaceService } from "./backend/workspace";
import { createHandlers, type NativeBridge } from "./handlers";
import { applyVibrancy, setContentMinSize, setHasShadow } from "./window-effects";

const DEV_SERVER_PORT = 5173;
const DEV_SERVER_URL = `http://localhost:${DEV_SERVER_PORT}`;

// Writer's tauri.conf.json: 1200x800, min 800x500, hidden until the
// frontend reports its first render.
const WINDOW_SIZE = { width: 1200, height: 800 };
const MIN_SIZE = { width: 800, height: 500 };
const SHOW_FALLBACK_MS = 3000;

// Traffic lights, absolute (close button's top-left, in points from the
// window's top-left). Writer's Tauri `trafficLightPosition {x: 20, y: 29}`
// centers the 14pt buttons on the 56px chrome row (App.css:
// --chrome-control-height 32 + 2 * --chrome-control-padding 12), the same
// row the sidebar toggle is centered in: center 28 -> top 28 - 7 = 21.
// Electrobun's `trafficLightOffset` is relative to the macOS default (9, 9),
// so the absolute setter is used instead; it is re-applied on resize and
// fullscreen changes.
const TRAFFIC_LIGHTS = { x: 20, y: 21 };

// -- App-wide services --

const dataDir = Utils.paths.userData;
const store = new AppDataStore(dataDir);
console.log(`App data: ${dataDir}`);
const assets = startAssetServer();

// Check if Vite dev server is running for HMR
async function getMainViewUrl(): Promise<string> {
  const channel = await Updater.localInfo.channel();
  if (channel === "dev") {
    try {
      await fetch(DEV_SERVER_URL, { method: "HEAD" });
      console.log(`HMR enabled: Using Vite dev server at ${DEV_SERVER_URL}`);
      return DEV_SERVER_URL;
    } catch {
      console.log("Vite dev server not running. Run 'hutch run dev:hmr' for HMR support.");
    }
  }
  return "views://mainview/index.html";
}

const baseUrl = await getMainViewUrl();
/** The webview reads `assetBase` synchronously for `convertFileSrc`. */
const viewUrl = `${baseUrl}${baseUrl.includes("?") ? "&" : "?"}assetBase=${encodeURIComponent(assets.base)}`;

// Context-menu clicks are app-global in Electrobun; route them to the window
// that opened the menu.
let contextMenuOwner: ((action: string) => void) | null = null;
ContextMenu.on("context-menu-clicked", (event) => {
  const { action } = (event as { data: { action: string } }).data;
  contextMenuOwner?.(action);
});

function createAppWindow() {
  const state = new WindowState(new Settings(dataDir));
  let win: BrowserWindow | null = null;

  const emit = <K extends keyof WebviewMessages>(name: K, payload: WebviewMessages[K]) => {
    (rpc.send as unknown as Record<string, (p: unknown) => void>)[name](payload);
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
    openFileDialog: (opts) => Utils.openFileDialog(opts),
    showContextMenu: (items) => {
      contextMenuOwner = (action) => emit("context_menu_clicked", { action });
      ContextMenu.showContextMenu(items);
    },
    closeWindow: () => win?.close(),
  };

  const watcherEvents = {
    fileChanged: (event: WebviewMessages["fs:file-changed"]) => emit("fs:file-changed", event),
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
        windowState.watcher = startWorkspaceWatcher(windowState, root, epoch, watcherEvents);
      },
    },
  );

  let shown = false;
  const show = (reason: "ready" | "fallback") => {
    if (shown || !win) return;
    shown = true;
    console.log(`Showing window (${reason})`);
    win.show();
    win.activate();
  };

  const rpc = BrowserView.defineRPC<AppRPC>({
    maxRequestTime: Infinity,
    handlers: {
      requests: createHandlers(state, { store, workspace, native, emit }),
      messages: {
        ready: () => show("ready"),
      },
    },
  });

  win = new BrowserWindow({
    title: "",
    url: viewUrl,
    rpc,
    titleBarStyle: "hiddenInset",
    transparent: true,
    hidden: true,
    frame: { ...WINDOW_SIZE },
  });
  win.center();
  win.setWindowButtonPosition(TRAFFIC_LIGHTS.x, TRAFFIC_LIGHTS.y);
  applyVibrancy(win);
  setHasShadow(win, true);
  setContentMinSize(win, MIN_SIZE.width, MIN_SIZE.height);
  setTimeout(() => show("fallback"), SHOW_FALLBACK_MS);
  return { win, state };
}

createAppWindow();
