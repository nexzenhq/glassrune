// In-app updates. Adapted from Cutsy's updater (see NOTICE).
//
// Nothing installs on its own: the app looks for a newer build once an hour, and
// the user decides when to restart into it. Electrobun installs updates of the
// same channel. It can't change channels, so `ChannelSwitch` does that itself.

import { spawn } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream, mkdirSync, readdirSync, renameSync, rmSync } from "node:fs";
import { join } from "node:path";
import { createZstdDecompress } from "node:zlib";
import type { Updater } from "electrobun/main";
import { z } from "zod";
import { RELEASE_CHANNELS, type ReleaseChannel } from "../../shared/release";
import type { UpdateState } from "../../shared/rpc";
import type { UpdateRecovery } from "./update-recovery";

const CHECK_INTERVAL_MS = 60 * 60 * 1000;

const NOT_SAVED =
	"Some edits could not be saved, so nothing was installed. Save them, then try again.";
const DID_NOT_START =
	"The last update did not start, so Glassrune went back to this version.";

interface Release {
	hash: string;
	version: string;
}

/** A place to get another build from, and the way to replace this app with it. */
export interface UpdateSource {
	/** The build to install, or null when this one is current. */
	check(): Promise<Release | null>;
	/** Download and verify what `check` found. */
	download(release: Release): Promise<void>;
	/** Replace the app, then quit and start the new build. */
	install(): Promise<void>;
}

// -- The same channel, through Electrobun --

type ElectrobunUpdater = Pick<
	typeof Updater,
	"checkForUpdate" | "downloadUpdate" | "updateInfo" | "applyUpdate"
>;

export class ChannelUpdate implements UpdateSource {
	constructor(
		private readonly updater: ElectrobunUpdater,
		private readonly runningVersion: string,
	) {}

	async check() {
		const { error, updateAvailable, hash, version } = await this.updater.checkForUpdate();
		if (error) throw new Error(error);
		// Electrobun only compares hashes, so an older build would count as an update.
		return updateAvailable && Bun.semver.order(version, this.runningVersion) > 0
			? { hash, version }
			: null;
	}

	async download(release: Release) {
		await this.updater.downloadUpdate();
		const { error, hash, updateReady } = this.updater.updateInfo();
		if (error) throw new Error(error);
		if (hash !== release.hash || !updateReady)
			throw new Error("The update changed while it was downloading. Try again.");
	}

	async install() {
		await this.updater.applyUpdate();
		// A failed install resolves too, and only shows up here.
		const { error } = this.updater.updateInfo();
		if (error) throw new Error(error);
	}
}

// -- Another channel (macOS) --

const manifestSchema = z.object({
	identifier: z.string(),
	channel: z.string(),
	version: z.string(),
	hash: z.string().min(1),
	artifact: z.object({ file: z.string().regex(/^[\w.-]+$/) }),
});
const checksumSchema = z.object({
	hash: z.string(),
	tarSha256: z.string().regex(/^[0-9a-f]{64}$/),
	tarSize: z.number().int().positive(),
});

const remove = (path: string) => rmSync(path, { recursive: true, force: true });

/** Puts another channel's build at this app's path. The release files are the
 *  ones Electrobun publishes for its own updater. */
export class ChannelSwitch implements UpdateSource {
	private found: {
		file: string;
		checksum: z.infer<typeof checksumSchema>;
	} | null = null;
	private stagedApp: string | null = null;

	constructor(
		private readonly options: {
			channel: ReleaseChannel;
			identifier: string;
			app: string;
			/** Scratch folder, on the same disk as the app so it can be moved over. */
			staging: string;
			/** Quit, then open the app at its path. */
			relaunch(): void;
			url?: string;
		},
	) {}

	private get url() {
		return this.options.url ?? RELEASE_CHANNELS[this.options.channel].url;
	}

	private async fetchJSON<T>(name: string, schema: z.ZodType<T>): Promise<T> {
		const { build } = RELEASE_CHANNELS[this.options.channel];
		const response = await fetch(
			`${this.url}/${build}-macos-${process.arch}-${name}.json`,
			{ signal: AbortSignal.timeout(30_000) },
		);
		if (!response.ok)
			throw new Error(`There is no ${this.options.channel} release to switch to yet.`);
		return schema.parse(await response.json());
	}

	async check() {
		const [manifest, checksum] = await Promise.all([
			this.fetchJSON("update", manifestSchema),
			this.fetchJSON("checksum", checksumSchema),
		]);
		if (
			manifest.identifier !== this.options.identifier ||
			manifest.channel !== RELEASE_CHANNELS[this.options.channel].build ||
			manifest.hash !== checksum.hash
		)
			throw new Error("The release files of that channel don't belong together.");
		this.found = { file: manifest.artifact.file, checksum };
		return { hash: manifest.hash, version: manifest.version };
	}

