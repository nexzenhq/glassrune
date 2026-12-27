import { beforeEach, expect, test, vi } from "vitest";

vi.mock("@/lib/native", () => ({ invoke: vi.fn(() => new Promise(() => {})) }));
vi.mock("@/lib/theme", () => ({ applyTheme: vi.fn() }));

import { invoke } from "@/lib/native";
import { acceptRemoteEdit } from "../src/mainview/lib/remote-edit";
import { useEditorStore } from "../src/mainview/stores/editor-store";

const path = "/notes/a.md";
const edit = { path, expected: "old", next: "new" };
const content = () => useEditorStore.getState().openFiles.get(path)?.content;

beforeEach(async () => {
	useEditorStore.setState({ openFiles: new Map(), tabs: [], activeTabId: null });
	vi.mocked(invoke).mockResolvedValueOnce({ path, content: "old", modified_at: 1 });
	await useEditorStore.getState().openFile(path);
});

test("an open file shows the synced version", () => {
	expect(acceptRemoteEdit(edit)).toBe("accepted");
	expect(content()).toBe("new");
});

test("unsaved typing is kept and makes sync wait", () => {
	useEditorStore.getState().updateContent(path, "old, and typing");
	expect(acceptRemoteEdit(edit)).toBe("busy");
	expect(content()).toBe("old, and typing");
});

test("an editor that has not caught up with the disk makes sync wait", () => {
	expect(acceptRemoteEdit({ ...edit, expected: "something else" })).toBe("busy");
	expect(content()).toBe("old");
});
