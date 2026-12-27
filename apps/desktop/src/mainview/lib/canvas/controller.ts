/**
 * Runs one open board: joins Excalidraw, the sites under it, and its file. The
 * bars and menus only see the `CanvasController` it returns.
 */
import {
	CaptureUpdateAction,
	mutateElement,
	newElementWith,
	viewportCoordsToSceneCoords,
} from "@excalidraw/excalidraw";
import type {
	ExcalidrawElement,
	OrderedExcalidrawElement,
} from "@excalidraw/excalidraw/element/types";
import type {
	AppState,
	BinaryFiles,
	ExcalidrawImperativeAPI,
	NormalizedZoomValue,
} from "@excalidraw/excalidraw/types";
import { getWorkspaceRoot } from "@/hooks/workspace-api";
import { navigateToFile } from "@/hooks/editor-api";
import { showEditorNotice } from "@/components/editor-area/editor-notice-store";
import { copyImage, fileExists, revealInFileManager, saveToDownloads } from "@/lib/ipc";
import { openPath, openUrl, readText } from "@/lib/native";
import { getFileStem, resolveLinkTarget } from "@/lib/paths";
import { setPendingAnchor } from "@/lib/pending-anchor";
import { hasSiteViews } from "@/lib/site-views";
import type { BoardDocument } from "./board-document";
import { syncBoard, type BoardStore } from "./board-store";
import { createBoardSync, getBoardFile } from "./board-sync";
import type { CanvasBridge } from "./bridge";
import type { CanvasController, Point } from "./controller-types";
import { toElements } from "./elements";
import { renderPng } from "./export-png";
import { blobToDataUrl } from "./files";
import { boundsOf, findFreeCenter, layoutAround, type Box } from "./geometry";
import {
	intakeImages,
	intakeImageUrl,
	intakeLibrary,
	intakeLinks,
	isImageLink,
	type Intake,
} from "./intake";
import { isSite, toAdoptedData, toCustomData, toSite } from "./item-data";
import { createItemViews } from "./item-view";
import { createLiveSession } from "./live-session";
import { organizeElements } from "./organize";
import { createPlayerSession } from "./player-session";
import { getPlayer } from "./players";
import { fitPost } from "./post-size";
import { describeSelection, describeStyle } from "./selection";
import { resizeSiteData } from "./site-resize";
import type { Underlay, UnderlaySite } from "./underlay";

const MIN_ZOOM = 0.1;
const MAX_ZOOM = 30;

interface SessionOptions {
	fileId: number;
	document: BoardDocument;
	api: ExcalidrawImperativeAPI;
	store: BoardStore;
	/** The canvas with everything over and under it. */
	root: HTMLElement;
	/** Paints the board's color. */
	backdrop: HTMLElement;
	/** Excalidraw's root element. */
	container: HTMLElement;
	bridge: CanvasBridge | null;
	underlay: Underlay;
	isDark: () => boolean;
	onSites: (sites: UnderlaySite[]) => void;
	/** Whether the file still holds a board, after a change elsewhere. */
	onReadable: (readable: boolean) => void;
}

const plural = (count: number, word: string) =>
	`${count} ${word}${count === 1 ? "" : "s"}`;

const toBase64 = async (blob: Blob) => (await blobToDataUrl(blob)).split(",")[1] ?? "";

const showSaved = (path: string, message: string) =>
	showEditorNotice(message, {
		label: "Show in folder",
		run: () => void revealInFileManager(path),
	});

