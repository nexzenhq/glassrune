import type { ReactNode } from "react";
import { Menu as M } from "@base-ui/react/menu";
import { HugeiconsIcon } from "@hugeicons/react";
import { ArrowRight01Icon, Tick02Icon } from "@hugeicons/core-free-icons";
import { cn } from "@/lib/utils";

export const Menu = M.Root;
export const MenuTrigger = M.Trigger;
export const MenuSub = M.SubmenuRoot;
export const MenuRadioGroup = M.RadioGroup;

const itemCls =
	"flex h-8 items-center gap-2.5 rounded-lg px-2 text-[13px] text-[var(--text-secondary)] outline-none data-disabled:opacity-40 data-highlighted:bg-[var(--surface-subtle-strong)] data-highlighted:text-[var(--text-primary)]";

export const MenuContent = ({
	className,
	children,
	side = "bottom",
	align = "start",
	sideOffset = 6,
	...props
}: M.Popup.Props & Pick<M.Positioner.Props, "side" | "align" | "sideOffset">) => (
	<M.Portal>
		<M.Positioner
			side={side}
			align={align}
			sideOffset={sideOffset}
			collisionPadding={8}
			className="z-[110] outline-none"
		>
			<M.Popup
				onKeyDown={(e) => {
					if (e.metaKey || e.ctrlKey) e.stopPropagation();
				}}
				className={cn(
					"surface-card relative max-h-[var(--available-height)] min-w-44 overflow-y-auto rounded-xl p-1 outline-none",
					className,
				)}
				{...props}
			>
				{children}
			</M.Popup>
		</M.Positioner>
	</M.Portal>
);

export const MenuItem = ({ className, ...props }: M.Item.Props) => (
	<M.Item className={cn(itemCls, className)} {...props} />
);

export const MenuCheckboxItem = ({
	className,
	children,
	...props
}: M.CheckboxItem.Props) => (
	<M.CheckboxItem className={cn(itemCls, className)} {...props}>
		{children}
		<M.CheckboxItemIndicator className="ml-auto">
			<HugeiconsIcon icon={Tick02Icon} size={14} strokeWidth={2} />
		</M.CheckboxItemIndicator>
	</M.CheckboxItem>
);

export const MenuRadioItem = ({ className, children, ...props }: M.RadioItem.Props) => (
	<M.RadioItem closeOnClick className={cn(itemCls, className)} {...props}>
		{children}
		<M.RadioItemIndicator className="ml-auto">
			<HugeiconsIcon icon={Tick02Icon} size={14} strokeWidth={2} />
		</M.RadioItemIndicator>
	</M.RadioItem>
);

export const MenuSubTrigger = ({ children }: { children: ReactNode }) => (
	<M.SubmenuTrigger
		className={cn(itemCls, "data-popup-open:bg-[var(--surface-subtle-strong)]")}
	>
		{children}
		<HugeiconsIcon
			icon={ArrowRight01Icon}
			size={14}
			strokeWidth={2}
			className="ml-auto text-[var(--text-icon-muted)]"
		/>
	</M.SubmenuTrigger>
);

export const MenuSeparator = () => (
	<M.Separator className="mx-2 my-1 h-px bg-[var(--line-subtler)]" />
);
