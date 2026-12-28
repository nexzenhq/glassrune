import type { ReactNode } from "react";
import type { IconSvgElement } from "@hugeicons/react";
import {
	AlignBottomIcon,
	AlignHorizontalCenterIcon,
	AlignHorizontalSpaceAroundIcon,
	AlignLeftIcon,
	AlignRightIcon,
	AlignTopIcon,
	AlignVerticalCenterIcon,
	AlignVerticalSpaceAroundIcon,
	Camera01Icon,
	ComputerIcon,
	CurvyRightDirectionIcon,
	DashboardSquare01Icon,
	FlashIcon,
	GroupIcon,
	ImageDownloadIcon,
	LinkSquare02Icon,
	PlayCircleIcon,
	SlidersHorizontalIcon,
	SmartPhone01Icon,
	Tablet01Icon,
	TextAlignCenterIcon,
	TextAlignLeftIcon,
	TextAlignRightIcon,
	TextFontIcon,
	TextIcon,
	UngroupIcon,
} from "@hugeicons/core-free-icons";
import { Slider } from "@/components/ui/slider";
import { useBoard } from "@/lib/canvas/board-store";
import type { CanvasActionName } from "@/lib/canvas/bridge";
import { DEFAULT_SITE_WIDTH, getPlayer, type SiteMode } from "@/lib/canvas/site-data";
import { openUrl } from "@/lib/native";
import { hasSiteViews } from "@/lib/site-views";
import {
	Bar,
	BarButton,
	BarDivider,
	BarIcon,
	BarPopover,
	CustomColor,
	Swatch,
} from "./bar-ui";

const STROKE_COLORS: Record<string, string> = {
	"#1e1e1e": "Black",
	"#e03131": "Red",
	"#2f9e44": "Green",
	"#1971c2": "Blue",
	"#f08c00": "Orange",
	"#9c36b5": "Purple",
	"#e8590c": "Rust",
	"#868e96": "Gray",
};
const FILL_COLORS: Record<string, string> = {
	transparent: "None",
	"#ffc9c9": "Red",
	"#b2f2bb": "Green",
	"#a5d8ff": "Blue",
	"#ffec99": "Yellow",
	"#eebefa": "Purple",
	"#ffd8a8": "Orange",
	"#e9ecef": "Gray",
};
const OPTS = {
	fonts: [
		[5, "Hand-drawn"],
		[6, "Normal"],
		[8, "Code"],
		[7, "Display"],
	] as const,
	sizes: [
		[16, "S"],
		[20, "M"],
		[28, "L"],
		[36, "XL"],
	] as const,
	widths: [
		[1, "Thin"],
		[2, "Bold"],
		[4, "Extra bold"],
	] as const,
	strokes: [
		["solid", "Solid"],
		["dashed", "Dashed"],
		["dotted", "Dotted"],
	] as const,
	roughness: [
		[0, "Clean"],
		[1, "Sketchy"],
		[2, "Very sketchy"],
	] as const,
	fills: [
		["solid", "Solid"],
		["hachure", "Hachure"],
		["cross-hatch", "Cross"],
	] as const,
	edges: [
		["sharp", "Sharp"],
		["round", "Round"],
	] as const,
	arrows: [
		["sharp", "Straight"],
		["round", "Curved"],
		["elbow", "Elbow"],
	] as const,
	heads: [
		[null, "None"],
		["arrow", "Arrow"],
		["triangle", "Triangle"],
		["dot", "Dot"],
		["bar", "Bar"],
	] as const,
};
const TEXT_ALIGNS: readonly [string, string, IconSvgElement][] = [
	["left", "Align text left", TextAlignLeftIcon],
	["center", "Center text", TextAlignCenterIcon],
	["right", "Align text right", TextAlignRightIcon],
];
const SITE_MODES: readonly [SiteMode, string, IconSvgElement][] = [
	["auto", "Follow the Live switch", FlashIcon],
	["live", "Keep live", PlayCircleIcon],
	["static", "Keep as a picture", Camera01Icon],
];
const SITE_WIDTHS: readonly [number, string, IconSvgElement][] = [
	[DEFAULT_SITE_WIDTH, "Desktop width", ComputerIcon],
	[820, "Tablet width", Tablet01Icon],
	[390, "Phone width", SmartPhone01Icon],
];
const ALIGNMENTS: readonly [CanvasActionName, string, IconSvgElement][] = [
	["alignLeft", "Align left", AlignLeftIcon],
	["alignHorizontallyCentered", "Center horizontally", AlignHorizontalCenterIcon],
	["alignRight", "Align right", AlignRightIcon],
	["alignTop", "Align top", AlignTopIcon],
	["alignVerticallyCentered", "Center vertically", AlignVerticalCenterIcon],
	["alignBottom", "Align bottom", AlignBottomIcon],
];
const DISTRIBUTIONS: readonly [CanvasActionName, string, IconSvgElement][] = [
	["distributeHorizontally", "Space evenly across", AlignHorizontalSpaceAroundIcon],
	["distributeVertically", "Space evenly down", AlignVerticalSpaceAroundIcon],
];

