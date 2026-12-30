/**
 * Image encoding, binary file helpers, workspace/web/clipboard intake,
 * Excalidraw element builders, drag/transfer parsing, and export.
 */
import {
	convertToExcalidrawElements,
	exportScene,
	loadFromBlob,
} from "@excalidraw/excalidraw";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/element/transform";
import type {
	ExcalidrawElement,
	FileId,
	NonDeleted,
	OrderedExcalidrawElement,
} from "@excalidraw/excalidraw/element/types";
import type { BinaryFileData, BinaryFiles } from "@excalidraw/excalidraw/types";
import { fetchImage } from "@/lib/ipc";
import { BLOCKED_TYPES } from "@glassrune/canvas-share/channel";
import { isBoardPath } from "../../../shared/board-file";
import { convertFileSrc } from "@/lib/native";
import { getRelativeLink } from "@/lib/paths";
import { newMediaSize, newSiteSize, type Box, type BoxSize } from "./layout";
import {
	DEFAULT_SITE_WIDTH,
	EMBED_PROPS,
	getPlayer,
	toCustomData,
	toLink,
	toShownPage,
	toSite,
	toSiteData,
	type SiteData,
} from "./site-data";
import { base64ToBlob, getSitePicture } from "./site-pictures";

export const PLACEHOLDER_FILE_ID = "glassrune-placeholder" as FileId;
const PLACEHOLDER_DATA_URL =
	"data:image/gif;base64,R0lGODlhAQABAIAAAAAAAP///yH5BAEAAAAALAAAAAABAAEAAAIBRAA7";

let cachedPlaceholder: HTMLImageElement | undefined;
/** Single shared placeholder image instance so cut-outs compare by reference. */
export const getPlaceholderImage = () => {
	if (!cachedPlaceholder) {
		cachedPlaceholder = new Image();
		cachedPlaceholder.src = PLACEHOLDER_DATA_URL;
	}
	return cachedPlaceholder;
};

