// The few Drive v3 calls that sync needs, over fetch.

import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { GoogleAuth } from "./auth";
import { DriveError } from "./errors";

const API = "https://www.googleapis.com/drive/v3";
const UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER_TYPE = "application/vnd.google-apps.folder";
const FILE_FIELDS = "id,name,mimeType,parents,md5Checksum,createdTime,trashed";
/** Marks a synced folder; its value is the format version. */
const ROOT_KEY = "glassruneRoot";
/** On everything inside a synced folder: the id of that folder. */
const MEMBER_KEY = "glassruneFolder";
/** Google's limit for sending the name and the bytes in one request. */
const MULTIPART_LIMIT = 5 * 1024 * 1024;
const REQUEST_TIMEOUT_MS = 120_000;
const MAX_ATTEMPTS = 5;

const fileSchema = z
	.object({
		id: z.string(),
		name: z.string(),
		mimeType: z.string(),
		parents: z.array(z.string()).default([]),
		md5Checksum: z.string().optional(),
		createdTime: z.string(),
		trashed: z.boolean().default(false),
	})
	.transform(({ parents, md5Checksum, mimeType, ...file }) => ({
		...file,
		parentId: parents.at(0) ?? null,
		md5: md5Checksum ?? null,
		isFolder: mimeType === FOLDER_TYPE,
	}));
export type RemoteFile = z.infer<typeof fileSchema>;

const listSchema = z.object({
	files: z.array(fileSchema),
	nextPageToken: z.string().optional(),
	incompleteSearch: z.boolean().default(false),
});
const errorSchema = z.object({
	error: z.object({
		message: z.string(),
		errors: z.array(z.object({ reason: z.string() })).default([]),
	}),
});
const aboutSchema = z.object({ user: z.object({ emailAddress: z.string() }) });

/** What the sync engine asks of Drive. Tests swap in one that lives in memory. */
export interface DriveApi {
	/** Everything in a synced folder that is not in the trash. Built from Google's
	 *  search index, which can lag behind recent changes. */
	list(rootId: string): Promise<RemoteFile[]>;
	/** The current state of one file, never behind. Null once it is gone for good. */
	get(id: string): Promise<RemoteFile | null>;
	download(id: string): Promise<Uint8Array>;
	createFolder(rootId: string, parentId: string, name: string): Promise<RemoteFile>;
	create(
		rootId: string,
		parentId: string,
		name: string,
		bytes: Uint8Array,
	): Promise<RemoteFile>;
	update(id: string, bytes: Uint8Array): Promise<RemoteFile>;
	rename(id: string, name: string): Promise<RemoteFile>;
	trash(id: string): Promise<void>;
}

export class DriveClient implements DriveApi {
	constructor(private readonly auth: Pick<GoogleAuth, "accessToken">) {}

	async email() {
		const response = await this.send(`${API}/about?fields=user(emailAddress)`);
		return aboutSchema.parse(await response.json()).user.emailAddress;
	}

	/** Folders that some device already syncs. */
	roots() {
		return this.search(`appProperties has { key='${ROOT_KEY}' and value='1' }`);
	}

	createRoot(name: string) {
		return this.createEntry({
			name,
			mimeType: FOLDER_TYPE,
			appProperties: { [ROOT_KEY]: "1" },
		});
	}

	list(rootId: string) {
		return this.search(`appProperties has { key='${MEMBER_KEY}' and value='${rootId}' }`);
	}

	async get(id: string) {
		try {
			return await this.file(`${API}/files/${id}?fields=${FILE_FIELDS}`);
		} catch (error) {
			if (error instanceof NotFound) return null;
			throw error;
		}
	}

	async download(id: string) {
		const response = await this.send(`${API}/files/${id}?alt=media`);
		return new Uint8Array(await response.arrayBuffer());
	}

	createFolder(rootId: string, parentId: string, name: string) {
		return this.createEntry({
			name,
			mimeType: FOLDER_TYPE,
			parents: [parentId],
			appProperties: { [MEMBER_KEY]: rootId },
		});
	}

	create(rootId: string, parentId: string, name: string, bytes: Uint8Array) {
		return this.upload("POST", UPLOAD, bytes, {
			name,
			// Without a type Drive guesses, and may offer to convert the file.
			mimeType: /\.(md|markdown)$/i.test(name)
				? "text/markdown"
				: "application/octet-stream",
			parents: [parentId],
			appProperties: { [MEMBER_KEY]: rootId },
		});
	}

