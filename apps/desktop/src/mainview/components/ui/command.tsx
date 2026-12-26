import { useLayoutEffect, useState, type ReactNode } from "react";
import { flushSync } from "react-dom";
import { Autocomplete } from "@base-ui/react/autocomplete";
import { Dialog } from "@base-ui/react/dialog";
import { cn } from "@/lib/utils";

interface CommandMenuProps {
	search: string;
	onSearchChange: (search: string) => void;
	/** The value of the first result. A new one takes the highlight. */
	firstValue: string;
	children: ReactNode;
}

interface CommandDialogProps extends CommandMenuProps {
	open: boolean;
	onOpenChange: (open: boolean) => void;
	label: string;
}

/** A searchable list in a dialog. The caller filters: whatever CommandItems it
 *  renders are the results, and the first one is always ready for Enter. */
export function CommandDialog({
	open,
	onOpenChange,
	label,
	...menuProps
}: CommandDialogProps) {
	return (
		<Dialog.Root open={open} onOpenChange={onOpenChange}>
			<Dialog.Portal>
				<Dialog.Backdrop className="fixed inset-0 z-100" />
				<Dialog.Popup
					aria-label={label}
					className="surface-card fixed top-[16%] left-1/2 z-101 w-[min(560px,90vw)] -translate-x-1/2 overflow-hidden outline-none"
				>
					<CommandMenu {...menuProps} />
				</Dialog.Popup>
			</Dialog.Portal>
		</Dialog.Root>
	);
}

function CommandMenu({ search, onSearchChange, firstValue, children }: CommandMenuProps) {
	// Base UI highlights by position, so results that arrive late would slide a
	// different item under the highlight. An empty `items` clears it for one
	// render, and `autoHighlight` then picks the first item again.
	const [highlightedFor, setHighlightedFor] = useState(firstValue);
	const isStale = highlightedFor !== firstValue;
	useLayoutEffect(() => setHighlightedFor(firstValue), [firstValue]);

	// Results that appear under a resting pointer must not take the highlight
	// from the first one, so hover counts only once the pointer really moves.
	const [hasPointerMoved, setHasPointerMoved] = useState(false);
	return (
		<Autocomplete.Root
			inline
			open
			mode="none"
			autoHighlight="always"
			keepHighlight
			highlightItemOnHover={hasPointerMoved}
			loopFocus={false}
			items={isStale ? [] : undefined}
			value={search}
			onValueChange={(value, { reason }) => {
				// Picking an item runs it; it should not end up in the search box.
				if (reason === "item-press") return;
				setHasPointerMoved(false);
				onSearchChange(value);
			}}
		>
			<div
				onPointerMove={(event) => {
					if (event.movementX || event.movementY) setHasPointerMoved(true);
				}}
			>
				{children}
			</div>
		</Autocomplete.Root>
	);
}

type ArrowKey = "ArrowDown" | "ArrowUp";

const pressArrow = (input: HTMLInputElement, key: ArrowKey) =>
	input.dispatchEvent(
		new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true }),
	);

/** Base UI has no way to set the highlight, so walk there. Each step needs the
 *  previous one rendered. */
function jumpToEdge(input: HTMLInputElement, key: ArrowKey) {
	const list = document.getElementById(input.getAttribute("aria-controls") ?? "");
	const count = list?.querySelectorAll("[role=option]").length ?? 0;
	for (let i = 1; i < count; i++) flushSync(() => pressArrow(input, key));
}

const NAVIGATION_KEYS: Partial<Record<string, ArrowKey>> = {
	n: "ArrowDown",
	j: "ArrowDown",
	p: "ArrowUp",
	k: "ArrowUp",
};

/** Cmd+Up/Down and Home/End jump to the first and last item. `controlKeys` also moves through the list with Ctrl+N/J and Ctrl+P/K. */
export function CommandInput({
	className,
	controlKeys = false,
	...props
}: Autocomplete.Input.Props & { controlKeys?: boolean }) {
	const handleKeyDown = (
		event: Parameters<NonNullable<Autocomplete.Input.Props["onKeyDown"]>>[0],
	) => {
		// Enter may be picking an IME candidate, and Space is always text. Base UI
		// would run the highlighted item for both.
		if (event.nativeEvent.isComposing || event.key === " ") {
			event.preventBaseUIHandler();
			return;
		}
		if (event.key === "Home" || (event.metaKey && event.key === "ArrowUp")) {
			event.preventDefault();
			event.preventBaseUIHandler();
			jumpToEdge(event.currentTarget, "ArrowUp");
			return;
		}
		if (event.key === "End" || (event.metaKey && event.key === "ArrowDown")) {
			event.preventDefault();
			event.preventBaseUIHandler();
			jumpToEdge(event.currentTarget, "ArrowDown");
			return;
		}
		const key = controlKeys && event.ctrlKey ? NAVIGATION_KEYS[event.key] : undefined;
		if (!key) return;
		event.preventDefault();
		pressArrow(event.currentTarget, key);
	};
	return (
		<Autocomplete.Input
			onKeyDown={handleKeyDown}
			className={cn(
				"w-full border-b border-[var(--line-subtler)] bg-transparent px-4 py-3.5 text-[13px] tracking-[-0.02em] text-[var(--text-secondary)] outline-none placeholder:text-[var(--text-muted)] focus-visible:outline-none",
				className,
			)}
			{...props}
		/>
	);
}

export function CommandList({ className, ...props }: Autocomplete.List.Props) {
	return (
		<Autocomplete.List
			className={cn("max-h-80 overflow-auto p-1.5 [scrollbar-gutter:stable]", className)}
			{...props}
		/>
	);
}

export function CommandGroup({
	heading,
	children,
	...props
}: Autocomplete.Group.Props & { heading: string }) {
	return (
		<Autocomplete.Group {...props}>
			<Autocomplete.GroupLabel className="px-2.5 py-1.5 text-[11px] text-[var(--text-muted)]">
				{heading}
			</Autocomplete.GroupLabel>
			{children}
		</Autocomplete.Group>
	);
}

export function CommandItem({ className, ...props }: Autocomplete.Item.Props) {
	return (
		<Autocomplete.Item
			className={cn(
				"rounded-[10px] px-3 py-2.5 text-[13px] tracking-[-0.02em] text-[var(--text-secondary)] outline-none data-highlighted:bg-[var(--surface-subtle)]",
				className,
			)}
			{...props}
		/>
	);
}

export function CommandEmpty({ children }: { children: ReactNode }) {
	return (
		<output className="block px-3 py-2 text-[13px] text-[var(--text-muted)]">
			{children}
		</output>
	);
}
