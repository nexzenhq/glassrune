import { useUpdateStore } from "@/stores/update-store";

/** Covers the window for the moment between the last save and the restart. */
export function UpdateOverlay() {
	const isInstalling = useUpdateStore(({ state }) => state?.phase === "installing");
	if (!isInstalling) return null;
	return (
		<output className="fixed inset-0 z-[1000] flex items-center justify-center">
			<div className="surface-card px-7 py-3.5 text-[15px] font-medium text-[var(--text-primary)]">
				Restarting to update…
			</div>
		</output>
	);
}
