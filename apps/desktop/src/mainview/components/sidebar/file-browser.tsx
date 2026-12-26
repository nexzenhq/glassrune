import { HugeiconsIcon } from "@hugeicons/react";
import { Search01Icon } from "@hugeicons/core-free-icons";
import { useOpenCommandPalette } from "@/hooks/use-command-palette";
import { useBooleanSetting } from "@/hooks/use-settings";
import { ScrollFade } from "@/components/scroll-fade";
import { shortcutHint } from "@/lib/platform";
import { SidebarNavigator } from "./sidebar-navigator";

interface FileBrowserProps {
	renamingPath: string | null;
	onRenamingPathChange: (path: string | null) => void;
	everythingCollapsed: boolean;
	onEverythingCollapsedChange: (collapsed: boolean) => void;
}

export function FileBrowser({
	renamingPath,
	onRenamingPathChange,
	everythingCollapsed,
	onEverythingCollapsedChange,
}: FileBrowserProps) {
	const openCommandPalette = useOpenCommandPalette();
	const showSearch = useBooleanSetting("appearance.sidebar-show-search");

	return (
		<div className="flex h-full min-h-0 flex-col px-3">
			{showSearch && (
				<div
					className="flex items-center"
					style={{
						height:
							"calc(var(--chrome-control-height) + var(--chrome-control-padding) * 2)",
						padding: "var(--chrome-control-padding) 0",
					}}
				>
					<button
						type="button"
						data-sidebar-search-button
						onClick={() => openCommandPalette()}
						className="relative flex h-[var(--chrome-control-height)] w-full items-center rounded-lg border border-transparent bg-[var(--surface-input)] pr-3 pl-[34px] text-[13px] text-[var(--text-muted)] transition-colors hover:text-[var(--fg-base)]"
					>
						<span
							aria-hidden="true"
							className="pointer-events-none absolute top-1/2 left-2.5 -translate-y-1/2 text-current"
						>
							<HugeiconsIcon
								icon={Search01Icon}
								size={16}
								color="currentColor"
								strokeWidth={2}
							/>
						</span>
						Search
						<kbd className="pointer-events-none absolute top-1/2 right-2.5 -translate-y-1/2 text-[11px] text-current">
							{shortcutHint("P")}
						</kbd>
					</button>
				</div>
			)}

			<ScrollFade className="scrollbar-none min-h-0 flex-1 overflow-y-scroll">
				<SidebarNavigator
					renamingPath={renamingPath}
					onRenamingPathChange={onRenamingPathChange}
					everythingCollapsed={everythingCollapsed}
					onEverythingCollapsedChange={onEverythingCollapsedChange}
				/>
			</ScrollFade>
		</div>
	);
}
