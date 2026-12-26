import { Input as InputPrimitive } from "@base-ui/react/input";
import { cn } from "@/lib/utils";

/** Shared with NumberField, which renders its own input element. */
export const inputClassName =
	"h-9 w-64 rounded-lg border border-transparent bg-[var(--surface-input)] px-3 font-[inherit] text-[13px] text-[var(--text-secondary)] outline-none placeholder:text-[var(--text-muted)] focus:border-[var(--focus-border)] focus-visible:outline-none";

export function Input({ className, ...props }: InputPrimitive.Props) {
	return <InputPrimitive className={cn(inputClassName, className)} {...props} />;
}
