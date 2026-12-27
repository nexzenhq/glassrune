import type { RawElement } from "./board-document";

/**
 * Elements from a file or the clipboard, made into ones this version of
 * Excalidraw knows, before `restoreElements` drops the types it doesn't.
 *
 * TODO(excalidraw > 0.18.1): delete this. excalidraw.com has sticky notes,
 * but the latest stable package drops them, so they come in as filled
 * rectangles with their text. A test in `canvas.test.ts` fails once the
 * package has them.
 */
export const toKnownElements = (elements: readonly RawElement[]): RawElement[] =>
	elements.map((element) => {
		if (element.type === "stickynote") {
			const { baseHeight: _, ...rest } = element;
			return { ...rest, type: "rectangle", fillStyle: "solid" };
		}
		if (element.type === "text" && "baseFontSize" in element) {
			const { baseFontSize: _, ...rest } = element;
			return rest;
		}
		return element;
	});
