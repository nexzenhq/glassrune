import { create } from "zustand";

const DISMISS_AFTER_MS = 4000;
/** Longer, so there is time to reach the button. */
const DISMISS_ACTION_AFTER_MS = 8000;

interface NoticeAction {
	label: string;
	run: () => void;
}

interface EditorNoticeState {
	message: string | null;
	action: NoticeAction | null;
	showNotice: (message: string, action?: NoticeAction) => void;
	dismissNotice: () => void;
}

let dismissTimer: number | null = null;

/** Transient, self-dismissing notices shown over the editor: unresolved anchor
 *  links, rejected pastes, and similar "that didn't happen, here's why" cases.
 *  One can offer an action, such as undoing what it tells about. */
export const useEditorNoticeStore = create<EditorNoticeState>((set, get) => ({
	message: null,
	action: null,
	showNotice: (message, action) => {
		if (dismissTimer !== null) window.clearTimeout(dismissTimer);
		set({ message, action: action ?? null });
		dismissTimer = window.setTimeout(
			() => {
				dismissTimer = null;
				get().dismissNotice();
			},
			action ? DISMISS_ACTION_AFTER_MS : DISMISS_AFTER_MS,
		);
	},
	dismissNotice: () => {
		if (dismissTimer !== null) {
			window.clearTimeout(dismissTimer);
			dismissTimer = null;
		}
		set({ message: null, action: null });
	},
}));

export function showEditorNotice(message: string, action?: NoticeAction) {
	useEditorNoticeStore.getState().showNotice(message, action);
}

export function dismissEditorNotice() {
	useEditorNoticeStore.getState().dismissNotice();
}
