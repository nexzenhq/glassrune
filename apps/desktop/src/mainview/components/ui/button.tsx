import { Button as ButtonPrimitive } from "@base-ui/react/button";
import { cva, type VariantProps } from "class-variance-authority";
import { cn } from "@/lib/utils";

const buttonVariants = cva(
	"inline-flex shrink-0 items-center justify-center transition-colors disabled:opacity-30",
	{
		variants: {
			variant: {
				default:
					"bg-[var(--text-primary)] font-medium text-[var(--surface-primary)] transition-opacity enabled:hover:opacity-90",
				accent:
					"bg-[var(--accent)] font-medium text-white transition-opacity enabled:hover:opacity-90",
				outline:
					"border border-[var(--line-subtle)] font-medium text-[var(--text-secondary)] enabled:hover:bg-[var(--surface-subtle)]",
				ghost:
					"text-[var(--text-muted)] enabled:hover:bg-[var(--surface-subtle)] enabled:hover:text-[var(--text-secondary)]",
				text: "text-[var(--text-muted)] enabled:hover:text-[var(--text-primary)]",
			},
			size: {
				default: "gap-2 rounded-lg px-4 py-2 text-[13px]",
				sm: "h-[var(--chrome-control-height)] gap-1.5 rounded-md px-2.5 text-[12px]",
				icon: "size-[var(--chrome-control-height)] rounded-md",
				"icon-xs": "size-5 rounded-full text-[13px] leading-none",
				inline: "gap-1.5 text-[13px]",
			},
		},
		defaultVariants: { variant: "default", size: "default" },
	},
);

export function Button({
	className,
	variant,
	size,
	...props
}: ButtonPrimitive.Props & VariantProps<typeof buttonVariants>) {
	return (
		<ButtonPrimitive
			className={cn(buttonVariants({ variant, size }), className)}
			{...props}
		/>
	);
}