export const IMAGE_EXTENSION = /\.(avif|bmp|gif|jpe?g|png|svg|webp)(?:[?#]|$)/i;
export const isImageLink = (url: string) =>
	URL.canParse(url) && IMAGE_EXTENSION.test(new URL(url).pathname);

const MAX_STORED_BYTES = 10 * 1024 * 1024;
const MAX_SIDE = 2560;
const WEBP_QUALITY = 0.88;
const MIN_REENCODE_BYTES = 16 * 1024;
const IMAGE_TYPES: readonly BinaryFileData["mimeType"][] = [
	"image/svg+xml",
	"image/png",
	"image/jpeg",
	"image/gif",
	"image/webp",
	"image/bmp",
	"image/x-icon",
	"image/avif",
	"image/jfif",
];
/** The type may come from someone else, so anything unknown is saved as a picture too. */
export const toImageExtension = (type: BinaryFileData["mimeType"]) =>
	IMAGE_TYPES.includes(type)
		? type
				.replace(/^image\/|\+xml$/g, "")
				.replace("jpeg", "jpg")
				.replace("x-icon", "ico")
		: "png";

const latin1 = new TextDecoder("latin1");
const ascii = (bytes: Uint8Array, start: number, len: number) =>
	latin1.decode(bytes.subarray(start, start + len));

/** Single 512-byte header pass: detects MIME type and whether original bytes must stay untouched. */
const inspectImage = async (blob: Blob) => {
	const head = new Uint8Array(await blob.slice(0, 512).arrayBuffer());
	const magic = ascii(head, 0, 4);
	const headText = ascii(head, 0, head.length).trimStart();
	const raw = blob.type.split(";")[0];
	let mime = IMAGE_TYPES.find((c) => c === raw);
	if (!mime) {
		const sniffed =
			head[0] === 0x89 && ascii(head, 1, 3) === "PNG"
				? "image/png"
				: head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff
					? "image/jpeg"
					: magic === "GIF8"
						? "image/gif"
						: magic === "RIFF" && ascii(head, 8, 4) === "WEBP"
							? "image/webp"
							: ascii(head, 4, 8) === "ftypavif"
								? "image/avif"
								: head[0] === 0x42 && head[1] === 0x4d
									? "image/bmp"
									: headText.startsWith("<svg") || headText.startsWith("<?xml")
										? "image/svg+xml"
										: "";
		mime = IMAGE_TYPES.find((c) => c === sniffed);
	}
	let keep =
		mime === "image/svg+xml" ||
		headText.startsWith("<svg") ||
		(headText.startsWith("<?xml") && headText.includes("<svg"));
	if (!keep && magic === "RIFF" && ascii(head, 8, 4) === "WEBP") {
		keep =
			(ascii(head, 12, 4) === "VP8X" && ((head[20] ?? 0) & 0x02) !== 0) ||
			ascii(new Uint8Array(await blob.slice(12, 4108).arrayBuffer()), 0, 4096).includes(
				"ANIM",
			);
	} else if (!keep && magic === "GIF8") {
		const full = new Uint8Array(await blob.arrayBuffer());
		if (ascii(full, 0, full.length).includes("NETSCAPE2.0")) keep = true;
		else {
			let frames = 0;
			for (let i = 0; i < full.length - 1; i++)
				if (full[i] === 0x21 && full[i + 1] === 0xf9 && ++frames > 1) {
					keep = true;
					break;
				}
		}
	}
	return { mime, keep };
};

export const blobToDataUrl = (blob: Blob) =>
	new Promise<string>((resolve, reject) => {
		const reader = new FileReader();
		reader.onload = () => resolve(reader.result as string);
		reader.onerror = () => reject(reader.error);
		reader.readAsDataURL(blob);
	});

const toBinaryFile = async (
	blob: Blob,
	mimeType: BinaryFileData["mimeType"],
	id?: FileId,
): Promise<BinaryFileData> => {
	const typed = blob.type === mimeType ? blob : new Blob([blob], { type: mimeType });
	const fileId =
		id ??
		([...new Uint8Array(await crypto.subtle.digest("SHA-256", await blob.arrayBuffer()))]
			.map((b) => b.toString(16).padStart(2, "0"))
			.join("") as FileId);
	return {
		id: fileId,
		mimeType,
		dataURL: (await blobToDataUrl(typed)) as BinaryFileData["dataURL"],
		created: Date.now(),
	};
};

// Drag & transfer helpers

const DRAG_TYPE = "application/x-glassrune-canvas";
export interface LibraryItem {
	kind: "note" | "image";
	path: string;
	title: string;
}

export const setCanvasDrag = (data: DataTransfer, item: LibraryItem) => {
	data.setData(DRAG_TYPE, JSON.stringify(item));
	data.effectAllowed = "copy";
};
export const hasCanvasDrag = (data: DataTransfer) => data.types.includes(DRAG_TYPE);

export const getCanvasDrag = (data: DataTransfer): LibraryItem | null => {
	try {
		const parsed: unknown = JSON.parse(data.getData(DRAG_TYPE));
		if (!parsed || typeof parsed !== "object") return null;
		const { kind, path, title } = parsed as Record<string, unknown>;
		return (kind === "note" || kind === "image") &&
			typeof path === "string" &&
			typeof title === "string"
			? { kind, path, title }
			: null;
	} catch {
		return null;
	}
};

export const hasDroppable = (types: readonly string[]) =>
	types.includes("Files") ||
	types.includes("text/uri-list") ||
	types.includes("text/html");

export const imageFiles = (data: DataTransfer | null) =>
	[...(data?.files ?? [])].filter((file) => file.type.startsWith("image/"));

export const canvasFiles = (data: DataTransfer) =>
	[...data.files].filter(
		({ type, name }) =>
			type.startsWith("image/") ||
			isBoardPath(name) ||
			name.toLowerCase().endsWith(LIBRARY_EXTENSION),
	);

const isDataOrWebImage = (url: string) => /^(?:https?:|data:image\/)/i.test(url);

export const droppedUrl = (data: DataTransfer) => {
	const listed = data
		.getData("text/uri-list")
		.split(/\r?\n/)
		.map((l) => l.trim())
		.find((l) => l && !l.startsWith("#") && isDataOrWebImage(l));
	const html = data.getData("text/html");
	const imgSrc = html
		? new DOMParser()
				.parseFromString(html, "text/html")
				.querySelector("img[src]")
				?.getAttribute("src")
				?.trim()
		: undefined;
	const image = imgSrc && isDataOrWebImage(imgSrc) ? imgSrc : undefined;
	return listed && (!image || IMAGE_EXTENSION.test(listed)) ? listed : image;
};

export const LIBRARY_EXTENSION = ".excalidrawlib";

export const pickFiles = (accept: string) =>
	new Promise<File[]>((resolve) => {
		const input = document.createElement("input");
		input.type = "file";
		input.accept = accept;
		input.multiple = true;
		input.onchange = () => resolve([...(input.files ?? [])]);
		input.oncancel = () => resolve([]);
		input.click();
	});

// Intake & elements

export type NewItem = BoxSize &
	(
		| { kind: "image"; fileId: FileId }
		| { kind: "site"; data: SiteData }
		| { kind: "note"; title: string; link: string }
	);

export interface Intake {
	items: NewItem[];
	files: BinaryFileData[];
	failed: number;
}

const joinIntakes = (list: readonly Intake[]): Intake => ({
	items: list.flatMap((x) => x.items),
	files: list.flatMap((x) => x.files),
	failed: list.reduce((n, x) => n + x.failed, 0),
});

export const intakeImages = async (blobs: readonly Blob[]): Promise<Intake> => {
	const intake: Intake = { items: [], files: [], failed: 0 };
	for (const raw of blobs) {
		try {
			const { mime, keep } = await inspectImage(raw);
			let chosen = raw;
			let mimeType = mime;
			let width: number | undefined;
			let height: number | undefined;
			if (!keep) {
				try {
					const bitmap = await createImageBitmap(raw);
					try {
						width = bitmap.width;
						height = bitmap.height;
						const scale = Math.min(1, MAX_SIDE / Math.max(width, height));
						// Skip re-encoding already small images that fit inside MAX_SIDE.
						if (scale < 1 || raw.size >= MIN_REENCODE_BYTES) {
							const tw = Math.max(1, Math.round(width * scale));
							const th = Math.max(1, Math.round(height * scale));
							const canvas = new OffscreenCanvas(tw, th);
							const ctx = canvas.getContext("2d");
							if (ctx) {
								ctx.imageSmoothingEnabled = true;
								ctx.imageSmoothingQuality = "high";
								ctx.drawImage(bitmap, 0, 0, tw, th);
								const encoded = await canvas
									.convertToBlob({ type: "image/webp", quality: WEBP_QUALITY })
									.catch(() => undefined);
								if (
									encoded &&
									(scale < 1 ||
										(encoded.type === "image/webp" && encoded.size <= raw.size * 0.9))
								) {
									chosen = encoded;
									mimeType = encoded.type === "image/webp" ? "image/webp" : "image/png";
									width = tw;
									height = th;
								}
							}
						}
					} finally {
						bitmap.close();
					}
				} catch {
					// Browser can't decode (e.g. HEIC); keep original bytes.
				}
			}
			if (chosen.size > MAX_STORED_BYTES || !mimeType)
				throw new Error("Unsupported or oversized image.");
			const file = await toBinaryFile(chosen, mimeType);
			if (!width || !height) {
				const img = new Image();
				img.src = file.dataURL;
				await img.decode();
				width = img.naturalWidth;
				height = img.naturalHeight;
			}
			intake.files.push(file);
			intake.items.push({
				...newMediaSize(width, height),
				kind: "image",
				fileId: file.id,
			});
		} catch (cause) {
			console.warn("Could not add an image to the canvas.", cause);
			intake.failed += 1;
		}
	}
	return intake;
};

const fetchImageBlob = async (url: string) => {
	const { type, base64 } = await fetchImage(url);
	return base64ToBlob(base64, type);
};

export const intakeImageUrl = async (url: string): Promise<Intake> =>
	intakeImages([
		await (url.startsWith("data:") ? (await fetch(url)).blob() : fetchImageBlob(url)),
	]);

export const intakeLinks = async (urls: readonly string[]) =>
	joinIntakes(
		await Promise.all(
			urls.map(async (url): Promise<Intake> => {
				const site: Intake = {
					items: [
						{
							...(getPlayer(url)?.size ?? newSiteSize()),
							kind: "site",
							data: {
								kind: "site",
								url,
								title: "",
								siteWidth: DEFAULT_SITE_WIDTH,
								mode: "auto",
							},
						},
					],
					files: [],
					failed: 0,
				};
				if (!isImageLink(url)) return site;
				const image = await intakeImageUrl(url).catch(() => undefined);
				return image && image.items.length > 0 ? image : site;
			}),
		),
	);

export const intakeLibrary = async (
	items: readonly LibraryItem[],
	boardPath: string,
): Promise<Intake> => {
	const titles = items.filter((i) => i.kind === "note").map((i) => i.title);
	if (titles.length > 0)
		await document.fonts.load("20px Excalifont", titles.join("")).catch(() => []);
	const intakes: Intake[] = [];
	for (const { kind, path, title } of items) {
		if (kind === "note") {
			intakes.push({
				items: [
					{
						width: 240,
						height: 96,
						kind: "note",
						title,
						link: getRelativeLink(boardPath, path),
					},
				],
				files: [],
				failed: 0,
			});
			continue;
		}
		const res = await fetch(convertFileSrc(path)).catch(() => undefined);
		intakes.push(
			res?.ok
				? await intakeImages([await res.blob()])
				: { items: [], files: [], failed: 1 },
		);
	}
	return joinIntakes(intakes);
};

export const toElements = (items: readonly NewItem[], boxes: readonly Box[]) =>
	convertToExcalidrawElements(
		items.flatMap((item, i): ExcalidrawElementSkeleton[] => {
			const box = boxes[i];
			if (!box) return [];
			if (item.kind === "image")
				return [{ type: "image", ...box, fileId: item.fileId, status: "saved" }];
			if (item.kind === "site")
				return [
					{
						type: "rectangle",
						...box,
						link: toLink(item.data.url),
						customData: toCustomData(item.data),
					},
				];
			return [
				{
					type: "rectangle",
					...box,
					link: item.link,
					backgroundColor: "#ffec99",
					fillStyle: "solid",
					roundness: { type: 3 },
					label: { text: item.title, fontSize: 20 },
				},
			];
		}),
	).map((el) =>
		el.type === "rectangle" && toSiteData(el.customData) ? { ...el, ...EMBED_PROPS } : el,
	) as OrderedExcalidrawElement[];

// Export

const drawSiteForExport = async (
	el: ExcalidrawElement,
	data: SiteData,
	dark: boolean,
) => {
	const scale = Math.min(2, 2048 / Math.max(el.width, el.height));
	const w = Math.max(1, Math.round(el.width * scale));
	const h = Math.max(1, Math.round(el.height * scale));
	const canvas = new OffscreenCanvas(w, h);
	const ctx = canvas.getContext("2d");
	if (!ctx) throw new Error("Could not draw the export.");
	try {
		const thumb = getPlayer(data.url)?.thumbnail;
		const pic = thumb ? undefined : getSitePicture(el.id, toShownPage(data, dark));
		const blob = thumb
			? await fetchImageBlob(thumb)
			: pic
				? await (await fetch(pic.src)).blob()
				: undefined;
		if (!blob) throw new Error("No picture.");
		const bitmap = await createImageBitmap(blob);
		const fit = thumb ? Math.max(w / bitmap.width, h / bitmap.height) : w / bitmap.width;
		const dw = bitmap.width * fit;
		const dh = bitmap.height * fit;
		ctx.fillStyle = "#ffffff";
		ctx.fillRect(0, 0, w, h);
		ctx.drawImage(bitmap, (w - dw) / 2, thumb ? (h - dh) / 2 : 0, dw, dh);
		bitmap.close();
	} catch {
		const { hostname } = new URL(data.url);
		const size = Math.max(16, Math.min(w, h) / 12);
		ctx.fillStyle = "#2a2a2a";
		ctx.fillRect(0, 0, w, h);
		ctx.textAlign = "center";
		ctx.fillStyle = "#f0f0f0";
		ctx.font = `600 ${size}px system-ui, sans-serif`;
		ctx.fillText(data.title || hostname, w / 2, h / 2, w * 0.9);
		ctx.fillStyle = "#f0f0f099";
		ctx.font = `${size * 0.6}px system-ui, sans-serif`;
		ctx.fillText(hostname, w / 2, h / 2 + size * 1.3, w * 0.9);
	}
	return canvas.convertToBlob({ type: "image/jpeg", quality: 0.9 });
};

/** Site pictures of an export, told from pictures of the board by their file id. */
const EXPORT_PREFIX = "export-";
/** Beyond this, an export is made smaller to stay within what a canvas can hold. */
const MAX_EXPORT_SIDE = 16_000;
const MAX_EXPORT_AREA = 100_000_000;

export interface ExportOptions {
	type: "png" | "svg";
	scale: number;
	withBackground: boolean;
	dark: boolean;
	/** Keeps the board inside the picture, so it can be opened and edited again. */
	embedScene: boolean;
	/** Only for a preview: the longest side in pixels. */
	maxSide?: number;
}

/** The board in a board file, or kept inside an exported picture; else `null`. */
export const readScene = async (blob: Blob) => {
	const name = blob instanceof File ? blob.name : "";
	if (blob.type !== "image/png" && blob.type !== "image/svg+xml" && !isBoardPath(name))
		return null;
	try {
		const { elements, files } = await loadFromBlob(blob, null, null);
		return {
			files,
			elements: elements.flatMap((el): ExcalidrawElement[] => {
				if (BLOCKED_TYPES.has(el.type)) return [];
				const site = toSiteData(el.customData);
				// Undoes what `renderExport` does to a site.
				return el.type === "image" && el.fileId?.startsWith(EXPORT_PREFIX) && site
					? [{ ...el, ...EMBED_PROPS, link: toLink(site.url) } as ExcalidrawElement]
					: [el];
			}),
		};
	} catch {
		return null;
	}
};

/** Draws a board with a picture in place of every site. */
export const renderExport = async ({
	elements,
	files,
	background,
	type,
	scale,
	withBackground,
	dark,
	embedScene,
	maxSide,
}: ExportOptions & {
	elements: readonly NonDeleted<ExcalidrawElement>[];
	files: BinaryFiles;
	background: string;
}): Promise<Blob> => {
	const pictures: BinaryFiles = { ...files };
	const drawn = await Promise.all(
		elements.map(async (el): Promise<NonDeleted<ExcalidrawElement>> => {
			const data = toSite(el);
			if (!data) return el;
			const fileId = `${EXPORT_PREFIX}${el.id}` as FileId;
			pictures[fileId] = await toBinaryFile(
				await drawSiteForExport(el, data, dark),
				"image/jpeg",
				fileId,
			);
			return {
				...el,
				type: "image",
				fileId,
				status: "saved",
				scale: [1, 1],
				crop: null,
				roundness: null,
			};
		}),
	);
	const data = {
		elements: drawn,
		files: pictures,
		appState: { viewBackgroundColor: background },
	};
	const config = {
		padding: 24,
		theme: dark ? ("dark" as const) : ("light" as const),
		canvasBackgroundColor:
			withBackground && background !== "transparent" ? background : (false as const),
		embedScene,
	};
	if (type === "svg") {
		const svg = await exportScene({ type, data, config: { ...config, scale } });
		return new Blob([svg.outerHTML.replaceAll("&nbsp;", "\u00a0")], {
			type: "image/svg+xml",
		});
	}
	return exportScene({
		type,
		data,
		config: {
			...config,
			scale: (width, height) =>
				Math.min(
					scale,
					(maxSide ?? MAX_EXPORT_SIDE) / Math.max(width, height),
					Math.sqrt(MAX_EXPORT_AREA / (width * height)),
				),
		},
	});
};
