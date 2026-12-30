// Bridge must load first so EXCALIDRAW_ASSET_PATH is set before Excalidraw registers fonts.
import { connectBridge } from "@/lib/canvas/bridge";
import "@excalidraw/excalidraw/index.css";
import "./canvas.css";
import {
	useCallback,
	useEffect,
	useEffectEvent,
	useLayoutEffect,
	useMemo,
	useRef,
	useState,
	type ComponentProps,
	type DragEvent,
	type KeyboardEvent,
	type MouseEvent,
} from "react";
import { createPortal } from "react-dom";
import { Excalidraw, useHandleLibrary } from "@excalidraw/excalidraw";
import {
	createGoogleFontProvider,
	createGoogleFontResolver,
	GOOGLE_FONT_PROVIDER_KEY,
	registerFontResolvers,
} from "@excalidraw/excalidraw/fonts/google";
import type { ClipboardData } from "@excalidraw/excalidraw/clipboard";
import type { ExcalidrawImperativeAPI, UIOptions } from "@excalidraw/excalidraw/types";
import { toElementLink } from "@glassrune/canvas-share/links";
import { Logout01Icon } from "@hugeicons/core-free-icons";
import { showEditorNotice } from "@/components/editor-area/editor-notice-store";
import { Button } from "@/components/ui/button";
import { useIsDark } from "@/hooks/use-theme";
import { useWorkspaceRoot } from "@/hooks/use-workspace";
import { takePendingJoin, takePendingNotes } from "@/lib/boards";
import {
	backgroundOf,
	getBoardFile,
	isGridOn,
	parseBoard,
	recallView,
	rememberView,
	toBinaryFiles,
	toSceneElements,
	type BoardDocument,
	type BoardSnapshot,
} from "@/lib/canvas/board-file";
import {
	BoardContext,
	createBoardStore,
	useBoard,
	useCanvasPrefs,
	type BoardStore,
} from "@/lib/canvas/board-store";
import { createCanvasSession, type CanvasSession } from "@/lib/canvas/controller";
import { connectLibrary, libraryAdapter, syncLibrary } from "@/lib/canvas/library";
import { createSitesManager, type UnderlaySite } from "@/lib/canvas/live";
import {
	canvasFiles,
	droppedUrl,
	getCanvasDrag,
	hasCanvasDrag,
	hasDroppable,
	imageFiles,
} from "@/lib/canvas/media";
import { toBackdropColor, toPastedLinks } from "@/lib/canvas/site-data";
import { isMac } from "@/lib/platform";
import { openUrl } from "@/lib/native";
import { flushSaves } from "@/lib/save";
import { takeDroppedImages } from "@/lib/site-views";
import { useEditorStore } from "@/stores/editor-store";
import { BarIcon } from "./bar-ui";
import { BottomBar } from "./bottom-bar";
import { Commands } from "./commands";
import { ContextBar } from "./context-bar";
import { ExportDialog } from "./export-dialog";
import { ShareDialog } from "./share-dialog";
import { SiteCard, SiteLinks } from "./site-layer";
import { Tray } from "./tray";

const UI_OPTIONS: Partial<UIOptions> = {
	// Our bars adapt to a narrow window, so its own compact layouts never show.
	getFormFactor: () => "desktop",
	canvasActions: {
		changeViewBackgroundColor: false,
		clearCanvas: true,
		export: false,
		loadScene: false,
		saveAsImage: false,
		saveToActiveFile: false,
		toggleTheme: false,
	},
};
const googleFonts = createGoogleFontProvider();
const FONT_PROVIDERS = { [GOOGLE_FONT_PROVIDER_KEY]: googleFonts };
registerFontResolvers({ [GOOGLE_FONT_PROVIDER_KEY]: createGoogleFontResolver() });
const renderEmbeddable = () => <></>;
/** Excalidraw's own links, as in its help and library, open in the browser. A link on
 *  an item goes through `onLinkOpen`. */
