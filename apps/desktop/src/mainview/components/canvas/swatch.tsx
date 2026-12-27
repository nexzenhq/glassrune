import { useEffect, useEffectEvent, useRef } from "react";
import { cn } from "@/lib/utils";

/** `transparent` shows as a struck-through swatch. */
export const Swatch = ({ color, className }: { color: string; className?: string }) => (
	<span
		aria-hidden
		className={cn(
			"size-4 shrink-0 rounded-full border border-black/25",
			color === "transparent"
				? "bg-[linear-gradient(45deg,transparent_45%,#e03131_45%,#e03131_55%,transparent_55%)]"
				: "excalidraw-color",
			className,
		)}
		style={color === "transparent" ? undefined : { backgroundColor: color }}
	/>
);

const toColorInput = (color: string) =>
	/^#[0-9a-f]{6}$/i.test(color) ? color : "#000000";

interface CustomColorProps {
	value: string;
	onChange: (color: string) => void;
}

/** The system's color picker. It reports once, when it is done. Key it by `value`. */
export function CustomColor({ value, onChange }: CustomColorProps) {
	const handleChange = useEffectEvent(onChange);
	const inputRef = useRef<HTMLInputElement>(null);
	// React's `onChange` is the input event, fired for every color passed over.
	useEffect(() => {
		const input = inputRef.current;
		const listener = () => input && handleChange(input.value);
		input?.addEventListener("change", listener);
		return () => input?.removeEventListener("change", listener);
	}, []);
	return (
		<label className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]">
			<input
				ref={inputRef}
				type="color"
				defaultValue={toColorInput(value)}
				className="size-5 rounded border-0 bg-transparent p-0"
			/>
			Custom color
		</label>
	);
}
