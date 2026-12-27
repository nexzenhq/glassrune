import type { BinaryFileData } from "@excalidraw/excalidraw/types";
import { fetchImage } from "@/lib/ipc";
import { convertFileSrc } from "@/lib/native";
import { getRelativeLink } from "@/lib/paths";
import type { LibraryItem } from "./drag";
import { toNoteItem, toSiteItem, type NewItem } from "./elements";
import { prepareImage } from "./encode";
import { toBinaryFile } from "./files";
import { newMediaSize } from "./geometry";

export interface Intake {
	items: NewItem[];
	files: BinaryFileData[];
	failed: number;
}

export const IMAGE_EXTENSION = /\.(avif|bmp|gif|jpe?g|png|svg|webp)(?:[?#]|$)/i;

/** Whether an address is named like an image file. */
export const isImageLink = (url: string) =>
	URL.canParse(url) && IMAGE_EXTENSION.test(new URL(url).pathname);

const joinIntakes = (intakes: readonly Intake[]): Intake => ({
	items: intakes.flatMap(({ items }) => items),
	files: intakes.flatMap(({ files }) => files),
	failed: intakes.reduce((total, { failed }) => total + failed, 0),
});

/** Through an `<img>`, which unlike `createImageBitmap` also reads SVG. */
const readNaturalSize = async (dataUrl: string) => {
	const image = new Image();
	image.src = dataUrl;
	await image.decode();
	return { width: image.naturalWidth, height: image.naturalHeight };
};

/** Images, which the board keeps a copy of. */
export const intakeImages = async (blobs: readonly Blob[]): Promise<Intake> => {
	const intake: Intake = { items: [], files: [], failed: 0 };
	// One at a time, so memory stays flat with many large images.
	for (const blob of blobs) {
		try {
			const file = await toBinaryFile(await prepareImage(blob));
			const { width, height } = await readNaturalSize(file.dataURL);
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

/** The bytes behind a `data:` URL. */
export const dataUrlToBlob = async (dataUrl: string) => (await fetch(dataUrl)).blob();

/** An image on the web, read by the main process: a page may not. */
export const fetchImageBlob = async (url: string) => {
	const { type, base64 } = await fetchImage(url);
	return dataUrlToBlob(`data:${type};base64,${base64}`);
};

/** An image dragged from a web page, or a link to one. */
export const intakeImageUrl = async (url: string): Promise<Intake> =>
	intakeImages([
		await (url.startsWith("data:") ? dataUrlToBlob(url) : fetchImageBlob(url)),
	]);

/** Pasted addresses. An image's becomes the image, and any other a site. */
export const intakeLinks = async (urls: readonly string[]) =>
	joinIntakes(
		await Promise.all(
			urls.map(async (url): Promise<Intake> => {
				const site = { items: [toSiteItem(url)], files: [], failed: 0 };
				if (!isImageLink(url)) return site;
				// A page can be named like an image, as on GitHub: it is a site.
				const image = await intakeImageUrl(url).catch(() => undefined);
				return image && image.items.length > 0 ? image : site;
			}),
		),
	);

/** Notes and images of the workspace, for the board at `boardPath`. */
export const intakeLibrary = async (
	items: readonly LibraryItem[],
	boardPath: string,
): Promise<Intake> => {
	// A card is measured as it is made, which needs its font.
	const titles = items.filter(({ kind }) => kind === "note").map(({ title }) => title);
	if (titles.length > 0)
		await document.fonts.load("20px Excalifont", titles.join("")).catch(() => []);

	const intakes: Intake[] = [];
	// One at a time, as in `intakeImages`.
	for (const { kind, path, title } of items) {
		if (kind === "note") {
			const note = toNoteItem(title, getRelativeLink(boardPath, path));
			intakes.push({ items: [note], files: [], failed: 0 });
			continue;
		}
		const response = await fetch(convertFileSrc(path)).catch(() => undefined);
		intakes.push(
			response?.ok
				? await intakeImages([await response.blob()])
				: { items: [], files: [], failed: 1 },
		);
	}
	return joinIntakes(intakes);
};