const handleWebLink = (event: MouseEvent) => {
	const link = event.target instanceof Element && event.target.closest("a[target]");
	if (!(link instanceof HTMLAnchorElement) || !/^https?:$/.test(link.protocol)) return;
	if (link.closest(".excalidraw-hyperlinkContainer")) return;
	event.preventDefault();
	event.stopPropagation();
	void openUrl(link.href);
};
const isTyping = ({ target }: Pick<Event, "target">) =>
	target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement;

type InitialData = Awaited<
	Exclude<ComponentProps<typeof Excalidraw>["initialData"], (() => unknown) | undefined>
>;

export default function CanvasPane({
	path,
	isActive,
}: {
	path: string;
	isActive: boolean;
}) {
	const fileId = useEditorStore((s) => {
		const f = s.openFiles.get(path);
		return f && !f.isLoading ? f.id : undefined;
	});
	const [wasActive, setWasActive] = useState(isActive);
	if (isActive && !wasActive) setWasActive(true);
	return (
		<div
			data-pane
			className={
				isActive
					? "relative z-10 h-full"
					: "pointer-events-none invisible absolute inset-0"
			}
		>
			{wasActive && fileId !== undefined && (
				<Board key={fileId} fileId={fileId} isActive={isActive} />
			)}
		</div>
	);
}

const readOpened = (fileId: number) => {
	const file = getBoardFile(fileId);
	const board = parseBoard(file?.content ?? "");
	if (!board) return null;
	return {
		board,
		store: createBoardStore(backgroundOf(board)),
		snapshot: file
			? ({
					content: file.content,
					diskContent: file.diskContent,
					reloadVersion: file.reloadVersion,
					isDirty: file.isDirty,
				} satisfies BoardSnapshot)
			: undefined,
	};
};

const Board = ({ fileId, isActive }: { fileId: number; isActive: boolean }) => {
	const [opened, setOpened] = useState(() => readOpened(fileId));
	const [isReadable, setIsReadable] = useState(true);
	const version = useEditorStore(() => getBoardFile(fileId)?.reloadVersion);
	const [readVersion, setReadVersion] = useState(version);
	if (!opened && version !== readVersion) {
		setReadVersion(version);
		const next = readOpened(fileId);
		if (next) setOpened(next);
	}
	return (
		<>
			{opened && (
				<BoardContext value={opened.store}>
					<CanvasEditor
						fileId={fileId}
						board={opened.board}
						snapshot={opened.snapshot}
						store={opened.store}
						isActive={isActive}
						onReadable={setIsReadable}
					/>
				</BoardContext>
			)}
			{(!opened || !isReadable) && (
				<div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-1 bg-[color-mix(in_srgb,var(--bg-base)_70%,transparent)] px-6 text-center">
					<p className="text-[15px] text-[var(--text-primary)]">
						This file isn't a canvas Glassrune can read.
					</p>
					<p className="text-[13px] text-[var(--text-muted)]">
						Nothing in it was changed. The canvas shows once the file is fixed.
					</p>
				</div>
			)}
		</>
	);
};

