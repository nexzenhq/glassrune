import { NumberField as NumberFieldPrimitive } from "@base-ui/react/number-field";
import { cn } from "@/lib/utils";
import { inputClassName } from "./input";

/** Type a number, or step it with the arrow keys (Shift for bigger steps). */
export function NumberField({
	className,
	"aria-label": ariaLabel,
	...props
}: NumberFieldPrimitive.Root.Props) {
	return (
		<NumberFieldPrimitive.Root {...props}>
			<NumberFieldPrimitive.Input
				aria-label={ariaLabel}
				className={cn(inputClassName, "w-28", className)}
			/>
		</NumberFieldPrimitive.Root>
	);
}
