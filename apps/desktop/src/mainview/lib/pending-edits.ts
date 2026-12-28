export interface PendingEdits {
	getPath: () => string;
	hasEdits: () => boolean;
	commit: () => void;
}

const editors = new Set<PendingEdits>();

export const registerPendingEdits = (editor: PendingEdits) => {
	editors.add(editor);
	return () => {
		editors.delete(editor);
	};
};

export const commitPendingEdits = () => {
	for (const editor of editors) if (editor.hasEdits()) editor.commit();
};

export const hasPendingEdits = (path: string) => {
	for (const editor of editors)
		if (editor.getPath() === path && editor.hasEdits()) return true;
	return false;
};
