import {
	ArrowExpandIcon,
	Copy01Icon,
	DashboardSquare01Icon,
	GridIcon,
	HelpCircleIcon,
	ImageDownloadIcon,
	LockIcon,
	MoreHorizontalIcon,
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
import { useBoard } from "@/lib/canvas/board-store";
import { BarButton, BarIcon } from "./bar-button";
import { useReturnFocus } from "./use-return-focus";

const ZOOM_STEP = 1.25;

export function MoreMenu() {
	const controller = useBoard((board) => board.controller);
	const nativeUi = useBoard((board) => board.nativeUi);
	const zoom = useBoard((board) => board.zoom);
	const grid = useBoard((board) => board.grid);
	const toolLocked = useBoard((board) => board.toolLocked);
	const returnFocus = useReturnFocus();

	return (
		<Menu>
			<MenuTrigger disabled={!controller} render={<BarButton label="Zoom and more" />}>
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
				{/* These stay open, so zooming in steps needs one opening. */}
				<MenuItem closeOnClick={false} onClick={() => controller?.zoomBy(ZOOM_STEP)}>
					<BarIcon icon={ZoomInAreaIcon} />
					Zoom in
				</MenuItem>
				<MenuItem closeOnClick={false} onClick={() => controller?.zoomBy(1 / ZOOM_STEP)}>
					<BarIcon icon={ZoomOutAreaIcon} />
					Zoom out
				</MenuItem>
				<MenuItem onClick={() => controller?.resetZoom()}>
					<BarIcon icon={ZoomIcon} />
					Actual size
				</MenuItem>
				<MenuItem onClick={() => controller?.zoomToFit()}>
					<BarIcon icon={ArrowExpandIcon} />
					Fit to screen
				</MenuItem>
				<MenuSeparator />
				<MenuItem onClick={() => controller?.organize()}>
					<BarIcon icon={DashboardSquare01Icon} />
					Tidy up
				</MenuItem>
				<MenuCheckboxItem checked={grid} onCheckedChange={() => controller?.toggleGrid()}>
					<BarIcon icon={GridIcon} />
					Grid
				</MenuCheckboxItem>
				{!nativeUi && (
					<MenuCheckboxItem
						checked={toolLocked}
						onCheckedChange={() => controller?.toggleToolLock()}
					>
						<BarIcon icon={LockIcon} />
						Keep tool selected
					</MenuCheckboxItem>
				)}
				<MenuSeparator />
				<MenuItem onClick={() => void controller?.exportPng()}>
					<BarIcon icon={ImageDownloadIcon} />
					Export as PNG
				</MenuItem>
				<MenuItem onClick={() => void controller?.copyPng()}>
					<BarIcon icon={Copy01Icon} />
					Copy as PNG
				</MenuItem>
				<MenuSeparator />
				<MenuItem onClick={() => controller?.openHelp()}>
					<BarIcon icon={HelpCircleIcon} />
					Shortcuts
				</MenuItem>
			</MenuContent>
		</Menu>
	);
}
