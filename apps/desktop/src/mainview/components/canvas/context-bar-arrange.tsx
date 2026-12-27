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
	DashboardSquare01Icon,
	GroupIcon,
	UngroupIcon,
} from "@hugeicons/core-free-icons";
import type { CanvasActionName } from "@/lib/canvas/bridge";
import type { CanvasController, CanvasSelection } from "@/lib/canvas/controller-types";
import { BarButton, BarDivider, BarIcon, BarPopover } from "./bar-button";

type ArrangeAction = readonly [CanvasActionName, string, IconSvgElement];

const ALIGNMENTS: ArrangeAction[] = [
	["alignLeft", "Align left", AlignLeftIcon],
	["alignHorizontallyCentered", "Center horizontally", AlignHorizontalCenterIcon],
	["alignRight", "Align right", AlignRightIcon],
	["alignTop", "Align top", AlignTopIcon],
	["alignVerticallyCentered", "Center vertically", AlignVerticalCenterIcon],
	["alignBottom", "Align bottom", AlignBottomIcon],
];

const DISTRIBUTIONS: ArrangeAction[] = [
	["distributeHorizontally", "Space evenly across", AlignHorizontalSpaceAroundIcon],
	["distributeVertically", "Space evenly down", AlignVerticalSpaceAroundIcon],
];

interface ContextBarArrangeProps {
	selection: CanvasSelection;
	controller: CanvasController;
}

/** What several things selected can do together: align, group, tidy up. */
export function ContextBarArrange({
	selection: { ids, grouped },
	controller,
}: ContextBarArrangeProps) {
	const actions = ids.length > 2 ? [...ALIGNMENTS, ...DISTRIBUTIONS] : ALIGNMENTS;
	return (
		<>
			<BarDivider />
			{!grouped && (
				<BarPopover label="Align" trigger={<BarIcon icon={AlignLeftIcon} />}>
					<div className="grid grid-cols-3 gap-1">
						{actions.map(([name, label, icon]) => (
							<BarButton
								key={name}
								label={label}
								icon={icon}
								onClick={() => controller.run(name)}
							/>
						))}
					</div>
				</BarPopover>
			)}
			<BarButton
				label={grouped ? "Ungroup" : "Group"}
				icon={grouped ? UngroupIcon : GroupIcon}
				onClick={() => controller.run(grouped ? "ungroup" : "group")}
			/>
			<BarButton
				label="Tidy up"
				icon={DashboardSquare01Icon}
				onClick={controller.organize}
			/>
		</>
	);
}
