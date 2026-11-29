import {
  BrowserView,
  BrowserWindow,
  ContextMenu,
  Updater,
  Utils,
  type ApplicationMenuItemConfig,
} from "electrobun/main";
import settingsSchema from "../../shared/settings.schema.json";
import type {
  AppRPC,
  BunRequestName,
  BunRequestParams,
  BunRequestResponse,
  NativeMenuItem,
  StartupState,
} from "../shared/rpc";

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

// -- Settings defaults (Writer's config.rs::default_settings) --

type SettingDef = { key: string; default: unknown };

const defaultSettings: Record<string, unknown> = Object.fromEntries(
  (settingsSchema.settings as SettingDef[]).map((def) => [def.key, def.default]),
);

// Global settings layer, in memory only. Mirrors config.rs (defaults <-
// global overrides) so the frontend's optimistic writes stick for the
// session. TODO(phase 3): persist to the app data dir and add the
// per-workspace layer.
const globalSettings: Record<string, unknown> = {};

function mergedSettings(): Record<string, unknown> {
  return { ...defaultSettings, ...globalSettings };
}

function assertGlobalScope(scope: string) {
  // Writer errors the same way when no workspace config path exists, and no
  // workspace can be open until phase 3.
  if (scope === "workspace") throw new Error("no workspace config path");
}

// -- Request handlers --

type Handlers = {
  [K in BunRequestName]: (
    params: BunRequestParams<K>,
  ) => BunRequestResponse<K> | Promise<BunRequestResponse<K>>;
};

function notImplemented(command: string): never {
  throw new Error(`NotImplemented: ${command}`);
}

function stub<K extends BunRequestName>(command: K): Handlers[K] {
  return () => notImplemented(command);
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

const handlers: Handlers = {
  // Telemetry is dropped in Glassrune: never prompt, never send.
  telemetry_should_prompt: () => false,
  telemetry_mark_prompted: () => {},
  telemetry_report_declined: () => {},

  // No recents or restore until phase 3.
  get_startup_state: (): StartupState => ({
    settings: mergedSettings(),
    recent_workspaces: [],
    restore_bundle: null,
    standalone_file: null,
  }),
  get_settings: () => mergedSettings(),
  get_setting: ({ key }) => mergedSettings()[key] ?? null,
  set_setting: ({ key, value, scope }) => {
    assertGlobalScope(scope);
    globalSettings[key] = value;
    return value;
  },
  reset_setting: ({ key, scope }) => {
    assertGlobalScope(scope);
    delete globalSettings[key];
  },

  record_recent_file: stub("record_recent_file"),
  remove_recent_file: stub("remove_recent_file"),
  get_recent_files_global: stub("get_recent_files_global"),
  cli_status: stub("cli_status"),
  install_cli: stub("install_cli"),
  uninstall_cli: stub("uninstall_cli"),
  save_clipboard_image: stub("save_clipboard_image"),
  open_workspace_in_file_manager: stub("open_workspace_in_file_manager"),
  close_workspace: stub("close_workspace"),
  open_workspace_in_terminal: stub("open_workspace_in_terminal"),
  open_workspace: stub("open_workspace"),
  restore_workspace: stub("restore_workspace"),
  get_recent_workspaces: stub("get_recent_workspaces"),
  remove_recent_workspace: stub("remove_recent_workspace"),
  take_pending_open: stub("take_pending_open"),
  open_workspace_in_new_window: stub("open_workspace_in_new_window"),
  open_file_in_standalone_window: stub("open_file_in_standalone_window"),
  watch_standalone_file: stub("watch_standalone_file"),
  save_session: stub("save_session"),
  load_session: stub("load_session"),
  list_system_fonts: stub("list_system_fonts"),
  index_workspace: stub("index_workspace"),
  fuzzy_search: stub("fuzzy_search"),
  find_file_by_name: stub("find_file_by_name"),
  read_directory: stub("read_directory"),
  read_file: stub("read_file"),
  write_file: stub("write_file"),
  read_recent_files: stub("read_recent_files"),
  read_file_entries: stub("read_file_entries"),
  create_file: stub("create_file"),
  create_directory: stub("create_directory"),
  create_sidebar_entry: stub("create_sidebar_entry"),
  rename_entry: stub("rename_entry"),
  delete_entry: stub("delete_entry"),
  file_exists: stub("file_exists"),
  reveal_in_file_manager: stub("reveal_in_file_manager"),

  // -- Plugin / window replacements (thin wrappers over Electrobun APIs) --
  dialog_open: async ({ directory = false, multiple = false, defaultPath, filters }) => {
    // Electrobun's dialog has no title option; Writer's "Open Folder" /
    // "Open File" titles are dropped.
    const paths = (
      await Utils.openFileDialog({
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
  clipboard_write_text: ({ text }) => Utils.clipboardWriteText(text),
  clipboard_read_text: () => Utils.clipboardReadText(),
  store_get: stub("store_get"),
  store_set: stub("store_set"),
  opener_open_url: ({ url }) => {
    Utils.openExternal(url);
  },
  opener_open_path: ({ path }) => {
    Utils.openPath(path);
  },
  window_close: () => mainWindow.close(),
  show_context_menu: ({ items }) => {
    ContextMenu.showContextMenu(toElectrobunMenu(items));
  },
};

const rpc = BrowserView.defineRPC<AppRPC>({
  maxRequestTime: Infinity,
  handlers: {
    requests: handlers,
    messages: {
      ready: () => showMainWindow("ready"),
    },
  },
});

ContextMenu.on("context-menu-clicked", (event) => {
  const { action } = (event as { data: { action: string } }).data;
  rpc.send.context_menu_clicked({ action });
});

// -- Window --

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

const url = await getMainViewUrl();

const mainWindow = new BrowserWindow({
  title: "",
  url,
  rpc,
  titleBarStyle: "hiddenInset",
  transparent: true,
  hidden: true,
  frame: { ...WINDOW_SIZE },
});
mainWindow.center();
mainWindow.setWindowButtonPosition(TRAFFIC_LIGHTS.x, TRAFFIC_LIGHTS.y);

let shown = false;
function showMainWindow(reason: "ready" | "fallback") {
  if (shown) return;
  shown = true;
  console.log(`Showing main window (${reason})`);
  mainWindow.show();
  mainWindow.activate();
}
setTimeout(() => showMainWindow("fallback"), SHOW_FALLBACK_MS);

// Electrobun has no minWidth/minHeight window option, so snap back on
// resize. TODO: replace with a native min size (NSWindow.contentMinSize via
// FFI, phase 2) - this lets the frame dip below the minimum mid-drag.
mainWindow.on("resize", (event) => {
  const { width, height } = (event as { data: { width: number; height: number } }).data;
  if (width >= MIN_SIZE.width && height >= MIN_SIZE.height) return;
  mainWindow.setSize(Math.max(width, MIN_SIZE.width), Math.max(height, MIN_SIZE.height));
});
