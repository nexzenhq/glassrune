import { useEffect, useState, type DragEvent } from "react";
import {
	Add01Icon,
	Cancel01Icon,
	ImageAdd01Icon,
	Note01Icon,
} from "@hugeicons/core-free-icons";
import { Button } from "@/components/ui/button";
import { Input } from "@/components/ui/input";
import { useWorkspaceRoot } from "@/hooks/use-workspace";
import { useBoard, useCanvasPrefs } from "@/lib/canvas/board-store";
import { setCanvasDrag, type LibraryItem } from "@/lib/canvas/drag";
import { pickImages } from "@/lib/canvas/pick-images";
import { readBoardLibrary } from "@/lib/ipc";
import { convertFileSrc } from "@/lib/native";
import { getRelativePath } from "@/lib/paths";
import type { BoardLibrary } from "../../../shared/rpc";
import { BarButton, BarIcon } from "./bar-button";

type Kind = LibraryItem["kind"];
type Entry = LibraryItem & { detail: string; words: string };

const TABS = [
	["note", "Notes"],
	["image", "Images"],
] as const;

const toEntries = ({ notes, images }: BoardLibrary, root: string): Entry[] => {
	const toWords = (...parts: string[]) => parts.join(" ").toLowerCase();
	return [
		...notes.map(({ path, title, tags }) => {
			const place = getRelativePath(path, root);
			const detail = tags.map((tag) => `#${tag}`).join(" ") || place;
			return {
				kind: "note" as const,
				path,
				title,
				detail,
				words: toWords(title, place, ...tags.map((tag) => `#${tag}`)),
			};
		}),
		...images.map(({ path, name }) => ({
			kind: "image" as const,
			path,
			title: name,
			detail: getRelativePath(path, root),
			words: toWords(getRelativePath(path, root)),
		})),
	];
};

/** Shown at first, as a folder can hold thousands of files. Search finds the rest. */
const MAX_SHOWN = 200;

/** The workspace's notes and images, to drag or click onto the canvas. */
export function Tray() {
	const root = useWorkspaceRoot();
	const isOpen = useCanvasPrefs((prefs) => prefs.trayOpen);
	return isOpen && root ? <TrayPanel root={root} /> : null;
}

const TrayPanel = ({ root }: { root: string }) => {
	const controller = useBoard((board) => board.controller);
	const [entries, setEntries] = useState<Entry[]>();
	const [kind, setKind] = useState<Kind>("note");
	const [query, setQuery] = useState("");

	useEffect(() => {
		let isCurrent = true;
		readBoardLibrary()
			.then((library) => isCurrent && setEntries(toEntries(library, root)))
			.catch((cause: unknown) => {
				console.error("Could not read the workspace for the tray.", cause);
				if (isCurrent) setEntries([]);
			});
		return () => {
			isCurrent = false;
		};
	}, [root]);

	const words = query.trim().toLowerCase().split(/\s+/);
	const found = (entries ?? []).filter(
		(entry) => entry.kind === kind && words.every((word) => entry.words.includes(word)),
	);
	const shown = found.slice(0, MAX_SHOWN);
	const isFiltered = query.trim() !== "";
	const noun = kind === "note" ? "notes" : "images";

	return (
		<aside
			aria-label="Add to canvas"
			data-over-sites
			className="surface-card absolute top-[var(--chrome-height)] right-4 bottom-32 z-20 flex w-72 max-w-[calc(100%-2rem)] flex-col gap-2 rounded-xl p-2.5"
		>
			<div className="flex items-center gap-1">
				<h2 className="grow px-1 text-[13px] font-medium text-[var(--text-primary)]">
					Add to canvas
				</h2>
				<BarButton
					label="Choose images from your computer (9)"
					icon={ImageAdd01Icon}
					onClick={() => void pickImages().then((files) => controller?.addImages(files))}
				/>
				<BarButton
					label="Close the tray"
					icon={Cancel01Icon}
					onClick={() => {
						useCanvasPrefs.setState({ trayOpen: false });
						controller?.focus();
					}}
				/>
			</div>
			<div
				role="tablist"
				aria-label="What to add"
				className="flex gap-1 rounded-lg bg-[var(--surface-subtle)] p-0.5"
			>
				{TABS.map(([value, label]) => (
					<Button
						key={value}
						role="tab"
						aria-selected={kind === value}
						variant="ghost"
						size="sm"
						onClick={() => setKind(value)}
						className="h-7 flex-1 aria-selected:bg-[var(--surface-subtle-strong)] aria-selected:text-[var(--text-primary)]"
					>
						{label}
					</Button>
				))}
			</div>
			<Input
				value={query}
				onValueChange={setQuery}
				placeholder={kind === "note" ? "Search notes or #tags" : "Search images"}
				aria-label={`Search ${noun}`}
				className="w-full shrink-0"
			/>
			<div className="min-h-0 flex-1 overflow-y-auto">
				{shown.length === 0 ? (
					<p className="py-8 text-center text-[12px] text-[var(--text-muted)]">
						{!entries
							? "Looking through your folder..."
							: isFiltered
								? `No ${noun} match.`
								: `This folder has no ${noun} yet.`}
					</p>
				) : (
					<ul className={kind === "note" ? "grid" : "grid grid-cols-2 gap-1"}>
						{shown.map((entry) => (
							<TrayItem
								key={entry.path}
								entry={entry}
								onAdd={() => void controller?.addLibraryItems([entry])}
							/>
						))}
					</ul>
				)}
			</div>
			{found.length > shown.length ? (
				<p className="text-center text-[12px] text-[var(--text-muted)]">
					{found.length} {noun}. Search to see the rest.
				</p>
			) : (
				<Button
					variant="outline"
					size="sm"
					disabled={shown.length === 0}
					onClick={() => void controller?.addLibraryItems(shown)}
				>
					<BarIcon icon={Add01Icon} />
					Add {isFiltered ? "these" : "all"} {shown.length || ""}
				</Button>
			)}
		</aside>
	);
};

const TrayItem = ({ entry, onAdd }: { entry: Entry; onAdd: () => void }) => {
	const { kind, path, title, detail } = entry;
	const handleDragStart = (event: DragEvent) =>
		setCanvasDrag(event.dataTransfer, { kind, path, title });

	return (
		<li className="min-w-0">
			<button
				type="button"
				draggable
				onDragStart={handleDragStart}
				onClick={onAdd}
				title={`${title}\nDrag onto the canvas, or click to add`}
				className="flex w-full cursor-grab items-center gap-2 rounded-lg p-1.5 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] active:cursor-grabbing"
			>
				{kind === "note" ? (
					<>
						<BarIcon icon={Note01Icon} />
						<span className="min-w-0">
							<span className="block truncate">{title}</span>
							<span className="block truncate text-[11px] text-[var(--text-muted)]">
								{detail}
							</span>
						</span>
					</>
				) : (
					<span className="min-w-0 flex-1">
						{/* Not draggable: a dragged <img> looks like a file. */}
						<img
							src={convertFileSrc(path)}
							alt=""
							loading="lazy"
							decoding="async"
							draggable={false}
							className="aspect-[16/10] w-full rounded-md bg-[var(--surface-subtle)] object-cover"
						/>
						<span className="mt-1 block truncate text-[11px]">{title}</span>
					</span>
				)}
			</button>
		</li>
	);
};
