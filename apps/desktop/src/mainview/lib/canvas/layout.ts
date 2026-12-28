/** Layout geometry and tidy-up column arrangement in scene coordinates. */
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";

export type Box = { x: number; y: number; width: number; height: number };
export type BoxSize = { width: number; height: number };
type Arrow = Extract<ExcalidrawElement, { type: "arrow" }>;
export type ElementMove = Partial<Pick<Arrow, "x" | "y" | "points" | "width" | "height">>;

export const ITEM_GAP = 40;
export const NEW_SITE_WIDTH = 640;
export const NEW_MEDIA_SIDE = 480;
const ROW_HEIGHT = 120;
const MAX_RINGS = 12;

export const newSiteSize = (): BoxSize => ({
	width: NEW_SITE_WIDTH,
	height: NEW_SITE_WIDTH / 1.6,
});

export const newMediaSize = (width?: number, height?: number): BoxSize => {
	if (!width || !height) return { width: 480, height: 320 };
	const scale = Math.min(1, NEW_MEDIA_SIDE / Math.max(width, height));
	return { width: width * scale, height: height * scale };
};

export const boundsOf = (boxes: readonly Box[]): Box | null => {
	if (boxes.length === 0) return null;
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const b of boxes) {
		if (b.x < minX) minX = b.x;
		if (b.y < minY) minY = b.y;
		if (b.x + b.width > maxX) maxX = b.x + b.width;
		if (b.y + b.height > maxY) maxY = b.y + b.height;
	}
	return { x: minX, y: minY, width: maxX - minX, height: maxY - minY };
};

const pointsBounds = (points: readonly (readonly number[])[]) => {
	let minX = Infinity;
	let minY = Infinity;
	let maxX = -Infinity;
	let maxY = -Infinity;
	for (const [px = 0, py = 0] of points) {
		if (px < minX) minX = px;
		if (py < minY) minY = py;
		if (px > maxX) maxX = px;
		if (py > maxY) maxY = py;
	}
	return { minX, minY, width: maxX - minX, height: maxY - minY };
};

/** Lays boxes into balanced columns, placing each in the shortest column. */
export const layoutColumns = (sizes: readonly BoxSize[], gap = ITEM_GAP) => {
	if (sizes.length === 0) return [];
	let colW = 0;
	for (const s of sizes) if (s.width > colW) colW = s.width;
	let area = 0;
	for (const s of sizes) area += (colW + gap) * (s.height + gap);
	const ideal = Math.round(Math.sqrt(area * 1.6) / (colW + gap));
	const heights = Array.from(
		{ length: Math.max(1, Math.min(sizes.length, ideal)) },
		() => 0,
	);
	return sizes.map(({ height }) => {
		let col = 0;
		for (let i = 1; i < heights.length; i++) if (heights[i]! < heights[col]!) col = i;
		const y = heights[col]!;
		heights[col] = y + height + gap;
		return { x: col * (colW + gap), y };
	});
};

export const layoutAround = (
	sizes: readonly BoxSize[],
	cx: number,
	cy: number,
): Box[] => {
	const positions = layoutColumns(sizes);
	const boxes = sizes.map((size, i) => ({ ...size, ...positions[i]! }));
	const bounds = boundsOf(boxes);
	if (!bounds) return [];
	const ox = cx - bounds.width / 2;
	const oy = cy - bounds.height / 2;
	return boxes.map((b) => ({ ...b, x: b.x + ox, y: b.y + oy }));
};

/** Finds the nearest non-overlapping center in rings around `center`. */
export const findFreeCenter = (
	size: BoxSize,
	center: { x: number; y: number },
	taken: readonly Box[],
	gap = ITEM_GAP,
) => {
	const pad = gap * 0.9;
	const isFree = (cx: number, cy: number) => {
		const x = cx - size.width / 2;
		const y = cy - size.height / 2;
		for (const o of taken) {
			if (
				x < o.x + o.width + pad &&
				o.x < x + size.width + pad &&
				y < o.y + o.height + pad &&
				o.y < y + size.height + pad
			)
				return false;
		}
		return true;
	};
	if (isFree(center.x, center.y)) return center;
	const stepX = size.width / 2 + gap;
	const stepY = size.height / 2 + gap;
	for (let ring = 1; ring <= MAX_RINGS; ring++) {
		const spots: { row: number; col: number }[] = [];
		for (let row = -ring; row <= ring; row++)
			for (let col = -ring; col <= ring; col++)
				if (Math.abs(row) === ring || Math.abs(col) === ring) spots.push({ row, col });
		spots.sort(
			(a, b) =>
				Math.abs(a.row) + Math.abs(a.col) - (Math.abs(b.row) + Math.abs(b.col)) ||
				b.col - a.col ||
				b.row - a.row,
		);
		for (const { row, col } of spots) {
			const x = center.x + col * stepX;
			const y = center.y + row * stepY;
			if (isFree(x, y)) return { x, y };
		}
	}
	return center;
};

