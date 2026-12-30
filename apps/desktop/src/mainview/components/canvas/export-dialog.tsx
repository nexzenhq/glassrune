import { useEffect, useState } from "react";
import { Copy01Icon, Download04Icon } from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { Dialog, DialogContent } from "@/components/ui/dialog";
import { Switch } from "@/components/ui/switch";
import { useIsDark } from "@/hooks/use-theme";
import { useBoard, useBoardStore } from "@/lib/canvas/board-store";
import { renderExport, type ExportOptions } from "@/lib/canvas/media";
import { BarButton, BarIcon, useReturnFocus } from "./bar-ui";

const PREVIEW_SIDE = 900;

/** Saves or copies the canvas as a picture. */
export function ExportDialog() {
	const store = useBoardStore();
	const open = useBoard((b) => b.exportOpen);
	const returnFocus = useReturnFocus();
	return (
		<Dialog open={open} onOpenChange={(exportOpen) => store.setState({ exportOpen })}>
			<DialogContent title="Export canvas" className="max-w-lg" finalFocus={returnFocus}>
				<ExportForm />
			</DialogContent>
		</Dialog>
	);
}

const ExportForm = () => {
	const store = useBoardStore();
	const controller = useBoard((b) => b.controller);
	const hasSelection = useBoard((b) => b.selection.ids.length > 0);
	const isDark = useIsDark();
	const [selectedOnly, setSelectedOnly] = useState(hasSelection);
	const [options, setOptions] = useState<ExportOptions>({
		type: "png",
		scale: 2,
		withBackground: true,
		dark: isDark,
		embedScene: false,
	});
	const [preview, setPreview] = useState<string | null>();
	const [isBusy, setIsBusy] = useState(false);
	const { withBackground, dark } = options;

	useEffect(() => {
		if (!controller) return;
		let url: string | undefined;
		let isStale = false;
		const scene = controller.getExportScene(selectedOnly);
		void (
			scene.elements.length === 0
				? Promise.resolve(null)
				: renderExport({
						...scene,
						type: "png",
						scale: 2,
						withBackground,
						dark,
						embedScene: false,
						maxSide: PREVIEW_SIDE,
					})
		)
			.catch((cause: unknown) => {
				console.error("Could not preview the export.", cause);
				return null;
			})
			.then((blob) => {
				if (isStale) return;
				url = blob ? URL.createObjectURL(blob) : undefined;
				setPreview(url ?? null);
			});
		return () => {
			isStale = true;
			if (url) URL.revokeObjectURL(url);
		};
	}, [controller, selectedOnly, withBackground, dark]);

	const change = (next: Partial<ExportOptions>) => setOptions({ ...options, ...next });
	const deliver = async (target: "file" | "clipboard") => {
		setIsBusy(true);
		const isDone = await controller?.deliverExport(target, options, selectedOnly);
		setIsBusy(false);
		if (isDone) store.setState({ exportOpen: false });
	};
	const switches = [
		hasSelection && ["Only selected", selectedOnly, setSelectedOnly],
		["Background", withBackground, (value: boolean) => change({ withBackground: value })],
		["Dark mode", dark, (value: boolean) => change({ dark: value })],
		[
			"Editable (keeps the canvas inside the file)",
			options.embedScene,
			(value: boolean) => change({ embedScene: value }),
		],
	] satisfies (false | [string, boolean, (value: boolean) => void])[];

	return (
		<>
			<div className="flex h-56 items-center justify-center overflow-hidden rounded-xl border border-[var(--line-subtler)] bg-[repeating-conic-gradient(var(--surface-subtle)_0_25%,transparent_0_50%)] bg-[length:16px_16px] p-3">
				{preview ? (
					<img
						src={preview}
						alt="Preview of the export"
						className="max-h-full max-w-full object-contain"
					/>
				) : (
					preview === null && (
						<p className="text-[13px] text-[var(--text-muted)]">Nothing to show</p>
					)
				)}
			</div>
			<div className="flex flex-col gap-3 text-[13px] text-[var(--text-secondary)]">
				<Choice
					label="Format"
					options={[
						["png", "PNG"],
						["svg", "SVG"],
					]}
					value={options.type}
					onChange={(type) => change({ type })}
				/>
				{options.type === "png" && (
					<Choice
						label="Size"
						options={[
							[1, "1x"],
							[2, "2x"],
							[3, "3x"],
						]}
						value={options.scale}
						onChange={(scale) => change({ scale })}
					/>
				)}
				{switches.map(
					(item) =>
						item && (
							<label key={item[0]} className="flex items-center justify-between gap-4">
								{item[0]}
								<Switch checked={item[1]} onCheckedChange={item[2]} />
							</label>
						),
				)}
			</div>
			<div className="flex justify-end gap-2">
				<Button
					variant="outline"
					disabled={isBusy || !preview}
					onClick={() => void deliver("clipboard")}
				>
					<BarIcon icon={Copy01Icon} />
					Copy
				</Button>
				<Button
					variant="accent"
					disabled={isBusy || !preview}
					onClick={() => void deliver("file")}
				>
					<BarIcon icon={Download04Icon} />
					Save to Downloads
				</Button>
			</div>
		</>
	);
};

const Choice = <T extends string | number>({
	label,
	options,
	value,
	onChange,
}: {
	label: string;
	options: readonly (readonly [T, string])[];
	value: T;
	onChange: (value: T) => void;
}) => (
	<fieldset aria-label={label} className="flex items-center justify-between gap-4">
		{label}
		<div className="flex gap-1">
			{options.map(([option, name]) => (
				<BarButton
					key={option}
					label={name}
					active={option === value}
					onClick={() => onChange(option)}
					className="h-7"
				>
					{name}
				</BarButton>
			))}
		</div>
	</fieldset>
);
