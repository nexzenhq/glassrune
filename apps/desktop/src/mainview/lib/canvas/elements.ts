import { convertToExcalidrawElements } from "@excalidraw/excalidraw";
import type { ExcalidrawElementSkeleton } from "@excalidraw/excalidraw/data/transform";
import type {
	FileId,
	OrderedExcalidrawElement,
} from "@excalidraw/excalidraw/element/types";
import { newSiteSize, type Box, type BoxSize } from "./geometry";
import {
	DEFAULT_SITE_WIDTH,
	EMBED_PROPS,
	toCustomData,
	toLink,
	toSiteData,
	type SiteData,
} from "./item-data";
import { getPlayer } from "./players";

/** Something about to go on a board, before it has a place. */
export type NewItem = BoxSize &
	(
		| { kind: "image"; fileId: FileId }
		| { kind: "site"; data: SiteData }
		/** `link` is the note's path from the board's folder. */
		| { kind: "note"; title: string; link: string }
	);

export const toSiteItem = (url: string): NewItem => ({
	...(getPlayer(url)?.size ?? newSiteSize()),
	kind: "site",
	data: { kind: "site", url, title: "", siteWidth: DEFAULT_SITE_WIDTH, mode: "auto" },
});

export const toNoteItem = (title: string, link: string): NewItem => ({
	width: 240,
	height: 96,
	kind: "note",
	title,
	link,
});

const toSkeleton = (item: NewItem, box: Box): ExcalidrawElementSkeleton => {
	switch (item.kind) {
		case "image":
			return { type: "image", ...box, fileId: item.fileId, status: "saved" };
		case "site":
			// An embed has no skeleton; a rectangle has all it needs.
			return {
				type: "rectangle",
				...box,
				link: toLink(item.data.url),
				customData: toCustomData(item.data),
			};
		case "note":
			return {
				type: "rectangle",
				...box,
				link: item.link,
				backgroundColor: "#ffec99",
				fillStyle: "solid",
				roundness: { type: 3 },
				label: { text: item.title, fontSize: 20 },
			};
	}
};

/** Excalidraw elements for items, each in its box. */
export const toElements = (items: readonly NewItem[], boxes: readonly Box[]) =>
	convertToExcalidrawElements(
		items.flatMap((item, index) => {
			const box = boxes[index];
			return box ? [toSkeleton(item, box)] : [];
		}),
	).map((element) =>
		element.type === "rectangle" && toSiteData(element.customData)
			? { ...element, ...EMBED_PROPS }
			: element,
	) as OrderedExcalidrawElement[];
