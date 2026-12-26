import { useState } from "react";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { NumberField } from "@/components/ui/number-field";
import { Slider } from "@/components/ui/slider";
import { Switch } from "@/components/ui/switch";
import type { SettingDef } from "@/lib/settings-schema";
import { cn } from "@/lib/utils";
import { FontControl } from "./font-control";
import { SelectControl } from "./select-control";

interface ControlProps<T> {
	label: string;
	value: T;
	onChange: (value: T) => void;
}

interface SettingControlProps {
	def: SettingDef;
	value: unknown;
	onChange: (value: unknown) => void | Promise<void>;
	onReset: () => void;
	isModified: boolean;
}

function NumberControl({ label, value, onChange }: ControlProps<number>) {
	// Every number applies as it is typed, so closing Settings mid-edit loses
	// nothing. An emptied field stays empty until the edit ends.
	const [isEmpty, setIsEmpty] = useState(false);
	return (
		<NumberField
			aria-label={label}
			value={isEmpty ? null : value}
			onValueChange={(next) => {
				setIsEmpty(next === null);
				if (next !== null && next !== value) onChange(next);
			}}
			onValueCommitted={() => setIsEmpty(false)}
		/>
	);
}

function StringControl({
	label,
	value,
	placeholder,
	onChange,
}: ControlProps<string> & { placeholder?: string }) {
	// A non-null draft belongs to the active edit. External persistence updates
	// remain visible when idle, but cannot replace newer typing after a commit.
	const [draft, setDraft] = useState<string | null>(null);
	const displayedValue = draft ?? value;

	const commit = () => {
		if (displayedValue !== value) onChange(displayedValue);
		setDraft(null);
	};

	return (
		<Input
			value={displayedValue}
			placeholder={placeholder}
			aria-label={label}
			onChange={(e) => setDraft(e.target.value)}
			onBlur={commit}
			onKeyDown={(e) => {
				if (e.key === "Enter") e.currentTarget.blur();
			}}
		/>
	);
}

const HEX_RE = /^#([0-9a-f]{6}|[0-9a-f]{3})$/i;

function ColorControl({ label, value, onChange }: ControlProps<string>) {
	// Local text state so the user can type intermediate invalid hex while editing.
	// Callers key this component on `value` so an external value change remounts it
	// and resets `text` to the new value.
	// Intentional editable local copy: caller keys this on `value` so external changes remount and reset; local state allows typing intermediate invalid hex before commit.
	// eslint-disable-next-line react-doctor/no-derived-useState
	const [text, setText] = useState(value);

	function commit(next: string) {
		if (HEX_RE.test(next)) {
			onChange(next.toUpperCase());
		} else {
			setText(value);
		}
	}

	const swatch = HEX_RE.test(value) ? value : "#000000";

	return (
		<div className="relative inline-flex h-9 w-44 items-center gap-2 rounded-lg bg-[var(--surface-input)] pr-3 pl-1">
			<span
				className="relative inline-flex h-7 w-7 shrink-0 overflow-hidden rounded-md ring-1 ring-[var(--border-color)]"
				style={{ backgroundColor: swatch }}
			>
				<input
					type="color"
					value={swatch}
					onChange={(e) => onChange(e.target.value.toUpperCase())}
					aria-label={`${label} picker`}
					className="absolute inset-0 cursor-pointer opacity-0"
				/>
			</span>
			<input
				type="text"
				value={text}
				aria-label={label}
				onChange={(e) => setText(e.target.value)}
				onBlur={(e) => commit(e.target.value)}
				onKeyDown={(e) => {
					if (e.key === "Enter") commit((e.target as HTMLInputElement).value);
				}}
				spellCheck={false}
				className="flex-1 bg-transparent font-mono text-[13px] tracking-wide text-[var(--text-secondary)] uppercase outline-none"
			/>
		</div>
	);
}

function RangeControl({
	label,
	value,
	min,
	max,
	step,
	onChange,
}: ControlProps<number> & { min: number; max: number; step: number }) {
	return (
		<div className="flex h-9 items-center gap-3">
			<Slider
				min={min}
				max={max}
				step={step}
				value={value}
				aria-label={label}
				onValueChange={onChange}
			/>
			<span className="w-10 shrink-0 text-right text-[13px] text-[var(--text-muted)] tabular-nums">
				{Math.round(value)}
			</span>
		</div>
	);
}

