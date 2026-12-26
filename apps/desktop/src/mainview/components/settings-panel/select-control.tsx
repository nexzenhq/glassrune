interface SelectControlProps {
	value: string;
	options: string[];
	onChange: (value: string) => void;
	ariaLabel?: string;
	disabled?: boolean;
	className?: string;
}

/** Shared ordinary select used by enum and installed-font settings. */
export function SelectControl({
	value,
	options,
	onChange,
	ariaLabel,
	disabled = false,
	className = "",
}: SelectControlProps) {
	return (
		<select
			value={value}
			disabled={disabled}
			aria-label={ariaLabel}
			onChange={(event) => onChange(event.target.value)}
			className={`h-9 min-w-[140px] appearance-none rounded-lg border border-transparent bg-[var(--surface-input)] bg-[image:var(--select-chevron)] bg-[length:12px_12px] bg-[position:right_10px_center] bg-no-repeat pr-8 pl-3 font-[inherit] text-[13px] text-[var(--text-secondary)] outline-none focus:border-[var(--focus-border)] focus-visible:outline-none disabled:opacity-60 ${className}`}
		>
			{options.map((option) => (
				<option key={option} value={option}>
					{option}
				</option>
			))}
		</select>
	);
}
