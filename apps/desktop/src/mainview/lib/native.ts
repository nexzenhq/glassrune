// Webview side of the Electrobun bridge. Replaces every `@tauri-apps/*`
// import Writer had:
//
//   @tauri-apps/api/core            -> invoke, convertFileSrc
//   @tauri-apps/api/event           -> listen
//   @tauri-apps/api/menu/*, dpi     -> Menu, MenuItem, CheckMenuItem,
//                                      PredefinedMenuItem, Submenu, LogicalPosition
//   @tauri-apps/plugin-dialog       -> open
//   @tauri-apps/plugin-clipboard-*  -> writeText, readText
//   @tauri-apps/plugin-store        -> load
//   @tauri-apps/plugin-opener       -> openUrl, openPath
//   @tauri-apps/api/window          -> notifyReady, closeCurrentWindow
//
// The shims keep Tauri's call shapes so the ported components only change
// their import path. Per-command wrappers live in `./ipc.ts`.

import type { Electroview as ElectroviewClass } from "electrobun/view";
import type {
	AppRPC,
	BunMessageName,
	BunMessages,
	BunRequestName,
	BunRequestParams,
	BunRequestResponse,
	DialogOpenOptions,
	NativeMenuItem,
	WebviewMessageName,
	WebviewMessages,
	WebviewRequests,
} from "../../shared/rpc";

// -- Transport --

type Listener = (event: { event: string; id: number; payload: unknown }) => void;

const listeners = new Map<string, Set<Listener>>();

function dispatch(name: string, payload: unknown) {
	if (name === "context_menu_clicked") {
		runMenuAction((payload as WebviewMessages["context_menu_clicked"]).action);
		return;
	}
	const set = listeners.get(name);
	if (!set) return;
	// Copied because a listener may unsubscribe itself or add others while we iterate.
	// oxlint-disable-next-line unicorn/no-useless-spread
	for (const listener of [...set]) listener({ event: name, id: 0, payload });
}

let flushHandler: () => Promise<boolean> = async () => true;

/** What to run when the main process is about to close this window. */
export function setFlushHandler(handler: () => Promise<boolean>) {
	flushHandler = handler;
}

type RemoteEditHandler = (
	edit: WebviewRequests["accept_remote_edit"]["params"],
) => WebviewRequests["accept_remote_edit"]["response"];
let remoteEditHandler: RemoteEditHandler = () => "not-open";

/** How the editor takes a file that sync is about to replace. */
export function setRemoteEditHandler(handler: RemoteEditHandler) {
	remoteEditHandler = handler;
}

function createRpc(Electroview: typeof ElectroviewClass) {
	return Electroview.defineRPC<AppRPC>({
		// Tauri's invoke has no timeout; dialogs and big workspace walks can
		// legitimately take longer than Electrobun's 1s default.
		maxRequestTime: Infinity,
		handlers: {
			requests: {
				flush_saves: () => flushHandler(),
				accept_remote_edit: (edit) => remoteEditHandler(edit),
			},
			messages: {
				"*": (name, payload) => dispatch(String(name), payload),
			},
		},
	});
}

type Rpc = ReturnType<typeof createRpc>;
let rpcPromise: Promise<Rpc> | null = null;

/** Lazily attach to the Electrobun host. `electrobun/view` reads
 *  `window.__electrobun*` at import time, so it is imported on first use:
 *  importing this module in tests or a plain browser tab stays side-effect
 *  free. */
function getRpc(): Promise<Rpc> {
	if (rpcPromise) return rpcPromise;
	if (typeof window === "undefined" || !("__electrobun" in window)) {
		return Promise.reject(
			new Error("Electrobun bridge unavailable (not running inside Glassrune)"),
		);
	}
	rpcPromise = import("electrobun/view").then(({ Electroview }) => {
		const rpc = createRpc(Electroview);
		new Electroview({ rpc });
		return rpc;
	});
	return rpcPromise;
}

export function sendMessage<K extends BunMessageName>(
	name: K,
	...args: undefined extends BunMessages[K]
		? [payload?: BunMessages[K]]
		: [payload: BunMessages[K]]
): void {
	void getRpc()
		.then((rpc) => {
			const send = rpc.send as unknown as Record<string, (p?: unknown) => void>;
			send[name]?.(args[0]);
		})
		.catch(() => {});
}

// -- @tauri-apps/api/core --

