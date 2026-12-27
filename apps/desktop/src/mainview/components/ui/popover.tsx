import { Popover as PopoverPrimitive } from "@base-ui/react/popover";
import { cn } from "@/lib/utils";

export const Popover = PopoverPrimitive.Root;
export const PopoverTrigger = PopoverPrimitive.Trigger;

type PopoverContentProps = PopoverPrimitive.Popup.Props &
	Pick<PopoverPrimitive.Positioner.Props, "side" | "align" | "sideOffset">;

export function PopoverContent({
	className,
	side = "bottom",
	align = "center",
	sideOffset = 6,
	...props
}: PopoverContentProps) {
	return (
		<PopoverPrimitive.Portal>
			<PopoverPrimitive.Positioner
				side={side}
				align={align}
				sideOffset={sideOffset}
				collisionPadding={8}
				className="z-[110] outline-none"
			>
				<PopoverPrimitive.Popup
					className={cn("surface-card relative rounded-xl p-2 outline-none", className)}
					{...props}
				/>
			</PopoverPrimitive.Positioner>
		</PopoverPrimitive.Portal>
	);
}