	update(id: string, bytes: Uint8Array) {
		return this.upload("PATCH", `${UPLOAD}/${id}`, bytes, {});
	}

	rename(id: string, name: string) {
		return this.patch(id, { name });
	}

	async trash(id: string) {
		await this.patch(id, { trashed: true });
	}

	private patch(id: string, metadata: object) {
		return this.file(`${API}/files/${id}?fields=${FILE_FIELDS}`, json("PATCH", metadata));
	}

	private createEntry(metadata: object) {
		return this.file(`${API}/files?fields=${FILE_FIELDS}`, json("POST", metadata));
	}

	private async search(query: string) {
		const files: RemoteFile[] = [];
		let pageToken: string | undefined;
		do {
			const params = new URLSearchParams({
				q: `trashed = false and ${query}`,
				spaces: "drive",
				pageSize: "1000",
				fields: `nextPageToken,incompleteSearch,files(${FILE_FIELDS})`,
				...(pageToken ? { pageToken } : {}),
			});
			const response = await this.send(`${API}/files?${params}`);
			const page = listSchema.parse(await response.json());
			if (page.incompleteSearch)
				throw new DriveError("offline", "Google Drive returned an incomplete list.");
			files.push(...page.files);
			pageToken = page.nextPageToken;
		} while (pageToken);
		return files;
	}

	private async upload(
		method: "POST" | "PATCH",
		url: string,
		bytes: Uint8Array,
		metadata: object,
	) {
		if (bytes.length <= MULTIPART_LIMIT) {
			const boundary = randomUUID();
			const body = Buffer.concat([
				Buffer.from(
					`--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/octet-stream\r\n\r\n`,
				),
				bytes,
				Buffer.from(`\r\n--${boundary}--`),
			]);
			return this.file(`${url}?uploadType=multipart&fields=${FILE_FIELDS}`, {
				method,
				headers: { "Content-Type": `multipart/related; boundary=${boundary}` },
				body,
			});
		}
		const session = await this.send(
			`${url}?uploadType=resumable&fields=${FILE_FIELDS}`,
			json(method, metadata),
		);
		const location = session.headers.get("Location");
		if (!location)
			throw new DriveError("offline", "Google Drive did not start the upload.");
		return this.file(location, { method: "PUT", body: Buffer.from(bytes) });
	}

	private async file(url: string, init?: RequestInit) {
		return fileSchema.parse(await (await this.send(url, init)).json());
	}

	private async send(url: string, init: RequestInit = {}): Promise<Response> {
		let isRejected = false;
		let hasNewToken = false;
		for (let attempt = 1; ; attempt++) {
			const token = await this.auth.accessToken({ isRejected });
			isRejected = false;
			const response = await fetch(url, {
				...init,
				headers: { ...init.headers, Authorization: `Bearer ${token}` },
				signal: AbortSignal.timeout(REQUEST_TIMEOUT_MS),
			}).catch(() => null);
			if (response?.ok) return response;

			const failure = response ? await describeFailure(response) : OFFLINE;
			if (response?.status === 401 && !hasNewToken) {
				isRejected = hasNewToken = true;
				continue;
			}
			if (failure.kind !== "offline" || attempt === MAX_ATTEMPTS) throw failure;
			await new Promise((resolve) =>
				setTimeout(resolve, 2 ** attempt * 500 + Math.random() * 500),
			);
		}
	}
}

class NotFound extends DriveError {}

const OFFLINE = new DriveError("offline", "Google Drive could not be reached.");

const json = (method: string, body: object) => ({
	method,
	headers: { "Content-Type": "application/json; charset=UTF-8" },
	body: JSON.stringify(body),
});

async function describeFailure(response: Response) {
	const body = errorSchema.safeParse(await response.json().catch(() => null)).data?.error;
	const reasons = body?.errors.map(({ reason }) => reason) ?? [];
	if (response.status === 401)
		return new DriveError("auth", "Sign in to Google Drive again.");
	if (response.status === 404)
		return new NotFound("request", "Not found in Google Drive.");
	if (reasons.includes("storageQuotaExceeded"))
		return new DriveError("folder", "Your Google Drive is full.");
	if (
		response.status === 429 ||
		response.status >= 500 ||
		reasons.some((reason) => /rateLimitExceeded/i.test(reason))
	)
		return new DriveError("offline", "Google Drive is busy.");
	return new DriveError(
		"request",
		body?.message ?? `Google Drive answered ${response.status}.`,
	);
}
