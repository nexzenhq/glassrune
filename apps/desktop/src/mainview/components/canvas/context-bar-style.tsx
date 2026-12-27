import type { ReactNode } from "react";
import {
	CurvyRightDirectionIcon,
	ImageDownloadIcon,
	SlidersHorizontalIcon,
	TextAlignCenterIcon,
	TextAlignLeftIcon,
	TextAlignRightIcon,
	TextFontIcon,
	TextIcon,
} from "@hugeicons/core-free-icons";
import { Slider } from "@/components/ui/slider";
import type { CanvasActionName } from "@/lib/canvas/bridge";
import type { CanvasController, CanvasStyle } from "@/lib/canvas/controller-types";
import { BarButton, BarIcon, BarPopover } from "./bar-button";
import { CustomColor, Swatch } from "./swatch";

const STROKE_COLORS = [
	["#1e1e1e", "Black"],
	["#e03131", "Red"],
	["#2f9e44", "Green"],
	["#1971c2", "Blue"],
	["#f08c00", "Orange"],
	["#9c36b5", "Purple"],
	["#e8590c", "Rust"],
	["#868e96", "Gray"],
] as const;

const FILL_COLORS = [
	["transparent", "None"],
	["#ffc9c9", "Red"],
	["#b2f2bb", "Green"],
	["#a5d8ff", "Blue"],
	["#ffec99", "Yellow"],
	["#eebefa", "Purple"],
	["#ffd8a8", "Orange"],
	["#e9ecef", "Gray"],
] as const;

/** Excalidraw's font ids. */
const FONTS = [
	[5, "Hand-drawn"],
	[6, "Normal"],
	[8, "Code"],
	[7, "Display"],
] as const;

const FONT_SIZES = [
	[16, "S"],
	[20, "M"],
	[28, "L"],
	[36, "XL"],
] as const;

const STROKE_WIDTHS = [
	[1, "Thin"],
	[2, "Bold"],
	[4, "Extra bold"],
] as const;
const STROKE_STYLES = [
	["solid", "Solid"],
	["dashed", "Dashed"],
	["dotted", "Dotted"],
] as const;
const ROUGHNESS = [
	[0, "Clean"],
	[1, "Sketchy"],
	[2, "Very sketchy"],
] as const;
const FILL_STYLES = [
	["solid", "Solid"],
	["hachure", "Hachure"],
	["cross-hatch", "Cross"],
] as const;
const EDGES = [
	["sharp", "Sharp"],
	["round", "Round"],
] as const;
const ARROW_TYPES = [
	["sharp", "Straight"],
	["round", "Curved"],
	["elbow", "Elbow"],
] as const;
const ARROWHEADS = [
	[null, "None"],
	["arrow", "Arrow"],
	["triangle", "Triangle"],
	["dot", "Dot"],
	["bar", "Bar"],
] as const;
const ALIGNMENTS = [
	["left", "Align text left", TextAlignLeftIcon],
	["center", "Center text", TextAlignCenterIcon],
	["right", "Align text right", TextAlignRightIcon],
] as const;

/** Which kinds of element each style applies to, as Excalidraw has it. */
const STROKED = ["rectangle", "diamond", "ellipse", "arrow", "line", "freedraw", "text"];
const FILLED = ["rectangle", "diamond", "ellipse", "line", "freedraw"];
const OUTLINED = ["rectangle", "diamond", "ellipse", "arrow", "line"];
const ROUNDABLE = ["rectangle", "diamond", "line", "image"];

interface ContextBarStyleProps {
	style: CanvasStyle;
	imageFileId?: string;
	controller: CanvasController;
}