export function invoke<K extends BunRequestName>(
	command: K,
	...args: undefined extends BunRequestParams<K>
		? [params?: BunRequestParams<K>]
		: [params: BunRequestParams<K>]
): Promise<BunRequestResponse<K>> {
	return getRpc()
		.then((rpc) => {
			const request = rpc.request as unknown as (
				method: string,
				params: unknown,
			) => Promise<BunRequestResponse<K>>;
			return request(command, args[0] ?? {});
		})
		.catch((error: unknown) => {
			// Tauri rejected with the serialized AppError, a plain string
			// ("Not found: /x"); keep that shape for the ported call sites.
			throw error instanceof Error ? error.message : error;
		});
}

/** Loopback asset server base, passed by Bun in the page URL
 *  (`?assetBase=`), standing in for Tauri's asset protocol. */
const assetBase =
	typeof location === "undefined"
		? null
		: new URLSearchParams(location.search).get("assetBase");

/** Map an absolute path to a URL the webview can load. */
export function convertFileSrc(path: string): string {
	if (!assetBase) return `file://${encodeURI(path)}`;
	return `${assetBase}/${encodeURIComponent(path)}`;
}

// -- @tauri-apps/api/event --

export type UnlistenFn = () => void;
export interface Event<T> {
	event: string;
	id: number;
	payload: T;
}

/** Event names are typed in `AppRPC["webview"]["messages"]`; like Tauri's
 *  `listen`, any string is accepted (menu events are registered by name). */
export function listen<T = WebviewMessages[WebviewMessageName]>(
	event: WebviewMessageName | (string & {}),
	handler: (event: Event<T>) => void,
): Promise<UnlistenFn> {
	// Attach early so host events aren't missed. Without a host the listener
	// simply never fires; subscribing must not throw.
	getRpc().catch(() => {});
	const listener = handler as Listener;
	let set = listeners.get(event);
	if (!set) {
		set = new Set();
		listeners.set(event, set);
	}
	set.add(listener);
	return Promise.resolve(() => {
		listeners.get(event)?.delete(listener);
	});
}

// -- @tauri-apps/api/window --

/** Tell Bun the first render is done so it can show the hidden window
 *  (replaces `getCurrentWindow().show()`). */
export async function notifyReady(): Promise<void> {
	(await getRpc()).send.ready();
}

/** Electrobun drag regions only start a window move on mousedown, so the
 *  title-bar double-click (zoom / minimize) is forwarded to Bun. Uses the
 *  second mousedown's click count because the native move can swallow the
 *  mouseup that a `dblclick` event needs. */
export function installTitleBarDoubleClick(): void {
	document.addEventListener("mousedown", (event) => {
		if (event.button !== 0 || event.detail !== 2) return;
		const target = event.target instanceof Element ? event.target : null;
		if (!target?.closest(".electrobun-webkit-app-region-drag")) return;
		if (target.closest(".electrobun-webkit-app-region-no-drag")) return;
		void getRpc().then((rpc) => rpc.send.title_bar_double_click());
	});
}

export function closeCurrentWindow(): Promise<void> {
	return invoke("window_close");
}

export function minimizeCurrentWindow(): Promise<void> {
	return invoke("window_minimize");
}

export function toggleMaximizeCurrentWindow(): Promise<void> {
	return invoke("window_toggle_maximize");
}

export function quitApp(): Promise<void> {
	return invoke("app_quit");
}

// -- @tauri-apps/plugin-dialog --

export function open(
	options: DialogOpenOptions & { multiple?: false },
): Promise<string | null>;
export function open(
	options: DialogOpenOptions & { multiple: true },
): Promise<string[] | null>;
export function open(options: DialogOpenOptions): Promise<string | string[] | null> {
	return invoke("dialog_open", options);
}

// -- @tauri-apps/plugin-clipboard-manager --

export function writeText(text: string): Promise<void> {
	return invoke("clipboard_write_text", { text });
}

export async function readText(): Promise<string> {
	return (await invoke("clipboard_read_text")) ?? "";
}

// -- @tauri-apps/plugin-opener --

export function openUrl(url: string): Promise<void> {
	return invoke("opener_open_url", { url });
}

export function openPath(path: string): Promise<void> {
	return invoke("opener_open_path", { path });
}

// -- @tauri-apps/plugin-store --

export interface Store {
	get<T>(key: string): Promise<T | undefined>;
	set(key: string, value: unknown): Promise<void>;
	save(): Promise<void>;
}

/** Writer only ever used `autoSave: true`, so every `set` persists on the
 *  Bun side and `save` is a no-op. */
