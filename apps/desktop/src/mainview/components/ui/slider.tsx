import { Slider as SliderPrimitive } from "@base-ui/react/slider";
import { cn } from "@/lib/utils";

/** Single-value slider. */
export function Slider({
	className,
	"aria-label": ariaLabel,
	...props
}: SliderPrimitive.Root.Props<number>) {
	return (
		<SliderPrimitive.Root className={cn("w-44", className)} {...props}>
			<SliderPrimitive.Control className="flex h-5 items-center">
				<SliderPrimitive.Track className="h-1 w-full rounded-full bg-[var(--surface-subtle-strong)]">
					<SliderPrimitive.Indicator className="rounded-full bg-[var(--accent)]" />
					<SliderPrimitive.Thumb
						aria-label={ariaLabel}
						className="size-3 rounded-full bg-white shadow outline-offset-2 has-[:focus-visible]:outline-2 has-[:focus-visible]:outline-[var(--accent)]"
					/>
				</SliderPrimitive.Track>
			</SliderPrimitive.Control>
		</SliderPrimitive.Root>
	);
}
