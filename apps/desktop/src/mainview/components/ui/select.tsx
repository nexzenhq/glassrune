import { Select as SelectPrimitive } from "@base-ui/react/select";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowDown01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "@/lib/utils";

export const Select = SelectPrimitive.Root;
export const SelectValue = SelectPrimitive.Value;

export function SelectTrigger({
	className,
	children,
	...props
}: SelectPrimitive.Trigger.Props) {
	return (
		<SelectPrimitive.Trigger
			className={cn(
				"flex h-9 min-w-[140px] items-center justify-between gap-2 rounded-lg border border-transparent bg-[var(--surface-input)] pr-2.5 pl-3 text-[13px] text-[var(--text-secondary)] data-disabled:opacity-60 data-popup-open:border-[var(--focus-border)]",
				className,
			)}
			{...props}
		>
			<span className="truncate">{children}</span>
			<SelectPrimitive.Icon className="text-[var(--text-icon-muted)]">
				<HugeiconsIcon icon={ArrowDown01Icon} size={14} strokeWidth={2} />
			</SelectPrimitive.Icon>
		</SelectPrimitive.Trigger>
	);
}

/** The popup. At least as wide as its trigger, and scrolls when it runs out of room. */
export function SelectContent({
	className,
	children,
	...props
}: SelectPrimitive.Popup.Props) {
	return (
		<SelectPrimitive.Portal>
			<SelectPrimitive.Positioner
				alignItemWithTrigger={false}
				sideOffset={4}
				className="z-[110] outline-none"
			>
				<SelectPrimitive.Popup
					// App shortcuts wait while the list is open, as with a native menu.
					onKeyDown={(event) => {
						if (event.metaKey || event.ctrlKey) event.stopPropagation();
					}}
					className={cn(
						"surface-card relative min-w-[var(--anchor-width)] overflow-hidden rounded-xl outline-none",
						className,
					)}
					{...props}
				>
					<SelectPrimitive.List className="max-h-[min(var(--available-height),320px)] overflow-y-auto p-1 outline-none">
						{children}
					</SelectPrimitive.List>
				</SelectPrimitive.Popup>
			</SelectPrimitive.Positioner>
		</SelectPrimitive.Portal>
	);
}

export function SelectItem({
	className,
	children,
	...props
}: SelectPrimitive.Item.Props) {
	return (
		<SelectPrimitive.Item
			className={cn(
				"grid h-8 grid-cols-[1fr_14px] items-center gap-2 rounded-lg px-2 text-[13px] text-[var(--text-secondary)] outline-none data-highlighted:bg-[var(--surface-subtle-strong)] data-highlighted:text-[var(--text-primary)]",
				className,
			)}
			{...props}
		>
			<SelectPrimitive.ItemText className="truncate">{children}</SelectPrimitive.ItemText>
			<SelectPrimitive.ItemIndicator>
				<HugeiconsIcon icon={Tick02Icon} size={14} strokeWidth={2} />
			</SelectPrimitive.ItemIndicator>
		</SelectPrimitive.Item>
	);
}
