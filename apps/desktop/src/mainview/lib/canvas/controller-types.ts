import type { BoardLibrary } from "../../../shared/rpc";
import type { CanvasActionName } from "./bridge";
import type { LibraryItem } from "./drag";
import type { SiteData } from "./item-data";

/** Excalidraw's tools the bar offers. */
export const CANVAS_TOOLS = [
	"selection",
	"hand",
	"rectangle",
	"diamond",
	"ellipse",
	"arrow",
	"line",
	"freedraw",
	"text",
	"eraser",
	"frame",
] as const;
export type CanvasTool = (typeof CANVAS_TOOLS)[number];

export interface CanvasSelection {
	ids: string[];
	/** Types of the selected elements, text inside shapes included. */
	types: string[];
	/** The selected elements form a group. */
	grouped: boolean;
	locked: boolean;
	/** Set when one site is selected. */
	site?: SiteData;
	/** Set when one image is selected. */
	imageFileId?: string;
}

/** Styles of the selection, or of what the active tool will draw. */
export interface CanvasStyle {
	/** Element types the styles apply to. */
	types: string[];
	strokeColor: string;
	backgroundColor: string;
	fillStyle: string;
	strokeWidth: number;
	strokeStyle: string;
	roughness: number;
	round: boolean;
	opacity: number;
	fontFamily: number;
	fontSize: number;
	textAlign: string;
	arrowType: "sharp" | "round" | "elbow";
	startArrowhead: string | null;
	endArrowhead: string | null;
}

export interface Point {
	clientX: number;
	clientY: number;
}

export type LibraryNote = BoardLibrary["notes"][number];

/** What the bars, menus and tray can ask of a board. */
export interface CanvasController {
	focus: () => void;
	setTool: (tool: CanvasTool) => void;
	toggleToolLock: () => void;
	run: (name: CanvasActionName, value?: unknown) => void;
	zoomBy: (factor: number) => void;
	resetZoom: () => void;
	zoomToFit: () => void;
	toggleGrid: () => void;
	setBackground: (color: string) => void;
	openHelp: () => void;
	/** Adds items in the middle of the view, or around a point. */
	addLibraryItems: (items: readonly LibraryItem[], point?: Point) => Promise<void>;
	addImages: (blobs: readonly Blob[], point?: Point) => Promise<void>;
	/** Puts pasted addresses where the pointer is. */
	addLinks: (urls: readonly string[]) => Promise<void>;
	/** Adds an image dragged from a web page. */
	addImageUrl: (url: string, point: Point) => Promise<void>;
	updateSite: (id: string, change: Partial<Pick<SiteData, "mode" | "siteWidth">>) => void;
	/** Loads a site again, past the cache. */
	reloadSite: (id: string) => void;
	interact: (id: string) => void;
	/** Interacts, and plays or pauses a YouTube video. */
	activate: (id: string) => void;
	stopInteracting: () => void;
	organize: () => void;
	saveImage: (fileId: string) => Promise<void>;
	exportPng: () => Promise<void>;
	copyPng: () => Promise<void>;
}
