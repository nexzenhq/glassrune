import { create } from "zustand";
import { getDriveState, type DriveState } from "@/lib/ipc";
import { listen } from "@/lib/native";

/** The main process owns the sync state; this mirrors it. Null until it arrives. */
export const useDriveStore = create<{ state: DriveState | null }>(() => ({
	state: null,
}));

/** Call once at startup. */
export function subscribeToDrive() {
	const apply = (state: DriveState) => useDriveStore.setState({ state });
	void listen<DriveState>("drive:state", ({ payload }) => apply(payload));
	void getDriveState().then(apply, () => {
		// No main process (tests, a plain browser tab).
	});
}
