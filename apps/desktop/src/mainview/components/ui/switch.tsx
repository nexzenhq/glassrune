import { Switch as SwitchPrimitive } from "@base-ui/react/switch";
import { cn } from "@/lib/utils";

export function Switch({ className, ...props }: SwitchPrimitive.Root.Props) {
	return (
		<SwitchPrimitive.Root
			className={cn(
				"flex h-5 w-9 shrink-0 rounded-full bg-[var(--border-color)] p-0.5 outline-offset-2 transition-colors duration-200 data-checked:bg-[var(--accent)]",
				className,
			)}
			{...props}
		>
			<SwitchPrimitive.Thumb className="size-4 rounded-full bg-white transition-transform duration-200 ease-out data-checked:translate-x-4" />
		</SwitchPrimitive.Root>
	);
}
