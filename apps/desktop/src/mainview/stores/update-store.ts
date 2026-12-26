import { create } from "zustand";
import { getUpdateState, type UpdateState } from "@/lib/ipc";
import { holdInput } from "@/lib/input-hold";
import { listen } from "@/lib/native";

/** The main process owns the update state; this mirrors it. Null until it
 *  arrives. */
export const useUpdateStore = create<{ state: UpdateState | null }>(() => ({
	state: null,
}));

function apply(state: UpdateState) {
	// Everything is being saved for the restart, so stop input right away rather
	// than on the next render: a key pressed in between would be lost.
	const isInstalling = state.phase === "installing";
	const wasInstalling = useUpdateStore.getState().state?.phase === "installing";
	if (isInstalling !== wasInstalling) holdInput(isInstalling);
	useUpdateStore.setState({ state });
}

/** Call once at startup. */
export function subscribeToUpdates() {
	void listen<UpdateState>("update:state", ({ payload }) => apply(payload));
	void getUpdateState().then(apply, () => {
		// No main process (tests, a plain browser tab).
	});
}
