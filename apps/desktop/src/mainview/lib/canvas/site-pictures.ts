/**
 * How each site on a board last looked, for when it isn't live. Kept on this
 * computer only: the board's file has the address.
 */
import { create } from "zustand";
import type { SiteData } from "./item-data";

/** From `toShownPage`. */
type ShownPage = Pick<SiteData, "url" | "siteWidth">;

const DB_NAME = "glassrune-canvas";
const STORE_NAME = "site-pictures";
const MAX_PICTURES = 200;

export interface SitePicture {
	/** The id of the site's element. */
	id: string;
	url: string;
	siteWidth: number;
	/** A `data:` URL. */
	src: string;
	takenAt: number;
}

export const useSitePictures = create<Record<string, SitePicture>>(() => ({}));

/** The picture to show, unless the site was since changed to another. */
export const matchPicture = (
	picture: SitePicture | undefined,
	{ url, siteWidth }: ShownPage,
) => (picture?.url === url && picture.siteWidth === siteWidth ? picture : undefined);

export const getSitePicture = (id: string, page: ShownPage) =>
	matchPicture(useSitePictures.getState()[id], page);

const toPromise = <T>(request: IDBRequest<T>) =>
	new Promise<T>((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});

let database: Promise<IDBDatabase> | undefined;

const getStore = async (mode: IDBTransactionMode) => {
	database ??= new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 1);
		request.onupgradeneeded = () =>
			request.result
				.createObjectStore(STORE_NAME, { keyPath: "id" })
				.createIndex("takenAt", "takenAt");
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});
	return (await database).transaction(STORE_NAME, mode).objectStore(STORE_NAME);
};

/** Never rejects: a board opens without its pictures. */
export const loadSitePictures = async (ids: readonly string[]) => {
	try {
		const store = await getStore("readonly");
		const found = await Promise.all(
			ids.map((id) => toPromise<SitePicture | undefined>(store.get(id))),
		);
		useSitePictures.setState(
			Object.fromEntries(
				found.flatMap((picture) => (picture ? [[picture.id, picture]] : [])),
			),
		);
	} catch (cause) {
		console.warn("Could not read the sites' pictures.", cause);
	}
};

export const saveSitePicture = async (picture: SitePicture) => {
	useSitePictures.setState({ [picture.id]: picture });
	try {
		const store = await getStore("readwrite");
		store.put(picture);
		const extra = (await toPromise(store.count())) - MAX_PICTURES;
		if (extra <= 0) return;
		const oldest = await toPromise(store.index("takenAt").getAllKeys(null, extra));
		for (const id of oldest) store.delete(id);
	} catch (cause) {
		console.warn("Could not keep a site's picture.", cause);
	}
};
