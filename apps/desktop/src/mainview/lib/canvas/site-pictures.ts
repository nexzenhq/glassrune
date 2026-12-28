/**
 * Local snapshots of how each site last looked when not live.
 * Stored as binary Blobs in IndexedDB (33% smaller than base64) and exposed via
 * scene-tracked, ref-counted object URLs so RAM is released when sites/boards close.
 */
import { create } from "zustand";
import type { SiteData } from "./site-data";

type ShownPage = Pick<SiteData, "url" | "siteWidth">;
const DB_NAME = "glassrune-canvas";
const STORE_NAME = "site-pictures";
const MAX_PICTURES = 100;
const MAX_BYTES = 20 * 1024 * 1024;

interface StoredPicture {
	id: string;
	url: string;
	siteWidth: number;
	/** Binary snapshot (current format) or legacy base64 `data:` URL. */
	blob?: Blob;
	src?: string;
	bytes?: number;
	takenAt: number;
}

export interface SitePicture {
	id: string;
	url: string;
	siteWidth: number;
	src: string;
	takenAt: number;
}

export const useSitePictures = create<Record<string, SitePicture>>(() => ({}));
const refs = new Map<string, number>();
let writesSincePrune = 0;

export const matchPicture = (
	pic: SitePicture | undefined,
	{ url, siteWidth }: ShownPage,
) => (pic?.url === url && pic.siteWidth === siteWidth ? pic : undefined);

export const getSitePicture = (id: string, page: ShownPage) =>
	matchPicture(useSitePictures.getState()[id], page);

export const base64ToBlob = (base64: string, type: string) => {
	const raw = atob(base64);
	const bytes = new Uint8Array(raw.length);
	for (let i = 0; i < raw.length; i++) bytes[i] = raw.charCodeAt(i);
	return new Blob([bytes], { type });
};

const idb = <T>(req: IDBRequest<T>) =>
	new Promise<T>((res, rej) => {
		req.onsuccess = () => res(req.result);
		req.onerror = () => rej(req.error);
	});

let database: Promise<IDBDatabase> | undefined;
const getStore = async (mode: IDBTransactionMode) => {
	database ??= new Promise((res, rej) => {
		const req = indexedDB.open(DB_NAME, 1);
		req.onupgradeneeded = () =>
			req.result
				.createObjectStore(STORE_NAME, { keyPath: "id" })
				.createIndex("takenAt", "takenAt");
		req.onsuccess = () => res(req.result);
		req.onerror = () => {
			database = undefined;
			rej(req.error);
		};
	});
	return (await database).transaction(STORE_NAME, mode).objectStore(STORE_NAME);
};

const revoke = (src?: string) => {
	if (src?.startsWith("blob:")) URL.revokeObjectURL(src);
};

/** Acquires ref counts for site IDs and loads any uncached snapshots from IDB. */
export const acquireSitePictures = async (ids: readonly string[]) => {
	const toLoad: string[] = [];
	const current = useSitePictures.getState();
	for (const id of ids) {
		const count = refs.get(id) ?? 0;
		refs.set(id, count + 1);
		if (!(id in current)) toLoad.push(id);
	}
	if (toLoad.length === 0) return;
	try {
		const store = await getStore("readonly");
		const found = await Promise.all(
			toLoad.map((id) => idb<StoredPicture | undefined>(store.get(id))),
		);
		const prev = useSitePictures.getState();
		const patch: Record<string, SitePicture> = {};
		for (const item of found) {
			if (!item || !refs.has(item.id)) continue;
			const src = item.blob instanceof Blob ? URL.createObjectURL(item.blob) : item.src;
			if (!src) continue;
			revoke(prev[item.id]?.src);
			patch[item.id] = {
				id: item.id,
				url: item.url,
				siteWidth: item.siteWidth,
				src,
				takenAt: item.takenAt,
			};
		}
		if (Object.keys(patch).length > 0) useSitePictures.setState(patch);
	} catch (cause) {
		console.warn("Could not read the sites' pictures.", cause);
	}
};

export const releaseSitePictures = (ids: Iterable<string>) => {
	const removed: string[] = [];
	for (const id of ids) {
		const next = (refs.get(id) ?? 0) - 1;
		if (next > 0) refs.set(id, next);
		else if (refs.delete(id)) removed.push(id);
	}
	if (removed.length === 0) return;
	useSitePictures.setState((state) => {
		let changed = false;
		const next = { ...state };
		for (const id of removed) {
			if (!(id in next)) continue;
			revoke(next[id]?.src);
			delete next[id];
			changed = true;
		}
		return changed ? next : state;
	}, true);
};

export const saveSitePicture = async (
	meta: Omit<SitePicture, "src"> & { dataUrl: string },
) => {
	try {
		const [header = "", b64 = ""] = meta.dataUrl.split(",");
		const blob = base64ToBlob(b64, /^data:([^;]+)/.exec(header)?.[1] ?? "image/jpeg");
		const record: StoredPicture = {
			id: meta.id,
			url: meta.url,
			siteWidth: meta.siteWidth,
			blob,
			bytes: blob.size,
			takenAt: meta.takenAt,
		};
		// Only publish into Zustand RAM if an open board still owns this site ID.
		if (refs.has(meta.id)) {
			revoke(useSitePictures.getState()[meta.id]?.src);
			useSitePictures.setState({
				[meta.id]: {
					id: meta.id,
					url: meta.url,
					siteWidth: meta.siteWidth,
					src: URL.createObjectURL(blob),
					takenAt: meta.takenAt,
				},
			});
		}
		const store = await getStore("readwrite");
		await idb(store.put(record));
		// Batch eviction checks every 5 saves; use a fresh transaction for deletes after awaiting
		// so WebKit never auto-commits the readwrite transaction across a promise hop.
		if (++writesSincePrune < 5) return;
		writesSincePrune = 0;
		const all = await idb<StoredPicture[]>(
			(await getStore("readonly")).index("takenAt").getAll(),
		);
		let totalBytes = all.reduce(
			(sum, r) => sum + (r.bytes ?? r.blob?.size ?? r.src?.length ?? 0),
			0,
		);
		const evict: string[] = [];
		let remaining = all.length;
		for (const item of all) {
			if (remaining <= MAX_PICTURES && totalBytes <= MAX_BYTES) break;
			evict.push(item.id);
			remaining--;
			totalBytes -= item.bytes ?? item.blob?.size ?? item.src?.length ?? 0;
		}
		if (evict.length > 0) {
			const tx = await getStore("readwrite");
			for (const id of evict) tx.delete(id);
		}
	} catch (cause) {
		console.warn("Could not keep a site's picture.", cause);
	}
};
