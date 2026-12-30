import { useState } from "react";
import {
	Copy01Icon,
	Delete02Icon,
	FileAddIcon,
	PaintBoardIcon,
	PaletteIcon,
	PencilEdit01Icon,
	TagsIcon,
	UserMultipleIcon,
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
import { useBoard, type LibraryNote } from "@/lib/canvas/board-store";
import { fileExists, readBoardLibrary } from "@/lib/ipc";
import { getFileStem, getParentDir } from "@/lib/paths";
import { flushSaves } from "@/lib/save";
import { useJoinDialog } from "@/lib/share-links";
import { cn } from "@/lib/utils";
import type { BoardLibrary } from "../../../shared/rpc";
import { BOARD_EXTENSION, isBoardPath } from "../../../shared/board-file";
import { BarButton, BarIcon, CustomColor, Swatch, useReturnFocus } from "./bar-ui";

const BACKGROUNDS = [
	["transparent", "Glass"],
	["#ffffff", "White"],
	["#f8f9fa", "Gray"],
	["#f5faff", "Blue"],
	["#fffce8", "Yellow"],
	["#fdf8f6", "Rose"],
	["#e9ecef", "Dark gray"],
] as const;

const tryTo = (what: string, action: () => Promise<void>) =>
	void action().catch((cause: unknown) => {
		console.error(`Could not ${what}.`, cause);
		showEditorNotice(
			`Couldn't ${what}. ${cause instanceof Error ? cause.message : String(cause)}`,
		);
	});

/** Switches, creates, renames, colors, duplicates and trashes boards. */
export function BoardMenu() {
	const root = useWorkspaceRoot();
	const path = useActiveFilePath() ?? "";
	const controller = useBoard((b) => b.controller);
	const isRequested = useBoard((b) => b.popup === "canvasBackground");
	const [isOpen, setIsOpen] = useState(false);
	const returnFocus = useReturnFocus();
	const [library, setLibrary] = useState<BoardLibrary>();
	const refreshDirectory = useRefreshDirectory();
	const removePinnedFile = useRemovePinnedFile();
	const { applyPathChange } = useMoveEntry();
	const name = isBoardPath(path) ? getFileStem(path) : "Canvas";
	const folder = getParentDir(path);
	const boards = library?.boards ?? [];
	const tagGroups = (() => {
		const map = new Map<string, LibraryNote[]>();
		for (const note of library?.notes ?? []) {
			for (const tag of note.tags) {
				const list = map.get(tag);
				if (list) list.push(note);
				else map.set(tag, [note]);
			}
		}
		return [...map].toSorted(([a], [b]) => a.localeCompare(b));
	})();

	const handleNew = (options?: Parameters<typeof createBoard>[1]) =>
		tryTo("make a canvas", async () => {
			const created = await createBoard(folder, options);
			await refreshDirectory(folder);
			await navigateToFile(created);
		});

	const handleDelete = () =>
		tryTo("delete this canvas", async () => {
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
		<Menu
			open={isOpen || isRequested}
			onOpenChange={(open) => {
				setIsOpen(open);
				if (!open) controller?.closePopup();
				if (!open) setLibrary(undefined);
				else if (root)
					tryTo("list the canvases", async () =>
						setLibrary(await readBoardLibrary(false)),
					);
			}}
		>
			<MenuTrigger
				disabled={!controller}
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
						{tagGroups.length > 0 && (
							<MenuSub>
								<MenuSubTrigger>
									<BarIcon icon={TagsIcon} />
									New canvas from tag
								</MenuSubTrigger>
								<MenuContent side="right" className="max-h-[50svh]">
									{tagGroups.map(([tag, tagged]) => (
										<MenuItem
											key={tag}
											onClick={() =>
												handleNew({
													name: tag.replace(/[/\\:*?"<>|]/g, "-"),
													notes: tagged,
												})
											}
										>
											<span className="max-w-48 truncate">{tag}</span>
											<span className="ml-auto pl-4 text-[11px] text-[var(--text-muted)]">
												{tagged.length}
											</span>
										</MenuItem>
									))}
								</MenuContent>
							</MenuSub>
						)}
						<MenuItem onClick={() => useJoinDialog.setState({ link: "" })}>
							<BarIcon icon={UserMultipleIcon} />
							Join a shared canvas...
						</MenuItem>
						<MenuSeparator />
						<MenuItem
							onClick={() =>
								tryTo("rename this canvas", async () => {
									const next = window.prompt("Rename canvas", name)?.trim();
									if (!next || next === name) return;
									const newPath = `${folder}/${next}${BOARD_EXTENSION}`;
									if (await fileExists(newPath))
										return showEditorNotice(`There already is a file named "${next}".`);
									await applyPathChange({ path, is_dir: false }, newPath);
								})
							}
						>
							<BarIcon icon={PencilEdit01Icon} />
							Rename...
						</MenuItem>
						<MenuSub>
							<MenuSubTrigger>
								<BarIcon icon={PaletteIcon} />
								Background
							</MenuSubTrigger>
							<MenuContent side="right">
								<BackgroundPicker />
							</MenuContent>
						</MenuSub>
						<MenuItem
							onClick={() =>
								tryTo("duplicate this canvas", async () => {
									const copy = await duplicateFile(path);
									await refreshDirectory(folder);
									await navigateToFile(copy);
								})
							}
						>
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

const BackgroundPicker = () => {
	const controller = useBoard((b) => b.controller);
	const background = useBoard((b) => b.background);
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
				onChange={(c) => controller?.setBackground(c)}
			/>
		</>
	);
};
