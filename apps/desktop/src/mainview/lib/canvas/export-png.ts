/**
 * PNG export. Sites are not part of Excalidraw's scene, so each is swapped for a
 * picture of itself first: how it last looked, else a plain card with its name.
 */
import { exportToBlob } from "@excalidraw/excalidraw";
import type {
	ExcalidrawElement,
	FileId,
	NonDeleted,
} from "@excalidraw/excalidraw/element/types";
import type { BinaryFiles } from "@excalidraw/excalidraw/types";
import { toBinaryFile } from "./files";
import { boundsOf } from "./geometry";
import { dataUrlToBlob, fetchImageBlob } from "./intake";
import { toSite, type SiteData } from "./item-data";
import { getPlayer, toShownPage } from "./players";
import { getSitePicture } from "./site-pictures";

const EXPORT_PADDING = 24;
const EXPORT_SCALE = 2;
/** Browsers refuse or blank out canvases much larger than this. */
const MAX_EXPORT_SIDE = 8192;
/** Sites' pictures are drawn at this many pixels per scene unit. */
const PICTURE_SCALE = 2;
const MAX_PICTURE_SIDE = 2560;

const findPicture = async (id: string, data: SiteData, dark: boolean) => {
	const thumbnail = getPlayer(data.url)?.thumbnail;
	if (thumbnail) return fetchImageBlob(thumbnail);
	const picture = getSitePicture(id, toShownPage(data, dark));
	return picture && dataUrlToBlob(picture.src);
};

const drawCard = (
	context: OffscreenCanvasRenderingContext2D,
	{ url, title }: SiteData,
	width: number,
	height: number,
) => {
	const { hostname } = new URL(url);
	const size = Math.max(16, Math.min(width, height) / 12);
	context.fillStyle = "#2a2a2a";
	context.fillRect(0, 0, width, height);
	context.textAlign = "center";
	context.fillStyle = "#f0f0f0";
	context.font = `600 ${size}px system-ui, sans-serif`;
	context.fillText(title || hostname, width / 2, height / 2, width * 0.9);
	context.fillStyle = "#f0f0f099";
	context.font = `${size * 0.6}px system-ui, sans-serif`;
	context.fillText(hostname, width / 2, height / 2 + size * 1.3, width * 0.9);
};

/** The site as it looks on the board: filled, from the top, cropped below. */
const drawSite = async (element: ExcalidrawElement, data: SiteData, dark: boolean) => {
	const scale = Math.min(
		PICTURE_SCALE,
		MAX_PICTURE_SIDE / Math.max(element.width, element.height),
	);
	const width = Math.max(1, Math.round(element.width * scale));
	const height = Math.max(1, Math.round(element.height * scale));
	const canvas = new OffscreenCanvas(width, height);
	const context = canvas.getContext("2d");
	if (!context) throw new Error("Could not draw the export.");

	try {
		const picture = await findPicture(element.id, data, dark);
		if (!picture) throw new Error("No picture.");
		const bitmap = await createImageBitmap(picture);
		const isPage = !getPlayer(data.url)?.thumbnail;
		const fit = isPage
			? width / bitmap.width
			: Math.max(width / bitmap.width, height / bitmap.height);
		const drawnWidth = bitmap.width * fit;
		const drawnHeight = bitmap.height * fit;
		context.fillStyle = "#ffffff";
		context.fillRect(0, 0, width, height);
		context.drawImage(
			bitmap,
			(width - drawnWidth) / 2,
			isPage ? 0 : (height - drawnHeight) / 2,
			drawnWidth,
			drawnHeight,
		);
		bitmap.close();
	} catch {
		drawCard(context, data, width, height);
	}
	return canvas.convertToBlob({ type: "image/png" });
};

interface PngExport {
	elements: readonly NonDeleted<ExcalidrawElement>[];
	files: BinaryFiles;
	background: string;
	dark: boolean;
}

export const renderPng = async ({ elements, files, background, dark }: PngExport) => {
	const pictures: BinaryFiles = { ...files };
	const drawn: NonDeleted<ExcalidrawElement>[] = [];
	for (const element of elements) {
		const data = toSite(element);
		if (!data) {
			drawn.push(element);
			continue;
		}
		const fileId = `export-${element.id}` as FileId;
		pictures[fileId] = await toBinaryFile(await drawSite(element, data, dark), fileId);
		drawn.push({
			...element,
			type: "image",
			fileId,
			status: "saved",
			scale: [1, 1],
			crop: null,
			roundness: null,
		});
	}

	const bounds = boundsOf(drawn);
	const longest = bounds ? Math.max(bounds.width, bounds.height) : 0;
	return exportToBlob({
		elements: drawn,
		files: pictures,
		mimeType: "image/png",
		exportPadding: EXPORT_PADDING,
		appState: {
			// Glass has nothing to show in a picture, so it stays clear.
			exportBackground: background !== "transparent",
			viewBackgroundColor: background,
			exportWithDarkMode: dark,
		},
		getDimensions: (width: number, height: number) => {
			const side = Math.max(width, height, longest, 1);
			const scale = Math.min(EXPORT_SCALE, MAX_EXPORT_SIDE / side);
			return { width: width * scale, height: height * scale, scale };
		},
	});
};
