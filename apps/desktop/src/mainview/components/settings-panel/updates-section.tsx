import { Button } from "@/components/ui/button";
import {
	Select,
	SelectContent,
	SelectItem,
	SelectTrigger,
	SelectValue,
} from "@/components/ui/select";
import {
	checkForUpdates,
	installUpdate,
	switchReleaseChannel,
	type UpdateState,
} from "@/lib/ipc";
import { useUpdateStore } from "@/stores/update-store";
import { Row } from "./row";

const CHANNELS = [
	{ value: "stable", label: "Stable" },
	{ value: "nightly", label: "Nightly" },
] as const;

function describeStatus({
	isEnabled,
	phase,
	error,
	available,
	switchingTo,
	isUpToDate,
}: UpdateState): string {
	if (!isEnabled) return "This build was made locally, so it does not update.";
	if (phase === "checking") return "Checking for updates…";
	if (phase === "downloading")
		return switchingTo ? `Downloading ${switchingTo}…` : "Downloading the update…";
	if (phase === "installing") return "Restarting to update…";
	if (error) return error;
	if (available) return `Version ${available} is available.`;
	return isUpToDate ? "Glassrune is up to date." : "Checks for updates once an hour.";
}

export function UpdatesSection() {
	const state = useUpdateStore((store) => store.state);
	if (!state) return null;
	const isBusy = state.phase !== "idle";

	return (
		<section className="mb-10">
			<h2 className="mb-3 text-[13px] font-medium text-[var(--text-muted)]">Updates</h2>
			<div className="-mx-4 overflow-hidden rounded-2xl border border-[var(--line-subtler)] bg-[var(--surface-card)]">
				<Row
					title={`Glassrune ${state.version}`}
					description={<output>{describeStatus(state)}</output>}
				>
					{state.isEnabled &&
						(state.available ? (
							<Button
								variant="accent"
								size="sm"
								disabled={isBusy}
								onClick={() => void installUpdate()}
							>
								Update and Restart
							</Button>
						) : (
							<Button
								variant="outline"
								size="sm"
								disabled={isBusy}
								onClick={() => void checkForUpdates()}
							>
								Check for Updates
							</Button>
						))}
				</Row>
				{state.isEnabled && state.channel && (
					<div className="border-t border-[var(--line-subtler)]">
						<Row
							title="Release Channel"
							description={
								state.canSwitch
									? "Nightly gets new features first and can break."
									: "Switching channels works on macOS only for now."
							}
						>
							<Select
								value={state.channel}
								items={CHANNELS}
								disabled={isBusy || !state.canSwitch}
								onValueChange={(channel) => {
									if (channel) void switchReleaseChannel(channel);
								}}
							>
								<SelectTrigger aria-label="Release Channel">
									<SelectValue />
								</SelectTrigger>
								<SelectContent>
									{CHANNELS.map(({ value, label }) => (
										<SelectItem key={value} value={value}>
											{label}
										</SelectItem>
									))}
								</SelectContent>
							</Select>
						</Row>
					</div>
				)}
			</div>
		</section>
	);
}
