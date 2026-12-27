import {
	useCallback,
	useEffect,
	useEffectEvent,
	useRef,
	useState,
	type ComponentProps,
	type DragEvent,
	type KeyboardEvent,
	type MouseEvent,
	type ReactNode,
} from "react";
import { Excalidraw } from "@excalidraw/excalidraw";
import type { ClipboardData } from "@excalidraw/excalidraw/clipboard";
import type { ExcalidrawImperativeAPI, UIOptions } from "@excalidraw/excalidraw/types";
import { Logout01Icon } from "@hugeicons/core-free-icons";
import { showEditorNotice } from "@/components/editor-area/editor-notice-store";
import { Button } from "@/components/ui/button";
import { useIsDark } from "@/hooks/use-theme";
import { takePendingNotes } from "@/lib/boards";
import {
	isGridOn,
	toBinaryFiles,
	toSceneElements,
	type BoardDocument,
} from "@/lib/canvas/board-document";
import { useBoard, useCanvasPrefs, type BoardStore } from "@/lib/canvas/board-store";
import { getBoardFile } from "@/lib/canvas/board-sync";
import { connectBridge } from "@/lib/canvas/bridge";
import { toKnownElements } from "@/lib/canvas/compat";
import { createCanvasSession, type CanvasSession } from "@/lib/canvas/controller";
import { getCanvasDrag, hasCanvasDrag } from "@/lib/canvas/drag";
import { toPastedLinks } from "@/lib/canvas/item-data";
import { pickImages } from "@/lib/canvas/pick-images";
import { droppedUrl, hasDroppable, imageFiles } from "@/lib/canvas/transfer";
import { createUnderlay, type UnderlaySite } from "@/lib/canvas/underlay";
import { recallView, rememberView } from "@/lib/canvas/view-memory";
import { flushSaves } from "@/lib/save";
import { isMac } from "@/lib/platform";
import { takeDroppedImages } from "@/lib/site-views";
import { BarIcon } from "./bar-button";
import { SiteCard } from "./site-card";
import { SiteLinks } from "./site-links";

/** Saving, opening and exporting are ours; sites would be missing from theirs. */
const UI_OPTIONS: Partial<UIOptions> = {
	canvasActions: {
		changeViewBackgroundColor: false,
		clearCanvas: false,
		export: false,
		loadScene: false,
		saveAsImage: false,
		saveToActiveFile: false,
		toggleTheme: false,
	},
};

/** Cmd/Ctrl+Shift+V was just pressed. Excalidraw waits as long for its paste. */
const PLAIN_PASTE_MS = 100;

/** Sites are in the underlay; Excalidraw must never load one itself. */
const renderEmbeddable = () => <></>;

/** Its loaded scene. Excalidraw's own type for this is hard to reach. */
type InitialData = Awaited<
	Exclude<ComponentProps<typeof Excalidraw>["initialData"], (() => unknown) | undefined>
>;

