// @vitest-environment jsdom
import { act } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, test, vi } from "vitest";
import {
	CommandDialog,
	CommandInput,
	CommandItem,
	CommandList,
} from "@/components/ui/command";

const run = vi.fn();
let root: Root;

const render = (items: string[]) =>
	act(async () => {
		root.render(
			<CommandDialog
				open
				onOpenChange={() => {}}
				label="Palette"
				search=""
				onSearchChange={() => {}}
				firstValue={items[0]}
			>
				<CommandInput />
				<CommandList>
					{items.map((item) => (
						<CommandItem key={item} value={item} onClick={() => run(item)}>
							{item}
						</CommandItem>
					))}
				</CommandList>
			</CommandDialog>,
		);
	});

const press = (key: string, init: KeyboardEventInit = {}) =>
	act(async () => {
		document
			.querySelector("input")!
			.dispatchEvent(
				new KeyboardEvent("keydown", { key, bubbles: true, cancelable: true, ...init }),
			);
	});

const highlighted = () =>
	[...document.querySelectorAll("[data-highlighted]")].map((item) => item.textContent);

beforeEach(async () => {
	vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
	root = createRoot(document.body.appendChild(document.createElement("div")));
	await render(["a", "b", "c"]);
});

afterEach(async () => {
	await act(async () => root.unmount());
	document.body.replaceChildren();
	vi.unstubAllGlobals();
	run.mockReset();
});

test("results that arrive late put the highlight back on the first one", async () => {
	await press("ArrowDown");
	await press("ArrowDown");
	expect(highlighted()).toEqual(["c"]);
	await render(["z", "a", "b", "c"]);
	expect(highlighted()).toEqual(["z"]);
	await press("Enter");
	expect(run).toHaveBeenCalledExactlyOnceWith("z");
});

test("Cmd+Down and Cmd+Up jump to the last and first item", async () => {
	await press("ArrowDown", { metaKey: true });
	expect(highlighted()).toEqual(["c"]);
	await press("ArrowUp", { metaKey: true });
	expect(highlighted()).toEqual(["a"]);
});

test("Enter while composing and Space never run an item", async () => {
	await press("Enter", { isComposing: true });
	await press(" ");
	expect(run).not.toHaveBeenCalled();
});
