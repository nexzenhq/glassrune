import { describe, expect, test, vi } from "vitest";

vi.mock("@/lib/native", () => ({ invoke: vi.fn() }));
// Needs a browser, and nothing here uses it.
vi.mock("@excalidraw/excalidraw", () => ({}));

import { toKnownElements } from "../src/mainview/lib/canvas/board-file";
import { isImageLink } from "../src/mainview/lib/canvas/media";
import {
	chooseLiveSites,
	getPlayer,
	IDLE_UNLOAD_MS,
	LIVE_PRIORITY,
	OFFSCREEN_UNLOAD_MS,
	resizeSiteData,
	toAdoptedData,
	toBackdropColor,
	toCustomData,
	toHolePath,
	toPastedLinks,
	toSite,
	toSiteData,
	type SiteData,
} from "../src/mainview/lib/canvas/site-data";

const SITE: SiteData = {
	kind: "site",
	url: "https://example.com/",
	title: "Example",
	siteWidth: 1440,
	mode: "live",
};
const embed = {
	type: "embeddable" as const,
	width: 640,
	link: SITE.url,
	customData: toCustomData(SITE),
};

describe("a site on a board", () => {
	test("is read back as it was", () => {
		expect(toSite(embed)).toEqual(SITE);
		expect(toAdoptedData(embed)).toBeNull();
	});

	test("needs a web link", () => {
		for (const link of [null, "", "javascript:alert(1)", "/a", "file:///etc/passwd"])
			expect(toSite({ ...embed, link })).toBeNull();
		expect(
			toSiteData({ glassrune: { kind: "site", url: "data:text/html,hi" } }),
		).toBeNull();
	});

	test("can come from Moodmark, or another Excalidraw", () => {
		const { customData } = embed;
		expect(toSite({ ...embed, customData: { moodmark: customData.glassrune } })).toEqual(
			SITE,
		);
		const made = { ...embed, link: "https://a.com/x", customData: { theirs: 1 } };
		expect(toSite(made)).toMatchObject({ url: "https://a.com/x", siteWidth: 640 });
		expect(toAdoptedData(made)).toMatchObject({ theirs: 1 });
	});

	test("follows a link that was edited elsewhere", () => {
		const edited = { ...embed, link: "https://other.com/" };
		expect(toSite(edited)).toEqual({ ...SITE, title: "", url: "https://other.com/" });
		expect(toAdoptedData(edited)).not.toBeNull();
	});

	test("is laid out wider when resized, unless it is scaled", () => {
		const widthAt = (width: number, scaled = false) =>
			toSiteData(resizeSiteData(embed, width, scaled))?.siteWidth;
		expect(widthAt(320)).toBe(720);
		expect(widthAt(10_000)).toBe(3840);
		expect(widthAt(320, true)).toBe(1440);
	});
});

describe("chooseLiveSites", () => {
	const site = (id: string, priority: number, visible = true) => ({
		id,
		priority,
		visible,
	});
	const { none, toggle, hovered, selected, interactive } = LIVE_PRIORITY;

	test("never goes over the limit, and keeps the most wanted", () => {
		const live = chooseLiveSites(
			[
				site("a", toggle),
				site("b", toggle),
				site("c", hovered),
				site("d", selected),
				site("e", interactive),
			],
			new Map(),
			1000,
			3,
		);
		expect([...live.keys()]).toEqual(["e", "d", "c"]);
	});

	test("keeps a site for a while, and for less time out of view", () => {
		const current = new Map([
			["near", 0],
			["far", 0],
		]);
		const sites = [site("near", none), site("far", none, false)];
		const at = (now: number) => [...chooseLiveSites(sites, current, now).keys()];
		expect(at(OFFSCREEN_UNLOAD_MS - 1).toSorted()).toEqual(["far", "near"]);
		expect(at(OFFSCREEN_UNLOAD_MS)).toEqual(["near"]);
		expect(at(IDLE_UNLOAD_MS)).toEqual([]);
	});
});

