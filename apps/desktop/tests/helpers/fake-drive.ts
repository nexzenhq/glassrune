import type { DriveApi, RemoteFile } from "../../src/bun/backend/drive/client";
import { md5Of } from "../../src/bun/backend/drive/local-files";

export const ROOT_ID = "root";

/** Google Drive in memory. `freezeList` makes the listing lag behind, as the real
 *  search index does. */
export class FakeDrive implements DriveApi {
	private readonly files = new Map<string, RemoteFile>();
	private readonly bytes = new Map<string, Uint8Array>();
	private frozen: RemoteFile[] | null = null;
	private sequence = 0;

	constructor() {
		this.files.set(ROOT_ID, this.entry(ROOT_ID, null, "Notes", true));
	}

	freezeList() {
		this.frozen = this.live();
	}

	thawList() {
		this.frozen = null;
	}

	/** Path -> content of everything that is not in the trash. */
	contents() {
		const pathOf = ({ name, parentId }: RemoteFile): string => {
			const parent = parentId === ROOT_ID ? undefined : this.files.get(parentId ?? "");
			return parent ? `${pathOf(parent)}/${name}` : name;
		};
		return Object.fromEntries(
			this.live()
				.filter((file) => !file.isFolder)
				.map((file) => [
					pathOf(file),
					Buffer.from(this.bytes.get(file.id) ?? []).toString(),
				])
				.sort(),
		);
	}

	find(name: string) {
		const file = this.live().find((candidate) => candidate.name === name);
		if (!file) throw new Error(`${name} is not in Drive`);
		return file;
	}

	async list() {
		return this.frozen ?? this.live();
	}

	async get(id: string) {
		return this.files.get(id) ?? null;
	}

	async download(id: string) {
		return this.bytes.get(id) ?? new Uint8Array();
	}

	async createFolder(_rootId: string, parentId: string, name: string) {
		return this.put(this.entry(this.nextId(), parentId, name, true));
	}

	async create(_rootId: string, parentId: string, name: string, bytes: Uint8Array) {
		const file = this.entry(this.nextId(), parentId, name, false);
		this.bytes.set(file.id, bytes);
		return this.put({ ...file, md5: md5Of(bytes) });
	}

	async update(id: string, bytes: Uint8Array) {
		this.bytes.set(id, bytes);
		return this.change(id, { md5: md5Of(bytes) });
	}

	async rename(id: string, name: string) {
		return this.change(id, { name });
	}

	async trash(id: string) {
		this.change(id, { trashed: true });
	}

	private live() {
		return [...this.files.values()].filter((f) => f.id !== ROOT_ID && !f.trashed);
	}

	private nextId() {
		return `id-${String(++this.sequence).padStart(4, "0")}`;
	}

	private entry(id: string, parentId: string | null, name: string, isFolder: boolean) {
		const createdTime = new Date(this.sequence).toISOString();
		return { id, parentId, name, isFolder, createdTime, md5: null, trashed: false };
	}

	private put(file: RemoteFile) {
		this.files.set(file.id, file);
		return file;
	}

	private change(id: string, change: Partial<RemoteFile>) {
		const file = this.files.get(id);
		if (!file) throw new Error(`${id} is not in Drive`);
		return this.put({ ...file, ...change });
	}
}