const isBoundArrow = (el: ExcalidrawElement): el is Arrow =>
	el.type === "arrow" && (el.startBinding !== null || el.endBinding !== null);

const toDrawnBox = (el: ExcalidrawElement): Box => {
	let { x, y, width, height } = el;
	if ("points" in el && el.points.length > 0) {
		const b = pointsBounds(el.points);
		x += b.minX;
		y += b.minY;
		width = b.width;
		height = b.height;
	}
	if (!el.angle) return { x, y, width, height };
	const cos = Math.abs(Math.cos(el.angle));
	const sin = Math.abs(Math.sin(el.angle));
	const bw = width * cos + height * sin;
	const bh = width * sin + height * cos;
	return { x: x + (width - bw) / 2, y: y + (height - bh) / 2, width: bw, height: bh };
};

const unitIdOf = (
	el: ExcalidrawElement,
	byId: ReadonlyMap<string, ExcalidrawElement>,
): string => {
	if (el.frameId && byId.has(el.frameId)) return el.frameId;
	const container =
		el.type === "text" && el.containerId ? byId.get(el.containerId) : undefined;
	return container ? unitIdOf(container, byId) : (el.groupIds.at(-1) ?? el.id);
};

/** Tidies elements into balanced columns while keeping groups, labels and bound arrows intact. */
export const organizeElements = (
	elements: readonly ExcalidrawElement[],
	selectedIds: ReadonlySet<string>,
): Map<string, ElementMove> => {
	const shown = elements.filter(({ isDeleted }) => !isDeleted);
	const byId = new Map(shown.map((el) => [el.id, el]));
	const units = new Map<string, ExcalidrawElement[]>();
	for (const el of shown) {
		if (isBoundArrow(el) || el.locked) continue;
		const container =
			el.type === "text" && el.containerId ? byId.get(el.containerId) : undefined;
		if (container && isBoundArrow(container)) continue;
		const uid = unitIdOf(el, byId);
		const list = units.get(uid);
		if (list) list.push(el);
		else units.set(uid, [el]);
	}

	const boxes: { members: ExcalidrawElement[]; box: Box }[] = [];
	for (const members of units.values()) {
		if (selectedIds.size > 0 && !members.some(({ id }) => selectedIds.has(id))) continue;
		const box = boundsOf(members.map(toDrawnBox));
		if (box) boxes.push({ members, box });
	}
	const origin = boundsOf(boxes.map((b) => b.box));
	if (!origin) return new Map();

	boxes.sort((a, b) => Math.round((a.box.y - b.box.y) / ROW_HEIGHT) || a.box.x - b.box.x);
	const positions = layoutColumns(boxes.map((b) => b.box));
	const offsets = new Map<string, { dx: number; dy: number }>();
	const moves = new Map<string, ElementMove>();
	for (let i = 0; i < boxes.length; i++) {
		const { members, box } = boxes[i]!;
		const pos = positions[i]!;
		const dx = origin.x + pos.x - box.x;
		const dy = origin.y + pos.y - box.y;
		for (const el of members) {
			offsets.set(el.id, { dx, dy });
			if (dx || dy) moves.set(el.id, { x: el.x + dx, y: el.y + dy });
		}
	}

	const zero = { dx: 0, dy: 0 };
	for (const el of shown) {
		if (!isBoundArrow(el) || el.locked) continue;
		const start = el.startBinding ? offsets.get(el.startBinding.elementId) : undefined;
		const end = el.endBinding ? offsets.get(el.endBinding.elementId) : undefined;
		if (!start && !end) continue;
		const s = start ?? (el.startBinding ? zero : end!);
		const e = end ?? (el.endBinding ? zero : start!);
		const dx = e.dx - s.dx;
		const dy = e.dy - s.dy;
		const last = el.points.length - 1;
		const [endX = 0, endY = 0] = el.points[last] ?? [];
		const toX = endX + dx;
		const toY = endY + dy;
		const points = el.elbowed
			? [
					[0, 0],
					[toX / 2, 0],
					[toX / 2, toY],
					[toX, toY],
				]
			: el.points.map(([px, py], idx) => {
					const share = last > 0 ? idx / last : 0;
					return [px + dx * share, py + dy * share];
				});
		const b = pointsBounds(points);
		moves.set(el.id, {
			x: el.x + s.dx,
			y: el.y + s.dy,
			points: points as unknown as Arrow["points"],
			width: b.width,
			height: b.height,
		});
		for (const bound of el.boundElements ?? []) {
			const label = byId.get(bound.id);
			if (label?.type === "text")
				moves.set(label.id, {
					x: label.x + (s.dx + e.dx) / 2,
					y: label.y + (s.dy + e.dy) / 2,
				});
		}
	}
	return moves;
};
