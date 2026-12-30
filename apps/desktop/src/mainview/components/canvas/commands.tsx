/** Excalidraw's command palette, with what only our bars offered. */
import type { ComponentProps } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import {
	DashboardSquare01Icon,
	FlowchartIcon,
	ImageUploadIcon,
	PlayIcon,
	SidebarRight01Icon,
	UserMultipleIcon,
} from "@hugeicons/core-free-icons";
import { CommandPalette } from "@excalidraw/excalidraw";
import { useBoard, useBoardStore, useCanvasPrefs } from "@/lib/canvas/board-store";
import { hasSiteViews } from "@/lib/site-views";

type Command = NonNullable<
	ComponentProps<typeof CommandPalette>["customCommandPaletteItems"]
>[number];

export const Commands = () => {
	const store = useBoardStore();
	const c = useBoard((b) => b.controller);
	if (!c) return null;
	const command = (
		label: string,
		icon: IconSvgElement,
		perform: () => void,
		rest?: Partial<Command>,
	): Command => ({
		label,
		icon: <HugeiconsIcon icon={icon} size={16} />,
		category: "Editor",
		viewMode: false,
		perform,
		...rest,
	});
	return (
		<CommandPalette
			customCommandPaletteItems={[
				command("Share...", UserMultipleIcon, () => store.setState({ shareOpen: true }), {
					keywords: ["collaborate", "live", "link"],
					viewMode: true,
				}),
				command("Tidy up", DashboardSquare01Icon, c.organize, { keywords: ["organize"] }),
				command("Diagram from Mermaid...", FlowchartIcon, c.openMermaid),
				command("Import...", ImageUploadIcon, () => void c.importFiles(), {
					keywords: ["open", "library", "image"],
				}),
				command(
					"Notes and images",
					SidebarRight01Icon,
					() => useCanvasPrefs.setState(({ trayOpen }) => ({ trayOpen: !trayOpen })),
					{ shortcut: "Shift+I" },
				),
				command(
					"Live sites",
					PlayIcon,
					() => useCanvasPrefs.setState(({ live }) => ({ live: !live })),
					{ predicate: hasSiteViews(), viewMode: true },
				),
			]}
		/>
	);
};
