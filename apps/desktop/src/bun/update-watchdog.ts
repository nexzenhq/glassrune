// Runs as its own process while an update restarts the app; see
// backend/update-recovery.ts. scripts/pre-build.ts bundles it.
import { spawn } from "node:child_process";
import { join } from "node:path";
import { watchUpdate } from "./backend/update-recovery";

const planPath = process.argv[2];
if (!planPath) throw new Error("Usage: update-watchdog <plan.json>");

await watchUpdate(planPath, {
	wait: () => Bun.sleep(1000),
	async stop(pid) {
		try {
			process.kill(pid, "SIGTERM");
		} catch {
			return; // Already gone.
		}
		await Bun.sleep(5000);
		try {
			process.kill(pid, "SIGKILL");
		} catch {
			// It quit in time.
		}
	},
	async launch(app) {
		const [command, ...args] =
			process.platform === "darwin"
				? ["/usr/bin/open", "-n", app]
				: [join(app, "bin", "launcher.exe")];
		spawn(command, args, { detached: true, stdio: "ignore" }).unref();
		await Bun.sleep(1000);
	},
});
process.exit(0);
