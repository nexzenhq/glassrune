import type { IconSvgElement } from "@hugeicons/react";
import {
	ArrowUpRight01Icon,
	CircleIcon,
	Cursor01Icon,
	DiamondIcon,
	EraserIcon,
	FrameIcon,
	HandGripIcon,
	MinusSignIcon,
	PencilIcon,
	PlayIcon,
	Redo02Icon,
	Shapes01Icon,
	SidebarRight01Icon,
	SquareIcon,
	TextIcon,
	Undo02Icon,
} from "@hugeicons/core-free-icons";
import { Menu, MenuContent, MenuItem, MenuTrigger } from "@/components/ui/menu";
import { useWorkspaceRoot } from "@/hooks/use-workspace";
import { useBoard, useCanvasPrefs } from "@/lib/canvas/board-store";
import type { CanvasTool } from "@/lib/canvas/controller-types";
import { hasSiteViews } from "@/lib/site-views";
import { cn } from "@/lib/utils";
import { Bar, BarButton, BarDivider, BarIcon } from "./bar-button";
import { BoardMenu } from "./board-menu";
import { MoreMenu } from "./more-menu";
import { useReturnFocus } from "./use-return-focus";

interface ToolOption {
	tool: CanvasTool;
	label: string;
	icon: IconSvgElement;
}

const SELECT: ToolOption = { tool: "selection", label: "Select (V)", icon: Cursor01Icon };
const HAND: ToolOption = { tool: "hand", label: "Pan (H)", icon: HandGripIcon };
const SHAPES: ToolOption[] = [
	{ tool: "rectangle", label: "Rectangle (R)", icon: SquareIcon },
	{ tool: "diamond", label: "Diamond (D)", icon: DiamondIcon },
	{ tool: "ellipse", label: "Ellipse (O)", icon: CircleIcon },
	{ tool: "line", label: "Line (L)", icon: MinusSignIcon },
	{ tool: "frame", label: "Frame (F)", icon: FrameIcon },
];
const DRAWING: ToolOption[] = [
	{ tool: "arrow", label: "Arrow (A)", icon: ArrowUpRight01Icon },
	{ tool: "freedraw", label: "Draw (P)", icon: PencilIcon },
	{ tool: "text", label: "Text (T)", icon: TextIcon },
	{ tool: "eraser", label: "Eraser (E)", icon: EraserIcon },
];
const ALL_TOOLS = [SELECT, HAND, ...SHAPES, ...DRAWING];

/** Tools, history, zoom and the board itself. */
export function BottomBar() {
	const hasWorkspace = useWorkspaceRoot() !== null;
	const nativeUi = useBoard((board) => board.nativeUi);
	const disabled = useBoard(
		(board) => board.controller === null || board.interactiveId !== "",
	);

	return (
		<Bar label="Canvas tools">
			<BoardMenu />
			{!nativeUi && (
				<>
					<BarDivider />
					<div className="hidden items-center gap-0.5 @2xl:flex">
						<ToolButton option={SELECT} disabled={disabled} />
						<ToolButton option={HAND} disabled={disabled} />
						<ToolMenu
							label="Shapes"
							options={SHAPES}
							fallbackIcon={Shapes01Icon}
							disabled={disabled}
						/>
						{DRAWING.map((option) => (
							<ToolButton key={option.tool} option={option} disabled={disabled} />
						))}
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
					<HistoryButtons disabled={disabled} />
				</>
			)}
			<MoreMenu />
			{hasSiteViews() && <LiveButton />}
			{hasWorkspace && <TrayButton />}
		</Bar>
	);
}

const ToolButton = ({
	option: { tool, label, icon },
	disabled,
}: {
	option: ToolOption;
	disabled: boolean;
}) => {
	const controller = useBoard((board) => board.controller);
	const active = useBoard((board) => board.tool === tool);
	return (
		<BarButton
			label={label}
			icon={icon}
			active={active}
			disabled={disabled}
			onClick={() => controller?.setTool(tool)}
		/>
	);
};

interface ToolMenuProps {
	label: string;
	options: ToolOption[];
	fallbackIcon: IconSvgElement;
	disabled: boolean;
}

/** Several tools behind one button, which shows the one in use. */
const ToolMenu = ({ label, options, fallbackIcon, disabled }: ToolMenuProps) => {
	const controller = useBoard((board) => board.controller);
	const tool = useBoard((board) => board.tool);
	const returnFocus = useReturnFocus();
	const current = options.find((option) => option.tool === tool);
	return (
		<Menu>
			<MenuTrigger
				disabled={disabled}
				render={
					<BarButton
						label={label}
						icon={current?.icon ?? fallbackIcon}
						active={current !== undefined}
					/>
				}
			/>
			<MenuContent side="top" sideOffset={10} finalFocus={returnFocus}>
				{options.map(({ tool: value, label: name, icon }) => (
					<MenuItem
						key={value}
						onClick={() => controller?.setTool(value)}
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

const HistoryButtons = ({ disabled }: { disabled: boolean }) => {
	const controller = useBoard((board) => board.controller);
	const { canUndo, canRedo } = useBoard((board) => board.history);
	return (
		<>
			<BarButton
				label="Undo"
				icon={Undo02Icon}
				disabled={disabled || !canUndo}
				onClick={() => controller?.run("undo")}
			/>
			<BarButton
				label="Redo"
				icon={Redo02Icon}
				disabled={disabled || !canRedo}
				onClick={() => controller?.run("redo")}
			/>
		</>
	);
};

const LiveButton = () => {
	const live = useCanvasPrefs((prefs) => prefs.live);
	return (
		<BarButton
			label={live ? "Turn live sites off" : "Turn live sites on"}
			icon={PlayIcon}
			active={live}
			onClick={() => useCanvasPrefs.setState({ live: !live })}
		>
			<span className="hidden @lg:inline">Live</span>
		</BarButton>
	);
};

const TrayButton = () => {
	const open = useCanvasPrefs((prefs) => prefs.trayOpen);
	return (
		<BarButton
			label={open ? "Close the tray (Shift+I)" : "Add notes and images (Shift+I)"}
			icon={SidebarRight01Icon}
			active={open}
			onClick={() => useCanvasPrefs.setState({ trayOpen: !open })}
		>
			<span className="hidden @lg:inline">Add</span>
		</BarButton>
	);
};
