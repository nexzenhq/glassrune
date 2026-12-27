import { z } from "zod";

/** How a site picks between its picture and its live page. */
const SITE_MODES = ["auto", "live", "static"] as const;
export const DEFAULT_SITE_WIDTH = 1440;
const MIN_SITE_WIDTH = 240;
const MAX_SITE_WIDTH = 3840;

/** Only web links: a board can come from anywhere. */
const toWebUrl = (value: unknown) => {
	const url = typeof value === "string" ? value.trim() : "";
	return /^https?:\/\//i.test(url) && URL.canParse(url) ? url : "";
};

const toSiteWidth = (width: number) =>
	Math.round(Math.min(MAX_SITE_WIDTH, Math.max(MIN_SITE_WIDTH, width)));

const siteSchema = z.object({
	kind: z.literal("site"),
	url: z.string().transform(toWebUrl).pipe(z.string().min(1)),
	title: z.string().catch(""),
	/** Width the page is laid out at, in CSS pixels, before scaling. */
	siteWidth: z.coerce.number().catch(DEFAULT_SITE_WIDTH).transform(toSiteWidth),
	mode: z.enum(SITE_MODES).catch("auto"),
});

/** A website on a board, kept in its element's `customData`. */
export type SiteData = z.infer<typeof siteSchema>;
export type SiteMode = SiteData["mode"];

/** `moodmark` is on sites copied from a Moodmark canvas. */
const customDataSchema = z.object({ glassrune: siteSchema }).or(
	z.object({ moodmark: siteSchema }).transform(({ moodmark }) => ({
		glassrune: moodmark,
	})),
);

/** The site in an element's `customData`, or `null` for a plain drawing. */
export const toSiteData = (customData: unknown): SiteData | null =>
	customDataSchema.safeParse(customData).data?.glassrune ?? null;

/** The `customData` to store on an element for a site. */
export const toCustomData = (data: SiteData) => ({ glassrune: data });

/**
 * What a site is to Excalidraw: a web embed, with no look of its own. Other
 * Excalidraws show it as one, and hand its `customData` back untouched.
 */
export const EMBED_PROPS = {
	type: "embeddable",
	strokeColor: "transparent",
	backgroundColor: "transparent",
	roundness: { type: 3 },
} as const;

/**
 * A web address in the form Excalidraw stores unchanged: it escapes quotes,
 * and reads the `&#` before an anchor as a character code.
 */
export const toLink = (url: string) => new URL(url).href.replace(/&+#/g, "#");

/** The addresses in pasted text, if there is nothing else in it. */
export const toPastedLinks = (text: string) => {
	const lines = text.split(/\s+/).filter(Boolean);
	return lines.every(toWebUrl) ? lines : [];
};

interface SiteElement {
	type: string;
	width: number;
	link?: unknown;
	customData?: unknown;
}

/**
 * The site an element stands for, if it is one. Its `link` decides the
 * address: an embed made elsewhere, or whose link was edited there, is a site
 * at that address, laid out as wide as it is drawn.
 */
export const toSite = ({
	type,
	width,
	link,
	customData,
}: SiteElement): SiteData | null => {
	const url = toWebUrl(link);
	if (type !== "embeddable" || !url) return null;
	const data = toSiteData(customData);
	if (data && toLink(data.url) === toLink(url)) return data;
	return {
		kind: "site",
		url: toLink(url),
		title: "",
		siteWidth: data?.siteWidth ?? toSiteWidth(width),
		mode: data?.mode ?? "auto",
	};
};

/** Whether our own layer draws this element. */
export const isSite = (element: SiteElement) => toSite(element) !== null;

/**
 * The `customData` an embed needs to be the site it stands for, or `null`
 * when it has it, or isn't one.
 */
export const toAdoptedData = (element: SiteElement) => {
	const site = toSite(element);
	const data = toSiteData(element.customData);
	if (!site || (data && toLink(data.url) === toLink(site.url))) return null;
	const { moodmark: _, ...rest } = (element.customData ?? {}) as Record<string, unknown>;
	return { ...rest, ...toCustomData(site) };
};
