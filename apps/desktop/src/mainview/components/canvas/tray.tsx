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
import { pickImages, setCanvasDrag, type LibraryItem } from "@/lib/canvas/media";
import { readBoardLibrary } from "@/lib/ipc";
import { convertFileSrc } from "@/lib/native";
import { getRelativePath } from "@/lib/paths";
import type { BoardLibrary } from "../../../shared/rpc";
import { BarButton, BarIcon } from "./bar-ui";

type Kind = LibraryItem["kind"];
type Entry = LibraryItem & { detail: string; words: string };
const MAX_SHOWN = 200;

const toNoteEntries = (notes: BoardLibrary["notes"], root: string): Entry[] =>
	notes.map(({ path, title, tags }) => {
		const place = getRelativePath(path, root);
		const hashed = tags.map((t) => `#${t}`);
		return {
			kind: "note",
			path,
			title,
			detail: hashed.join(" ") || place,
			words: `${title} ${place} ${hashed.join(" ")}`.toLowerCase(),
		};
	});

const toImageEntries = (images: BoardLibrary["images"], root: string): Entry[] =>
	images.map(({ path, name }) => {
		const detail = getRelativePath(path, root);
		return { kind: "image", path, title: name, detail, words: detail.toLowerCase() };
	});

/** Workspace notes and images tray to drag or click onto the canvas. */
export function Tray() {
	const root = useWorkspaceRoot();
	const isOpen = useCanvasPrefs((p) => p.trayOpen);
	return isOpen && root ? <TrayPanel key={root} root={root} /> : null;
}

const TrayPanel = ({ root }: { root: string }) => {
	const controller = useBoard((b) => b.controller);
	const [notes, setNotes] = useState<Entry[]>();
	const [images, setImages] = useState<Entry[]>();
	const [kind, setKind] = useState<Kind>("note");
	const [query, setQuery] = useState("");

	// Only walk the workspace for images once the user actually switches to the Images tab.
	useEffect(() => {
		if (kind === "note" && notes !== undefined) return;
		if (kind === "image" && images !== undefined) return;
		let current = true;
		readBoardLibrary(kind === "image")
			.then((lib) => {
				if (!current) return;
				if (notes === undefined) setNotes(toNoteEntries(lib.notes, root));
				if (kind === "image") setImages(toImageEntries(lib.images, root));
			})
			.catch((cause: unknown) => {
				console.error("Could not read the workspace for the tray.", cause);
				if (!current) return;
				if (kind === "note") setNotes([]);
				else setImages([]);
			});
		return () => {
			current = false;
		};
	}, [root, kind, notes, images]);

	const list = kind === "note" ? notes : images;
	const words = query.trim().toLowerCase().split(/\s+/);
	const found = (list ?? []).filter((e) => words.every((w) => e.words.includes(w)));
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
				{(
					[
						["note", "Notes"],
						["image", "Images"],
					] as const
				).map(([value, label]) => (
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
						{!list
							? "Looking through your folder..."
							: isFiltered
								? `No ${noun} match.`
								: `This folder has no ${noun} yet.`}
					</p>
				) : (
					<ul className={kind === "note" ? "grid" : "grid grid-cols-2 gap-1"}>
						{shown.map((entry) => (
							<li key={entry.path} className="min-w-0">
								<button
									type="button"
									draggable
									onDragStart={(e: DragEvent) =>
										setCanvasDrag(e.dataTransfer, {
											kind: entry.kind,
											path: entry.path,
											title: entry.title,
										})
									}
									onClick={() => void controller?.addLibraryItems([entry])}
									title={`${entry.title}\nDrag onto the canvas, or click to add`}
									className="flex w-full cursor-grab items-center gap-2 rounded-lg p-1.5 text-left text-[12px] text-[var(--text-secondary)] hover:bg-[var(--surface-subtle)] active:cursor-grabbing"
								>
									{entry.kind === "note" ? (
										<>
											<BarIcon icon={Note01Icon} />
											<span className="min-w-0">
												<span className="block truncate">{entry.title}</span>
												<span className="block truncate text-[11px] text-[var(--text-muted)]">
													{entry.detail}
												</span>
											</span>
										</>
									) : (
										<span className="min-w-0 flex-1">
											<img
												src={convertFileSrc(entry.path)}
												alt=""
												loading="lazy"
												decoding="async"
												draggable={false}
												className="aspect-[16/10] w-full rounded-md bg-[var(--surface-subtle)] object-cover"
											/>
											<span className="mt-1 block truncate text-[11px]">
												{entry.title}
											</span>
										</span>
									)}
								</button>
							</li>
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
