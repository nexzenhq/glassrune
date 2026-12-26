import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";

interface SelectControlProps {
	label: string;
	value: string;
	options: string[];
	onChange: (value: string) => void;
	disabled?: boolean;
	className?: string;
}

/** Plain list of strings, used by enum and installed-font settings. */
export function SelectControl({
	label,
	value,
	options,
	onChange,
	disabled,
	className,
}: SelectControlProps) {
	return (
		<Select
			value={value}
			disabled={disabled}
			onValueChange={(next) => {
				if (next !== null) onChange(next);
			}}
		>
			<SelectTrigger aria-label={label} className={className}>
				<SelectValue />
			</SelectTrigger>
			<SelectContent>
				{options.map((option) => (
					<SelectItem key={option} value={option}>
						{option}
					</SelectItem>
				))}
			</SelectContent>
		</Select>
	);
}
