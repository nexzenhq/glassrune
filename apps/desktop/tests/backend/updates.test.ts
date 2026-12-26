import {
	existsSync,
	mkdirSync,
	mkdtempSync,
	readFileSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, beforeEach, describe, expect, test, vi } from "vitest";
import { resolveDataDir } from "../../src/bun/backend/data-dir";
import { UpdateRecovery, watchUpdate } from "../../src/bun/backend/update-recovery";
import { Updates, type UpdateSource } from "../../src/bun/backend/updates";

// No watchdog process: the tests run `watchUpdate` themselves.
vi.mock("node:child_process", () => {
	const child = { on: () => child, unref: () => {} };
	return { spawn: () => child };
});

let root: string;
let app: string;
let updatesDir: string;
let recovery: UpdateRecovery;

const appVersion = () => readFileSync(join(app, "build"), "utf8");
const replaceApp = (build: string) => writeFileSync(join(app, "build"), build);
const planPath = () => join(updatesDir, "plan.json");

beforeEach(() => {
	root = mkdtempSync(join(tmpdir(), "glassrune-updates-"));
	app = join(root, "Glassrune.app");
	updatesDir = join(root, "updates");
	mkdirSync(app);
	replaceApp("old");
	writeFileSync(join(root, "watchdog.js"), "");
	recovery = new UpdateRecovery(app, updatesDir, join(root, "watchdog.js"));
});

afterEach(() => rmSync(root, { recursive: true, force: true }));

const watch = () => {
	const ops = {
		wait: vi.fn(async () => {}),
		stop: vi.fn(async (_pid: number) => {}),
		launch: vi.fn(async (_app: string) => {}),
	};
	return { ops, result: watchUpdate(planPath(), ops) };
};

describe("recovery", () => {
	test("an update that never loads its window is replaced by the old app", async () => {
		await recovery.prepare();
		recovery.arm("new-hash");
		replaceApp("new");
		// The new build starts, but never gets as far as `healthy`.
		expect(new UpdateRecovery(app, updatesDir, "").started("new-hash")).toBe(true);

		const { ops, result } = watch();
		expect(await result).toBe("restored");
		expect(ops.stop).toHaveBeenCalledWith(process.pid);
		expect(ops.launch).toHaveBeenCalledWith(app);
		expect(appVersion()).toBe("old");

		// The old build notices once, then the leftovers are cleared.
		const old = new UpdateRecovery(app, updatesDir, "");
		expect(old.started("old-hash")).toBe(false);
		old.healthy();
		expect(readFileSync(join(updatesDir, "receipt.json"), "utf8")).toContain("cancelled");
		expect(new UpdateRecovery(app, updatesDir, "").started("old-hash")).toBe(true);
		expect(existsSync(updatesDir)).toBe(false);
	});

	test("an update that loads stays", async () => {
		await recovery.prepare();
		recovery.arm("new-hash");
		replaceApp("new");
		const next = new UpdateRecovery(app, updatesDir, join(root, "watchdog.js"));
		next.started("new-hash");
		next.healthy();
		expect(await watch().result).toBe("healthy");
		expect(appVersion()).toBe("new");

		// Its next update gets a trial of its own, even when a window of this build
		// loads while the backup is made.
		await next.prepare();
		next.healthy();
		next.arm("newer-hash");
		expect(await watch().result).toBe("restored");
	});

	test("an update that loads during the last wait stays", async () => {
		await recovery.prepare();
		recovery.arm("new-hash");
		const next = new UpdateRecovery(app, updatesDir, "");
		next.started("new-hash");
		let waits = 0;
		const stop = vi.fn(async (_pid: number) => {});
		const result = await watchUpdate(planPath(), {
			wait: async () => {
				if (++waits === 120) next.healthy();
			},
			stop,
			launch: async () => {},
		});
		expect(result).toBe("healthy");
		expect(stop).not.toHaveBeenCalled();
	});
});

describe("installing", () => {
	const source = {
		check: vi.fn<UpdateSource["check"]>(),
		download: vi.fn<UpdateSource["download"]>(),
		install: vi.fn<UpdateSource["install"]>(),
	};
	const flush = vi.fn<() => Promise<boolean>>();
	const setQuitting = vi.fn<(quitting: boolean) => void>();
	const phases: string[] = [];

	const createUpdates = () =>
		new Updates({
			version: "1.0.0",
			hash: "old-hash",
			channel: "stable",
			source,
			switchTo: null,
			recovery,
			flush,
			setQuitting,
			onChange: ({ phase }) => phases.push(phase),
		});

	beforeEach(() => {
		vi.resetAllMocks();
		phases.length = 0;
		source.check.mockResolvedValue({ hash: "new-hash", version: "1.1.0" });
		flush.mockResolvedValue(true);
		vi.spyOn(console, "error").mockImplementation(() => {});
	});

	test("input stops before the last save, and the app is replaced after it", async () => {
		flush.mockImplementation(async () => {
			expect(phases.at(-1)).toBe("installing");
			expect(source.install).not.toHaveBeenCalled();
			return true;
		});
		await createUpdates().install();
		expect(flush).toHaveBeenCalledOnce();
		expect(setQuitting).toHaveBeenLastCalledWith(true);
		expect(source.install).toHaveBeenCalledOnce();
	});

	test("nothing is installed over edits that could not be saved", async () => {
		flush.mockResolvedValue(false);
		const updates = createUpdates();
		await updates.install();
		expect(source.install).not.toHaveBeenCalled();
		expect(setQuitting).not.toHaveBeenCalledWith(true);
		expect(updates.state).toMatchObject({ phase: "idle" });
		expect(updates.state.error).toContain("could not be saved");
		expect(existsSync(planPath())).toBe(false);
	});

	test.skipIf(process.platform === "win32")(
		"a failed install puts the app back and keeps this build running",
		async () => {
			source.install.mockImplementation(async () => {
				replaceApp("half");
				throw new Error("disk full");
			});
			const updates = createUpdates();
			await updates.install();
			expect(appVersion()).toBe("old");
			expect(setQuitting).toHaveBeenLastCalledWith(false);
			expect(updates.state).toMatchObject({ phase: "idle", error: "disk full" });
			expect(await watch().result).toBe("cancelled");
		},
	);
});

test("released builds share one data folder and bring the old one along", () => {
	const stable = join(root, "stable");
	mkdirSync(stable);
	writeFileSync(join(stable, "config"), "a = 1");
	const shared = resolveDataDir(stable, true);
	expect(readFileSync(join(shared, "config"), "utf8")).toBe("a = 1");

	// Nightly next: same folder, and its own leftovers don't replace anything.
	const canary = join(root, "canary");
	mkdirSync(canary);
	writeFileSync(join(canary, "config"), "a = 2");
	expect(resolveDataDir(canary, true)).toBe(shared);
	expect(readFileSync(join(shared, "config"), "utf8")).toBe("a = 1");
});
