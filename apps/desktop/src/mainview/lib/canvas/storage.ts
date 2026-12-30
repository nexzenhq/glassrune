/** What canvases keep on this computer, outside any file. */
const DB_NAME = "glassrune-canvas";

export const idb = <T>(request: IDBRequest<T>) =>
	new Promise<T>((resolve, reject) => {
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => reject(request.error);
	});

let database: Promise<IDBDatabase> | undefined;

export const getIdbStore = async (
	name: "site-pictures" | "library",
	mode: IDBTransactionMode,
) => {
	database ??= new Promise((resolve, reject) => {
		const request = indexedDB.open(DB_NAME, 2);
		request.onupgradeneeded = ({ oldVersion }) => {
			if (oldVersion < 1)
				request.result
					.createObjectStore("site-pictures", { keyPath: "id" })
					.createIndex("takenAt", "takenAt");
			request.result.createObjectStore("library");
		};
		request.onsuccess = () => resolve(request.result);
		request.onerror = () => {
			database = undefined;
			reject(request.error);
		};
	});
	return (await database).transaction(name, mode).objectStore(name);
};
