import type { ReactNode } from "react";
import { Menu as MenuPrimitive } from "@base-ui/react/menu";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "@/lib/utils";

export const Menu = MenuPrimitive.Root;
export const MenuTrigger = MenuPrimitive.Trigger;
export const MenuSub = MenuPrimitive.SubmenuRoot;
export const MenuRadioGroup = MenuPrimitive.RadioGroup;

const itemClassName =
	"flex h-8 items-center gap-2.5 rounded-lg px-2 text-[13px] text-[var(--text-secondary)] outline-none data-disabled:opacity-40 data-highlighted:bg-[var(--surface-subtle-strong)] data-highlighted:text-[var(--text-primary)]";

type MenuContentProps = MenuPrimitive.Popup.Props &
	Pick<MenuPrimitive.Positioner.Props, "side" | "align" | "sideOffset">;

/** The popup. Scrolls when it runs out of room. */
export function MenuContent({
	className,
	children,
	side = "bottom",
	align = "start",
	sideOffset = 6,
	...props
}: MenuContentProps) {
	return (
		<MenuPrimitive.Portal>
			<MenuPrimitive.Positioner
				side={side}
				align={align}
				sideOffset={sideOffset}
				collisionPadding={8}
				className="z-[110] outline-none"
			>
				<MenuPrimitive.Popup
					// App shortcuts wait while the menu is open, as with a native one.
					onKeyDown={(event) => {
						if (event.metaKey || event.ctrlKey) event.stopPropagation();
					}}
					className={cn(
						"surface-card relative max-h-[var(--available-height)] min-w-44 overflow-y-auto rounded-xl p-1 outline-none",
						className,
					)}
					{...props}
				>
					{children}
				</MenuPrimitive.Popup>
			</MenuPrimitive.Positioner>
		</MenuPrimitive.Portal>
	);
}

export function MenuItem({ className, ...props }: MenuPrimitive.Item.Props) {
	return <MenuPrimitive.Item className={cn(itemClassName, className)} {...props} />;
}

export function MenuCheckboxItem({
	className,
	children,
	...props
}: MenuPrimitive.CheckboxItem.Props) {
	return (
		<MenuPrimitive.CheckboxItem className={cn(itemClassName, className)} {...props}>
			{children}
			<MenuPrimitive.CheckboxItemIndicator className="ml-auto">
				<HugeiconsIcon icon={Tick02Icon} size={14} strokeWidth={2} />
			</MenuPrimitive.CheckboxItemIndicator>
		</MenuPrimitive.CheckboxItem>
	);
}

export function MenuRadioItem({
	className,
	children,
	...props
}: MenuPrimitive.RadioItem.Props) {
	return (
		<MenuPrimitive.RadioItem
			closeOnClick
			className={cn(itemClassName, className)}
			{...props}
		>
			{children}
			<MenuPrimitive.RadioItemIndicator className="ml-auto">
				<HugeiconsIcon icon={Tick02Icon} size={14} strokeWidth={2} />
			</MenuPrimitive.RadioItemIndicator>
		</MenuPrimitive.RadioItem>
	);
}

export function MenuSubTrigger({ children }: { children: ReactNode }) {
	return (
		<MenuPrimitive.SubmenuTrigger
			className={cn(itemClassName, "data-popup-open:bg-[var(--surface-subtle-strong)]")}
		>
			{children}
			<HugeiconsIcon
				icon={ArrowRight01Icon}
				size={14}
				strokeWidth={2}
				className="ml-auto text-[var(--text-icon-muted)]"
			/>
		</MenuPrimitive.SubmenuTrigger>
	);
}

export function MenuSeparator() {
	return <MenuPrimitive.Separator className="mx-2 my-1 h-px bg-[var(--line-subtler)]" />;
}