describe("the hole a live site shows through", () => {
	const hole = (x: number) => ({ x, y: 0, width: 100, height: 50, radius: 6 });
	const pane = { x: 0, y: 0, width: 500, height: 500 };
	const count = (path: string) => path.split("M").length - 2;

	test("is there for every site, and only then", () => {
		expect(toHolePath([], pane)).toBe("");
		expect(count(toHolePath([hole(0), hole(200)], pane))).toBe(2);
	});

	test("isn't filled in again where two sites overlap", () => {
		// Cut into the parts left of, in, and right of the overlap.
		expect(count(toHolePath([hole(0), hole(60)], pane))).toBe(3);
	});

	test("ends at the canvas, so nothing shows behind the sidebar", () => {
		const path = toHolePath([hole(-40)], pane);
		// The left corners are cut off, the right ones stay round.
		expect(path).toContain("M0.00 0.00L54.00 0.00A6 6 0 0 1 60.00 6.00");
		expect(toHolePath([hole(-100)], pane)).toBe("");
	});

	test("is there however far out on the board the site is", () => {
		const far = 500_000;
		const path = toHolePath([hole(far)], null, (x, y) => [x - far, y]);
		expect(path).toBe(toHolePath([hole(0)], null));
	});

	test("projects all four corners of square holes under rotated transforms", () => {
		const square = { x: 0, y: 0, width: 100, height: 50, radius: 0 };
		// 90-degree rotation (x, y) -> (-y, x)
		const path = toHolePath([square], null, (x, y) => [-y, x]);
		expect(path).toContain("M0.00 0.00L0.00 100.00L-50.00 100.00L-50.00 0.00Z");
	});
});

describe("getPlayer", () => {
	const ID = "aqz-KE-bpKQ";
	const src = (url: string) => getPlayer(url)?.src(true);

	test("finds YouTube videos in all their addresses", () => {
		for (const path of [
			`www.youtube.com/watch?v=${ID}`,
			`m.youtube.com/watch?app=desktop&v=${ID}&list=abc`,
			`youtu.be/${ID}?si=x`,
			`www.youtube.com/shorts/${ID}`,
			`www.youtube.com/live/${ID}`,
		])
			expect(src(`https://${path}`)).toBe(`https://www.youtube.com/embed/${ID}?`);
		expect(src(`https://youtu.be/${ID}?t=1m30s`)).toMatch(/&start=90$/);
	});

	test("finds posts on X", () => {
		for (const path of ["x.com/a/status/20?s=20", "twitter.com/a/status/20/video/1"])
			expect(src(`https://${path}`)).toContain("Tweet.html?id=20&");
	});

	test("leaves everything else a page", () => {
		for (const url of [
			"https://www.youtube.com/@blender",
			`https://notyoutube.com/watch?v=${ID}`,
			`https://youtube.com.evil.com/watch?v=${ID}`,
			"https://x.com/jack",
			"nonsense",
		])
			expect(getPlayer(url)).toBeNull();
	});
});

test("pasted text is links only when there is nothing else in it", () => {
	const links = ["https://a.com/x?y=1", "http://b.com"];
	expect(toPastedLinks(` ${links.join("\n\n")}\n`)).toEqual(links);
	for (const text of ["", "see https://a.com", "a.com", "javascript:alert(1)"])
		expect(toPastedLinks(text)).toEqual([]);
});

test("links named like an image are told from pages", () => {
	expect(isImageLink("https://a.com/x.PNG?w=1#a")).toBe(true);
	for (const url of ["https://a.com/?f=x.png", "https://a.com/png", "x.png"])
		expect(isImageLink(url)).toBe(false);
});

test("sticky notes from newer Excalidraws become rectangles", () => {
	const note = { id: "n", type: "stickynote", baseHeight: 10, height: 90 };
	expect(toKnownElements([note])).toEqual([
		{ id: "n", type: "rectangle", height: 90, fillStyle: "solid" },
	]);
});

test("toBackdropColor matches dark-mode invert(93%) hue-rotate(180deg)", () => {
	expect(toBackdropColor("transparent", true)).toBe("transparent");
	expect(toBackdropColor("#ffffff", false)).toBe("#ffffff");
	expect(toBackdropColor("#ffffff", true)).toBe("rgb(18 18 18)");
	expect(toBackdropColor("#f5faff", true)).toBe("rgb(19 23 28)");
});
