// Google Drive sync for the whole app: the account, which workspaces sync, and
// when a pass runs.

import {
	existsSync,
	mkdirSync,
	readFileSync,
	renameSync,
	rmSync,
	writeFileSync,
} from "node:fs";
import { basename, join } from "node:path";
import { z } from "zod";
import type { DriveFolder, DriveLink, DriveState } from "../../../shared/rpc";
import type { GoogleAuth } from "./auth";
import type { DriveClient } from "./client";
import { DriveError } from "./errors";
import { LocalFiles, md5Of } from "./local-files";
import { syncOnce, type SyncOptions } from "./sync";

/** How often to look for changes made on other devices. */
const POLL_MS = 30_000;
/** Wait for typing to pause, so a pass does not run for every save. */
const LOCAL_CHANGE_DELAY_MS = 3000;

const configSchema = z.object({
	account: z.string().nullable(),
	links: z.array(
		z.object({ root: z.string(), folderId: z.string(), folderName: z.string() }),
	),
});
type SavedLink = z.infer<typeof configSchema>["links"][number];

const baseSchema = z.record(
	z.string(),
	z.object({
		path: z.string(),
		id: z.string(),
		parentId: z.string().nullable(),
		md5: z.string(),
		mtimeMs: z.number(),
		size: z.number(),
	}),
);

export interface DriveServiceOptions extends Pick<
	SyncOptions,
	"trash" | "updateEditors"
> {
	dir: string;
	/** Null in builds without a Google client id. */
	google: { auth: GoogleAuth; client: DriveClient } | null;
	/** Workspaces open in a window. Only those sync. */
	openRoots(): string[];
	onChange(state: DriveState): void;
}

type LinkStatus = Omit<DriveLink, "root" | "folderName">;

export class DriveService {
	private config: z.infer<typeof configSchema>;
	private readonly status = new Map<string, LinkStatus>();
	private readonly passes = new Map<
		string,
		{ done: Promise<void>; abort: AbortController; again: boolean }
	>();
	private readonly timers = new Map<string, ReturnType<typeof setTimeout>>();
	private connecting: AbortController | null = null;
	private error: string | null = null;

	constructor(private readonly options: DriveServiceOptions) {
		this.config = this.load("config", configSchema) ?? { account: null, links: [] };
	}

	start() {
		if (this.options.google) setInterval(() => this.syncOpen(), POLL_MS);
	}

	get state(): DriveState {
		return {
			isAvailable: this.options.google !== null,
			account: this.config.account,
			isConnecting: this.connecting !== null,
			error: this.error,
			links: this.config.links.map(({ root, folderName }) => ({
				root,
				folderName,
				...this.statusOf(root),
			})),
		};
	}

	async connect() {
		const { auth, client } = this.requireGoogle();
		if (this.connecting) return;
		const attempt = new AbortController();
		this.connecting = attempt;
		this.error = null;
		this.changed();
		try {
			await auth.signIn(attempt.signal);
			const account = await client.email();
			// Another account cannot see these folders, and would take them for deleted.
			if (this.config.account !== null && this.config.account !== account)
				await this.removeLinks();
			this.saveConfig({ ...this.config, account });
		} catch (error) {
			if (!attempt.signal.aborted) this.error = messageOf(error);
		} finally {
			this.connecting = null;
			this.changed();
		}
		this.syncOpen();
	}

	cancelConnect() {
		this.connecting?.abort();
	}

	/** Files stay where they are, here and in Drive. */
	async disconnect() {
		const { auth } = this.requireGoogle();
		await this.removeLinks();
		this.saveConfig({ account: null, links: [] });
		this.error = null;
		this.changed();
		await auth.signOut();
	}

	async listFolders(): Promise<DriveFolder[]> {
		const roots = await this.requireGoogle().client.roots();
		return roots.map(({ id, name }) => ({ id, name }));
	}

	async link(root: string, folder: DriveFolder | null) {
		const { client } = this.requireGoogle();
		if (this.linkOf(root)) return;
		const { id, name } = folder ?? (await client.createRoot(basename(root)));
		if (this.linkOf(root)) return;
		// A leftover base would make files that are not there yet look deleted.
		rmSync(this.file(baseName(root)), { force: true });
		this.saveConfig({
			...this.config,
			links: [...this.config.links, { root, folderId: id, folderName: name }],
		});
		this.changed();
		void this.sync(root);
	}

