import { z } from "zod";

/** What the Add tray puts on a drag. */
const DRAG_TYPE = "application/x-glassrune-canvas";

const itemSchema = z.object({
	kind: z.enum(["note", "image"]),
	path: z.string(),
	title: z.string(),
});
export type LibraryItem = z.infer<typeof itemSchema>;

export const setCanvasDrag = (data: DataTransfer, item: LibraryItem) => {
	data.setData(DRAG_TYPE, JSON.stringify(item));
	data.effectAllowed = "copy";
};

export const hasCanvasDrag = (data: DataTransfer) => data.types.includes(DRAG_TYPE);

export const getCanvasDrag = (data: DataTransfer): LibraryItem | null => {
	try {
		return itemSchema.parse(JSON.parse(data.getData(DRAG_TYPE)));
	} catch {
		return null;
	}
};
