import { useState } from "react";
import {
	Copy01Icon,
	Delete02Icon,
	FileAddIcon,
	PaintBoardIcon,
	PaletteIcon,
	PencilEdit01Icon,
	TagsIcon,
} from "@hugeicons/core-free-icons";
import { showEditorNotice } from "@/components/editor-area/editor-notice-store";
import { duplicateFile } from "@/components/sidebar/duplicate-file";
import { useMoveEntry } from "@/components/sidebar/use-move-entry";
import {
	Menu,
	MenuContent,
	MenuItem,
	MenuRadioGroup,
	MenuRadioItem,
	MenuSeparator,
	MenuSub,
	MenuSubTrigger,
	MenuTrigger,
} from "@/components/ui/menu";
import { getOpenFile, navigateToFile, removePathReferences } from "@/hooks/editor-api";
import { useRefreshDirectory, useRemovePinnedFile } from "@/hooks/use-file-tree";
import { useActiveFilePath } from "@/hooks/use-tabs";
import { useWorkspaceRoot } from "@/hooks/use-workspace";
import { createBoard, deleteBoard } from "@/lib/boards";
import { useBoard } from "@/lib/canvas/board-store";
import type { LibraryNote } from "@/lib/canvas/controller-types";
import { fileExists, readBoardLibrary } from "@/lib/ipc";
import { getFileStem, getParentDir } from "@/lib/paths";
import { flushSaves } from "@/lib/save";
import { cn } from "@/lib/utils";
import type { BoardLibrary } from "../../../shared/rpc";
import { BOARD_EXTENSION, isBoardPath } from "../../../shared/board-file";
import { BarButton, BarIcon } from "./bar-button";
import { CustomColor, Swatch } from "./swatch";
import { useReturnFocus } from "./use-return-focus";

const BACKGROUNDS = [
	["transparent", "Glass"],
	["#ffffff", "White"],
	["#f8f9fa", "Gray"],
	["#f5faff", "Blue"],
	["#fffce8", "Yellow"],
	["#fdf8f6", "Rose"],
	["#e9ecef", "Dark gray"],
] as const;

const toTagGroups = (notes: readonly LibraryNote[]) => {
	const groups = new Map<string, LibraryNote[]>();
	for (const note of notes)
		for (const tag of note.tags) groups.set(tag, [...(groups.get(tag) ?? []), note]);
	return [...groups].toSorted(([a], [b]) => a.localeCompare(b));
};

