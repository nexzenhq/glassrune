import type { IconSvgElement } from "@hugeicons/react";
import {
	ArrowExpandIcon,
	ArrowUpRight01Icon,
	ChartBarLineIcon,
	CircleIcon,
	CommandIcon,
	Copy01Icon,
	Cursor01Icon,
	CursorMagicSelection02Icon,
	DashboardSquare01Icon,
	Delete02Icon,
	DiamondIcon,
	EraserIcon,
	FlowchartIcon,
	FocusPointIcon,
	FrameIcon,
	Globe02Icon,
	GridIcon,
	HandGripIcon,
	Image01Icon,
	ImageDownloadIcon,
	ImageUploadIcon,
	KeyboardIcon,
	LassoTool01Icon,
	LeafIcon,
	LibraryIcon,
	Link01Icon,
	LockIcon,
	Magnet01Icon,
	MapsIcon,
	MinusSignIcon,
	MoreHorizontalIcon,
	PaintBucketIcon,
	PenTool03Icon,
	PencilIcon,
	PlayIcon,
	PlusSignIcon,
	Redo02Icon,
	Search01Icon,
	ShapeCollectionIcon,
	Shapes01Icon,
	SidebarRight01Icon,
	SquareIcon,
	StickyNote02Icon,
	Svg01Icon,
	TextIcon,
	Undo02Icon,
	UserMultipleIcon,
	ViewIcon,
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
	MenuSub,
	MenuSubTrigger,
	MenuTrigger,
} from "@/components/ui/menu";
import { useWorkspaceRoot } from "@/hooks/use-workspace";
import {
	useBoard,
	useBoardStore,
	useCanvasPrefs,
	type CanvasTool,
} from "@/lib/canvas/board-store";
import type { CanvasToggle } from "@/lib/canvas/bridge";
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
	["autoshape", "Draw a shape (Shift+X)", ShapeCollectionIcon],
	["frame", "Frame (F)", FrameIcon],
];
const DRAWING: ToolOpt[] = [
	["arrow", "Arrow (A)", ArrowUpRight01Icon],
	["freedraw", "Draw (P)", PencilIcon],
	["text", "Text (T)", TextIcon],
	["stickynote", "Sticky note (N)", StickyNote02Icon],
	["image", "Image (9)", Image01Icon],
	["eraser", "Eraser (E)", EraserIcon],
];
const MORE_TOOLS: ToolOpt[] = [
	["lasso", "Lasso", LassoTool01Icon],
	["laser", "Laser pointer (K)", CursorMagicSelection02Icon],
	["bucketfill", "Fill (B)", PaintBucketIcon],
	["embeddable", "Website", Globe02Icon],
];
const ALL_TOOLS = [SELECT, HAND, ...SHAPES, ...DRAWING, ...MORE_TOOLS];

