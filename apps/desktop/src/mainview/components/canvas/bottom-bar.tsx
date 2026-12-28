import type { IconSvgElement } from "@hugeicons/react";
import {
	ArrowExpandIcon,
	ArrowUpRight01Icon,
	CircleIcon,
	Copy01Icon,
	Cursor01Icon,
	DashboardSquare01Icon,
	DiamondIcon,
	EraserIcon,
	FrameIcon,
	GridIcon,
	HandGripIcon,
	HelpCircleIcon,
	ImageDownloadIcon,
	LockIcon,
	MinusSignIcon,
	MoreHorizontalIcon,
	PencilIcon,
	PlayIcon,
	Redo02Icon,
	Shapes01Icon,
	SidebarRight01Icon,
	SquareIcon,
	TextIcon,
	Undo02Icon,
	ZoomIcon,
	ZoomInAreaIcon,
	ZoomOutAreaIcon,
} from "@hugeicons/core-free-icons";
import {
	Menu,
	MenuCheckboxItem,
	MenuContent,
	MenuItem,
	MenuSeparator,
	MenuTrigger,
} from "@/components/ui/menu";
import { useWorkspaceRoot } from "@/hooks/use-workspace";
import { useBoard, useCanvasPrefs, type CanvasTool } from "@/lib/canvas/board-store";
import { hasSiteViews } from "@/lib/site-views";
import { cn } from "@/lib/utils";
import { Bar, BarButton, BarDivider, BarIcon, useReturnFocus } from "./bar-ui";
import { BoardMenu } from "./board-menu";

type ToolOpt = readonly [CanvasTool, string, IconSvgElement];
const SELECT: ToolOpt = ["selection", "Select (V)", Cursor01Icon];
const HAND: ToolOpt = ["hand", "Pan (H)", HandGripIcon];
const SHAPES: ToolOpt[] = [
	["rectangle", "Rectangle (R)", SquareIcon],
	["diamond", "Diamond (D)", DiamondIcon],
	["ellipse", "Ellipse (O)", CircleIcon],
	["line", "Line (L)", MinusSignIcon],
	["frame", "Frame (F)", FrameIcon],
];
const DRAWING: ToolOpt[] = [
	["arrow", "Arrow (A)", ArrowUpRight01Icon],
	["freedraw", "Draw (P)", PencilIcon],
	["text", "Text (T)", TextIcon],
	["eraser", "Eraser (E)", EraserIcon],
];
const ALL_TOOLS = [SELECT, HAND, ...SHAPES, ...DRAWING];

export function BottomBar() {
	const hasWorkspace = useWorkspaceRoot() !== null;
	const c = useBoard((b) => b.controller);
	const nativeUi = useBoard((b) => b.nativeUi);
	const tool = useBoard((b) => b.tool);
	const { canUndo, canRedo } = useBoard((b) => b.history);
	const disabled = useBoard((b) => b.controller === null || b.interactiveId !== "");
	const live = useCanvasPrefs((p) => p.live);
	const trayOpen = useCanvasPrefs((p) => p.trayOpen);

	const renderTool = ([t, label, icon]: ToolOpt) => (
		<BarButton
			key={t}
			label={label}
			icon={icon}
			active={tool === t}
			disabled={disabled}
			onClick={() => c?.setTool(t)}
		/>
	);

	return (
		<Bar label="Canvas tools">
			<BoardMenu />
			{!nativeUi && (
				<>
					<BarDivider />
					<div className="hidden items-center gap-0.5 @2xl:flex">
						{renderTool(SELECT)}
						{renderTool(HAND)}
						<ToolMenu
							label="Shapes"
							options={SHAPES}
							fallbackIcon={Shapes01Icon}
							disabled={disabled}
						/>
						{DRAWING.map(renderTool)}
					</div>
					<div className="flex items-center @2xl:hidden">
						<ToolMenu
							label="Tools"
							options={ALL_TOOLS}
							fallbackIcon={Cursor01Icon}
							disabled={disabled}
						/>
					</div>
					<BarDivider />
					<BarButton
						label="Undo"
						icon={Undo02Icon}
						disabled={disabled || !canUndo}
						onClick={() => c?.run("undo")}
					/>
					<BarButton
						label="Redo"
						icon={Redo02Icon}
						disabled={disabled || !canRedo}
						onClick={() => c?.run("redo")}
					/>
				</>
			)}
			<MoreMenu />
			{hasSiteViews() && (
				<BarButton
					label={live ? "Turn live sites off" : "Turn live sites on"}
					icon={PlayIcon}
					active={live}
					onClick={() => useCanvasPrefs.setState({ live: !live })}
				>
					<span className="hidden @lg:inline">Live</span>
				</BarButton>
			)}
			{hasWorkspace && (
				<BarButton
					label={trayOpen ? "Close the tray (Shift+I)" : "Add notes and images (Shift+I)"}
					icon={SidebarRight01Icon}
					active={trayOpen}
					onClick={() => useCanvasPrefs.setState({ trayOpen: !trayOpen })}
				>
					<span className="hidden @lg:inline">Add</span>
				</BarButton>
			)}
		</Bar>
	);
}

