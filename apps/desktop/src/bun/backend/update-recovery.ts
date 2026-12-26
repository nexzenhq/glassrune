// The way back from an update that does not start. Adapted from Cutsy's updater
// (see NOTICE).
//
// Before the app is replaced, a copy of it goes into the updates folder and a
// small watchdog process starts from there. The new build reports in through a
// receipt file once its window has loaded. Without that receipt the watchdog
// stops the new build, puts the copy back and opens it.

import { spawn } from "node:child_process";
import {
	cpSync,
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { cp } from "node:fs/promises";
import { join } from "node:path";

export interface RecoveryPlan {
	/** The installed app: `Glassrune.app` on macOS, the app folder on Windows. */
	app: string;
	backup: string;
	/** Build hash of the update. */
	hash: string;
	receipt: string;
}

interface Receipt {
	state: "starting" | "healthy" | "cancelled";
	pid: number;
}

/** How many times the watchdog looks for a receipt, one second apart. Counting
 *  looks instead of time keeps a sleeping computer from using them up. */
const MAX_LOOKS = 120;

function readJSON<T>(path: string): T | null {
	try {
		return JSON.parse(readFileSync(path, "utf8")) as T;
	} catch {
		return null;
	}
}

function writeJSON(path: string, value: unknown) {
	const tmp = `${path}.tmp`;
	writeFileSync(tmp, JSON.stringify(value));
	renameSync(tmp, path);
}

const remove = (path: string) => rmSync(path, { recursive: true, force: true });

const COPY = { recursive: true, verbatimSymlinks: true };

/** Put the backup where the app was, with the app itself never missing for
 *  longer than two renames. */
function restoreBackup({ app, backup }: RecoveryPlan) {
	const restored = `${app}.restored`;
	const broken = `${app}.broken`;
	remove(restored);
	remove(broken);
	cpSync(backup, restored, COPY);
	if (existsSync(app)) renameSync(app, broken);
	try {
		renameSync(restored, app);
	} catch (error) {
		if (existsSync(broken)) renameSync(broken, app);
		throw error;
	}
	remove(broken);
}

/** The app's side: back up, arm the watchdog, report a healthy start. */
export class UpdateRecovery {
	private readonly planPath: string;
	private readonly receiptPath: string;
	/** This build is an update the watchdog still waits to hear from. */
	private isOnTrial = false;

	constructor(
		readonly app: string,
		/** One folder per installed app, so two installs never share a backup. */
		readonly folder: string,
		readonly watchdogScript: string,
	) {
		this.planPath = join(folder, "plan.json");
		this.receiptPath = join(folder, "receipt.json");
	}

	private report(state: Receipt["state"]) {
		writeJSON(this.receiptPath, { state, pid: process.pid } satisfies Receipt);
	}

	/** Call at startup. False when the last update did not start and this is the
	 *  old build again. */
	started(runningHash: string): boolean {
		const plan = readJSON<RecoveryPlan>(this.planPath);
		if (!plan) return true;
		const receipt = readJSON<Receipt>(this.receiptPath);
		if (receipt?.state === "healthy" || receipt?.state === "cancelled") {
			this.clear();
			return true;
		}
		if (plan.hash === runningHash) {
			this.isOnTrial = true;
			this.report("starting");
			return true;
		}
		this.report("cancelled");
		return false;
	}

	/** Call once the window has loaded: the update works and the watchdog can go. */
	healthy() {
		if (!this.isOnTrial) return;
		this.report("healthy");
		// Windows opened later must not vouch for the next update.
		this.isOnTrial = false;
	}

	/** Copy everything a rollback needs. Slow, so it runs while the app is usable. */
	async prepare() {
		remove(this.folder);
		mkdirSync(this.folder, { recursive: true });
		await cp(this.app, this.backupPath, COPY);
		await cp(process.execPath, this.runtimePath);
		await cp(this.watchdogScript, this.scriptPath);
	}

	/** Start the watchdog. The app must be replaced and restarted next. */
	arm(hash: string) {
		const plan: RecoveryPlan = {
			app: this.app,
			backup: this.backupPath,
			hash,
			receipt: this.receiptPath,
		};
		writeJSON(this.planPath, plan);
		// The working directory is outside the app: Windows can't replace a folder
		// that a process runs in.
		spawn(this.runtimePath, [this.scriptPath, this.planPath], {
			cwd: this.folder,
			detached: true,
			stdio: "ignore",
		})
			.on("error", (error) => console.error("update watchdog failed to start:", error))
			.unref();
	}

	/** The install failed while this build still runs: stand the watchdog down and
	 *  undo what the install may have replaced. */
	cancel() {
		const plan = readJSON<RecoveryPlan>(this.planPath);
		if (!plan) return;
		this.report("cancelled");
		// Windows locks a running app, so there nothing was replaced yet.
		if (process.platform !== "win32") restoreBackup(plan);
	}

	private clear() {
		try {
			remove(this.folder);
		} catch (error) {
			// Windows may still hold the watchdog open; the next launch tries again.
			console.warn("could not clear the update backup:", error);
		}
	}

	private get backupPath() {
		return join(this.folder, "backup.app");
	}
	private get scriptPath() {
		return join(this.folder, "watchdog.js");
	}
	private get runtimePath() {
		// Windows only runs executables with an extension.
		return join(this.folder, process.platform === "win32" ? "runtime.exe" : "runtime");
	}
}

/** The watchdog's side. `wait`, `stop` and `launch` are passed in for tests. */
export async function watchUpdate(
	planPath: string,
	ops: {
		wait(): Promise<void>;
		stop(pid: number): Promise<void>;
		launch(app: string): Promise<void>;
	},
): Promise<"healthy" | "cancelled" | "restored"> {
	const plan = readJSON<RecoveryPlan>(planPath);
	if (!plan) throw new Error(`No update plan at ${planPath}`);
	let pid: number | undefined;
	for (let look = 0; ; look++) {
		const receipt = readJSON<Receipt>(plan.receipt);
		if (receipt?.state === "healthy" || receipt?.state === "cancelled")
			return receipt.state;
		pid = receipt?.pid;
		if (look === MAX_LOOKS) break;
		await ops.wait();
	}
	if (pid !== undefined) await ops.stop(pid);
	restoreBackup(plan);
	await ops.launch(plan.app);
	return "restored";
}