export function BottomBar() {
	const hasWorkspace = useWorkspaceRoot() !== null;
	const c = useBoard((b) => b.controller);
	const nativeUi = useBoard((b) => b.nativeUi);
	const tool = useBoard((b) => b.tool);
	const isViewing = useBoard((b) => b.toggles.viewMode === true);
	const isGuestViewing = useBoard((b) => b.share?.canEdit === false);
	const isZen = useBoard((b) => b.toggles.zenMode === true);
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

	if (isZen) return null;
	return (
		<Bar label="Canvas tools">
			<BoardMenu />
			{isViewing && (
				<BarButton
					label={
						isGuestViewing
							? "The owner lets you view this canvas"
							: "Stop viewing and edit (Alt+R)"
					}
					icon={ViewIcon}
					active
					onClick={() => !isGuestViewing && c?.run("viewMode")}
				>
					Viewing
				</BarButton>
			)}
			{!nativeUi && !isViewing && (
				<>
					<BarDivider />
					<div className="hidden items-center gap-0.5 @3xl:flex">
						{renderTool(SELECT)}
						{renderTool(HAND)}
						<ToolMenu
							label="Shapes"
							options={SHAPES}
							fallbackIcon={Shapes01Icon}
							disabled={disabled}
						/>
						{DRAWING.map(renderTool)}
						<ToolMenu
							label="More tools"
							options={MORE_TOOLS}
							fallbackIcon={PlusSignIcon}
							disabled={disabled}
						/>
					</div>
					<div className="flex items-center @3xl:hidden">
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
			{!nativeUi && <ShareButton />}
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
			{hasWorkspace && !isViewing && (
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

const ShareButton = () => {
	const store = useBoardStore();
	const share = useBoard((b) => b.share);
	return (
		<BarButton
			label={
				share
					? `Shared with ${share.people} other${share.people === 1 ? "" : "s"}`
					: "Share"
			}
			icon={UserMultipleIcon}
			active={share !== null}
			onClick={() => store.setState({ shareOpen: true })}
		>
			{share && <span className="tabular-nums">{share.people}</span>}
		</BarButton>
	);
};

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
				{options.includes(MORE_TOOLS[0]!) && (
					<MenuItem onClick={() => c?.openMermaid()}>
						<BarIcon icon={FlowchartIcon} />
						Diagram from Mermaid
					</MenuItem>
				)}
			</MenuContent>
		</Menu>
	);
};

const VIEW_TOGGLES: readonly [CanvasToggle, string, IconSvgElement][] = [
	["gridMode", "Grid", GridIcon],
	["objectsSnapMode", "Snap to objects", Magnet01Icon],
	["arrowBinding", "Attach arrows to shapes", Link01Icon],
	["midpointSnapping", "Snap arrows to midpoints", FocusPointIcon],
	["minimap", "Minimap", MapsIcon],
	["stats", "Properties and stats", ChartBarLineIcon],
	["zenMode", "Zen mode", LeafIcon],
	["viewMode", "View mode", ViewIcon],
];

const MoreMenu = () => {
	const c = useBoard((b) => b.controller);
	const nativeUi = useBoard((b) => b.nativeUi);
	const zoom = useBoard((b) => b.zoom);
	const toggles = useBoard((b) => b.toggles);
	const toolLocked = useBoard((b) => b.toolLocked);
	const penMode = useBoard((b) => b.penMode);
	const returnFocus = useReturnFocus();
	const isViewing = toggles.viewMode === true;

	const item = (
		icon: IconSvgElement,
		label: string,
		onClick: () => void,
		closeOnClick = true,
	) => (
		<MenuItem closeOnClick={closeOnClick} onClick={onClick}>
			<BarIcon icon={icon} />
			{label}
		</MenuItem>
	);
	const check = (
		icon: IconSvgElement,
		label: string,
		checked: boolean,
		onChange: () => void,
	) => (
		<MenuCheckboxItem key={label} checked={checked} onCheckedChange={onChange}>
			<BarIcon icon={icon} />
			{label}
		</MenuCheckboxItem>
	);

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
				{item(ZoomInAreaIcon, "Zoom in", () => c?.zoomBy(1.25), false)}
				{item(ZoomOutAreaIcon, "Zoom out", () => c?.zoomBy(0.8), false)}
				{item(ZoomIcon, "Actual size", () => c?.resetZoom())}
				{item(ArrowExpandIcon, "Fit to screen", () => c?.zoomToFit())}
				<MenuSeparator />
				{!nativeUi && (
					<>
						{item(Search01Icon, "Find on canvas", () => c?.run("searchMenu"))}
						{item(CommandIcon, "Canvas commands", () => c?.openCommandPalette())}
						{!isViewing && item(LibraryIcon, "Shape library", () => c?.openLibrary())}
						<MenuSub>
							<MenuSubTrigger>
								<BarIcon icon={ViewIcon} />
								View and snapping
							</MenuSubTrigger>
							<MenuContent side="right">
								{VIEW_TOGGLES.map(([name, label, icon]) =>
									check(icon, label, toggles[name] === true, () => c?.run(name)),
								)}
								<MenuSeparator />
								{check(LockIcon, "Keep tool selected", toolLocked, () =>
									c?.toggleToolLock(),
								)}
								{check(PenTool03Icon, "Draw with a pen only", penMode, () =>
									c?.togglePenMode(),
								)}
							</MenuContent>
						</MenuSub>
						<MenuSeparator />
					</>
				)}
				{!isViewing && (
					<>
						{item(DashboardSquare01Icon, "Tidy up", () => c?.organize())}
						{item(Delete02Icon, "Clear canvas", () => c?.clear())}
						<MenuSeparator />
					</>
				)}
				{!isViewing && item(ImageUploadIcon, "Import...", () => void c?.importFiles())}
				{item(ImageDownloadIcon, "Export...", () => c?.openExport())}
				{item(Copy01Icon, "Copy as PNG", () => void c?.copyAs("png"))}
				{item(Svg01Icon, "Copy as SVG", () => void c?.copyAs("svg"))}
				<MenuSeparator />
				{item(KeyboardIcon, "Shortcuts", () => c?.openHelp())}
			</MenuContent>
		</Menu>
	);
};
