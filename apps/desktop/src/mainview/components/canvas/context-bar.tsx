import { Fragment, useEffect, useReducer, useState, type ReactNode } from "react";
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
	CropIcon,
	CurvyRightDirectionIcon,
	DashboardSquare01Icon,
	FlashIcon,
	GroupIcon,
	ImageDownloadIcon,
	LayerBringForwardIcon,
	LayerBringToFrontIcon,
	LayerSendBackwardIcon,
	LayerSendToBackIcon,
	LayersIcon,
	LinkSquare02Icon,
	PlayCircleIcon,
	SlidersHorizontalIcon,
	SmartPhone01Icon,
	Tablet01Icon,
	TextFontIcon,
	UngroupIcon,
} from "@hugeicons/core-free-icons";
import { useIsDark } from "@/hooks/use-theme";
import { useBoard } from "@/lib/canvas/board-store";
import type { CanvasActionName } from "@/lib/canvas/bridge";
import { DEFAULT_SITE_WIDTH, getPlayer, type SiteMode } from "@/lib/canvas/site-data";
import { openUrl } from "@/lib/native";
import { hasSiteViews } from "@/lib/site-views";
import { cn } from "@/lib/utils";
import { Bar, BarButton, BarDivider, BarIcon, BarPopover, Swatch } from "./bar-ui";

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

const ORDERS: readonly [CanvasActionName, string, IconSvgElement][] = [
	["sendToBack", "Send to back", LayerSendToBackIcon],
	["sendBackward", "Send backward", LayerSendBackwardIcon],
	["bringForward", "Bring forward", LayerBringForwardIcon],
	["bringToFront", "Bring to front", LayerBringToFrontIcon],
];

const CLOSED = ["rectangle", "diamond", "ellipse", "autoshape"];
const OUTLINED = [...CLOSED, "arrow", "line"];
const STROKED = [...OUTLINED, "freedraw", "text", "stickynote"];
const FILLED = [...CLOSED, "line", "freedraw", "bucketfill"];
const ROUNDABLE = ["rectangle", "diamond", "line", "image", "stickynote"];

/** Options for the current selection or active drawing tool. */
export function ContextBar() {
	const c = useBoard((b) => b.controller);
	const { site, ids, grouped, imageFileId } = useBoard((b) => b.selection);
	const style = useBoard((b) => b.style);
	const tool = useBoard((b) => b.tool);
	const isHidden = useBoard(
		({ interactiveId, nativeUi, toggles }) =>
			interactiveId !== "" ||
			nativeUi ||
			toggles.zenMode === true ||
			toggles.viewMode === true,
	);
	const [id] = ids;
	if (!c || isHidden || (!id && !style) || (site && getPlayer(site.url))) return null;

	const has = (types: readonly string[]) =>
		style?.types.some((t) => types.includes(t)) ?? false;
	const isBucket = tool === "bucketfill";
	const morePanels = (
		[
			[has([...OUTLINED, "freedraw"]), "changeStrokeWidth"],
			[has(["freedraw"]), "changeFreedrawMode"],
			[has(OUTLINED), "changeStrokeStyle"],
			[has([...OUTLINED, "stickynote"]), "changeSloppiness"],
			[has(ROUNDABLE), "changeRoundness"],
			[!has(["autoshape"]), "changeOpacity"],
		] satisfies [boolean, CanvasActionName][]
	).flatMap(([isShown, name]) => (isShown ? [name] : []));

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
					{imageFileId && (
						<BarButton
							label="Crop image"
							icon={CropIcon}
							onClick={() => c.run("cropEditor")}
						/>
					)}
					{has(STROKED) && (
						<StylePopover
							label="Stroke color"
							popup="elementStroke"
							trigger={<Swatch color={style.strokeColor} />}
							panels={["changeStrokeColor"]}
						/>
					)}
					{(has(FILLED) || has(["stickynote"])) && (
						<StylePopover
							label="Fill color"
							popup="elementBackground"
							trigger={<Swatch color={style.backgroundColor} className="rounded-[4px]" />}
							panels={[
								isBucket ? "changeBucketFillBackgroundColor" : "changeBackgroundColor",
								...(has(FILLED) && (isBucket || style.backgroundColor !== "transparent")
									? (["changeFillStyle"] as const)
									: []),
							]}
						/>
					)}
					{has(["text"]) && (
						<StylePopover
							label="Text"
							popup="fontFamily"
							trigger={<BarIcon icon={TextFontIcon} />}
							panels={[
								"changeFontFamily",
								"changeFontSize",
								"changeTextAlign",
								"changeVerticalAlign",
							]}
						/>
					)}
					{has(["arrow"]) && (
						<StylePopover
							label="Arrow"
							trigger={<BarIcon icon={CurvyRightDirectionIcon} />}
							panels={["changeArrowType", "changeArrowhead"]}
						/>
					)}
					{morePanels.length > 0 && !isBucket && (
						<StylePopover
							label="More styles"
							trigger={<BarIcon icon={SlidersHorizontalIcon} />}
							panels={morePanels}
						/>
					)}
				</>
			)}
			{id && (
				<>
					<BarDivider />
					<BarPopover label="Order" trigger={<BarIcon icon={LayersIcon} />}>
						{ORDERS.map(([name, label, icon]) => (
							<BarButton
								key={name}
								label={label}
								icon={icon}
								onClick={() => c.run(name)}
							/>
						))}
					</BarPopover>
				</>
			)}
			{ids.length > 1 && (
				<>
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

/** Excalidraw's own controls in one of our popovers; a shortcut can open it too. */
const StylePopover = ({
	label,
	trigger,
	popup,
	panels,
}: {
	label: string;
	trigger: ReactNode;
	popup?: string;
	panels: readonly CanvasActionName[];
}) => {
	const c = useBoard((b) => b.controller);
	const isRequested = useBoard((b) => popup !== undefined && b.popup === popup);
	const [isOpen, setIsOpen] = useState(false);
	return (
		<BarPopover
			label={label}
			trigger={trigger}
			open={isOpen || isRequested}
			onOpenChange={(open) => {
				setIsOpen(open);
				if (!open) c?.closePopup();
			}}
		>
			<StylePanels panels={panels} />
		</BarPopover>
	);
};

const StylePanels = ({ panels }: { panels: readonly CanvasActionName[] }) => {
	const c = useBoard((b) => b.controller);
	const isDark = useIsDark();
	const [, redraw] = useReducer((n: number) => n + 1, 0);
	// The controls read Excalidraw's state as they render, so follow its changes.
	useEffect(() => c?.onChange(redraw), [c]);
	return (
		<div className={cn("excalidraw canvas-panels", isDark && "theme--dark")}>
			<div className="selected-shape-actions">
				{panels.map((name) => (
					<Fragment key={name}>{c?.renderPanel(name)}</Fragment>
				))}
			</div>
		</div>
	);
};
