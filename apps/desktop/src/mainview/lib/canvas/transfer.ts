/** What a drop on a board holds, besides our own drags and image files. */
import { IMAGE_EXTENSION } from "./intake";

const isImageUrl = (url: string) => /^(?:https?:|data:image\/)/i.test(url);

const firstListedUrl = (uriList: string) =>
	uriList
		.split(/\r?\n/)
		.map((line) => line.trim())
		.find((line) => line && !line.startsWith("#") && isImageUrl(line));

const firstImageSrc = (html: string) => {
	if (!html) return undefined;
	const page = new DOMParser().parseFromString(html, "text/html");
	const src = page.querySelector("img[src]")?.getAttribute("src")?.trim();
	return src && isImageUrl(src) ? src : undefined;
};

/** Files, or an image dragged from a web page. Readable during the drag. */
export const hasDroppable = (types: readonly string[]) =>
	["Files", "text/uri-list", "text/html"].some((type) => types.includes(type));

export const imageFiles = (data: DataTransfer | null) =>
	[...(data?.files ?? [])].filter((file) => file.type.startsWith("image/"));

/**
 * The image or page that was dragged. A linked image drags as its link, with
 * the image in the HTML; the image is what was meant.
 */
export const droppedUrl = (data: DataTransfer) => {
	const listed = firstListedUrl(data.getData("text/uri-list"));
	const image = firstImageSrc(data.getData("text/html"));
	return listed && (!image || IMAGE_EXTENSION.test(listed)) ? listed : image;
};
