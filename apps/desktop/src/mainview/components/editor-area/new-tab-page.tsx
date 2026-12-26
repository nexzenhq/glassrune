import { Button } from "@/components/ui/button";
import { useOpenCommandPalette } from "@/hooks/use-command-palette";
import { shortcutHint } from "@/lib/platform";

function Shortcut({ children }: { children: string }) {
	return (
		<kbd className="text-[11px] tracking-[0.2em] text-[var(--text-icon-muted)]">
			{children}
		</kbd>
	);
}

export function NewTabPage() {
	const openCommandPalette = useOpenCommandPalette();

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
