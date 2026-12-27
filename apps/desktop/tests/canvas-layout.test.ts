import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { describe, expect, test } from "vitest";
import {
	findFreeCenter,
	layoutColumns,
	type Box,
} from "../src/mainview/lib/canvas/geometry";
import { organizeElements } from "../src/mainview/lib/canvas/organize";
import { fitPost } from "../src/mainview/lib/canvas/post-size";

const overlap = (a: Box, b: Box) =>
	a.x < b.x + b.width &&
	b.x < a.x + a.width &&
	a.y < b.y + b.height &&
	b.y < a.y + a.height;

test("columns never overlap", () => {
	const sizes = Array.from({ length: 23 }, (_, index) => ({
		width: 100 + ((index * 37) % 200),
		height: 80 + ((index * 53) % 300),
	}));
	const boxes = layoutColumns(sizes).map((position, index) => ({
		...position,
		...sizes[index]!,
	}));
	for (const [index, box] of boxes.entries())
		for (const other of boxes.slice(index + 1)) expect(overlap(box, other)).toBe(false);
});

test("new items go beside what is in the middle", () => {
	const size = { width: 100, height: 100 };
	const center = findFreeCenter(size, { x: 0, y: 0 }, [{ x: -50, y: -50, ...size }]);
	expect(center.x).toBeGreaterThan(100);
	expect(center.y).toBe(0);
});

describe("tidying up", () => {
	const element = (id: string, x: number, y: number, extra: object = {}) =>
		({
			id,
			type: "rectangle",
			x,
			y,
			width: 100,
			height: 100,
			angle: 0,
			groupIds: [],
			frameId: null,
			isDeleted: false,
			locked: false,
			boundElements: null,
			...extra,
		}) as unknown as ExcalidrawElement;
	const apply = (elements: ExcalidrawElement[], selected: string[] = []) => {
		const moves = organizeElements(elements, new Set(selected));
		return new Map(
			elements.map((entry) => [entry.id, { ...entry, ...moves.get(entry.id) }]),
		);
	};

	test("moves groups, and text in shapes, as one", () => {
		const result = apply([
			element("x", 0, 0),
			element("a", 10, 0, { groupIds: ["g"] }),
			element("b", 40, 30, { groupIds: ["g"] }),
			element("box", 5, 5),
			element("label", 25, 35, { type: "text", containerId: "box" }),
		]);
		const offset = (from: string, to: string) => [
			result.get(to)!.x - result.get(from)!.x,
			result.get(to)!.y - result.get(from)!.y,
		];
		expect(offset("a", "b")).toEqual([30, 30]);
		expect(offset("box", "label")).toEqual([20, 30]);
	});

	test("moves only the selection, and nothing locked", () => {
		const result = apply(
			[
				element("a", 0, 0),
				element("b", 5, 5),
				element("c", 6, 6),
				element("d", 7, 7, { locked: true }),
			],
			["a", "b", "d"],
		);
		expect(result.get("b")).not.toMatchObject({ x: 5, y: 5 });
		expect(result.get("c")).toMatchObject({ x: 6, y: 6 });
		expect(result.get("d")).toMatchObject({ x: 7, y: 7 });
	});
});

test("a post is as tall as its card, and grows away from the dragged corner", () => {
	const box = { x: 10, y: 20, width: 480, height: 480, angle: 0 };
	expect(fitPost(box, 225)).toEqual({ x: 10, y: 20, width: 480, height: 225 });
	const fit = fitPost({ ...box, x: -500, width: 990 }, 225, box, "nw");
	expect([fit.x + fit.width, fit.y + fit.height]).toEqual([490, 500]);
});
