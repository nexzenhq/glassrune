/**
 * Live sites are behind the page, so whatever the page paints where one shows
 * must have a hole there. This makes the `clip-path` for that.
 */
import type { Box } from "./geometry";

export interface Hole extends Box {
	radius: number;
}

type Project = (x: number, y: number) => readonly [number, number];

const overlap = (a: Box, b: Box) =>
	a.x < b.x + b.width &&
	b.x < a.x + a.width &&
	a.y < b.y + b.height &&
	b.y < a.y + a.height;

const steps = (edges: number[]) => {
	const sorted = [...new Set(edges)].toSorted((a, b) => a - b);
	return sorted.slice(1).map((to, index) => ({ from: sorted[index], to }));
};

/** The same area without overlaps, which the path's fill rule would refill. */
const toDisjoint = (holes: readonly Hole[]): readonly Hole[] => {
	const isApart = holes.every((hole, index) =>
		holes.slice(index + 1).every((other) => !overlap(hole, other)),
	);
	if (isApart) return holes;
	const rows = steps(holes.flatMap(({ y, height }) => [y, y + height]));
	const columns = steps(holes.flatMap(({ x, width }) => [x, x + width]));
	return rows.flatMap((row) =>
		columns.flatMap((column) => {
			const box = {
				x: column.from,
				y: row.from,
				width: column.to - column.from,
				height: row.to - row.from,
			};
			return holes.some((hole) => overlap(hole, box)) ? [{ ...box, radius: 0 }] : [];
		}),
	);
};

const FAR = 100_000;

export const EVERYWHERE: Box = { x: -FAR, y: -FAR, width: 2 * FAR, height: 2 * FAR };

/** The part of a hole inside `clip`. A corner that is cut off is square. */
const toClipped = (hole: Hole, clip: Box) => {
	const left = Math.max(hole.x, clip.x);
	const top = Math.max(hole.y, clip.y);
	const right = Math.min(hole.x + hole.width, clip.x + clip.width);
	const bottom = Math.min(hole.y + hole.height, clip.y + clip.height);
	if (left >= right || top >= bottom) return [];
	const radius = Math.min(hole.radius, (right - left) / 2, (bottom - top) / 2);
	const isLeftCut = left > hole.x;
	const isTopCut = top > hole.y;
	const isRightCut = right < hole.x + hole.width;
	const isBottomCut = bottom < hole.y + hole.height;
	return [
		{
			left,
			top,
			right,
			bottom,
			topLeft: isTopCut || isLeftCut ? 0 : radius,
			topRight: isTopCut || isRightCut ? 0 : radius,
			bottomRight: isBottomCut || isRightCut ? 0 : radius,
			bottomLeft: isBottomCut || isLeftCut ? 0 : radius,
		},
	];
};

/**
 * Everything but the holes, which end at `clip`: the window's background also
 * goes behind the sidebar. `project` turns coordinates into the element's.
 */
export const toHolePath = (
	holes: readonly Hole[],
	clip: Box,
	project: Project = (x, y) => [x, y],
	scale = 1,
) => {
	const parts = toDisjoint(holes).flatMap((hole) => toClipped(hole, clip));
	if (parts.length === 0) return "";
	const point = (x: number, y: number) =>
		project(x, y)
			.map((value) => value.toFixed(2))
			.join(" ");
	const arc = (r: number) => `A${r * scale} ${r * scale} 0 0 1 `;
	const paths = parts.map(
		({ left, top, right, bottom, topLeft, topRight, bottomRight, bottomLeft }) =>
			[
				`M${point(left + topLeft, top)}`,
				`L${point(right - topRight, top)}${arc(topRight)}${point(right, top + topRight)}`,
				`L${point(right, bottom - bottomRight)}${arc(bottomRight)}${point(right - bottomRight, bottom)}`,
				`L${point(left + bottomLeft, bottom)}${arc(bottomLeft)}${point(left, bottom - bottomLeft)}`,
				`L${point(left, top + topLeft)}${arc(topLeft)}${point(left + topLeft, top)}Z`,
			].join(""),
	);
	return `path(evenodd, "M${-FAR} ${-FAR}H${FAR}V${FAR}H${-FAR}Z${paths.join("")}")`;
};
