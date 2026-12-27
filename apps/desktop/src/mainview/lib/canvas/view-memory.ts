/** Where each board was last looked at. Kept on this computer, not in the file. */
import { z } from "zod";

const KEY = "glassrune.canvas-views";
const MAX_VIEWS = 100;

const viewSchema = z.object({
	scrollX: z.number(),
	scrollY: z.number(),
	zoom: z.number().min(0.1).max(30),
});
export type CanvasView = z.infer<typeof viewSchema>;
const viewsSchema = z.array(z.tuple([z.string(), viewSchema]));

const readViews = () => {
	try {
		return new Map(viewsSchema.parse(JSON.parse(localStorage.getItem(KEY) ?? "[]")));
	} catch {
		return new Map<string, CanvasView>();
	}
};

export const recallView = (path: string) => readViews().get(path);

export const rememberView = (path: string, view: CanvasView) => {
	const views = readViews();
	// Deleted first, so it moves to the end: the newest are kept.
	views.delete(path);
	views.set(path, view);
	try {
		localStorage.setItem(KEY, JSON.stringify([...views].slice(-MAX_VIEWS)));
	} catch {
		// Storage is full or off; the board opens on its content instead.
	}
};