const ToolMenu = ({
	label,
	options,
	fallbackIcon,
	disabled,
}: {
	label: string;
	options: ToolOpt[];
	fallbackIcon: IconSvgElement;
	disabled: boolean;
}) => {
	const c = useBoard((b) => b.controller);
	const tool = useBoard((b) => b.tool);
	const returnFocus = useReturnFocus();
	const current = options.find(([t]) => t === tool);
	return (
		<Menu>
			<MenuTrigger
				disabled={disabled}
				render={
					<BarButton
						label={label}
						icon={current?.[2] ?? fallbackIcon}
						active={current !== undefined}
					/>
				}
			/>
			<MenuContent side="top" sideOffset={10} finalFocus={returnFocus}>
				{options.map(([value, name, icon]) => (
					<MenuItem
						key={value}
						onClick={() => c?.setTool(value)}
						className={cn(value === tool && "text-[var(--accent)]")}
					>
						<BarIcon icon={icon} />
						{name}
					</MenuItem>
				))}
			</MenuContent>
		</Menu>
	);
};

type MenuEntry =
	| "sep"
	| readonly [IconSvgElement, string, () => void, boolean?]
	| {
			check: true;
			icon: IconSvgElement;
			label: string;
			checked: boolean;
			onChange: () => void;
	  };

const MoreMenu = () => {
	const c = useBoard((b) => b.controller);
	const nativeUi = useBoard((b) => b.nativeUi);
	const zoom = useBoard((b) => b.zoom);
	const grid = useBoard((b) => b.grid);
	const toolLocked = useBoard((b) => b.toolLocked);
	const returnFocus = useReturnFocus();
	const items: (MenuEntry | false)[] = [
		[ZoomInAreaIcon, "Zoom in", () => c?.zoomBy(1.25), false],
		[ZoomOutAreaIcon, "Zoom out", () => c?.zoomBy(0.8), false],
		[ZoomIcon, "Actual size", () => c?.resetZoom()],
		[ArrowExpandIcon, "Fit to screen", () => c?.zoomToFit()],
		"sep",
		[DashboardSquare01Icon, "Tidy up", () => c?.organize()],
		{
			check: true,
			icon: GridIcon,
			label: "Grid",
			checked: grid,
			onChange: () => c?.toggleGrid(),
		},
		!nativeUi && {
			check: true,
			icon: LockIcon,
			label: "Keep tool selected",
			checked: toolLocked,
			onChange: () => c?.toggleToolLock(),
		},
		"sep",
		[ImageDownloadIcon, "Export as PNG", () => void c?.exportPng()],
		[Copy01Icon, "Copy as PNG", () => void c?.copyPng()],
		"sep",
		[HelpCircleIcon, "Shortcuts", () => c?.openHelp()],
	];

	return (
		<Menu>
			<MenuTrigger disabled={!c} render={<BarButton label="Zoom and more" />}>
				<span className="hidden w-9 text-right tabular-nums @lg:inline">
					{Math.round(zoom * 100)}%
				</span>
				<BarIcon icon={MoreHorizontalIcon} />
			</MenuTrigger>
			<MenuContent
				side="top"
				align="end"
				sideOffset={10}
				finalFocus={returnFocus}
				className="w-56"
			>
				{items.map((item, i) => {
					if (!item) return null;
					if (item === "sep") return <MenuSeparator key={`sep-${i}`} />;
					if ("check" in item)
						return (
							<MenuCheckboxItem
								key={item.label}
								checked={item.checked}
								onCheckedChange={item.onChange}
							>
								<BarIcon icon={item.icon} />
								{item.label}
							</MenuCheckboxItem>
						);
					const [icon, label, onClick, close] = item;
					return (
						<MenuItem key={label} closeOnClick={close} onClick={onClick}>
							<BarIcon icon={icon} />
							{label}
						</MenuItem>
					);
				})}
			</MenuContent>
		</Menu>
	);
};
