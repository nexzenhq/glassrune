import { Popover as P } from "@base-ui/react/popover";
import { cn } from "@/lib/utils";

export const Popover = P.Root;
export const PopoverTrigger = P.Trigger;

export const PopoverContent = ({
	className,
	side = "bottom",
	align = "center",
	sideOffset = 6,
	...props
}: P.Popup.Props & Pick<P.Positioner.Props, "side" | "align" | "sideOffset">) => (
	<P.Portal>
		<P.Positioner
			side={side}
			align={align}
			sideOffset={sideOffset}
			collisionPadding={8}
			className="z-[110] outline-none"
		>
			<P.Popup
				className={cn("surface-card relative rounded-xl p-2 outline-none", className)}
				{...props}
			/>
		</P.Positioner>
	</P.Portal>
);
