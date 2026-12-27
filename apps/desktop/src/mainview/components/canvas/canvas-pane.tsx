// First, as Excalidraw reads it while loading.
import "@/lib/canvas/asset-path";
import "@/lib/canvas/cut-outs";
import "@excalidraw/excalidraw/index.css";
import "./canvas.css";
import "./context-menu.css";
import { useState } from "react";
import { useWorkspaceRoot } from "@/hooks/use-workspace";
import {
	backgroundOf,
	parseBoard,
	type BoardDocument,
} from "@/lib/canvas/board-document";
import { BoardContext, createBoardStore, useBoard } from "@/lib/canvas/board-store";
import { getBoardFile } from "@/lib/canvas/board-sync";
import { useEditorStore } from "@/stores/editor-store";
import { BottomBar } from "./bottom-bar";
import { CanvasEditor } from "./canvas-editor";
import { ContextBar } from "./context-bar";
import { Tray } from "./tray";

interface CanvasPaneProps {
	path: string;
	isActive: boolean;
}

/** A canvas board in a tab. */
export default function CanvasPane({ path, isActive }: CanvasPaneProps) {
	const fileId = useEditorStore((state) => {
		const file = state.openFiles.get(path);
		return file && !file.isLoading ? file.id : undefined;
	});
	// Excalidraw measures itself as it opens, so not before it is on screen.
	const [wasActive, setWasActive] = useState(isActive);
	if (isActive && !wasActive) setWasActive(true);

	return (
		<div
			data-pane
			className={
				isActive
					? "relative z-10 h-full"
					: "pointer-events-none invisible absolute inset-0"
			}
		>
			{/* A renamed file keeps its id, and so its undo history. */}
			{wasActive && fileId !== undefined && (
				<Board key={fileId} fileId={fileId} isActive={isActive} />
			)}
		</div>
	);
}

const readBoard = (fileId: number) => parseBoard(getBoardFile(fileId)?.content ?? "");

const Board = ({ fileId, isActive }: { fileId: number; isActive: boolean }) => {
	const [board, setBoard] = useState(() => readBoard(fileId));
	const [isReadable, setIsReadable] = useState(true);
	const version = useEditorStore(() => getBoardFile(fileId)?.reloadVersion);
	const [readVersion, setReadVersion] = useState(version);
	if (!board && version !== readVersion) {
		setReadVersion(version);
		setBoard(readBoard(fileId));
	}

	return (
		<>
			{board && (
				<OpenBoard
					fileId={fileId}
					board={board}
					isActive={isActive}
					onReadable={setIsReadable}
				/>
			)}
			{(!board || !isReadable) && (
				<div className="absolute inset-0 z-40 flex flex-col items-center justify-center gap-1 bg-[color-mix(in_srgb,var(--bg-base)_70%,transparent)] px-6 text-center">
					<p className="text-[15px] text-[var(--text-primary)]">
						This file isn't a canvas Glassrune can read.
					</p>
					<p className="text-[13px] text-[var(--text-muted)]">
						Nothing in it was changed. The canvas shows once the file is fixed.
					</p>
				</div>
			)}
		</>
	);
};

interface OpenBoardProps {
	fileId: number;
	board: BoardDocument;
	isActive: boolean;
	onReadable: (readable: boolean) => void;
}

const OpenBoard = ({ board, ...props }: OpenBoardProps) => {
	const [store] = useState(() => createBoardStore(backgroundOf(board)));
	return (
		<BoardContext value={store}>
			<CanvasEditor board={board} store={store} {...props}>
				<EmptyHint />
				{/* Keeps the tabs readable over a site or an image of any color. */}
				<div className="pointer-events-none absolute inset-x-0 top-0 z-10 h-[var(--chrome-drag-height)] bg-linear-to-b from-[color-mix(in_srgb,var(--bg-base)_80%,transparent)] from-50% to-transparent" />
				<div className="pointer-events-none absolute inset-x-4 bottom-4 z-20 flex flex-col items-center gap-2">
					<ContextBar />
					<BottomBar />
				</div>
				<Tray />
			</CanvasEditor>
		</BoardContext>
	);
};

/** On a board with nothing on it yet. Clicks go through to the canvas. */
const EmptyHint = () => {
	const isShown = useBoard(
		({ controller, empty, tool }) => controller !== null && empty && tool === "selection",
	);
	const hasWorkspace = useWorkspaceRoot() !== null;
	if (!isShown) return null;
	return (
		<div className="pointer-events-none absolute inset-0 z-10 flex flex-col items-center justify-center gap-1 px-6 pb-16 text-center">
			<p className="text-lg text-[var(--text-secondary)]">An empty canvas</p>
			<p className="max-w-sm text-[13px] text-[var(--text-muted)]">
				{hasWorkspace && "Open Add to drag in notes and images. "}
				Paste a link or an image, or start drawing.
			</p>
		</div>
	);
};
