// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";

vi.mock("@excalidraw/excalidraw", () => ({}));
vi.mock("@/lib/native", () => ({ invoke: vi.fn(() => Promise.resolve()) }));

import { BottomBar } from "@/components/canvas/bottom-bar";
import {
	BoardContext,
	createBoardStore,
	type CanvasController,
} from "@/lib/canvas/board-store";

let root: Root;

beforeEach(() => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	root = createRoot(document.body.appendChild(document.createElement("div")));
});

afterEach(async () => {
	await act(async () => root.unmount());
	document.body.replaceChildren();
	vi.unstubAllGlobals();
});

test("BottomBar survives controller attaching and exits site interaction on press", async () => {
	const store = createBoardStore("transparent");
	const stopInteracting = vi.fn();
	const controller = {
		stopInteracting,
		setTool: vi.fn(),
		run: vi.fn(),
	} as unknown as CanvasController;

	await act(async () => {
		root.render(
			<BoardContext value={store}>
				<BottomBar />
			</BoardContext>,
		);
	});

	const selectBtn = document.querySelector<HTMLButtonElement>(
		'button[aria-label="Select (V)"]',
	);
	expect(selectBtn?.disabled).toBe(true);

	await act(async () => {
		store.setState({ controller, interactiveId: "site-1" });
	});
	expect(selectBtn?.disabled).toBe(true);

	const toolbar = document.querySelector<HTMLElement>('[role="toolbar"]')!;
	await act(async () => {
		toolbar.dispatchEvent(new Event("pointerdown", { bubbles: true }));
	});
	expect(stopInteracting).toHaveBeenCalledOnce();

	await act(async () => {
		store.setState({ interactiveId: "" });
	});
	expect(selectBtn?.disabled).toBe(false);
});