function CanvasEditor({
	fileId,
	board,
	snapshot,
	store,
	isActive,
	onReadable,
}: {
	fileId: number;
	board: BoardDocument;
	snapshot?: BoardSnapshot;
	store: BoardStore;
	isActive: boolean;
	onReadable: (readable: boolean) => void;
}) {
	const isDark = useIsDark();
	const hasWorkspace = useWorkspaceRoot() !== null;
	const [sitesManager] = useState(createSitesManager);
	const initialDataRef = useRef<(() => InitialData) | undefined>(undefined);
	initialDataRef.current ??= () => {
		const elements = toSceneElements(board.elements);
		const view = recallView(getBoardFile(fileId)?.path ?? "");
		return {
			elements,
			files: Object.fromEntries(toBinaryFiles(board).map((f) => [f.id, f])),
			appState: {
				viewBackgroundColor: "transparent",
				gridModeEnabled: isGridOn(board),
				...(view && {
					scrollX: view.scrollX,
					scrollY: view.scrollY,
					zoom: { value: view.zoom },
				}),
			} as NonNullable<InitialData>["appState"],
			scrollToContent: !view && elements.length > 0,
		};
	};
	const [sites, setSites] = useState<UnderlaySite[]>([]);
	const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
	useHandleLibrary({ excalidrawAPI: api, adapter: libraryAdapter });
	useEffect(() => (api ? connectLibrary(api) : undefined), [api]);
	const [isDragging, setIsDragging] = useState(false);
	const interactiveId = useBoard((ui) => ui.interactiveId);
	const nativeUi = useBoard((ui) => ui.nativeUi);
	const isSiteSelected = useBoard((ui) => ui.selection.site !== undefined);
	const background = useBoard((ui) => ui.background);
	const isShared = useBoard((ui) => ui.share !== null);
	const isGuestViewing = useBoard((ui) => ui.share?.canEdit === false);
	const following = useBoard((ui) => ui.following);
	const showEmpty = useBoard(
		({ controller, empty, tool }) => controller !== null && empty && tool === "selection",
	);
	const [contextBar, setContextBar] = useState<HTMLDivElement | null>(null);
	// In Excalidraw's tree, as the context bar shows some of its controls.
	const editorChildren = useMemo(
		() => (
			<>
				<Commands />
				{contextBar && createPortal(<ContextBar />, contextBar)}
			</>
		),
		[contextBar],
	);
	const rootRef = useRef<HTMLDivElement>(null);
	const backdropRef = useRef<HTMLDivElement>(null);
	const sessionRef = useRef<CanvasSession | null>(null);
	const plainPasteAt = useRef(0);
	const isPastingText = useRef(false);
	const getIsDark = useEffectEvent(() => isDark);
	const reportReadable = useEffectEvent(onReadable);

	const setSitesLayer = useCallback(
		(layer: HTMLDivElement | null) => (layer ? sitesManager.addLayer(layer) : undefined),
		[sitesManager],
	);

	// Before Excalidraw empties itself, so that the last change still goes out.
	useLayoutEffect(() => () => sessionRef.current?.controller.stopSharing(), []);

	useEffect(() => {
		const root = rootRef.current;
		const backdrop = backdropRef.current;
		const container = root?.querySelector<HTMLElement>(".excalidraw");
		if (!api || !root || !backdrop || !container) return;

		const bridge = connectBridge(api, container);
		const session = createCanvasSession({
			fileId,
			document: board,
			snapshot,
			api,
			store,
			root,
			backdrop,
			container,
			bridge,
			sites: sitesManager,
			isDark: () => getIsDark(),
			onSites: setSites,
			onReadable: (readable) => reportReadable(readable),
		});
		sessionRef.current = session;
		store.setState({ controller: session.controller, nativeUi: bridge === null });
		const { scrollX, scrollY, zoom } = api.getAppState();
		session.handleView(scrollX, scrollY, zoom.value);
		session.notifyChange();

		const path = getBoardFile(fileId)?.path;
		const link = path && takePendingJoin(path);
		if (link) session.controller.join(link);
		const notes = path && takePendingNotes(path);
		if (notes)
			void session.controller
				.addLibraryItems(notes.map((n) => ({ kind: "note", ...n })))
				.then(session.controller.zoomToFit);

		const onPaste = (e: ClipboardEvent) => {
			if (!container.contains(document.activeElement) || isTyping(e)) return;
			const images = imageFiles(e.clipboardData);
			if (images.length === 0) return;
			e.preventDefault();
			e.stopPropagation();
			void session.controller.addFiles(images);
		};
		// Clicking outside the canvas (e.g. sidebar or tabs) exits live-site interaction.
		const onOutsideDown = ({ target }: PointerEvent) => {
			if (!root.contains(target as Node)) session.controller.stopInteracting();
		};
		window.addEventListener("pointerdown", onOutsideDown, true);
		window.addEventListener("paste", onPaste, true);
		root.addEventListener("pointermove", session.handlePointerMove);
		root.addEventListener("pointerleave", session.handlePointerLeave);
		return () => {
			root.removeEventListener("pointermove", session.handlePointerMove);
			root.removeEventListener("pointerleave", session.handlePointerLeave);
			window.removeEventListener("paste", onPaste, true);
			window.removeEventListener("pointerdown", onOutsideDown, true);
			const last = getBoardFile(fileId)?.path;
			if (last) rememberView(last, sitesManager.getView());
			session.destroy();
			sessionRef.current = null;
			store.setState(store.getInitialState());
		};
	}, [api, board, fileId, snapshot, store, sitesManager]);

	useEffect(() => {
		const session = sessionRef.current;
		if (!api || !session || !isActive) return;
		session.setActive(true);
		session.controller.focus();
		takeDroppedImages(true);
		return () => {
			session.controller.stopInteracting();
			session.setActive(false);
			session.commit();
			takeDroppedImages(false);
		};
	}, [api, isActive]);

	useEffect(() => sessionRef.current?.themeChanged(), [isDark]);

	const handlePaste = (data: ClipboardData) => {
		isPastingText.current = data.elements === undefined;
		setTimeout(() => (isPastingText.current = false));
		const links =
			Date.now() - plainPasteAt.current < 100 || data.elements
				? []
				: toPastedLinks(data.text ?? "");
		if (links.length === 0) return true;
		void sessionRef.current?.controller.addLinks(links);
		return false;
	};

	const handleKeyDown = (event: KeyboardEvent) => {
		const session = sessionRef.current;
		if (!session) return;
		const { controller } = session;
		const cmd = isMac ? event.metaKey : event.ctrlKey;
		const key = event.key.toLowerCase();
		const stop = (fn?: () => void) => {
			event.preventDefault();
			event.stopPropagation();
			fn?.();
		};
		if (cmd && key === "v") plainPasteAt.current = event.shiftKey ? Date.now() : 0;
		if (cmd && key === "p")
			return stop(() =>
				window.dispatchEvent(new KeyboardEvent("keydown", event.nativeEvent)),
			);
		if (cmd && key === "s") return stop(() => void flushSaves());
		if (cmd && key === "o") return stop();
		if (cmd && event.shiftKey && key === "e") return stop(controller.openExport);
		if (isTyping(event)) return;
		if (event.key === "Escape" && interactiveId) return stop(controller.stopInteracting);
		const siteId = interactiveId || session.getSelectedSiteId();
		if (cmd && event.shiftKey && key === "r" && siteId)
			return stop(() => !event.repeat && controller.reloadSite(siteId));
		if (event.shiftKey && event.altKey && event.code === "KeyC")
			return stop(() => void controller.copyAs("png"));
		if (cmd || event.altKey) return;
		if (event.shiftKey && key === "i")
			return stop(() => {
				controller.stopInteracting();
				useCanvasPrefs.setState(({ trayOpen }) => ({ trayOpen: !trayOpen }));
			});
		if (key === "9") return stop(() => controller.setTool("image"));
		if (event.key === "Enter" && siteId && !(event.target instanceof HTMLButtonElement))
			stop(() => controller.activate(siteId));
	};

	// Intercept in capture phase before Excalidraw handles drops with its own defaults.
	const handleDrop = (event: DragEvent) => {
		const controller = sessionRef.current?.controller;
		setIsDragging(false);
		const { dataTransfer: data } = event;
		const item = getCanvasDrag(data);
		if (!controller || (!item && !hasDroppable(data.types))) return;
		event.preventDefault();
		event.stopPropagation();
		const pt = { clientX: event.clientX, clientY: event.clientY };
		const files = canvasFiles(data);
		const url = droppedUrl(data);
		if (item) void controller.addLibraryItems([item], pt);
		else if (files.length > 0) void controller.addFiles(files, pt);
		else if (url) void controller.addImageUrl(url, pt);
		else
			showEditorNotice("Only images, canvases and shape libraries can be dropped here.");
	};

	return (
		<div
			ref={rootRef}
			className="glassrune-canvas @container absolute inset-0"
			data-interacting={interactiveId || undefined}
			data-mac={isMac || undefined}
			data-native-ui={nativeUi || undefined}
			data-site-selected={isSiteSelected || undefined}
			onDoubleClickCapture={(e: MouseEvent) => {
				const s = sessionRef.current;
				const siteId = s?.getSelectedSiteId();
				if (!s || !siteId || !(e.target instanceof HTMLCanvasElement)) return;
				e.stopPropagation();
				s.controller.interact(siteId);
			}}
			onKeyDownCapture={handleKeyDown}
			onClickCapture={handleWebLink}
			onDragOverCapture={(e: DragEvent) => {
				if (!hasCanvasDrag(e.dataTransfer) && !hasDroppable(e.dataTransfer.types)) return;
				e.preventDefault();
				e.dataTransfer.dropEffect = "copy";
				setIsDragging(true);
			}}
			onDragLeaveCapture={(e) => {
				if (!(
					e.relatedTarget instanceof Node && e.currentTarget.contains(e.relatedTarget)
				))
					setIsDragging(false);
			}}
			onDropCapture={handleDrop}
		>
			{/* Inverted in JS instead of a full-screen CSS filter pass on GPU. */}
			<div
				ref={backdropRef}
				className="absolute inset-0"
				style={{ backgroundColor: toBackdropColor(background, isDark) }}
			/>
			<div
				className="absolute inset-0 overflow-hidden"
				onPointerDown={() => sessionRef.current?.controller.stopInteracting()}
			>
				<div ref={setSitesLayer} className="absolute top-0 left-0 size-0 origin-top-left">
					{sites.map((site) => (
						<SiteCard key={site.id} site={site} underlay={sitesManager} />
					))}
				</div>
			</div>
			<div
				className={
					interactiveId ? "pointer-events-none absolute inset-0" : "absolute inset-0"
				}
			>
				<Excalidraw
					onInitialize={setApi}
					initialData={initialDataRef.current}
					theme={isDark ? "dark" : "light"}
					UIOptions={UI_OPTIONS}
					fontProviders={FONT_PROVIDERS}
					onLibraryChange={(items) => {
						if (api) syncLibrary(api, items);
					}}
					libraryReturnUrl="glassrune://library/"
					generateLinkForSelection={toElementLink}
					validateEmbeddable={(link) =>
						!isPastingText.current && /^https?:\/\//i.test(link)
					}
					renderEmbeddable={renderEmbeddable}
					onPaste={handlePaste}
					onLinkOpen={(el, e) => {
						e.preventDefault();
						if (el.link) void sessionRef.current?.openLink(el.link);
					}}
					aiEnabled={false}
					isCollaborating={isShared}
					viewModeEnabled={isGuestViewing || undefined}
					userToFollow={following}
					onUserFollow={(follow) => sessionRef.current?.handleFollow(follow)}
					onPointerUpdate={(update) => sessionRef.current?.handleSharedPointer(update)}
					onChange={(els, state, files) =>
						sessionRef.current?.handleChange(els, state, files)
					}
					onScrollChange={(sx, sy, zoom) =>
						sessionRef.current?.handleView(sx, sy, zoom.value)
					}
				>
					{editorChildren}
				</Excalidraw>
			</div>
			<SiteLinks sites={sites} underlay={sitesManager} />
			{isDragging && (
				<div
					aria-hidden
					className="pointer-events-none absolute inset-2 z-20 rounded-2xl border-2 border-dashed border-[var(--accent)]"
				/>
			)}
			{interactiveId && (
				<div className="pointer-events-none absolute inset-x-4 bottom-18 z-30 flex justify-center">
					<Button
						variant="accent"
						size="sm"
						data-over-sites
						className="pointer-events-auto shadow-lg"
						onClick={() => sessionRef.current?.controller.stopInteracting()}
					>
						<BarIcon icon={Logout01Icon} />
						Done
					</Button>
				</div>
			)}
			{showEmpty && (
				<div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 px-6 pb-16 text-center">
					<p className="text-lg text-[var(--text-secondary)]">An empty canvas</p>
					<p className="max-w-sm text-[13px] text-[var(--text-muted)]">
						{hasWorkspace && "Open Add to drag in notes and images. "}
						Paste a link or an image, or start drawing.
					</p>
				</div>
			)}
			<div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[var(--chrome-drag-height)] bg-linear-to-b from-[color-mix(in_srgb,var(--bg-base)_80%,transparent)] from-50% to-transparent" />
			<div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex flex-col items-center gap-2">
				<div ref={setContextBar} className="contents" />
				<BottomBar />
			</div>
			<Tray />
			<ExportDialog />
			<ShareDialog />
		</div>
	);
}
