import { useId, useState } from "react";
import { parseShareLink } from "@glassrune/canvas-share/links";
import { showEditorNotice } from "@/components/editor-area/editor-notice-store";
import { ShareNameField } from "@/components/share-name-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { navigateToFile } from "@/hooks/editor-api";
import { useRefreshDirectory } from "@/hooks/use-file-tree";
import { useWorkspaceRoot } from "@/hooks/use-workspace";
import { createBoard } from "@/lib/boards";
import { useJoinDialog } from "@/lib/share-links";

const close = () => useJoinDialog.setState({ link: null });

/** Joins a canvas someone shares, which becomes a new file in the open folder. */
export function JoinCanvasDialog() {
	const link = useJoinDialog((s) => s.link);
	return (
		<Dialog open={link !== null} onOpenChange={(open) => !open && close()}>
			<DialogContent title="Join a shared canvas">
				<JoinForm key={link} startLink={link ?? ""} />
			</DialogContent>
		</Dialog>
	);
}

const JoinForm = ({ startLink }: { startLink: string }) => {
	const root = useWorkspaceRoot();
	const refreshDirectory = useRefreshDirectory();
	const id = useId();
	const [link, setLink] = useState(startLink);
	const [isBusy, setIsBusy] = useState(false);
	const isValid = parseShareLink(link) !== null;

	const join = async () => {
		if (!root || !isValid || isBusy) return;
		setIsBusy(true);
		try {
			const path = await createBoard(root, { name: "Shared canvas", join: link });
			await refreshDirectory(root);
			await navigateToFile(path);
			close();
		} catch (cause) {
			console.error("Could not join the canvas.", cause);
			setIsBusy(false);
			showEditorNotice("The canvas couldn't be joined.");
		}
	};

	return (
		<form
			className="flex flex-col gap-4"
			onSubmit={(event) => {
				event.preventDefault();
				void join();
			}}
		>
			<div className="flex flex-col gap-1.5 text-[13px] text-[var(--text-secondary)]">
				<label htmlFor={id}>Link</label>
				<Input
					id={id}
					value={link}
					onValueChange={setLink}
					placeholder="https://glassrune.nexzen.sh/collab/..."
					aria-invalid={(link !== "" && !isValid) || undefined}
					className="w-full"
				/>
			</div>
			<ShareNameField />
			<p className="text-[13px] text-[var(--text-muted)]">
				{!root
					? "Open a folder first. The canvas is saved there."
					: link && !isValid
						? "This isn't a link to a shared canvas."
						: "A copy is saved as a new file in the open folder."}
			</p>
			<Button
				type="submit"
				variant="accent"
				className="self-end"
				disabled={!root || !isValid || isBusy}
			>
				Join
			</Button>
		</form>
	);
};
