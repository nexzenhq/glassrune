// @vitest-environment jsdom
import { expect, test } from "vitest";
import { holdInput } from "../src/mainview/lib/input-hold";

test("held input leaves the editor and comes back to it", () => {
	const input = document.body.appendChild(document.createElement("input"));
	input.focus();

	holdInput(true);
	expect(document.body.inert).toBe(true);
	expect(document.activeElement).toBe(document.body);

	// A second window may ask again while this one is already held.
	holdInput(true);
	holdInput(false);
	expect(document.body.inert).toBe(false);
	expect(document.activeElement).toBe(input);
});