	async download() {
		if (!this.found) throw new Error("Check for a release before downloading it.");
		const { file, checksum } = this.found;
		const { staging } = this.options;
		remove(staging);
		mkdirSync(staging, { recursive: true });

		const response = await fetch(`${this.url}/${file}`);
		if (!response.ok) throw new Error(`Download failed (HTTP ${response.status}).`);
		const archive = join(staging, "app.tar.zst");
		await Bun.write(archive, response);

		// The checksum covers the unpacked tar, so hash it on its way to the disk.
		const tar = join(staging, "app.tar");
		const hash = createHash("sha256");
		const writer = Bun.file(tar).writer();
		let size = 0;
		const chunks: AsyncIterable<Buffer> =
			createReadStream(archive).pipe(createZstdDecompress());
		for await (const chunk of chunks) {
			hash.update(chunk);
			size += chunk.byteLength;
			writer.write(chunk);
		}
		await writer.end();
		if (size !== checksum.tarSize || hash.digest("hex") !== checksum.tarSha256)
			throw new Error("The download is damaged. Try again.");

		const unpack = Bun.spawn(["/usr/bin/tar", "-xf", tar, "-C", staging]);
		if ((await unpack.exited) !== 0) throw new Error("Could not unpack the download.");
		const app = readdirSync(staging).find((name) => name.endsWith(".app"));
		if (!app) throw new Error("The download has no app in it.");
		this.stagedApp = join(staging, app);
	}

	async install() {
		if (!this.stagedApp) throw new Error("Download the release before installing it.");
		const { app, relaunch, staging } = this.options;
		const previous = `${app}.previous`;
		remove(previous);
		renameSync(app, previous);
		try {
			renameSync(this.stagedApp, app);
		} catch (error) {
			renameSync(previous, app);
			throw error;
		}
		remove(previous);
		remove(staging);
		relaunch();
	}
}

/** Open the macOS app at `app` once this process is gone. */
export function openAfterExit(app: string) {
	spawn(
		"/bin/sh",
		[
			"-c",
			'while kill -0 "$0" 2>/dev/null; do sleep 0.2; done; /usr/bin/open -n "$1"',
			String(process.pid),
			app,
		],
		{ detached: true, stdio: "ignore" },
	).unref();
}

// -- The service --

interface UpdatesOptions {
	version: string;
	/** Build hash of the running app. */
	hash: string;
	channel: ReleaseChannel | null;
	/** Null for builds that were not made by the Release workflow. */
	source: UpdateSource | null;
	/** Null where changing channels is not supported. */
	switchTo: ((channel: ReleaseChannel) => UpdateSource) | null;
	recovery: UpdateRecovery;
	/** Write every pending edit; false when some could not be written. */
	flush(): Promise<boolean>;
	/** True lets the app quit without asking, because everything is saved. */
	setQuitting(quitting: boolean): void;
	onChange(state: UpdateState): void;
}

export class Updates {
	state: UpdateState;
	private timer: ReturnType<typeof setInterval> | undefined;

	constructor(private readonly options: UpdatesOptions) {
		const { version, hash, channel, source, switchTo, recovery } = options;
		this.state = {
			version,
			channel,
			isEnabled: source !== null,
			canSwitch: source !== null && switchTo !== null,
			phase: "idle",
			available: null,
			switchingTo: null,
			isUpToDate: false,
			error: recovery.started(hash) ? null : DID_NOT_START,
		};
	}

	private set(patch: Partial<UpdateState>) {
		this.state = { ...this.state, ...patch };
		this.options.onChange(this.state);
	}

	/** The window has loaded, so this build works. Start looking for newer ones. */
	ready() {
		this.options.recovery.healthy();
		if (!this.options.source || this.timer) return;
		const checkQuietly = () => void this.check({ quiet: true });
		this.timer = setInterval(checkQuietly, CHECK_INTERVAL_MS);
		checkQuietly();
	}

	/** `quiet` keeps a failed background check out of the settings page: being
	 *  offline is not worth an error. */
	async check({ quiet = false } = {}) {
		const { source } = this.options;
		if (!source || this.state.phase !== "idle") return;
		this.set(quiet ? { phase: "checking" } : { phase: "checking", error: null });
		try {
			const release = await source.check();
			this.set({
				phase: "idle",
				available: release?.version ?? null,
				isUpToDate: release === null,
			});
		} catch (error) {
			console.warn("update check failed:", error);
			this.set({
				phase: "idle",
				isUpToDate: false,
				...(quiet ? {} : { error: `Could not check for updates. ${messageOf(error)}` }),
			});
		}
	}

	async install() {
		if (this.options.source) await this.installFrom(this.options.source, null);
	}

	async switchChannel(channel: ReleaseChannel) {
		const { source, switchTo } = this.options;
		if (!source || !switchTo || channel === this.state.channel) return;
		await this.installFrom(switchTo(channel), channel);
	}

	private async installFrom(source: UpdateSource, switchingTo: ReleaseChannel | null) {
		if (this.state.phase !== "idle") return;
		const { recovery, flush, setQuitting } = this.options;
		this.set({ phase: "downloading", switchingTo, error: null });
		let isArmed = false;
		try {
			const release = await source.check();
			if (!release) {
				this.set({ phase: "idle", available: null, isUpToDate: true });
				return;
			}
			await source.download(release);
			await recovery.prepare();
			// Every window stops taking input in this phase, so nothing can be typed
			// between the last save and the restart.
			this.set({ phase: "installing" });
			if (!(await flush())) throw new Error(NOT_SAVED);
			recovery.arm(release.hash);
			isArmed = true;
			setQuitting(true);
			await source.install();
		} catch (error) {
			console.error("update failed:", error);
			setQuitting(false);
			let message = messageOf(error);
			if (isArmed) {
				try {
					recovery.cancel();
				} catch (cancelError) {
					message += ` The previous version could not be restored: ${messageOf(cancelError)}`;
				}
			}
			this.set({ phase: "idle", switchingTo: null, error: message });
		}
	}
}

const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : String(error);