export async function load(
	file: string,
	_options?: { defaults?: Record<string, unknown>; autoSave?: boolean },
): Promise<Store> {
	return {
		async get<T>(key: string) {
			return ((await invoke("store_get", { file, key })) ?? undefined) as T | undefined;
		},
		set(key: string, value: unknown) {
			return invoke("store_set", { file, key, value });
		},
		async save() {},
	};
}

// -- @tauri-apps/api/menu (context menus) --

type MenuAction = (id: string) => void;
type MenuEntry = MenuItem | CheckMenuItem | PredefinedMenuItem | Submenu;

let menuSeq = 0;
let menuActions = new Map<string, () => void>();

function runMenuAction(action: string) {
	menuActions.get(action)?.();
}

export class LogicalPosition {
	constructor(
		public x: number,
		public y: number,
	) {}
}

export class MenuItem {
	private constructor(
		readonly id: string,
		readonly text: string,
		readonly action: MenuAction | undefined,
		readonly enabled: boolean,
		readonly accelerator: string | undefined,
	) {}

	static async new(opts: {
		id?: string;
		text: string;
		action?: MenuAction;
		enabled?: boolean;
		accelerator?: string;
	}): Promise<MenuItem> {
		return new MenuItem(
			opts.id ?? opts.text,
			opts.text,
			opts.action,
			opts.enabled ?? true,
			opts.accelerator,
		);
	}
}

export class CheckMenuItem {
	private constructor(
		readonly id: string,
		readonly text: string,
		readonly checked: boolean,
		readonly action: MenuAction | undefined,
		readonly enabled: boolean,
		readonly accelerator: string | undefined,
	) {}

	static async new(opts: {
		id?: string;
		text: string;
		checked?: boolean;
		action?: MenuAction;
		enabled?: boolean;
		accelerator?: string;
	}): Promise<CheckMenuItem> {
		return new CheckMenuItem(
			opts.id ?? opts.text,
			opts.text,
			opts.checked ?? false,
			opts.action,
			opts.enabled ?? true,
			opts.accelerator,
		);
	}
}

export class PredefinedMenuItem {
	private constructor(readonly item: "Separator") {}

	/** Writer only uses the separator; other predefined items would need
	 *  Electrobun menu roles and are rejected until something needs them. */
	static async new(opts: { item: "Separator" }): Promise<PredefinedMenuItem> {
		if (opts.item !== "Separator") {
			throw new Error(`Unsupported predefined menu item: ${String(opts.item)}`);
		}
		return new PredefinedMenuItem(opts.item);
	}
}

export class Submenu {
	private constructor(
		readonly id: string,
		readonly text: string,
		readonly items: MenuEntry[],
		readonly enabled: boolean,
	) {}

	static async new(opts: {
		id?: string;
		text: string;
		items: MenuEntry[];
		enabled?: boolean;
	}): Promise<Submenu> {
		return new Submenu(opts.id ?? opts.text, opts.text, opts.items, opts.enabled ?? true);
	}
}

export class Menu {
	private constructor(readonly items: MenuEntry[]) {}

	static async new(opts: { items: MenuEntry[] }): Promise<Menu> {
		return new Menu(opts.items);
	}

	/** Pops the menu up at the cursor. Electrobun has no position argument,
	 *  so `at` is ignored (every Writer call site opens at the pointer). Unlike
	 *  Tauri, this resolves as soon as the menu is shown, not when it closes. */
	async popup(_at?: LogicalPosition): Promise<void> {
		const seq = ++menuSeq;
		const actions = new Map<string, () => void>();
		let n = 0;

		const serialize = (entries: MenuEntry[]): NativeMenuItem[] =>
			entries.map((entry) => {
				if (entry instanceof PredefinedMenuItem) return { type: "separator" };
				if (entry instanceof Submenu) {
					return {
						type: "item",
						label: entry.text,
						enabled: entry.enabled,
						submenu: serialize(entry.items),
					};
				}
				const action = `m${seq}:${n++}`;
				const run = entry.action;
				if (run) actions.set(action, () => run(entry.id));
				return {
					type: "item",
					label: entry.text,
					action,
					enabled: entry.enabled,
					...(entry instanceof CheckMenuItem ? { checked: entry.checked } : {}),
					...(entry.accelerator ? { accelerator: entry.accelerator } : {}),
				};
			});

		const items = serialize(this.items);
		// Only one context menu is ever open, so the previous menu's callbacks
		// can go.
		menuActions = actions;
		await invoke("show_context_menu", { items });
	}
}
