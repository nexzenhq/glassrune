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

/** Everything but the holes. `project` turns their coordinates into the element's. */
export const toHolePath = (
	holes: readonly Hole[],
	project: Project = (x, y) => [x, y],
	scale = 1,
) => {
	if (holes.length === 0) return "";
	const point = (x: number, y: number) =>
		project(x, y)
			.map((value) => value.toFixed(2))
			.join(" ");
	const paths = toDisjoint(holes).map(({ x, y, width, height, radius }) => {
		const r = Math.min(radius, width / 2, height / 2);
		const arc = `A${r * scale} ${r * scale} 0 0 1 `;
		const right = x + width;
		const bottom = y + height;
		return [
			`M${point(x + r, y)}`,
			`L${point(right - r, y)}${arc}${point(right, y + r)}`,
			`L${point(right, bottom - r)}${arc}${point(right - r, bottom)}`,
			`L${point(x + r, bottom)}${arc}${point(x, bottom - r)}`,
			`L${point(x, y + r)}${arc}${point(x + r, y)}Z`,
		].join("");
	});
	return `path(evenodd, "M${-FAR} ${-FAR}H${FAR}V${FAR}H${-FAR}Z${paths.join("")}")`;
};
