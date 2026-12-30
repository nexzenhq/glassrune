import { useState } from "react";
import { Copy01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { ShareNameField } from "@/components/share-name-field";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Input } from "@/components/ui/input";
import { useBoard, useBoardStore } from "@/lib/canvas/board-store";
import { writeText } from "@/lib/native";
import { BarIcon, useReturnFocus } from "./bar-ui";

/** Starts and stops working on the canvas with others. */
export function ShareDialog() {
	const store = useBoardStore();
	const open = useBoard((b) => b.shareOpen);
	const returnFocus = useReturnFocus();
	return (
		<Dialog open={open} onOpenChange={(shareOpen) => store.setState({ shareOpen })}>
			<DialogContent title="Share canvas" finalFocus={returnFocus}>
				<ShareForm />
			</DialogContent>
		</Dialog>
	);
}

const ShareForm = () => {
	const controller = useBoard((b) => b.controller);
	const share = useBoard((b) => b.share);

	if (!share)
		return (
			<>
				<p className="text-[13px] text-[var(--text-secondary)]">
					Draw together with others, in Glassrune or in their browser. The canvas goes
					straight between your computers, encrypted, for as long as you keep it open.
				</p>
				<ShareNameField />
				<Button
					variant="accent"
					className="self-end"
					onClick={() => void controller?.share()}
				>
					Start sharing
				</Button>
			</>
		);

	return (
		<>
			<p aria-live="polite" className="text-[13px] text-[var(--text-secondary)]">
				{share.status === "connecting"
					? "Connecting..."
					: share.people === 0
						? "Nobody else is here yet. Send one of these links."
						: `${share.people} other${share.people === 1 ? " is" : "s are"} here.`}
				{share.role === "guest" && " Your copy stays in this file when you leave."}
			</p>
			{share.links && (
				<>
					<LinkRow label="Can edit" link={share.links.edit} />
					<LinkRow label="Can view" link={share.links.view} />
				</>
			)}
			<Button
				variant="outline"
				className="self-end"
				onClick={() => controller?.stopSharing()}
			>
				{share.role === "owner" ? "Stop sharing" : "Leave"}
			</Button>
		</>
	);
};

const LinkRow = ({ label, link }: { label: string; link: string }) => {
	const [isCopied, setIsCopied] = useState(false);
	return (
		<div className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)]">
			<span className="w-16 shrink-0">{label}</span>
			<Input
				readOnly
				aria-label={`Link: ${label.toLowerCase()}`}
				value={link}
				onFocus={(event) => event.currentTarget.select()}
				className="w-full min-w-0"
			/>
			<Button
				variant="outline"
				onClick={() => void writeText(link).then(() => setIsCopied(true))}
			>
				<BarIcon icon={isCopied ? Tick02Icon : Copy01Icon} />
				{isCopied ? "Copied" : "Copy"}
			</Button>
		</div>
	);
};