const toInitialData = (board: BoardDocument, path: string): InitialData => {
	const elements = toSceneElements(board.elements);
	const view = recallView(path);
	return {
		elements,
		files: Object.fromEntries(toBinaryFiles(board).map((file) => [file.id, file])),
		appState: {
			// The board's color and the sites are painted beneath.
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

const isTyping = ({ target }: Pick<Event, "target">) =>
	target instanceof HTMLTextAreaElement || target instanceof HTMLInputElement;

interface CanvasEditorProps {
	fileId: number;
	board: BoardDocument;
	store: BoardStore;
	isActive: boolean;
	/** Whether the file still holds a board, after a change elsewhere. */
	onReadable: (readable: boolean) => void;
	/** The bars, over the canvas. */
	children: ReactNode;
}

/** Excalidraw over the sites. Lives as long as its file is open in the tab. */
export function CanvasEditor({
	fileId,
	board,
	store,
	isActive,
	onReadable,
	children,
}: CanvasEditorProps) {
	const isDark = useIsDark();
	const [underlay] = useState(createUnderlay);
	const [initialData] = useState(() =>
		toInitialData(board, getBoardFile(fileId)?.path ?? ""),
	);
	const [sites, setSites] = useState<UnderlaySite[]>([]);
	const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
	const [isDragging, setIsDragging] = useState(false);
	const interactiveId = useBoard((ui) => ui.interactiveId);
	const nativeUi = useBoard((ui) => ui.nativeUi);
	const isSiteSelected = useBoard((ui) => ui.selection.site !== undefined);
	const background = useBoard((ui) => ui.background);
	const rootRef = useRef<HTMLDivElement>(null);
	const backdropRef = useRef<HTMLDivElement>(null);
	const sessionRef = useRef<CanvasSession | null>(null);
	const plainPasteAt = useRef(0);
	/** Set while pasted text is handled, which happens right after `onPaste`. */
	const isPastingText = useRef(false);
	const getIsDark = useEffectEvent(() => isDark);
	const reportReadable = useEffectEvent(onReadable);

	const setSitesLayer = useCallback(
		(layer: HTMLDivElement | null) => (layer ? underlay.addLayer(layer) : undefined),
		[underlay],
	);

	// The session owns timers, listeners and the store the bars read, for as long
	// as this Excalidraw instance lives.
	useEffect(() => {
		const root = rootRef.current;
		const backdrop = backdropRef.current;
		const container = root?.querySelector<HTMLElement>(".excalidraw");
		if (!api || !root || !backdrop || !container) return;

		const bridge = connectBridge(api, container);
		const session = createCanvasSession({
			fileId,
			document: board,
			api,
			store,
			root,
			backdrop,
			container,
			bridge,
			underlay,
			isDark: () => getIsDark(),
			onSites: setSites,
			onReadable: (readable) => reportReadable(readable),
		});
		sessionRef.current = session;
		store.setState({ controller: session.controller, nativeUi: bridge === null });
		// Changes made before the session existed were not heard.
		const { scrollX, scrollY, zoom } = api.getAppState();
		session.handleView(scrollX, scrollY, zoom.value);
		session.notifyChange();
		void session.loadPictures(board.elements.map(({ id }) => id));

		const path = getBoardFile(fileId)?.path;
		const notes = path && takePendingNotes(path);
		if (notes)
			void session.controller
				.addLibraryItems(notes.map((note) => ({ kind: "note", ...note })))
				.then(session.controller.zoomToFit);

		// Ahead of Excalidraw, which would shrink pasted images.
		const handlePaste = (event: ClipboardEvent) => {
			if (!container.contains(document.activeElement) || isTyping(event)) return;
			const images = imageFiles(event.clipboardData);
			if (images.length === 0) return;
			event.preventDefault();
			event.stopPropagation();
			void session.controller.addImages(images);
		};
		// A site in use would take the clicks on whatever opens over it.
		const handleOutsidePointerDown = ({ target }: PointerEvent) => {
			if (!root.contains(target as Node)) session.controller.stopInteracting();
		};
		window.addEventListener("pointerdown", handleOutsidePointerDown, true);
		root.addEventListener("pointermove", session.handlePointerMove);
		root.addEventListener("pointerleave", session.handlePointerLeave);
		window.addEventListener("paste", handlePaste, true);
		return () => {
			root.removeEventListener("pointermove", session.handlePointerMove);
			root.removeEventListener("pointerleave", session.handlePointerLeave);
			window.removeEventListener("paste", handlePaste, true);
			window.removeEventListener("pointerdown", handleOutsidePointerDown, true);
			const last = getBoardFile(fileId)?.path;
			if (last) rememberView(last, underlay.getView());
			session.destroy();
			sessionRef.current = null;
			store.setState(store.getInitialState());
		};
	}, [api, board, fileId, store, underlay]);

	// Live sites are native views, which only the board on screen may show.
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

	/** Whether Excalidraw should go on with it. */
	const handlePaste = (data: ClipboardData) => {
		// Elements from another Excalidraw, made ones this version knows. Changed
		// in place: Excalidraw goes on to paste this same object.
		if (data.elements)
			data.elements = toKnownElements(
				data.elements as unknown as Parameters<typeof toKnownElements>[0],
			) as unknown as typeof data.elements;
		isPastingText.current = data.elements === undefined;
		setTimeout(() => (isPastingText.current = false));

		const isPlain = Date.now() - plainPasteAt.current < PLAIN_PASTE_MS;
		const links = isPlain || data.elements ? [] : toPastedLinks(data.text ?? "");
		if (links.length === 0) return true;
		void sessionRef.current?.controller.addLinks(links);
		return false;
	};

	/** Excalidraw crops an image on these; a site is opened for use instead. */
	const handleDoubleClick = (event: MouseEvent) => {
		const session = sessionRef.current;
		const siteId = session?.getSelectedSiteId();
		if (!session || !siteId || !(event.target instanceof HTMLCanvasElement)) return;
		event.stopPropagation();
		session.controller.interact(siteId);
	};

	const handleKeyDown = (event: KeyboardEvent) => {
		const session = sessionRef.current;
		if (!session) return;
		const { controller } = session;
		const hasCommand = isMac ? event.metaKey : event.ctrlKey;
		const key = event.key.toLowerCase();
		const intercept = (action?: () => void) => {
			event.preventDefault();
			event.stopPropagation();
			action?.();
		};

		if (hasCommand && key === "v") plainPasteAt.current = event.shiftKey ? Date.now() : 0;
		// The app's own search. Excalidraw only shows a hint about its own there.
		if (hasCommand && key === "p")
			return intercept(() =>
				window.dispatchEvent(new KeyboardEvent("keydown", event.nativeEvent)),
			);
		// Excalidraw's own files would lose the sites.
		if (hasCommand && key === "s") return intercept(() => void flushSaves());
		if (hasCommand && key === "o") return intercept();
		if (hasCommand && event.shiftKey && key === "e")
			return intercept(() => void controller.exportPng());
		if (isTyping(event)) return;
		if (event.key === "Escape" && interactiveId)
			return intercept(controller.stopInteracting);
		const siteId = interactiveId || session.getSelectedSiteId();
		if (hasCommand && event.shiftKey && key === "r" && siteId)
			return intercept(() => !event.repeat && controller.reloadSite(siteId));
		if (event.shiftKey && event.altKey && event.code === "KeyC")
			return intercept(() => void controller.copyPng());
		if (hasCommand || event.altKey) return;
		if (event.shiftKey && key === "i")
			return intercept(() =>
				useCanvasPrefs.setState(({ trayOpen }) => ({ trayOpen: !trayOpen })),
			);
		if (key === "9")
			return intercept(
				() => void pickImages().then((files) => controller.addImages(files)),
			);
		// A focused button has its own use for it.
		if (event.key === "Enter" && siteId && !(event.target instanceof HTMLButtonElement))
			intercept(() => controller.activate(siteId));
	};

	const handleDragOver = (event: DragEvent) => {
		const { types } = event.dataTransfer;
		if (!hasCanvasDrag(event.dataTransfer) && !hasDroppable(types)) return;
		event.preventDefault();
		event.dataTransfer.dropEffect = "copy";
		setIsDragging(true);
	};

	const handleDragLeave = (event: DragEvent) => {
		// Moving between the canvas's own parts is not leaving it.
		const next = event.relatedTarget;
		if (next instanceof Node && event.currentTarget.contains(next)) return;
		setIsDragging(false);
	};

	/** Ahead of Excalidraw, which opens a dropped scene over the whole board. */
	const handleDrop = (event: DragEvent) => {
		const controller = sessionRef.current?.controller;
		setIsDragging(false);
		const { dataTransfer: data } = event;
		const item = getCanvasDrag(data);
		if (!controller || (!item && !hasDroppable(data.types))) return;
		event.preventDefault();
		event.stopPropagation();

		const point = { clientX: event.clientX, clientY: event.clientY };
		// Bytes in hand beat fetching the link that came with them.
		const images = imageFiles(data);
		const url = droppedUrl(data);
		if (item) void controller.addLibraryItems([item], point);
		else if (images.length > 0) void controller.addImages(images, point);
		else if (url) void controller.addImageUrl(url, point);
		else showEditorNotice("Only images can be dropped on a canvas.");
	};

	return (
		<div
			ref={rootRef}
			className="glassrune-canvas @container absolute inset-0"
			data-interacting={interactiveId || undefined}
			data-mac={isMac || undefined}
			data-native-ui={nativeUi || undefined}
			data-site-selected={isSiteSelected || undefined}
			onDoubleClickCapture={handleDoubleClick}
			onKeyDownCapture={handleKeyDown}
			onDragOverCapture={handleDragOver}
			onDragLeave={handleDragLeave}
			onDropCapture={handleDrop}
		>
			<div
				ref={backdropRef}
				className="excalidraw-color absolute inset-0"
				style={{ backgroundColor: background }}
			/>
			{/* Clicking beside a site that is being used leaves it. */}
			<div
				className="absolute inset-0 overflow-hidden"
				onPointerDown={() => sessionRef.current?.controller.stopInteracting()}
			>
				<div ref={setSitesLayer} className="absolute top-0 left-0 size-0 origin-top-left">
					{sites.map((site) => (
						<SiteCard key={site.id} site={site} underlay={underlay} />
					))}
				</div>
			</div>
			<div
				className={
					interactiveId ? "pointer-events-none absolute inset-0" : "absolute inset-0"
				}
			>
				<Excalidraw
					excalidrawAPI={setApi}
					initialData={initialData}
					theme={isDark ? "dark" : "light"}
					UIOptions={UI_OPTIONS}
					viewModeEnabled={false}
					zenModeEnabled={false}
					// A link edited in Excalidraw can be any; pasted ones never get this far.
					validateEmbeddable={(link) =>
						!isPastingText.current && /^https?:\/\//i.test(link)
					}
					renderEmbeddable={renderEmbeddable}
					onPaste={handlePaste}
					onLinkOpen={(element, event) => {
						event.preventDefault();
						if (element.link) void sessionRef.current?.openLink(element.link);
					}}
					aiEnabled={false}
					onChange={(elements, appState, files) =>
						sessionRef.current?.handleChange(elements, appState, files)
					}
					onScrollChange={(scrollX, scrollY, zoom) =>
						sessionRef.current?.handleView(scrollX, scrollY, zoom.value)
					}
				/>
			</div>
			<SiteLinks sites={sites} underlay={underlay} />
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
			{children}
		</div>
	);
}
