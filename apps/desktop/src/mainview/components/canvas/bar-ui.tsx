import type { ComponentProps, ReactNode, SyntheticEvent } from "react";
import { useEffect, useEffectEvent, useRef } from "react";
import { HugeiconsIcon, type IconSvgElement } from "@hugeicons/react";
import { Button } from "@/components/ui/button";
import { Popover, PopoverContent, PopoverTrigger } from "@/components/ui/popover";
import { useBoard } from "@/lib/canvas/board-store";
import { cn } from "@/lib/utils";

/** Keeps keyboard focus on the canvas when clicking bar buttons. */
export const keepCanvasFocus = (event: SyntheticEvent<HTMLElement>) => {
	if (event.currentTarget.contains(event.target as Node)) event.preventDefault();
};

/** Returns keyboard focus to the canvas when a menu closes. */
export const useReturnFocus = () => {
	const controller = useBoard((board) => board.controller);
	return () => {
		controller?.focus();
		return false;
	};
};

export const BarIcon = ({ icon }: { icon: IconSvgElement }) => (
	<HugeiconsIcon icon={icon} size={16} strokeWidth={1.8} className="shrink-0" />
);

export const Bar = ({
	label,
	className,
	onPointerDownCapture,
	onKeyDownCapture,
	onMouseDown,
	...props
}: ComponentProps<"div"> & { label: string }) => {
	const controller = useBoard((board) => board.controller);
	return (
		<div
			role="toolbar"
			tabIndex={-1}
			aria-label={label}
			data-over-sites
			onPointerDownCapture={(event) => {
				// Exit live-site interaction before bar menus or the tray open over a native view.
				controller?.stopInteracting();
				onPointerDownCapture?.(event);
			}}
			onKeyDownCapture={(event) => {
				if (event.key === "Enter" || event.key === " ") controller?.stopInteracting();
				onKeyDownCapture?.(event);
			}}
			onMouseDown={(event) => {
				keepCanvasFocus(event);
				onMouseDown?.(event);
			}}
			className={cn(
				"surface-card pointer-events-auto relative flex max-w-full items-center gap-0.5 rounded-xl p-1",
				className,
			)}
			{...props}
		/>
	);
};

export const BarButton = ({
	label,
	icon,
	active,
	className,
	children,
	...props
}: ComponentProps<typeof Button> & {
	label: string;
	icon?: IconSvgElement;
	active?: boolean;
}) => (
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

export const BarPopover = ({
	label,
	trigger,
	children,
	className,
	...props
}: {
	label: string;
	trigger: ReactNode;
	children: ReactNode;
	className?: string;
	open?: boolean;
	onOpenChange?: (open: boolean) => void;
}) => (
	<Popover {...props}>
		<PopoverTrigger render={<BarButton label={label} />}>{trigger}</PopoverTrigger>
		<PopoverContent
			side="top"
			sideOffset={10}
			initialFocus={(openedWith) => openedWith === "keyboard"}
			onMouseDown={(e) => {
				if (!(e.target instanceof HTMLInputElement)) e.preventDefault();
			}}
			className={cn("flex flex-wrap gap-1", className)}
		>
			{children}
		</PopoverContent>
	</Popover>
);

export const BarDivider = () => (
	<span aria-hidden className="mx-0.5 h-5 w-px shrink-0 bg-[var(--line-subtle)]" />
);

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

/** System color picker that commits once on `change` (not every dragged hue). */
export function CustomColor({
	value,
	onChange,
}: {
	value: string;
	onChange: (c: string) => void;
}) {
	const handleChange = useEffectEvent(onChange);
	const inputRef = useRef<HTMLInputElement>(null);
	useEffect(() => {
		const input = inputRef.current;
		const onCommit = () => input && handleChange(input.value);
		input?.addEventListener("change", onCommit);
		return () => input?.removeEventListener("change", onCommit);
	}, []);
	return (
		<label className="flex h-8 w-full items-center gap-2 rounded-lg px-2 text-[13px] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)]">
			<input
				ref={inputRef}
				type="color"
				defaultValue={/^#[0-9a-f]{6}$/i.test(value) ? value : "#000000"}
				className="size-5 rounded border-0 bg-transparent p-0"
			/>
			Custom color
		</label>
	);
}
