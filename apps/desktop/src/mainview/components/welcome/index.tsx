import { Button } from "@/components/ui/button";
import { useWorkspace } from "@/hooks/use-workspace";
import * as tauri from "@/lib/ipc";
import { getParentDir } from "@/lib/paths";

export function WelcomeScreen() {
	const { openWorkspace } = useWorkspace();

	async function handleAddLocation() {
		const picked = await tauri.pickWorkspace();
		if (picked) {
			await openWorkspace(picked);
		}
	}

	async function handleOpenFile() {
		const picked = await tauri.pickFile();
		if (!picked) return;
		const dir = getParentDir(picked);
		await openWorkspace(dir);
		await import("@/stores/editor-store").then((m) =>
			m.useEditorStore.getState().openFile(picked),
		);
	}

	return (
		<div className="flex h-full items-center justify-center bg-bg text-text-primary">
			<div className="w-full max-w-[300px] px-6">
				<p className="mb-6 text-center text-[13px] leading-relaxed text-text-muted">
					Add a folder with your specs, docs, notes, or any markdown files.
				</p>

				<div className="flex items-center justify-center gap-3">
					<Button onClick={() => void handleAddLocation()}>Add Folder</Button>
					<Button onClick={() => void handleOpenFile()} variant="outline">
						Open File
					</Button>
				</div>
			</div>
		</div>
	);
}
