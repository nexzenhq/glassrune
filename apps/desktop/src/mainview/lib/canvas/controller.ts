/** Runs one open canvas board: joins Excalidraw, sites manager, and file sync. */
import { createElement } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { ReloadIcon, TextIcon } from "@hugeicons/core-free-icons";
import {
	CaptureUpdateAction,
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
import { parseElementLink, parseShareLink } from "@glassrune/canvas-share/links";
import { joinRoom, openRoom } from "@glassrune/canvas-share/peer";
import { createShareSession } from "@glassrune/canvas-share/session";
import { showEditorNotice } from "@/components/editor-area/editor-notice-store";
import { navigateToFile } from "@/hooks/editor-api";
import { getWorkspaceRoot } from "@/hooks/workspace-api";
import { copyImage, fileExists, revealInFileManager, saveToDownloads } from "@/lib/ipc";
import { openUrl, readText, writeText } from "@/lib/native";
import { getFileStem, resolveLinkTarget } from "@/lib/paths";
import { setPendingAnchor } from "@/lib/pending-anchor";
import { useShareProfile } from "@/lib/share-links";
import { hasSiteViews } from "@/lib/site-views";
import {
	createBoardSync,
	getBoardFile,
	type BoardDocument,
	type BoardSnapshot,
} from "./board-file";
import {
	describeUi,
	syncBoard,
	type BoardStore,
	type CanvasTool,
	type Point,
} from "./board-store";
import { BOARD_EXTENSION, isBoardPath } from "../../../shared/board-file";
import type { CanvasActionName, CanvasBridge } from "./bridge";
import { boundsOf, findFreeCenter, layoutAround, organizeElements } from "./layout";
import type { SitesManager, UnderlaySite } from "./live";
import {
	blobToDataUrl,
	intakeImages,
	intakeImageUrl,
	intakeLibrary,
	intakeLinks,
	isImageLink,
	LIBRARY_EXTENSION,
	pickFiles,
	PLACEHOLDER_FILE_ID,
	readScene,
	renderExport,
	toElements,
	toImageExtension,
	type ExportOptions,
	type Intake,
	type LibraryItem,
} from "./media";
import {
	fitPost,
	getPlayer,
	isSite,
	resizeSiteData,
	toCustomData,
	toSite,
	withOwnSiteMode,
	type SiteData,
} from "./site-data";

const toIcon = (icon: IconSvgElement) => createElement(HugeiconsIcon, { icon, size: 16 });
/** Room for the bars when a board is fit to the screen, in pixels. */
const FIT_OFFSETS = { top: 64, right: 40, bottom: 104, left: 40 };
const toBase64 = async (blob: Blob) => (await blobToDataUrl(blob)).split(",")[1] ?? "";
const showSaved = (path: string, msg: string) =>
	showEditorNotice(msg, {
		label: "Show in folder",
		run: () => void revealInFileManager(path),
	});

/** Fast numeric scene signature so appState-only `onChange` skips all element scans. */
const sceneSignature = (elements: readonly OrderedExcalidrawElement[]) => {
	let hash = elements.length * 31;
	for (const el of elements)
		hash =
			(hash + el.version * 17 + (el.versionNonce >>> 0) + (el.isDeleted ? 1 : 0)) | 0;
	return hash;
};

export const createCanvasSession = (opts: {
	fileId: number;
	document: BoardDocument;
	snapshot?: BoardSnapshot;
	api: ExcalidrawImperativeAPI;
	store: BoardStore;
	root: HTMLElement;
	backdrop: HTMLElement;
	container: HTMLElement;
	bridge: CanvasBridge | null;
	sites: SitesManager;
	isDark: () => boolean;
	onSites: (sites: UnderlaySite[]) => void;
	onReadable: (readable: boolean) => void;
}) => {
	const { fileId, api, store, container, bridge, sites, onSites } = opts;
	let destroyed = false;
	let lastPoint: Point | undefined;
	let lastSceneSig = NaN;
	let lastSceneLen = -1;
	let lastSelectedIds: AppState["selectedElementIds"] | undefined;
	let lastTool: AppState["activeTool"] | undefined;
	let uiDirty = true;
	let lastEmpty = false;
	let lastSiteSelKey = "";
	const cardHeights = new Map<string, number>();
	const unfitted = new Set<string>();

	const sync = createBoardSync({
		fileId,
		api,
		document: opts.document,
		snapshot: opts.snapshot,
		getBackground: () => store.getState().background,
		onBackground: (background) => store.setState({ background }),
		onReadable: opts.onReadable,
	});

	const focus = () => container.focus({ preventScroll: true });
	const toScene = (pt: Point) => viewportCoordsToSceneCoords(pt, api.getAppState());
	const isPost = (el: ExcalidrawElement) =>
		getPlayer(toSite(el)?.url ?? "")?.provider === "x";
	const getSelected = () => {
		const { selectedElementIds } = api.getAppState();
		return api.getSceneElements().filter(({ id }) => selectedElementIds[id]);
	};
	const getSelectedSite = () => {
		const sel = getSelected();
		return sel.length === 1 && isSite(sel[0]!) ? sel[0] : undefined;
	};

	const patchElements = (
		map: (el: OrderedExcalidrawElement) => Record<string, unknown> | null,
		mode: "quiet" | "never" | "undo",
	) => {
		const changed = new Set<string>();
		const next = api.getSceneElementsIncludingDeleted().map((el) => {
			const patch = map(el);
			if (!patch) return el;
			changed.add(el.id);
			return newElementWith(el, patch);
		});
		if (changed.size === 0) return;
		if (mode === "quiet") sync.applyQuietly(next, changed);
		else
			api.updateScene({
				elements: next,
				captureUpdate:
					mode === "undo" ? CaptureUpdateAction.IMMEDIATELY : CaptureUpdateAction.NEVER,
			});
	};

	const fitPosts = () => {
		if (unfitted.size === 0 || api.getAppState().cursorButton === "down") return;
		patchElements((el) => {
			if (!unfitted.has(el.id) || el.isDeleted || !isPost(el)) return null;
			const box = fitPost(el, cardHeights.get(el.id));
			return box.width === el.width && box.height === el.height ? null : box;
		}, "quiet");
		unfitted.clear();
	};

	const interact = (id: string) => {
		const site = sites.getSite(id);
		if (!site) return;
		sites.cancelOpening();
		sites.hideHint();
		if (!hasSiteViews()) return void openUrl(site.data.url);
		if (!sites.canBeLive(id))
			return showEditorNotice(
				"Set this site's rotation and opacity back to use it here.",
			);
		sites.interact(id);
	};

	const stopInteracting = () => {
		sites.cancelOpening();
		if (sites.stopInteracting()) focus();
	};

	sites.connect({
		api,
		root: opts.root,
		backdrop: opts.backdrop,
		store,
		isDark: opts.isDark,
		onLoad: (id, title) =>
			title &&
			patchElements((el) => {
				const data = el.id === id ? toSite(el) : null;
				return data && !data.title
					? { customData: { ...el.customData, ...toCustomData({ ...data, title }) } }
					: null;
			}, "quiet"),
		onPostHeight: (id, height) => {
			cardHeights.set(id, height);
			unfitted.add(id);
			fitPosts();
		},
		onKey: (key, id) => (key === "exit" ? stopInteracting() : sites.reload(id)),
		getElementAt: (x, y) => bridge?.getElementAt(x, y) ?? null,
		onInteract: interact,
	});

	bridge?.replaceActions({
		copyAsPng: () => void copyAs("png"),
		copyAsSvg: () => void copyAs("svg"),
		clearCanvas: () => clear(),
		saveFileToDisk: () => void saveCopy(),
	});

	bridge?.addMenuItems([
		{
			name: "reloadSite",
			icon: toIcon(ReloadIcon),
			isShown: () => {
				const s = getSelectedSite();
				return s !== undefined && sites.canBeLive(s.id);
			},
			onSelect: () => {
				const s = getSelectedSite();
				if (s) sites.reload(s.id);
			},
		},
		{
			name: "pastePlainText",
			label: "labels.pasteAsPlaintext",
			icon: toIcon(TextIcon),
			after: "paste",
			onSelect: () =>
				void readText()
					.then((t) => bridge?.pasteText(t))
					.catch(() => showEditorNotice("The clipboard couldn't be read.")),
		},
	]);

	bridge?.takeOverItems({
		isItem: isSite,
		isPlayer: (el) => getPlayer(toSite(el)?.url ?? "") !== null,
		onPlayerClick: sites.handlePlayerClick,
	});

	bridge?.setResizeHandler((originals, handle, shiftKey) => {
		const selected = getSelected();
		for (const post of selected) {
			if (!isPost(post)) continue;
			const start = originals.get(post.id);
			const { width } = fitPost(post, undefined);
			const height = start?.width === width ? start.height : cardHeights.get(post.id);
			const from = selected.length === 1 ? start : undefined;
			api.mutateElement(post, fitPost(post, height, from, from && handle));
		}
		const el = handle === "rotation" ? undefined : getSelectedSite();
		const start = el && originals.get(el.id);
		const customData = start && resizeSiteData(start, el.width, shiftKey);
		if (!customData) return;
		api.mutateElement(el, { customData });
		sites.recapture(el.id);
	});

	/** Nothing can be added while only viewing. */
	const isLocked = () => {
		if (!api.getAppState().viewModeEnabled) return false;
		showEditorNotice("This canvas is open for viewing only.");
		return true;
	};

	const place = ({ items, files, failed }: Intake, point?: Point) => {
		if (destroyed || isLocked()) return;
		if (failed > 0)
			showEditorNotice(
				`${failed} image${failed === 1 ? "" : "s"} couldn't be added to the canvas.`,
			);
		if (items.length === 0) return;
		if (files.length > 0) api.addFiles(files);
		const boxes = layoutAround(items, 0, 0);
		const size = boundsOf(boxes) ?? { width: 0, height: 0 };
		const s = api.getAppState();
		const center = point
			? toScene(point)
			: findFreeCenter(
					size,
					toScene({
						clientX: s.offsetLeft + s.width / 2,
						clientY: s.offsetTop + s.height / 2,
					}),
					api.getSceneElements(),
				);
		const elements = toElements(
			items,
			boxes.map((b) => ({ ...b, x: b.x + center.x, y: b.y + center.y })),
		);
		const current = api.getSceneElementsIncludingDeleted();
		const lastSite = current.findLastIndex(isSite);
		api.updateScene({
			elements: [
				...current.slice(0, lastSite + 1),
				...elements.filter(isSite),
				...current.slice(lastSite + 1),
				...elements.filter((el) => !isSite(el)),
			],
			appState: {
				selectedElementIds: Object.fromEntries(
					elements
						.filter((el) => !("containerId" in el && el.containerId))
						.map(({ id }) => [id, true as const]),
				),
			},
			captureUpdate: CaptureUpdateAction.IMMEDIATELY,
		});
		api.setActiveTool({ type: "selection" });
		const bx = center.x - size.width / 2;
		const by = center.y - size.height / 2;
		const inView =
			bx + s.scrollX >= 0 &&
			by + s.scrollY >= 0 &&
			(bx + size.width + s.scrollX) * s.zoom.value <= s.width &&
			(by + size.height + s.scrollY) * s.zoom.value <= s.height;
		if (point) focus();
		else if (!inView)
			api.setViewport({ target: elements, fit: "none", animation: { duration: 250 } });
	};

	const setZoom = (value: number) => {
		const s = api.getAppState();
		const zoom = Math.min(30, Math.max(0.1, value));
		const shift = 1 / zoom - 1 / s.zoom.value;
		api.updateScene({
			appState: {
				zoom: { value: zoom as NormalizedZoomValue },
				scrollX: s.scrollX + (s.width / 2) * shift,
				scrollY: s.scrollY + (s.height / 2) * shift,
			},
			captureUpdate: CaptureUpdateAction.NEVER,
		});
	};

	const addFromWeb = async (take: () => Promise<Intake>, point: Point, slow: boolean) => {
		const { x, y } = toScene(point);
		if (slow) showEditorNotice("Adding the image...");
		try {
			const intake = await take();
			const s = api.getAppState();
			place(intake, {
				clientX: (x + s.scrollX) * s.zoom.value + s.offsetLeft,
				clientY: (y + s.scrollY) * s.zoom.value + s.offsetTop,
			});
		} catch (cause) {
			console.warn("Could not add from the web.", cause);
			showEditorNotice("That image couldn't be added.");
		}
	};

	/** What an export shows: the selection when asked for, else the whole board. */
	const getExportScene = (selectedOnly: boolean) => {
		const all = api.getSceneElements();
		const { selectedElementIds: sel } = api.getAppState();
		const picked = selectedOnly
			? all.filter(
					(el) =>
						sel[el.id] ||
						(el.type === "text" && el.containerId !== null && sel[el.containerId]) ||
						(el.frameId !== null && sel[el.frameId]),
				)
			: [];
		return {
			elements: picked.length > 0 ? picked : all,
			files: api.getFiles(),
			background: store.getState().background,
		};
	};

	const deliverExport = async (
		target: "file" | "clipboard",
		options: ExportOptions,
		selectedOnly = getSelected().length > 0,
	) => {
		const scene = getExportScene(selectedOnly);
		if (scene.elements.length === 0) {
			showEditorNotice("There is nothing on this canvas yet.");
			return false;
		}
		const isSvg = options.type === "svg";
		try {
			const blob = await renderExport({ ...scene, ...options });
			if (target === "file") {
				const name = getFileStem(getBoardFile(fileId)?.path ?? "Canvas");
				const path = await saveToDownloads(
					`${name}.${options.type}`,
					await toBase64(blob),
				);
				showSaved(path, "Canvas exported to Downloads.");
			} else if (isSvg) await writeText(await blob.text());
			else await copyImage(await toBase64(blob));
			if (target === "clipboard")
				showEditorNotice(isSvg ? "Canvas copied as SVG." : "Canvas copied as an image.");
			return true;
		} catch (cause) {
			console.error("Could not export the board.", cause);
			showEditorNotice("The canvas couldn't be exported.");
			return false;
		}
	};

	/** Moves the view to an item or a group. */
	const goTo = (id: string) => {
		const target = api
			.getSceneElements()
			.filter((el) => el.id === id || el.groupIds.includes(id));
		if (target.length === 0)
			return showEditorNotice("The linked item isn't on this canvas anymore.");
		api.setViewport({
			target,
			fit: "scale-down",
			offsets: FIT_OFFSETS,
			animation: { duration: 250 },
		});
	};

	const zoomToFit = () => {
		const elements = api.getSceneElements();
		if (elements.length > 0)
			api.setViewport({
				target: elements,
				fit: "scale-down",
				offsets: FIT_OFFSETS,
				animation: { duration: 250 },
			});
	};

	const openExport = () => {
		stopInteracting();
		store.setState({ exportOpen: true });
	};

	const clear = () => {
		stopInteracting();
		patchElements((el) => (el.isDeleted ? null : { isDeleted: true }), "undo");
	};

	const saveCopy = async () => {
		sync.commit();
		const file = getBoardFile(fileId);
		if (!file) return;
		try {
			const name = `${getFileStem(file.path)}${BOARD_EXTENSION}`;
			const path = await saveToDownloads(name, await toBase64(new Blob([file.content])));
			showSaved(path, "A copy was saved to Downloads.");
		} catch (cause) {
			console.error("Could not save a copy.", cause);
			showEditorNotice("The copy couldn't be saved.");
		}
	};

	/** Adds pictures, other boards (also those inside a picture) and shape libraries. */
	const addFiles = async (files: readonly File[], point?: Point) => {
		if (files.length === 0 || isLocked()) return;
		const images: File[] = [];
		for (const file of files) {
			if (file.name.toLowerCase().endsWith(LIBRARY_EXTENSION)) {
				await api
					.updateLibrary({ libraryItems: file, merge: true, openLibraryMenu: true })
					.catch(() => showEditorNotice("That library couldn't be read."));
				continue;
			}
			const scene = bridge && (await readScene(file));
			if (destroyed) return;
			if (scene) bridge.addScene(scene.elements, scene.files, point);
			else if (isBoardPath(file.name))
				showEditorNotice("That file isn't a canvas Glassrune can read.");
			else images.push(file);
		}
		if (images.length > 0) place(await intakeImages(images), point);
	};

	const copyAs = (type: ExportOptions["type"]) =>
		deliverExport("clipboard", {
			type,
			scale: 2,
			withBackground: true,
			dark: opts.isDark(),
			embedScene: false,
		});

	const handleChange = (
		elements: readonly OrderedExcalidrawElement[],
		appState: AppState,
		files: BinaryFiles,
	) => {
		if (appState.isLoading) return;
		if (appState.activeTool.type !== "selection") sites.hideHint();
		// Commands can ask for Excalidraw's own dialog or main menu; ours stand in.
		if (appState.openDialog?.name === "imageExport") {
			api.updateScene({ appState: { openDialog: null } });
			openExport();
		}
		if (bridge && appState.openMenu) api.updateScene({ appState: { openMenu: null } });
		const bg = store.getState().background;
		const sig = sceneSignature(elements);
		const elementsChanged = sig !== lastSceneSig || elements.length !== lastSceneLen;
		let sitesMoved = false;

		if (elementsChanged) {
			lastSceneSig = sig;
			lastSceneLen = elements.length;
			uiDirty = true;
			lastEmpty = elements.every(({ isDeleted }) => isDeleted);
			const res = sites.setElements(elements);
			sitesMoved = res.moved;
			if (res.sites) {
				onSites(res.sites);
				const { interactiveId } = store.getState();
				if (interactiveId && !sites.getSite(interactiveId)) stopInteracting();
				const ids = new Set(res.sites.map((s) => s.id));
				for (const id of cardHeights.keys()) if (!ids.has(id)) cardHeights.delete(id);
			}
			if (res.adopt.length > 0) {
				const pending = new Map<string, Record<string, unknown>>();
				for (const { el, data, editedLink } of res.adopt) {
					if (editedLink) {
						bridge?.captureNextChange();
						api.mutateElement(el, { customData: data });
					} else pending.set(el.id, data);
				}
				if (pending.size > 0)
					patchElements(
						(el) => (pending.has(el.id) ? { customData: pending.get(el.id) } : null),
						"never",
					);
			}
		}

		// Skip selection/style derivation during drags; when nothing is selected on a drawing
		// tool, describeUi does zero element scans so default-style picker updates still reflect.
		let hasSelected = false;
		for (const id in appState.selectedElementIds) {
			if (appState.selectedElementIds[id]) {
				hasSelected = true;
				break;
			}
		}
		const needUi =
			appState.cursorButton !== "down" &&
			(uiDirty ||
				!hasSelected ||
				appState.selectedElementIds !== lastSelectedIds ||
				appState.activeTool !== lastTool);
		const uiPatch = needUi
			? ((uiDirty = false),
				(lastSelectedIds = appState.selectedElementIds),
				(lastTool = appState.activeTool),
				describeUi(elements, appState))
			: undefined;

		syncBoard(store, {
			tool: appState.activeTool.type,
			toolLocked: appState.activeTool.locked,
			penMode: appState.penMode,
			zoom: appState.zoom.value,
			toggles: bridge?.getToggles(appState) ?? { gridMode: appState.gridModeEnabled },
			popup: appState.openPopup ?? "",
			empty: lastEmpty,
			history: bridge?.getHistory() ?? { canUndo: false, canRedo: false },
			...uiPatch,
		});

		// Re-evaluate live sites on site moves (including deleting the last site) or site selection changes.
		if (sitesMoved || sites.hasSites()) {
			let selKey = "";
			if (sites.hasSites()) {
				for (const id in appState.selectedElementIds)
					if (appState.selectedElementIds[id] && sites.getSite(id)) selKey += `${id},`;
			}
			if (sitesMoved || selKey !== lastSiteSelKey) {
				lastSiteSelKey = selKey;
				sites.schedule(true);
			}
		}

		// Never gate persistence on a lossy hash; board-file already does exact zero-alloc dirty checks.
		sync.handleChange({
			elements,
			files,
			background: bg,
			grid: appState.gridModeEnabled,
		});
		fitPosts();
		share.handleChange();
	};

	const setBackground = (background: string) => {
		store.setState({ background });
		notifyChange();
	};
	const share = createShareSession({
		api,
		store,
		transport: { openRoom, joinRoom },
		getName: () => useShareProfile.getState().name,
		setBackground,
		adopt: withOwnSiteMode,
		ownFileId: PLACEHOLDER_FILE_ID,
		onJoin: () => zoomToFit(),
		onNotice: showEditorNotice,
		copyNote: "Your copy stays in this file.",
	});

	const notifyChange = () =>
		handleChange(
			api.getSceneElementsIncludingDeleted(),
			api.getAppState(),
			api.getFiles(),
		);

	const controller = {
		focus,
		setTool: (type: CanvasTool) => {
			if (type === "image")
				return void pickFiles("image/*").then((files) => addFiles(files));
			api.setActiveTool({ type, locked: api.getAppState().activeTool.locked });
			focus();
		},
		toggleToolLock: () => {
			const { activeTool } = api.getAppState();
			if (activeTool.type !== "custom")
				api.setActiveTool({ type: activeTool.type, locked: !activeTool.locked });
		},
		run: (name: CanvasActionName, value?: unknown) => bridge?.run(name, value),
		zoomBy: (factor: number) => setZoom(api.getAppState().zoom.value * factor),
		resetZoom: () => setZoom(1),
		zoomToFit: () => {
			zoomToFit();
			focus();
		},
		renderPanel: (name: CanvasActionName) => bridge?.renderPanel(name),
		onChange: api.onChange,
		closePopup: () => api.updateScene({ appState: { openPopup: null } }),
		togglePenMode: () => {
			const { penMode } = api.getAppState();
			api.updateScene({ appState: { penMode: !penMode, penDetected: !penMode } });
		},
		openLibrary: () =>
			void api.toggleSidebar({ name: "default", tab: "library", force: true }),
		openCommandPalette: () =>
			api.updateScene({ appState: { openDialog: { name: "commandPalette" } } }),
		openMermaid: () =>
			api.updateScene({ appState: { openDialog: { name: "ttd", tab: "mermaid" } } }),
		clear,
		setBackground,
		share: share.start,
		join: (link: string) => {
			const address = parseShareLink(link);
			if (address) void share.join(address);
		},
		stopSharing: share.stop,
		openHelp: () => api.updateScene({ appState: { openDialog: { name: "help" } } }),
		addLibraryItems: async (items: readonly LibraryItem[], point?: Point) => {
			const path = getBoardFile(fileId)?.path;
			if (path) place(await intakeLibrary(items, path), point);
		},
		addFiles,
		importFiles: async () =>
			addFiles(await pickFiles(`${BOARD_EXTENSION},${LIBRARY_EXTENSION},image/*`)),
		addLinks: (urls: readonly string[]) => {
			const s = api.getAppState();
			return addFromWeb(
				() => intakeLinks(urls),
				lastPoint ?? {
					clientX: s.offsetLeft + s.width / 2,
					clientY: s.offsetTop + s.height / 2,
				},
				urls.some(isImageLink),
			);
		},
		addImageUrl: (url: string, point: Point) =>
			addFromWeb(() => intakeImageUrl(url), point, true),
		updateSite: (id: string, change: Partial<Pick<SiteData, "mode" | "siteWidth">>) =>
			patchElements((el) => {
				const data = el.id === id ? toSite(el) : null;
				return data
					? { customData: { ...el.customData, ...toCustomData({ ...data, ...change }) } }
					: null;
			}, "undo"),
		reloadSite: sites.reload,
		interact,
		activate: (id: string) => {
			if (
				getPlayer(sites.getSite(id)?.data.url ?? "")?.provider === "youtube" &&
				sites.canBeLive(id)
			)
				sites.toggleVideo(id);
			interact(id);
		},
		stopInteracting,
		organize: () => {
			const { selectedElementIds: sel } = api.getAppState();
			const ids = new Set(Object.keys(sel).filter((id) => sel[id]));
			const moves = organizeElements(
				api.getSceneElementsIncludingDeleted(),
				ids.size > 1 ? ids : new Set(),
			);
			if (moves.size > 0) patchElements((el) => moves.get(el.id) ?? null, "undo");
		},
		saveImage: async (imageId: string) => {
			const file = api.getFiles()[imageId];
			if (!file) return;
			try {
				const b64 =
					file.dataURL.split(",")[1] ??
					(await toBase64(await (await fetch(file.dataURL)).blob()));
				showSaved(
					await saveToDownloads(`image.${toImageExtension(file.mimeType)}`, b64),
					"Image saved to Downloads.",
				);
			} catch (cause) {
				console.error("Could not save the image.", cause);
				showEditorNotice("The image couldn't be saved.");
			}
		},
		openExport,
		getExportScene,
		deliverExport,
		copyAs,
	};

	return {
		controller,
		commit: sync.commit,
		setActive: sites.setActive,
		themeChanged: () => sites.schedule(true),
		getSelectedSiteId: () => getSelectedSite()?.id,
		handleChange,
		notifyChange,
		handleView: (scrollX: number, scrollY: number, zoom: number) => {
			sites.setView({ scrollX, scrollY, zoom });
			share.handleView();
		},
		handleSharedPointer: share.handlePointer,
		handleFollow: share.handleFollow,
		handlePointerMove: (event: PointerEvent) => {
			lastPoint = { clientX: event.clientX, clientY: event.clientY };
			sites.handlePointerMove(event);
		},
		handlePointerLeave: () => {
			if (!sites.hasSites()) return;
			sites.setHoverCandidate(undefined);
			sites.hideHint();
		},
		openLink: async (href: string) => {
			const id = parseElementLink(href);
			if (id) return goTo(id);
			const path = getBoardFile(fileId)?.path;
			if (!path) return;
			const target = await resolveLinkTarget(href, path, getWorkspaceRoot(), fileExists);
			// Others can add links to a shared canvas, so none may start an app or a file.
			if (target?.kind === "external-url") {
				if (/^(?:https?|mailto|tel):/i.test(target.url)) await openUrl(target.url);
				else showEditorNotice("Only web, email and phone links open from a canvas.");
			} else if (target?.kind === "external-path") await revealInFileManager(target.path);
			else if (target?.kind === "internal") {
				if (target.anchor) setPendingAnchor(target.path, target.anchor);
				await navigateToFile(target.path);
			}
		},
		destroy: () => {
			share.stop();
			sync.destroy();
			destroyed = true;
			sites.destroy();
		},
	};
};

export type CanvasSession = ReturnType<typeof createCanvasSession>;
