import { Button } from "@/components/ui/button";
import { navigateToFile } from "@/hooks/editor-api";
import { useOpenCommandPalette } from "@/hooks/use-command-palette";
import { useWorkspaceRoot } from "@/hooks/use-workspace";
import { createBoard } from "@/lib/boards";
import { shortcutHint } from "@/lib/platform";
import { showEditorNotice } from "./editor-notice-store";

function Shortcut({ children }: { children: string }) {
	return (
		<kbd className="text-[11px] tracking-[0.2em] text-[var(--text-icon-muted)]">
			{children}
		</kbd>
	);
}

export function NewTabPage() {
	const openCommandPalette = useOpenCommandPalette();
	const root = useWorkspaceRoot();

	const handleNewCanvas = async (dir: string) => {
		try {
			await navigateToFile(await createBoard(dir));
		} catch (error) {
			showEditorNotice(
				`Could not create the canvas: ${error instanceof Error ? error.message : String(error)}`,
			);
		}
	};

	return (
		<div className="flex h-full items-center justify-center px-6 py-10">
			<div className="flex flex-col items-center gap-3">
				<Button
					onClick={() => openCommandPalette("create-file")}
					variant="text"
					size="inline"
					className="text-[var(--text-secondary)]"
				>
					Create new note
					<Shortcut>{shortcutHint("N")}</Shortcut>
				</Button>

				{root && (
					<Button
						onClick={() => void handleNewCanvas(root)}
						variant="text"
						size="inline"
						className="text-[var(--text-secondary)]"
					>
						Create new canvas
					</Button>
				)}

				<Button
					onClick={() => openCommandPalette("search")}
					variant="text"
					size="inline"
					className="text-[var(--text-secondary)]"
				>
					Search
					<Shortcut>{shortcutHint("P")}</Shortcut>
				</Button>
			</div>
		</div>
	);
}