/** Style of the selection, or of what the active tool will draw. */
export function ContextBarStyle({
	style,
	imageFileId,
	controller,
}: ContextBarStyleProps) {
	const applies = (types: readonly string[]) =>
		style.types.some((type) => types.includes(type));
	const run = (name: CanvasActionName) => (value: unknown) => controller.run(name, value);

	return (
		<>
			{imageFileId && (
				<BarButton
					label="Save image to Downloads"
					icon={ImageDownloadIcon}
					onClick={() => void controller.saveImage(imageFileId)}
				/>
			)}
			{applies(STROKED) && (
				<ColorPopover
					label="Stroke color"
					colors={STROKE_COLORS}
					value={style.strokeColor}
					onChange={(currentItemStrokeColor) =>
						controller.run("changeStrokeColor", { currentItemStrokeColor })
					}
				/>
			)}
			{applies(FILLED) && (
				<ColorPopover
					label="Fill color"
					colors={FILL_COLORS}
					value={style.backgroundColor}
					swatchClassName="rounded-[4px]"
					onChange={(currentItemBackgroundColor) =>
						controller.run("changeBackgroundColor", { currentItemBackgroundColor })
					}
				/>
			)}
			{applies(["text"]) && (
				<>
					<BarPopover label="Font" trigger={<BarIcon icon={TextFontIcon} />}>
						<Choices
							options={FONTS}
							value={style.fontFamily}
							onChange={(currentItemFontFamily) =>
								controller.run("changeFontFamily", { currentItemFontFamily })
							}
						/>
					</BarPopover>
					<BarPopover label="Text size" trigger={<BarIcon icon={TextIcon} />}>
						<Choices
							options={FONT_SIZES}
							value={style.fontSize}
							onChange={run("changeFontSize")}
						/>
					</BarPopover>
					{ALIGNMENTS.map(([value, label, icon]) => (
						<BarButton
							key={value}
							label={label}
							icon={icon}
							active={style.textAlign === value}
							onClick={() => controller.run("changeTextAlign", value)}
						/>
					))}
				</>
			)}
			{applies(["arrow"]) && (
				<BarPopover
					label="Arrow"
					trigger={<BarIcon icon={CurvyRightDirectionIcon} />}
					className="w-80 flex-col gap-2"
				>
					<Field label="Type">
						<Choices
							options={ARROW_TYPES}
							value={style.arrowType}
							onChange={run("changeArrowType")}
						/>
					</Field>
					{(["start", "end"] as const).map((position) => (
						<Field key={position} label={position === "start" ? "Start" : "End"}>
							<Choices
								options={ARROWHEADS}
								value={position === "start" ? style.startArrowhead : style.endArrowhead}
								onChange={(type) => controller.run("changeArrowhead", { position, type })}
							/>
						</Field>
					))}
				</BarPopover>
			)}
			<BarPopover
				label="More styles"
				trigger={<BarIcon icon={SlidersHorizontalIcon} />}
				className="w-80 flex-col gap-2"
			>
				{applies(FILLED) && style.backgroundColor !== "transparent" && (
					<Field label="Fill">
						<Choices
							options={FILL_STYLES}
							value={style.fillStyle}
							onChange={run("changeFillStyle")}
						/>
					</Field>
				)}
				{applies([...OUTLINED, "freedraw"]) && (
					<Field label="Width">
						<Choices
							options={STROKE_WIDTHS}
							value={style.strokeWidth}
							onChange={run("changeStrokeWidth")}
						/>
					</Field>
				)}
				{applies(OUTLINED) && (
					<>
						<Field label="Line">
							<Choices
								options={STROKE_STYLES}
								value={style.strokeStyle}
								onChange={run("changeStrokeStyle")}
							/>
						</Field>
						<Field label="Look">
							<Choices
								options={ROUGHNESS}
								value={style.roughness}
								onChange={run("changeSloppiness")}
							/>
						</Field>
					</>
				)}
				{applies(ROUNDABLE) && (
					<Field label="Edges">
						<Choices
							options={EDGES}
							value={style.round ? "round" : "sharp"}
							onChange={run("changeRoundness")}
						/>
					</Field>
				)}
				<Field label="Opacity">
					<Slider
						// One undo step per drag: applied once the thumb is let go.
						key={style.opacity}
						min={0}
						max={100}
						step={5}
						defaultValue={style.opacity}
						aria-label="Opacity"
						onValueCommitted={run("changeOpacity")}
					/>
				</Field>
			</BarPopover>
		</>
	);
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
	<div className="flex w-full items-center gap-2 text-[12px]">
		<span className="w-12 shrink-0 text-[var(--text-muted)]">{label}</span>
		<div className="flex min-w-0 flex-1 flex-wrap gap-1">{children}</div>
	</div>
);

interface ChoicesProps<T extends string | number | null> {
	options: readonly (readonly [T, string])[];
	value: unknown;
	onChange: (value: T) => void;
}

const Choices = <T extends string | number | null>({
	options,
	value,
	onChange,
}: ChoicesProps<T>) =>
	options.map(([option, label]) => (
		<BarButton
			key={label}
			label={label}
			active={option === value}
			onClick={() => onChange(option)}
			className="h-7"
		>
			{label}
		</BarButton>
	));

interface ColorPopoverProps {
	label: string;
	colors: readonly (readonly [string, string])[];
	value: string;
	swatchClassName?: string;
	onChange: (color: string) => void;
}

const ColorPopover = ({
	label,
	colors,
	value,
	swatchClassName,
	onChange,
}: ColorPopoverProps) => (
	<BarPopover
		label={label}
		trigger={<Swatch color={value} className={swatchClassName} />}
		className="w-40"
	>
		{colors.map(([color, name]) => (
			<BarButton
				key={color}
				label={name}
				active={color === value}
				onClick={() => onChange(color)}
			>
				<Swatch color={color} className={swatchClassName} />
			</BarButton>
		))}
		<CustomColor key={value} value={value} onChange={onChange} />
	</BarPopover>
);