function ListControl({ label, value, onChange }: ControlProps<string[]>) {
	function handleRemove(index: number) {
		onChange(value.filter((_, i) => i !== index));
	}

	function handleAdd() {
		onChange([...value, ""]);
	}

	function handleChange(index: number, newVal: string) {
		const updated = [...value];
		updated[index] = newVal;
		onChange(updated);
	}

	return (
		<div className="flex flex-col items-end gap-1.5">
			{value.map((item, i) => (
				// eslint-disable-next-line react-doctor/no-array-index-as-key -- positional string[] (may be empty/duplicated) bound to controlled inputs by position; a value-derived key would collide on dupes and remount inputs on each keystroke.
				<div key={i} className="flex items-center gap-1">
					<Input
						value={item}
						aria-label={`${label} ${i + 1}`}
						onChange={(e) => handleChange(i, e.target.value)}
					/>
					<Button
						variant="text"
						size="icon-xs"
						onClick={() => handleRemove(i)}
						aria-label={`Remove ${item || `item ${i + 1}`}`}
					>
						×
					</Button>
				</div>
			))}
			<Button
				variant="text"
				onClick={handleAdd}
				className="mr-6 h-9 w-64 border border-dashed border-[var(--line-subtle)] py-0 hover:border-[var(--text-muted)]"
			>
				+ Add
			</Button>
		</div>
	);
}

/** Dispatch a control widget for a SettingDef. The single switch keeps the
 *  schema → control mapping centralized; any view rendering settings should
 *  use this rather than re-implementing the type dispatch. */
function Control({
	def,
	value,
	onChange,
}: {
	def: SettingDef;
	value: unknown;
	onChange: (value: unknown) => void | Promise<void>;
}) {
	const { label } = def;
	switch (def.type) {
		case "boolean":
			return (
				<Switch
					aria-label={label}
					checked={value as boolean}
					onCheckedChange={(checked) => void onChange(checked)}
				/>
			);
		case "number":
			return <NumberControl label={label} value={value as number} onChange={onChange} />;
		case "string":
			return (
				<StringControl
					label={label}
					value={value as string}
					placeholder={def.placeholder}
					onChange={onChange}
				/>
			);
		case "font":
			return <FontControl def={def} value={value as string} onChange={onChange} />;
		case "enum":
			return (
				<SelectControl
					label={label}
					value={value as string}
					options={def.options ?? []}
					onChange={onChange}
				/>
			);
		case "list":
			return (
				<ListControl
					label={label}
					value={(value as string[]) ?? []}
					onChange={onChange}
				/>
			);
		case "color":
			return (
				<ColorControl
					key={value as string}
					label={label}
					value={value as string}
					onChange={onChange}
				/>
			);
		case "range":
			return (
				<RangeControl
					label={label}
					value={value as number}
					min={def.min ?? 0}
					max={def.max ?? 100}
					step={def.step ?? 1}
					onChange={onChange}
				/>
			);
	}
}

export function SettingControl({
	def,
	value,
	onChange,
	onReset,
	isModified,
}: SettingControlProps) {
	return (
		<div className="flex items-start justify-between gap-4 px-4 py-3.5">
			<div className="min-w-0 flex-1">
				<div className="text-[13px] font-medium text-[var(--text-primary)]">
					{def.label}
				</div>
				{def.description && (
					<div className="mt-0.5 text-[13px] text-[var(--text-muted)]">
						{def.description}
					</div>
				)}
			</div>
			<div className="flex shrink-0 items-center gap-2">
				<Button
					variant="ghost"
					onClick={onReset}
					className={cn(
						"rounded-full px-2 py-0.5 text-[11px]",
						!isModified && "invisible",
					)}
					title="Reset to default"
					aria-label={`Reset ${def.label} to default`}
				>
					Reset
				</Button>
				<Control def={def} value={value} onChange={onChange} />
			</div>
		</div>
	);
}