export const createCanvasSession = ({
	fileId,
	document: board,
	api,
	store,
	root,
	backdrop,
	container,
	bridge,
	underlay,
	isDark,
	onSites,
	onReadable,
}: SessionOptions) => {
	let destroyed = false;

	const setBackground = (background: string) => {
		store.setState({ background });
		// The file follows, as for any other change.
		notifyChange();
	};

	const sync = createBoardSync({
		fileId,
		api,
		document: board,
		getBackground: () => store.getState().background,
		onBackground: (background) => store.setState({ background }),
		onReadable,
	});

	const getSelectedElements = () => {
		const { selectedElementIds } = api.getAppState();
		return api.getSceneElements().filter(({ id }) => selectedElementIds[id]);
	};

	const getSelectedSite = () => {
		const [element, ...others] = getSelectedElements();
		return element && others.length === 0 && isSite(element) ? element : undefined;
	};

	const isPost = (element: ExcalidrawElement) =>
		getPlayer(toSite(element)?.url ?? "")?.provider === "x";

	/** How tall each X post's card is, as it last reported. */
	const cardHeights = new Map<string, number>();
	/** Posts whose card changed, to be made as big. */
	const unfitted = new Set<string>();

	const fitPosts = () => {
		// A drag in progress would be left out of its own undo step.
		if (unfitted.size === 0 || api.getAppState().cursorButton === "down") return;
		const fitted = new Set<string>();
		const elements = api.getSceneElementsIncludingDeleted().map((element) => {
			if (!unfitted.has(element.id) || element.isDeleted || !isPost(element))
				return element;
			const box = fitPost(element, cardHeights.get(element.id));
			if (box.width === element.width && box.height === element.height) return element;
			fitted.add(element.id);
			return newElementWith(element, box);
		});
		unfitted.clear();
		if (fitted.size > 0) sync.applyQuietly(elements, fitted);
	};

	/** A site's name, for its link and the export. */
	const nameSite = (id: string, title: string) => {
		const elements = api.getSceneElementsIncludingDeleted().map((element) => {
			const data = element.id === id ? toSite(element) : null;
			if (!data || data.title || !title) return element;
			const customData = {
				...element.customData,
				...toCustomData({ ...data, title }),
			};
			return newElementWith(element, { customData });
		});
		if (elements.some((element, index) => element !== elementAt(index)))
			sync.applyQuietly(elements, new Set([id]));
	};
	const elementAt = (index: number) => api.getSceneElementsIncludingDeleted()[index];

	const live = createLiveSession({
		api,
		root,
		backdrop,
		store,
		underlay,
		isDark,
		onLoad: nameSite,
		onPostHeight: (id, height) => {
			cardHeights.set(id, height);
			unfitted.add(id);
			fitPosts();
		},
		onKey: (key, id) => {
			if (key === "exit") stopInteracting();
			else live.reload(id);
		},
	});

	// The bridge: what Excalidraw's own API has no way to do

	const pastePlainText = async () => {
		try {
			bridge?.pasteText(await readText());
		} catch (cause) {
			console.warn("Could not read the clipboard.", cause);
			showEditorNotice("The clipboard couldn't be read.");
		}
	};

	bridge?.addMenuItems([
		{
			name: "reloadSite",
			isShown: () => {
				const site = getSelectedSite();
				return site !== undefined && live.canBeLive(site.id);
			},
			onSelect: () => {
				const site = getSelectedSite();
				if (site) live.reload(site.id);
			},
		},
		{ name: "pastePlainText", after: "paste", onSelect: () => void pastePlainText() },
	]);

	bridge?.takeOverItems({
		isItem: isSite,
		isPlayer: (element) => getPlayer(toSite(element)?.url ?? "") !== null,
		onPlayerClick: (id) => players.handleClick(id),
		toView: createItemViews(),
	});

	// Excalidraw's own rule: Shift keeps an element's shape, and frees an image's.
	bridge?.setResizeHandler((originals, handle, shiftKey) => {
		const selected = getSelectedElements();
		for (const post of selected.filter(isPost)) {
			const start = originals.get(post.id);
			const { width } = fitPost(post, undefined);
			// As wide as before, it keeps its height: undone, its card wouldn't
			// report again. One that changed meanwhile is fitted afterwards.
			const height = start?.width === width ? start.height : cardHeights.get(post.id);
			// Several scale as one, each from its own corner.
			const from = selected.length === 1 ? start : undefined;
			mutateElement(post, fitPost(post, height, from, from && handle));
		}
		const element = handle === "rotation" ? undefined : getSelectedSite();
		const start = element && originals.get(element.id);
		const customData = start && resizeSiteData(start, element.width, shiftKey);
		if (!customData) return;
		// In place, like Excalidraw's own resize: one undo reverts both.
		mutateElement(element, { customData });
		live.recapture(element.id);
	});

	// Places

	const toScene = ({ clientX, clientY }: Point) =>
		viewportCoordsToSceneCoords({ clientX, clientY }, api.getAppState());

	let lastPoint: Point | undefined;

	const focus = () => container.focus({ preventScroll: true });

	/** The same place on the board, wherever the view is by then. */
	const holdPoint = (point: Point) => {
		const { x, y } = toScene(point);
		return (): Point => {
			const { scrollX, scrollY, zoom, offsetLeft, offsetTop } = api.getAppState();
			return {
				clientX: (x + scrollX) * zoom.value + offsetLeft,
				clientY: (y + scrollY) * zoom.value + offsetTop,
			};
		};
	};

	const viewCenter = (): Point => {
		const { offsetLeft, offsetTop, width, height } = api.getAppState();
		return { clientX: offsetLeft + width / 2, clientY: offsetTop + height / 2 };
	};

	const isInView = (box: Box) => {
		const { scrollX, scrollY, zoom, width, height } = api.getAppState();
		return (
			box.x + scrollX >= 0 &&
			box.y + scrollY >= 0 &&
			(box.x + box.width + scrollX) * zoom.value <= width &&
			(box.y + box.height + scrollY) * zoom.value <= height
		);
	};

	const place = ({ items, files, failed }: Intake, point?: Point) => {
		if (destroyed) return;
		if (failed > 0)
			showEditorNotice(`${plural(failed, "image")} couldn't be added to the canvas.`);
		if (items.length === 0) return;
		if (files.length > 0) api.addFiles(files);
		const boxes = layoutAround(items, 0, 0);
		const size = boundsOf(boxes) ?? { width: 0, height: 0 };
		// Dropped things go where they were dropped; the rest find free space.
		const center = point
			? toScene(point)
			: findFreeCenter(size, toScene(viewCenter()), api.getSceneElements());
		const elements = toElements(
			items,
			boxes.map((box) => ({ ...box, x: box.x + center.x, y: box.y + center.y })),
		);
		// Sites go under everything, so drawings stay on top of them.
		const under = elements.filter(isSite);
		const over = elements.filter((element) => !isSite(element));
		const current = api.getSceneElementsIncludingDeleted();
		const lastSite = current.findLastIndex(isSite);
		api.updateScene({
			elements: [
				...current.slice(0, lastSite + 1),
				...under,
				...current.slice(lastSite + 1),
				...over,
			],
			appState: {
				selectedElementIds: Object.fromEntries(
					// A label is part of its shape.
					elements
						.filter((element) => !("containerId" in element && element.containerId))
						.map(({ id }) => [id, true as const]),
				),
			},
			captureUpdate: CaptureUpdateAction.IMMEDIATELY,
		});
		api.setActiveTool({ type: "selection" });
		const block = {
			...size,
			x: center.x - size.width / 2,
			y: center.y - size.height / 2,
		};
		if (point) focus();
		else if (!isInView(block))
			api.scrollToContent(elements, { animate: true, duration: 250 });
	};

	const setZoom = (value: number) => {
		const appState = api.getAppState();
		const zoom = Math.min(MAX_ZOOM, Math.max(MIN_ZOOM, value));
		// Keeps the middle of the view where it is.
		const shift = 1 / zoom - 1 / appState.zoom.value;
		api.updateScene({
			appState: {
				zoom: { value: zoom as NormalizedZoomValue },
				scrollX: appState.scrollX + (appState.width / 2) * shift,
				scrollY: appState.scrollY + (appState.height / 2) * shift,
			},
			captureUpdate: CaptureUpdateAction.NEVER,
		});
	};

	// Sites

	/** Embeds looked at: only ones that changed are looked at again. */
	const seenEmbeds = new Map<string, { link: unknown; customData: unknown }>();

	/**
	 * Makes pasted embeds, and ones whose link was edited, the sites they stand
	 * for. A pasted one's data is part of its paste; an edited link and its data
	 * are one undo step.
	 */
	const adoptEmbeds = (elements: readonly OrderedExcalidrawElement[]) => {
		const adopted = new Map<string, Record<string, unknown>>();
		for (const element of elements) {
			if (element.type !== "embeddable" || element.isDeleted) continue;
			const { id, link, customData } = element;
			const seen = seenEmbeds.get(id);
			if (seen?.link === link && seen.customData === customData) continue;
			seenEmbeds.set(id, { link, customData });
			const data = toAdoptedData(element);
			if (!data) continue;
			// Excalidraw changes a link in place, not captured yet: this joins it.
			if (seen && seen.link !== link) {
				bridge?.captureNextChange();
				mutateElement(element, { customData: data });
			} else adopted.set(id, data);
		}
		if (adopted.size === 0) return;
		api.updateScene({
			elements: api.getSceneElementsIncludingDeleted().map((element) => {
				const customData = adopted.get(element.id);
				return customData ? newElementWith(element, { customData }) : element;
			}),
			captureUpdate: CaptureUpdateAction.NEVER,
		});
	};

	const interact = (id: string) => {
		const site = underlay.getSite(id);
		if (!site) return;
		players.cancelOpening();
		players.hideHint();
		if (!hasSiteViews()) {
			void openUrl(site.data.url);
			return;
		}
		if (!live.canBeLive(id)) {
			showEditorNotice("Set this site's rotation and opacity back to use it here.");
			return;
		}
		live.interact(id);
	};

	const activate = (id: string) => {
		const player = getPlayer(underlay.getSite(id)?.data.url ?? "");
		if (player?.provider === "youtube" && live.canBeLive(id)) live.toggleVideo(id);
		interact(id);
	};

	const stopInteracting = () => {
		players.cancelOpening();
		if (live.stopInteracting()) focus();
	};

	const players = createPlayerSession({
		root,
		getPointed: (event) => {
			const { activeTool } = api.getAppState();
			const onCanvas = event.target instanceof HTMLCanvasElement;
			if (activeTool.type !== "selection" || !onCanvas) return null;
			const { x, y } = toScene(event);
			const element = bridge?.getElementAt(x, y);
			return element ? { element, x, y } : null;
		},
		isInteracting: () => store.getState().interactiveId !== "",
		setHint: (hintId) => syncBoard(store, { hintId }),
		toggle: (id) => {
			const player = getPlayer(underlay.getSite(id)?.data.url ?? "");
			if (player?.provider === "youtube" && live.canBeLive(id)) live.toggleVideo(id);
		},
		interact,
	});

	// Export

	const renderExport = () => {
		const { selectedElementIds } = api.getAppState();
		const all = api.getSceneElements();
		const selected = all.filter(
			(element) =>
				selectedElementIds[element.id] ||
				(element.type === "text" &&
					element.containerId !== null &&
					selectedElementIds[element.containerId]) ||
				(element.frameId !== null && selectedElementIds[element.frameId]),
		);
		return renderPng({
			elements: selected.length > 0 ? selected : all,
			files: api.getFiles(),
			background: store.getState().background,
			dark: isDark(),
		});
	};

	const exportWith = async (use: (pngBase64: string) => Promise<void>) => {
		if (api.getSceneElements().length === 0) {
			showEditorNotice("There is nothing on this canvas yet.");
			return;
		}
		try {
			await use(await toBase64(await renderExport()));
		} catch (cause) {
			console.error("Could not export the board.", cause);
			showEditorNotice("The canvas couldn't be exported.");
		}
	};

	/** Runs `take` with word of it on screen, as fetching can take a while. */
	const addFromWeb = async (take: () => Promise<Intake>, point: Point, slow: boolean) => {
		const getPoint = holdPoint(point);
		if (slow) showEditorNotice("Adding the image...");
		try {
			place(await take(), getPoint());
		} catch (cause) {
			console.warn("Could not add from the web.", cause);
			showEditorNotice("That image couldn't be added.");
		}
	};

	const handleChange = (
		elements: readonly OrderedExcalidrawElement[],
		appState: AppState,
		files: BinaryFiles,
	) => {
		if (appState.isLoading) return;
		if (appState.activeTool.type !== "selection") players.hideHint();
		const sites = underlay.setElements(elements);
		if (sites) {
			onSites(sites);
			const { interactiveId } = store.getState();
			if (interactiveId && !underlay.getSite(interactiveId)) stopInteracting();
		}
		syncBoard(store, {
			tool: appState.activeTool.type,
			toolLocked: appState.activeTool.locked,
			zoom: appState.zoom.value,
			grid: appState.gridModeEnabled,
			empty: elements.every(({ isDeleted }) => isDeleted),
			history: bridge?.getHistory() ?? { canUndo: false, canRedo: false },
			selection: describeSelection(elements, appState),
			style: describeStyle(elements, appState),
		});
		live.schedule();
		sync.handleChange({
			elements,
			files,
			background: store.getState().background,
			grid: appState.gridModeEnabled,
		});
		adoptEmbeds(elements);
		fitPosts();
	};

	const notifyChange = () =>
		handleChange(
			api.getSceneElementsIncludingDeleted(),
			api.getAppState(),
			api.getFiles(),
		);

	const controller: CanvasController = {
		focus,
		setTool: (type) => {
			api.setActiveTool({ type, locked: api.getAppState().activeTool.locked });
			focus();
		},
		toggleToolLock: () => {
			const { activeTool } = api.getAppState();
			if (activeTool.type === "custom") return;
			api.setActiveTool({ type: activeTool.type, locked: !activeTool.locked });
			focus();
		},
		run: (name, value) => bridge?.run(name, value),
		zoomBy: (factor) => setZoom(api.getAppState().zoom.value * factor),
		resetZoom: () => setZoom(1),
		zoomToFit: () => {
			api.scrollToContent(api.getSceneElements(), {
				fitToViewport: true,
				viewportZoomFactor: 0.8,
				maxZoom: 1,
				animate: true,
				duration: 250,
			});
			focus();
		},
		toggleGrid: () =>
			api.updateScene({
				appState: { gridModeEnabled: !api.getAppState().gridModeEnabled },
				captureUpdate: CaptureUpdateAction.NEVER,
			}),
		setBackground,
		openHelp: () => api.updateScene({ appState: { openDialog: { name: "help" } } }),
		addLibraryItems: async (items, point) => {
			const path = getBoardFile(fileId)?.path;
			if (path) place(await intakeLibrary(items, path), point);
		},
		addImages: async (blobs, point) => place(await intakeImages(blobs), point),
		addLinks: (urls) =>
			addFromWeb(
				() => intakeLinks(urls),
				lastPoint ?? viewCenter(),
				urls.some(isImageLink),
			),
		addImageUrl: (url, point) => addFromWeb(() => intakeImageUrl(url), point, true),
		updateSite: (id, change) =>
			api.updateScene({
				elements: api.getSceneElementsIncludingDeleted().map((element) => {
					const data = element.id === id ? toSite(element) : null;
					if (!data) return element;
					return newElementWith(element, {
						customData: {
							...element.customData,
							...toCustomData({ ...data, ...change }),
						},
					});
				}),
				captureUpdate: CaptureUpdateAction.IMMEDIATELY,
			}),
		reloadSite: live.reload,
		interact,
		activate,
		stopInteracting,
		organize: () => {
			const { selectedElementIds } = api.getAppState();
			const selectedIds = new Set(
				Object.keys(selectedElementIds).filter((id) => selectedElementIds[id]),
			);
			const elements = api.getSceneElementsIncludingDeleted();
			// One selected thing has nothing to line up with: tidy the board.
			const moves = organizeElements(
				elements,
				selectedIds.size > 1 ? selectedIds : new Set(),
			);
			if (moves.size === 0) return;
			api.updateScene({
				elements: elements.map((element) => {
					const move = moves.get(element.id);
					return move ? newElementWith(element, move) : element;
				}),
				captureUpdate: CaptureUpdateAction.IMMEDIATELY,
			});
		},
		saveImage: async (imageId) => {
			const file = api.getFiles()[imageId];
			if (!file) return;
			const extension = file.mimeType.split("/")[1]?.split("+")[0] ?? "png";
			try {
				const response = await fetch(file.dataURL);
				const path = await saveToDownloads(
					`image.${extension.replace("jpeg", "jpg")}`,
					await toBase64(await response.blob()),
				);
				showSaved(path, "Image saved to Downloads.");
			} catch (cause) {
				console.error("Could not save the image.", cause);
				showEditorNotice("The image couldn't be saved.");
			}
		},
		exportPng: () =>
			exportWith(async (png) => {
				const name = getFileStem(getBoardFile(fileId)?.path ?? "Canvas");
				showSaved(
					await saveToDownloads(`${name}.png`, png),
					"Canvas exported to Downloads.",
				);
			}),
		copyPng: () =>
			exportWith(async (png) => {
				await copyImage(png);
				showEditorNotice("Canvas copied as an image.");
			}),
	};

	return {
		controller,
		commit: sync.commit,
		setActive: live.setActive,
		loadPictures: live.loadPictures,
		themeChanged: live.schedule,
		getSelectedSiteId: () => getSelectedSite()?.id,
		handleChange,
		notifyChange,
		handleView: (scrollX: number, scrollY: number, zoom: number) => {
			// Whatever is under the pointer now, it was not moved there.
			players.hideHint();
			underlay.setView({ scrollX, scrollY, zoom });
			live.schedule();
		},
		handlePointerMove: (event: PointerEvent) => {
			lastPoint = { clientX: event.clientX, clientY: event.clientY };
			players.handlePointerMove(event);
			// Dragging or drawing over a site is not a wish to see it live.
			const { x, y } = toScene(event);
			live.setHoverCandidate(event.buttons === 0 ? underlay.getSiteAt(x, y) : undefined);
		},
		handlePointerLeave: () => {
			live.setHoverCandidate(undefined);
			players.hideHint();
		},
		/** A link on an element: a note, a web page or another file. */
		openLink: async (href: string) => {
			const path = getBoardFile(fileId)?.path;
			if (!path) return;
			const target = await resolveLinkTarget(href, path, getWorkspaceRoot(), fileExists);
			if (target?.kind === "external-url") await openUrl(target.url);
			else if (target?.kind === "external-path") await openPath(target.path);
			else if (target?.kind === "internal") {
				if (target.anchor) setPendingAnchor(target.path, target.anchor);
				await navigateToFile(target.path);
			}
		},
		destroy: () => {
			sync.destroy();
			destroyed = true;
			players.destroy();
			live.destroy();
		},
	};
};

export type CanvasSession = ReturnType<typeof createCanvasSession>;
