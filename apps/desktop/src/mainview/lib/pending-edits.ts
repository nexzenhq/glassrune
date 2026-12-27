/** An editor that gathers changes for a moment before it puts them in the store. */
export interface PendingEdits {
	getPath: () => string;
	hasEdits: () => boolean;
	/** Put the changes in the store now. */
	commit: () => void;
}

const editors = new Set<PendingEdits>();

export function registerPendingEdits(editor: PendingEdits) {
	editors.add(editor);
	return () => {
		editors.delete(editor);
	};
}

/** Call before reading whether a file has unsaved edits. */
export function commitPendingEdits() {
	for (const editor of editors) if (editor.hasEdits()) editor.commit();
}

export function hasPendingEdits(path: string) {
	return [...editors].some((editor) => editor.getPath() === path && editor.hasEdits());
}
