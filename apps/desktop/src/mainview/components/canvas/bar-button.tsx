import type { ComponentProps, ReactNode, SyntheticEvent } from "react";
import type { IconSvgElement } from "@hugeicons/react";
import { HugeiconsIcon } from "@hugeicons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { cn } from "@/lib/utils";

/** Buttons act on the canvas, so clicking one leaves the keyboard there. */
export const keepCanvasFocus = (event: SyntheticEvent<HTMLElement>) => {
	// Events from an open popup bubble here through React too; it keeps its focus.
	if (event.currentTarget.contains(event.target as Node)) event.preventDefault();
};

export const BarIcon = ({ icon }: { icon: IconSvgElement }) => (
	<HugeiconsIcon icon={icon} size={16} strokeWidth={1.8} className="shrink-0" />
);

/** The bars over a canvas. Opaque enough to read over a live site. */
export function Bar({
	label,
	className,
	...props
}: ComponentProps<"div"> & { label: string }) {
	return (
		<div
			role="toolbar"
			tabIndex={-1}
			aria-label={label}
			data-over-sites
			onMouseDown={keepCanvasFocus}
			className={cn(
				"surface-card pointer-events-auto relative flex max-w-full items-center gap-0.5 rounded-xl p-1",
				className,
			)}
			{...props}
		/>
	);
}

type BarButtonProps = ComponentProps<typeof Button> & {
	label: string;
	icon?: IconSvgElement;
	active?: boolean;
};

export function BarButton({
	label,
	icon,
	active,
	className,
	children,
	...props
}: BarButtonProps) {
	return (
		<Button
			variant="ghost"
			size="sm"
			aria-label={label}
			aria-pressed={active}
			title={label}
			className={cn(
				"h-8 min-w-8 rounded-lg px-2 data-popup-open:bg-[var(--surface-subtle-strong)]",
				active &&
					"bg-[var(--surface-subtle-strong)] text-[var(--accent)] enabled:hover:text-[var(--accent)]",
				className,
			)}
			{...props}
		>
			{icon && <BarIcon icon={icon} />}
			{children}
		</Button>
	);
}

interface BarPopoverProps {
	label: string;
	trigger: ReactNode;
	children: ReactNode;
	className?: string;
}

/** The canvas keeps the keyboard, unless the popover was opened with it. */
export function BarPopover({ label, trigger, children, className }: BarPopoverProps) {
	return (
		<Popover>
			<PopoverTrigger render={<BarButton label={label} />}>{trigger}</PopoverTrigger>
			<PopoverContent
				side="top"
				sideOffset={10}
				initialFocus={(openedWith) => openedWith === "keyboard"}
				onMouseDown={(event) => {
					if (!(event.target instanceof HTMLInputElement)) event.preventDefault();
				}}
				className={cn("flex flex-wrap gap-1", className)}
			>
				{children}
			</PopoverContent>
		</Popover>
	);
}

export const BarDivider = () => (
	<span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-[var(--line-subtle)]" />
);
