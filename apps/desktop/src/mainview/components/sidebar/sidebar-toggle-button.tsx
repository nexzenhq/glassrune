import { HugeiconsIcon } from "@hugeicons/react";
import { SidebarLeftIcon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { useSidebar } from "@/hooks/use-sidebar";
import { shortcutHint } from "@/lib/platform";

const SHORTCUT_HINT = shortcutHint("B");

export function SidebarToggleButton() {
	const { isSidebarVisible, toggleSidebar } = useSidebar();

	return (
		<Button
			onClick={toggleSidebar}
			aria-label={isSidebarVisible ? "Hide sidebar" : "Show sidebar"}
			aria-keyshortcuts="Meta+B Control+B"
			title={`${isSidebarVisible ? "Hide sidebar" : "Show sidebar"} (${SHORTCUT_HINT})`}
			variant="ghost"
			size="icon"
			className="group pointer-events-auto size-7 text-[var(--fg-base)] hover:transition-none"
		>
			<span className="opacity-60 transition-opacity group-hover:opacity-100 group-hover:transition-none">
				<HugeiconsIcon
					icon={SidebarLeftIcon}
					size={18}
					color="currentColor"
					strokeWidth={2}
				/>
			</span>
		</Button>
	);
}
