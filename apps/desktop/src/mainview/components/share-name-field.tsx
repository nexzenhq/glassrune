import { useId } from "react";
import { Input } from "@/components/ui/input";
import { useShareProfile } from "@/lib/share-links";

/** Asks how others see this person on a shared canvas. */
export const ShareNameField = () => {
	const id = useId();
	const name = useShareProfile((s) => s.name);
	return (
		<div className="flex flex-col gap-1.5 text-[13px] text-[var(--text-secondary)]">
			<label htmlFor={id}>Your name</label>
			<Input
				id={id}
				value={name}
				maxLength={60}
				placeholder="Shown next to your cursor"
				onValueChange={(next) => useShareProfile.setState({ name: next })}
				className="w-full"
			/>
		</div>
	);
};
