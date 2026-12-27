/**
 * Dragging any of a site's handles changes the window its page is laid out
 * in, at the same scale. With Shift, the whole site scales.
 */
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { toSite, toSiteData, toCustomData } from "./item-data";
import { getPlayer } from "./players";

type ResizeStart = Pick<ExcalidrawElement, "type" | "link" | "width" | "customData">;

/**
 * The `customData` of a resized site, from how it was when the drag began, or
 * `null` when it is not a site. Its width stays as it was when only its height
 * changed, or when the whole site was scaled.
 */
export const resizeSiteData = (start: ResizeStart, width: number, scaled: boolean) => {
	const data = toSite(start);
	if (!data) return null;
	// A player is as wide as it is drawn.
	if (getPlayer(data.url)) return null;
	const ratio = scaled || start.width <= 0 ? 1 : width / start.width;
	const customData = {
		...start.customData,
		...toCustomData({ ...data, siteWidth: data.siteWidth * ratio }),
	};
	// Read back, which rounds the width and keeps it within its limits.
	const resized = toSiteData(customData);
	return resized && { ...customData, ...toCustomData(resized) };
};