const STROKED = ["rectangle", "diamond", "ellipse", "arrow", "line", "freedraw", "text"];
const FILLED = ["rectangle", "diamond", "ellipse", "line", "freedraw"];
const OUTLINED = ["rectangle", "diamond", "ellipse", "arrow", "line"];
const ROUNDABLE = ["rectangle", "diamond", "line", "image"];

/** Options for the current selection or active drawing tool. */
export function ContextBar() {
	const c = useBoard((b) => b.controller);
	const { site, ids, grouped, imageFileId } = useBoard((b) => b.selection);
	const style = useBoard((b) => b.style);
	const interactive = useBoard((b) => b.interactiveId !== "");
	const [id] = ids;
	if (!c || interactive || (!id && !style) || (site && getPlayer(site.url))) return null;

	const has = (types: readonly string[]) =>
		style?.types.some((t) => types.includes(t)) ?? false;
	const run = (name: CanvasActionName) => (v: unknown) => c.run(name, v);
	const extraFields: [
		boolean,
		string,
		readonly (readonly [string | number | null, string])[],
		unknown,
		CanvasActionName,
	][] = style
		? [
				[
					has(FILLED) && style.backgroundColor !== "transparent",
					"Fill",
					OPTS.fills,
					style.fillStyle,
					"changeFillStyle",
				],
				[
					has([...OUTLINED, "freedraw"]),
					"Width",
					OPTS.widths,
					style.strokeWidth,
					"changeStrokeWidth",
				],
				[has(OUTLINED), "Line", OPTS.strokes, style.strokeStyle, "changeStrokeStyle"],
				[has(OUTLINED), "Look", OPTS.roughness, style.roughness, "changeSloppiness"],
				[
					has(ROUNDABLE),
					"Edges",
					OPTS.edges,
					style.round ? "round" : "sharp",
					"changeRoundness",
				],
			]
		: [];

	return (
		<Bar label="Selection options" className="flex-wrap justify-center">
			{site && id && (
				<>
					{hasSiteViews() && (
						<>
							{SITE_MODES.map(([mode, label, icon]) => (
								<BarButton
									key={mode}
									label={label}
									icon={icon}
									active={site.mode === mode}
									onClick={() => c.updateSite(id, { mode })}
								/>
							))}
							<BarDivider />
							{SITE_WIDTHS.map(([width, label, icon]) => (
								<BarButton
									key={width}
									label={label}
									icon={icon}
									active={site.siteWidth === width}
									onClick={() => c.updateSite(id, { siteWidth: width })}
								/>
							))}
							<BarDivider />
						</>
					)}
					<BarButton
						label="Open in the browser"
						icon={LinkSquare02Icon}
						onClick={() => void openUrl(site.url)}
					/>
				</>
			)}
			{!site && style && (
				<>
					{imageFileId && (
						<BarButton
							label="Save image to Downloads"
							icon={ImageDownloadIcon}
							onClick={() => void c.saveImage(imageFileId)}
						/>
					)}
					{has(STROKED) && (
						<ColorPopover
							label="Stroke color"
							colors={STROKE_COLORS}
							value={style.strokeColor}
							onChange={(currentItemStrokeColor) =>
								c.run("changeStrokeColor", { currentItemStrokeColor })
							}
						/>
					)}
					{has(FILLED) && (
						<ColorPopover
							label="Fill color"
							colors={FILL_COLORS}
							value={style.backgroundColor}
							swatchClassName="rounded-[4px]"
							onChange={(currentItemBackgroundColor) =>
								c.run("changeBackgroundColor", { currentItemBackgroundColor })
							}
						/>
					)}
					{has(["text"]) && (
						<>
							<BarPopover label="Font" trigger={<BarIcon icon={TextFontIcon} />}>
								<Choices
									options={OPTS.fonts}
									value={style.fontFamily}
									onChange={(currentItemFontFamily) =>
										c.run("changeFontFamily", { currentItemFontFamily })
									}
								/>
							</BarPopover>
							<BarPopover label="Text size" trigger={<BarIcon icon={TextIcon} />}>
								<Choices
									options={OPTS.sizes}
									value={style.fontSize}
									onChange={run("changeFontSize")}
								/>
							</BarPopover>
							{TEXT_ALIGNS.map(([v, label, icon]) => (
								<BarButton
									key={v}
									label={label}
									icon={icon}
									active={style.textAlign === v}
									onClick={() => c.run("changeTextAlign", v)}
								/>
							))}
						</>
					)}
					{has(["arrow"]) && (
						<BarPopover
							label="Arrow"
							trigger={<BarIcon icon={CurvyRightDirectionIcon} />}
							className="w-80 flex-col gap-2"
						>
							<Field label="Type">
								<Choices
									options={OPTS.arrows}
									value={style.arrowType}
									onChange={run("changeArrowType")}
								/>
							</Field>
							{(["start", "end"] as const).map((position) => (
								<Field key={position} label={position === "start" ? "Start" : "End"}>
									<Choices
										options={OPTS.heads}
										value={
											position === "start" ? style.startArrowhead : style.endArrowhead
										}
										onChange={(type) => c.run("changeArrowhead", { position, type })}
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
						{extraFields.map(([show, label, options, value, action]) =>
							show ? (
								<Field key={label} label={label}>
									<Choices options={options} value={value} onChange={run(action)} />
								</Field>
							) : null,
						)}
						<Field label="Opacity">
							<Slider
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
			)}
			{ids.length > 1 && (
				<>
					<BarDivider />
					{!grouped && (
						<BarPopover label="Align" trigger={<BarIcon icon={AlignLeftIcon} />}>
							<div className="grid grid-cols-3 gap-1">
								{(ids.length > 2 ? [...ALIGNMENTS, ...DISTRIBUTIONS] : ALIGNMENTS).map(
									([name, label, icon]) => (
										<BarButton
											key={name}
											label={label}
											icon={icon}
											onClick={() => c.run(name)}
										/>
									),
								)}
							</div>
						</BarPopover>
					)}
					<BarButton
						label={grouped ? "Ungroup" : "Group"}
						icon={grouped ? UngroupIcon : GroupIcon}
						onClick={() => c.run(grouped ? "ungroup" : "group")}
					/>
					<BarButton label="Tidy up" icon={DashboardSquare01Icon} onClick={c.organize} />
				</>
			)}
		</Bar>
	);
}

const Field = ({ label, children }: { label: string; children: ReactNode }) => (
	<div className="flex w-full items-center gap-2 text-[12px]">
		<span className="w-12 shrink-0 text-[var(--text-muted)]">{label}</span>
		<div className="flex min-w-0 flex-1 flex-wrap gap-1">{children}</div>
	</div>
);

const Choices = <T extends string | number | null>({
	options,
	value,
	onChange,
}: {
	options: readonly (readonly [T, string])[];
	value: unknown;
	onChange: (value: T) => void;
}) =>
	options.map(([opt, label]) => (
		<BarButton
			key={label}
			label={label}
			active={opt === value}
			onClick={() => onChange(opt)}
			className="h-7"
		>
			{label}
		</BarButton>
	));

const ColorPopover = ({
	label,
	colors,
	value,
	swatchClassName,
	onChange,
}: {
	label: string;
	colors: Record<string, string>;
	value: string;
	swatchClassName?: string;
	onChange: (color: string) => void;
}) => (
	<BarPopover
		label={label}
		trigger={<Swatch color={value} className={swatchClassName} />}
		className="w-40"
	>
		{Object.entries(colors).map(([color, name]) => (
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
