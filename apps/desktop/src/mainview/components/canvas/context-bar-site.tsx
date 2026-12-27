import {
	Camera01Icon,
	ComputerIcon,
	FlashIcon,
	LinkSquare02Icon,
	PlayCircleIcon,
	SmartPhone01Icon,
	Tablet01Icon,
} from "@hugeicons/core-free-icons";
import type { CanvasController } from "@/lib/canvas/controller-types";
import { DEFAULT_SITE_WIDTH, type SiteData, type SiteMode } from "@/lib/canvas/item-data";
import { openUrl } from "@/lib/native";
import { hasSiteViews } from "@/lib/site-views";
import { BarButton, BarDivider } from "./bar-button";

const MODES = [
	{ mode: "auto", label: "Follow the Live switch", icon: FlashIcon },
	{ mode: "live", label: "Keep live", icon: PlayCircleIcon },
	{ mode: "static", label: "Keep as a picture", icon: Camera01Icon },
] satisfies { mode: SiteMode; label: string; icon: typeof FlashIcon }[];

const WIDTHS = [
	{ width: DEFAULT_SITE_WIDTH, label: "Desktop width", icon: ComputerIcon },
	{ width: 820, label: "Tablet width", icon: Tablet01Icon },
	{ width: 390, label: "Phone width", icon: SmartPhone01Icon },
];

interface ContextBarSiteProps {
	id: string;
	site: SiteData;
	controller: CanvasController;
}

/** Controls for one selected site. */
export function ContextBarSite({ id, site, controller }: ContextBarSiteProps) {
	return (
		<>
			{hasSiteViews() && (
				<>
					{MODES.map(({ mode, label, icon }) => (
						<BarButton
							key={mode}
							label={label}
							icon={icon}
							active={site.mode === mode}
							onClick={() => controller.updateSite(id, { mode })}
						/>
					))}
					<BarDivider />
					{WIDTHS.map(({ width, label, icon }) => (
						<BarButton
							key={width}
							label={label}
							icon={icon}
							active={site.siteWidth === width}
							onClick={() => controller.updateSite(id, { siteWidth: width })}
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
	);
}