	/** Files stay where they are, here and in Drive. */
	async unlink(root: string) {
		clearTimeout(this.timers.get(root));
		this.saveConfig({
			...this.config,
			links: this.config.links.filter((link) => link.root !== root),
		});
		const pass = this.passes.get(root);
		pass?.abort.abort();
		await pass?.done;
		this.status.delete(root);
		rmSync(this.file(baseName(root)), { force: true });
		this.changed();
	}

	/** Something under `root` changed on this computer. */
	noteLocalChange(root: string) {
		if (!this.linkOf(root)) return;
		clearTimeout(this.timers.get(root));
		this.timers.set(
			root,
			setTimeout(() => void this.sync(root), LOCAL_CHANGE_DELAY_MS),
		);
	}

	/** Resolves when the pass is over. It reports failures through the state. */
	sync(root: string): Promise<void> {
		const link = this.linkOf(root);
		if (!link || !this.options.google || !this.config.account) return Promise.resolve();
		const running = this.passes.get(root);
		if (running) {
			running.again = true;
			return running.done;
		}
		const abort = new AbortController();
		const pass = { abort, again: false, done: Promise.resolve() };
		this.passes.set(root, pass);
		pass.done = this.runPass(link, this.options.google.client, abort.signal).finally(
			() => {
				this.passes.delete(root);
				if (pass.again) this.noteLocalChange(root);
			},
		);
		return pass.done;
	}

	private async runPass(
		{ root, folderId }: SavedLink,
		api: DriveClient,
		signal: AbortSignal,
	) {
		this.setStatus(root, { isSyncing: true });
		try {
			if (!existsSync(root)) throw new DriveError("folder", "This folder is missing.");
			// Unreadable means unknown, and starting over only ever adds files.
			const base = this.load(baseName(root), baseSchema) ?? {};
			try {
				const { trash, updateEditors } = this.options;
				const { conflicts, problems } = await syncOnce({
					api,
					rootId: folderId,
					files: new LocalFiles(root),
					base,
					trash,
					updateEditors,
					signal,
				});
				this.setStatus(root, {
					error: null,
					lastSyncedAt: Date.now(),
					problems,
					conflicts: [...this.statusOf(root).conflicts, ...conflicts],
				});
			} finally {
				this.save(baseName(root), base);
			}
		} catch (error) {
			if (!signal.aborted) {
				console.error(`[drive] sync failed for ${root}:`, error);
				this.setStatus(root, { error: messageOf(error) });
			}
		} finally {
			this.setStatus(root, { isSyncing: false });
		}
	}

	private syncOpen() {
		for (const root of this.options.openRoots()) void this.sync(root);
	}

	private async removeLinks() {
		await Promise.all(this.config.links.map(({ root }) => this.unlink(root)));
	}

	private requireGoogle() {
		if (!this.options.google)
			throw new Error("This build was made without a Google client id.");
		return this.options.google;
	}

	private linkOf(root: string) {
		return this.config.links.find((link) => link.root === root);
	}

	private statusOf(root: string): LinkStatus {
		return (
			this.status.get(root) ?? {
				isSyncing: false,
				lastSyncedAt: null,
				error: null,
				problems: [],
				conflicts: [],
			}
		);
	}

	private setStatus(root: string, change: Partial<LinkStatus>) {
		this.status.set(root, { ...this.statusOf(root), ...change });
		this.changed();
	}

	private changed() {
		this.options.onChange(this.state);
	}

	private file(name: string) {
		return join(this.options.dir, `${name}.json`);
	}

	private load<T>(name: string, schema: z.ZodType<T>): T | null {
		try {
			return schema.parse(JSON.parse(readFileSync(this.file(name), "utf8")));
		} catch (error) {
			if (existsSync(this.file(name)))
				console.error(`[drive] ${name}.json is unreadable:`, error);
			return null;
		}
	}

	private save(name: string, value: unknown) {
		mkdirSync(this.options.dir, { recursive: true });
		const temp = `${this.file(name)}.tmp`;
		writeFileSync(temp, JSON.stringify(value));
		renameSync(temp, this.file(name));
	}

	private saveConfig(config: z.infer<typeof configSchema>) {
		this.config = config;
		this.save("config", config);
	}
}

const baseName = (root: string) => `base-${md5Of(Buffer.from(root))}`;
const messageOf = (error: unknown) =>
	error instanceof Error ? error.message : String(error);