/** Unlike a tag, a file's name can't have these in it. */
const toFileName = (text: string) => text.replace(/[/\\:*?"<>|]/g, "-");

const tryTo = (what: string, action: () => Promise<void>) =>
	void action().catch((cause: unknown) => {
		console.error(`Could not ${what}.`, cause);
		const reason = cause instanceof Error ? cause.message : String(cause);
		showEditorNotice(`Couldn't ${what}. ${reason}`);
	});

/** Switches, makes, renames, colors, copies and deletes boards. */
export function BoardMenu() {
	const root = useWorkspaceRoot();
	const path = useActiveFilePath() ?? "";
	const controller = useBoard((board) => board.controller);
	const returnFocus = useReturnFocus();
	const [library, setLibrary] = useState<BoardLibrary>();
	const refreshDirectory = useRefreshDirectory();
	const removePinnedFile = useRemovePinnedFile();
	const { applyPathChange } = useMoveEntry();
	const name = isBoardPath(path) ? getFileStem(path) : "Canvas";
	const folder = getParentDir(path);
	const boards = library?.boards ?? [];

	const loadLibrary = () => {
		if (root)
			tryTo("list the canvases", async () => setLibrary(await readBoardLibrary()));
	};

	const handleNew = (options?: Parameters<typeof createBoard>[1]) =>
		tryTo("make a canvas", async () => {
			const created = await createBoard(folder, options);
			await refreshDirectory(folder);
			await navigateToFile(created);
		});

	const handleRename = () =>
		tryTo("rename this canvas", async () => {
			const next = window.prompt("Rename canvas", name)?.trim();
			if (!next || next === name) return;
			const newPath = `${folder}/${next}${BOARD_EXTENSION}`;
			if (await fileExists(newPath)) {
				showEditorNotice(`There already is a file named "${next}".`);
				return;
			}
			await applyPathChange({ path, is_dir: false }, newPath);
		});

	const handleDuplicate = () =>
		tryTo("duplicate this canvas", async () => {
			const copy = await duplicateFile(path);
			await refreshDirectory(folder);
			await navigateToFile(copy);
		});

	const handleDelete = () =>
		tryTo("delete this canvas", async () => {
			// What was just drawn must be in the file that undo brings back.
			await flushSaves();
			if (getOpenFile(path)?.isDirty) {
				showEditorNotice("This canvas couldn't be saved, so it wasn't deleted.");
				return;
			}
			const restore = await deleteBoard(path);
			removePathReferences(path);
			removePinnedFile(path);
			await refreshDirectory(folder);
			showEditorNotice(`"${name}" was moved to the Trash.`, {
				label: "Undo",
				run: () =>
					tryTo("bring the canvas back", async () => {
						await restore();
						await refreshDirectory(folder);
						await navigateToFile(path);
					}),
			});
		});

	return (
		<Menu>
			<MenuTrigger
				disabled={!controller}
				// Before it opens, so the list doesn't move what is about to be clicked.
				onPointerEnter={loadLibrary}
				onFocus={loadLibrary}
				render={<BarButton label="Canvas menu" className="max-w-40" />}
			>
				<BarIcon icon={PaintBoardIcon} />
				<span className="hidden truncate @xl:inline">{name}</span>
			</MenuTrigger>
			<MenuContent side="top" sideOffset={10} finalFocus={returnFocus} className="w-60">
				{root ? (
					<>
						{boards.length > 0 && (
							<>
								<MenuRadioGroup
									value={path}
									onValueChange={(next: string) => void navigateToFile(next)}
									className="max-h-[40svh] overflow-y-auto"
								>
									{boards.map((board) => (
										<MenuRadioItem key={board} value={board} title={board}>
											<span className="truncate">{getFileStem(board)}</span>
										</MenuRadioItem>
									))}
								</MenuRadioGroup>
								<MenuSeparator />
							</>
						)}
						<MenuItem onClick={() => handleNew()}>
							<BarIcon icon={FileAddIcon} />
							New canvas
						</MenuItem>
						<TagMenu
							notes={library?.notes ?? []}
							onPick={(tag, notes) => handleNew({ name: toFileName(tag), notes })}
						/>
						<MenuSeparator />
						<MenuItem onClick={handleRename}>
							<BarIcon icon={PencilEdit01Icon} />
							Rename...
						</MenuItem>
						<BackgroundMenu />
						<MenuItem onClick={handleDuplicate}>
							<BarIcon icon={Copy01Icon} />
							Duplicate
						</MenuItem>
						<MenuItem onClick={handleDelete}>
							<BarIcon icon={Delete02Icon} />
							Move to Trash
						</MenuItem>
					</>
				) : (
					<BackgroundPicker />
				)}
			</MenuContent>
		</Menu>
	);
}

interface TagMenuProps {
	notes: readonly LibraryNote[];
	onPick: (tag: string, notes: LibraryNote[]) => void;
}

const TagMenu = ({ notes, onPick }: TagMenuProps) => {
	const groups = toTagGroups(notes);
	if (groups.length === 0) return null;
	return (
		<MenuSub>
			<MenuSubTrigger>
				<BarIcon icon={TagsIcon} />
				New canvas from tag
			</MenuSubTrigger>
			<MenuContent side="right" className="max-h-[50svh]">
				{groups.map(([tag, tagged]) => (
					<MenuItem key={tag} onClick={() => onPick(tag, tagged)}>
						<span className="max-w-48 truncate">{tag}</span>
						<span className="ml-auto pl-4 text-[11px] text-[var(--text-muted)]">
							{tagged.length}
						</span>
					</MenuItem>
				))}
			</MenuContent>
		</MenuSub>
	);
};

const BackgroundMenu = () => (
	<MenuSub>
		<MenuSubTrigger>
			<BarIcon icon={PaletteIcon} />
			Background
		</MenuSubTrigger>
		<MenuContent side="right">
			<BackgroundPicker />
		</MenuContent>
	</MenuSub>
);

const BackgroundPicker = () => {
	const controller = useBoard((board) => board.controller);
	const background = useBoard((board) => board.background);
	return (
		<>
			<div className="grid grid-cols-4 gap-1">
				{BACKGROUNDS.map(([color, label]) => (
					<MenuItem
						key={color}
						aria-label={`${label} background`}
						title={label}
						closeOnClick={false}
						onClick={() => controller?.setBackground(color)}
						className="size-9 justify-center p-0"
					>
						<Swatch
							color={color}
							className={cn(
								"size-6",
								color === "transparent" &&
									"bg-none bg-[color-mix(in_srgb,var(--fg-base)_12%,transparent)]",
								background === color &&
									"outline-2 outline-offset-1 outline-[var(--accent)]",
							)}
						/>
					</MenuItem>
				))}
			</div>
			<CustomColor
				key={background}
				value={background}
				onChange={(color) => controller?.setBackground(color)}
			/>
		</>
	);
};
