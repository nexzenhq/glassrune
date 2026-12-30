/**
 * Works on a board together. The owner's computer is in the middle: guests only talk to
 * it, and it passes on what they do. Everyone's own file keeps a copy.
 */
import {
	CaptureUpdateAction,
	PointerBatcher,
	reconcileElements,
	restoreElements,
	throttleCollabUpdate,
} from "@excalidraw/excalidraw";
import type { RemoteExcalidrawElement } from "@excalidraw/excalidraw/data/reconcile";
import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type {
	BinaryFileData,
	Collaborator,
	ExcalidrawImperativeAPI,
	ExcalidrawProps,
	SocketId,
} from "@excalidraw/excalidraw/types";
import { showEditorNotice } from "@/components/editor-area/editor-notice-store";
import { parseShareLink, toShareLink } from "@/lib/share-links";
import { BLOCKED_TYPES } from "../../../../shared/board-file";
import type { BoardStore } from "../board-store";
import { PLACEHOLDER_FILE_ID } from "../media";
import { toCustomData, toSite } from "../site-data";
import {
	createKey,
	createRoom,
	importKey,
	openChannel,
	type Channel,
	type Message,
	type Wire,
} from "./channel";

const OWNER = "owner";
const MAX_GUESTS = 20;
const HELLO_TIMEOUT_MS = 15_000;
const JOIN_ATTEMPTS = 3;
const RETRY_MS = 1_500;
const VIEW_INTERVAL_MS = 100;
const DEFAULT_NAME = "Guest";

export interface Transport {
	openRoom: (room: string, onWire: (wire: Wire) => void) => Promise<() => void>;
	joinRoom: (room: string) => Promise<Wire>;
}

export interface ShareState {
	role: "owner" | "guest";
	status: "connecting" | "live";
	canEdit: boolean;
	/** Everyone else here. */
	people: number;
	links?: { edit: string; view: string };
}

interface Remote {
	name: string;
	canEdit: boolean;
	channel: Channel;
}

interface Run {
	closeRoom?: () => void;
}

type SceneElement = OrderedExcalidrawElement;
type Seen = Pick<SceneElement, "version" | "versionNonce" | "isDeleted">;
const isSame = (a: Seen, b: Seen) =>
	a.version === b.version &&
	a.versionNonce === b.versionNonce &&
	a.isDeleted === b.isDeleted;
const toSeen = ({ version, versionNonce, isDeleted }: Seen): Seen => ({
	version,
	versionNonce,
	isDeleted,
});

/** Whether a website runs is up to the person at this computer, not to who shares it. */
const withOwnSiteMode = (local: readonly SceneElement[]) => {
	const own = new Map(local.map((el) => [el.id, el]));
	return (el: SceneElement): SceneElement => {
		const site = toSite(el);
		if (!site) return el;
		const known = own.get(el.id);
		const ownSite = known && toSite(known);
		const mode = ownSite?.url === site.url ? ownSite.mode : "auto";
		return {
			...el,
			customData: { ...el.customData, ...toCustomData({ ...site, mode }) },
		};
	};
};

const messageOf = (cause: unknown) =>
	cause instanceof Error ? cause.message : String(cause);

export const createShareSession = ({
	api,
	store,
	transport,
	getName,
	setBackground,
	onJoin,
}: {
	api: ExcalidrawImperativeAPI;
	store: BoardStore;
	transport: Transport;
	getName: () => string;
	setBackground: (color: string) => void;
	/** Called once the shared canvas shows. */
	onJoin: () => void;
}) => {
	/** Who this computer talks to: the guests, or only the owner. */
	const remotes = new Map<string, Remote>();
	const collaborators = new Map<SocketId, Collaborator>();
	/** What everyone has, by element. */
	const seen = new Map<string, Seen>();
	const sentFiles = new Set<string>();
	let background = "";
	let selfId = OWNER;
	/** Whether a guest got the canvas before, so coming back keeps their view. */
	let hasJoined = false;
	/** Set until sharing ends; a new one each time, so late answers are dropped. */
	let run: Run | null = null;
	/** Guests first take the owner's canvas, then add what they changed meanwhile. */
	let isReady = false;

	const getShare = () => store.getState().share;
	const patchShare = (patch: Partial<ShareState>) => {
		const share = getShare();
		if (share) store.setState({ share: { ...share, ...patch } });
	};
	const canSend = () => run !== null && isReady && getShare()?.canEdit === true;

	const broadcast = (message: Message, except?: string, canSkip = false) => {
		for (const [id, { channel }] of remotes)
			if (id !== except && !(canSkip && channel.isBusy())) channel.send(message);
	};

	// Outgoing

	const sendFiles = (elements: readonly SceneElement[], send: (m: Message) => void) => {
		const files = api.getFiles();
		for (const el of elements) {
			if (el.type !== "image" || el.isDeleted || !el.fileId) continue;
			const file = files[el.fileId];
			if (!file || el.fileId === PLACEHOLDER_FILE_ID) continue;
			const { id, mimeType, dataURL, created } = file;
			send({ type: "file", file: { id, mimeType, dataURL, created } });
		}
	};

	const batcher = new PointerBatcher(({ pointer, button, samples, withScene }, how) => {
		if (!run || remotes.size === 0) return;
		broadcast(
			{
				type: "pointer",
				from: selfId,
				pointer,
				button,
				samples: [...samples],
				withScene,
			},
			undefined,
			how.volatile,
		);
	});

	const sendScene = () => {
		if (!canSend()) return;
		let isBehind = false;
		const elements = api.getSceneElementsIncludingDeleted().map((el) => {
			const known = seen.get(el.id);
			if (!known || el.version > known.version || isSame(el, known)) return el;
			// Changed without a newer version, as when the file changed on disk. Others
			// only take newer ones.
			isBehind = true;
			return {
				...el,
				version: known.version + 1,
				versionNonce: Math.floor(Math.random() * 2 ** 31),
			};
		});
		if (isBehind)
			return api.updateScene({ elements, captureUpdate: CaptureUpdateAction.NEVER });
		sendFiles(
			elements.filter((el) => el.type === "image" && !sentFiles.has(el.fileId ?? "")),
			(message) => {
				if (message.type === "file") sentFiles.add(message.file.id);
				broadcast(message);
			},
		);
		const changed = elements.filter((el) => {
			const known = seen.get(el.id);
			return !known || !isSame(el, known);
		});
		if (changed.length > 0) {
			for (const el of changed) seen.set(el.id, toSeen(el));
			batcher.flush();
			broadcast({ type: "scene", elements: changed });
		}
		const color = store.getState().background;
		if (color !== background) {
			background = color;
			broadcast({ type: "background", color });
		}
	};
	const queueScene = throttleCollabUpdate(sendScene);

	let lastView = "";
	let viewTimer: ReturnType<typeof setTimeout> | undefined;
	const sendView = (isForced = false) => {
		if (!run || !isReady) return;
		const { selectedElementIds, scrollX, scrollY, zoom, width, height } =
			api.getAppState();
		const view = {
			type: "view" as const,
			from: selfId,
			selected: Object.keys(selectedElementIds).filter((id) => selectedElementIds[id]),
			area: {
				x: -scrollX,
				y: -scrollY,
				width: width / zoom.value,
				height: height / zoom.value,
			},
		};
		const text = JSON.stringify(view);
		if (text === lastView && !isForced) return;
		lastView = text;
		broadcast(view);
	};
	const queueView = () => {
		// Two people following each other would zoom out forever.
		if (!run || viewTimer !== undefined || store.getState().following) return;
		viewTimer = setTimeout(() => {
			viewTimer = undefined;
			sendView();
		}, VIEW_INTERVAL_MS);
	};

	// Incoming

	const showPeople = () => {
		api.updateScene({ collaborators: new Map(collaborators) });
		patchShare({ people: collaborators.size });
		const { following } = store.getState();
		if (following && !collaborators.has(following.socketId))
			store.setState({ following: null });
	};

	const setPeople = (people: readonly { id: string; name: string }[]) => {
		const ids = new Set(people.map(({ id }) => id));
		for (const id of collaborators.keys()) if (!ids.has(id)) collaborators.delete(id);
		for (const { id, name } of people) {
			if (id === selfId) continue;
			const socketId = id as SocketId;
			collaborators.set(socketId, {
				...collaborators.get(socketId),
				id,
				socketId,
				username: name.trim() || DEFAULT_NAME,
			});
		}
		showPeople();
	};

	const takeScene = (incoming: Extract<Message, { type: "scene" }>["elements"]) => {
		const local = api.getSceneElementsIncludingDeleted();
		const remote = restoreElements(
			incoming.filter(({ type }) => !BLOCKED_TYPES.has(type)) as unknown as Parameters<
				typeof restoreElements
			>[0],
			null,
		).map(withOwnSiteMode(local)) as RemoteExcalidrawElement[];
		const merged = reconcileElements(local, remote, api.getAppState());
		const byId = new Map(merged.map((el) => [el.id, el]));
		for (const el of remote) {
			const taken = byId.get(el.id);
			if (taken && isSame(taken, el)) seen.set(el.id, toSeen(el));
		}
		api.updateScene({ elements: merged, captureUpdate: CaptureUpdateAction.NEVER });
	};

	/** What anyone may send. The owner passes it on to the other guests. */
	const takeUpdate = (message: Message, from: string, canEdit: boolean) => {
		const pass = (own: Message) => {
			if (getShare()?.role === "owner") broadcast(own, from, own.type === "pointer");
		};
		switch (message.type) {
			case "scene":
				if (!canEdit) return;
				takeScene(message.elements);
				return pass(message);
			case "file":
				if (!canEdit) return;
				sentFiles.add(message.file.id);
				api.addFiles([message.file as BinaryFileData]);
				return pass(message);
			case "background":
				if (!canEdit) return;
				background = message.color;
				setBackground(message.color);
				return pass(message);
			case "pointer": {
				const { type: _, from: sender, ...update } = message;
				const id = getShare()?.role === "owner" ? from : sender;
				if (collaborators.has(id as SocketId))
					api.updateCollaboratorPointer(id as SocketId, update);
				return pass({ ...message, from: id });
			}
			case "view": {
				const id = (getShare()?.role === "owner" ? from : message.from) as SocketId;
				const known = collaborators.get(id);
				if (!known) return;
				collaborators.set(id, {
					...known,
					selectedElementIds: Object.fromEntries(
						message.selected.map((el) => [el, true as const]),
					),
				});
				areas.set(id, message.area);
				showPeople();
				if (store.getState().following?.socketId === id) showArea(id);
				return pass({ ...message, from: id });
			}
		}
	};

	/** Where everyone is looking, to follow them. */
	const areas = new Map<
		SocketId,
		{ x: number; y: number; width: number; height: number }
	>();
	const showArea = (id: SocketId) => {
		const target = areas.get(id);
		if (target) api.setViewport({ target, fit: "contain" });
	};

	// Starting and stopping

	const reset = () => {
		clearTimeout(viewTimer);
		viewTimer = undefined;
		queueScene.cancel();
		batcher.reset();
		remotes.clear();
		collaborators.clear();
		areas.clear();
		seen.clear();
		sentFiles.clear();
		isReady = false;
		lastView = "";
	};

	const stop = (notice?: string) => {
		if (!run) return;
		const { closeRoom } = run;
		// What was just drawn may still be waiting its turn.
		sendScene();
		if (getShare()?.role === "owner") broadcast({ type: "end" });
		run = null;
		for (const { channel } of remotes.values()) channel.close();
		closeRoom?.();
		reset();
		api.updateScene({ collaborators: new Map() });
		store.setState({ share: null, following: null });
		if (notice) showEditorNotice(notice);
	};

	const announcePeople = () => {
		const people = [
			{ id: OWNER, name: getName() || "Owner" },
			...[...remotes].map(([id, { name }]) => ({ id, name })),
		];
		setPeople(people);
		broadcast({ type: "people", people });
	};

	const receiveGuest = (own: Run, wire: Wire, editKey: CryptoKey, viewKey: CryptoKey) => {
		const id = crypto.randomUUID();
		const hello = setTimeout(() => channel.close(), HELLO_TIMEOUT_MS);
		const channel = openChannel(wire, [editKey, viewKey], {
			onMessage: (message, key) => {
				if (run !== own) return channel.close();
				const guest = remotes.get(id);
				if (guest) return takeUpdate(message, id, guest.canEdit);
				if (message.type !== "hello") return;
				clearTimeout(hello);
				if (remotes.size >= MAX_GUESTS) return channel.close();
				const canEdit = key === editKey;
				const elements = [...api.getSceneElementsIncludingDeleted()];
				sendScene();
				channel.send({
					type: "welcome",
					id,
					canEdit,
					background: store.getState().background,
				});
				channel.send({ type: "scene", elements });
				remotes.set(id, { name: message.name, canEdit, channel });
				announcePeople();
				sendView(true);
				// Last, as pictures can take a while.
				sendFiles(elements, channel.send);
			},
			onClose: () => {
				clearTimeout(hello);
				if (remotes.delete(id)) announcePeople();
			},
		});
	};

	const start = async () => {
		if (run) return;
		const own: Run = {};
		run = own;
		store.setState({
			share: { role: "owner", status: "connecting", canEdit: true, people: 0 },
		});
		try {
			const room = createRoom();
			const keys = { edit: createKey(), view: createKey() };
			const [editKey, viewKey] = await Promise.all([
				importKey(keys.edit),
				importKey(keys.view),
			]);
			const closeRoom = await transport.openRoom(room, (wire) => {
				if (run === own) receiveGuest(own, wire, editKey, viewKey);
				else wire.close();
			});
			if (run !== own) return closeRoom();
			own.closeRoom = closeRoom;
			selfId = OWNER;
			background = store.getState().background;
			isReady = true;
			patchShare({
				status: "live",
				links: {
					edit: toShareLink({ room, key: keys.edit }),
					view: toShareLink({ room, key: keys.view }),
				},
			});
		} catch (cause) {
			if (run === own) stop(messageOf(cause));
		}
	};

	/** Resolves when the connection is lost, `true` when it had worked. */
	const visit = async (own: Run, room: string, key: CryptoKey) => {
		const wire = await transport.joinRoom(room);
		if (run !== own) {
			wire.close();
			return false;
		}
		return new Promise<boolean>((resolve) => {
			let isWelcome = false;
			const hello = setTimeout(() => channel.close(), HELLO_TIMEOUT_MS);
			const channel = openChannel(wire, [key], {
				onMessage: (message) => {
					if (run !== own) return channel.close();
					if (message.type === "end")
						return stop("The canvas isn't shared anymore. Your copy stays in this file.");
					if (message.type === "welcome") {
						clearTimeout(hello);
						isWelcome = true;
						selfId = message.id;
						remotes.set(OWNER, { name: "", canEdit: true, channel });
						patchShare({ status: "live", canEdit: message.canEdit });
						background = message.background;
						setBackground(message.background);
						return;
					}
					if (message.type === "people") return setPeople(message.people);
					takeUpdate(message, OWNER, true);
					if (message.type === "scene" && !isReady) {
						isReady = true;
						sendScene();
						sendView(true);
						if (!hasJoined) onJoin();
						hasJoined = true;
					}
				},
				onClose: () => {
					clearTimeout(hello);
					resolve(isWelcome);
				},
			});
			channel.send({ type: "hello", name: getName() });
		});
	};

	const join = async (link: string) => {
		const address = parseShareLink(link);
		if (!address || run) return;
		const own: Run = {};
		run = own;
		store.setState({
			share: { role: "guest", status: "connecting", canEdit: false, people: 0 },
		});
		let failure = "The connection to the shared canvas was lost.";
		hasJoined = false;
		const key = await importKey(address.key);
		for (let attempt = 1; attempt <= JOIN_ATTEMPTS && run === own; attempt++) {
			try {
				if (await visit(own, address.room, key)) attempt = 0;
			} catch (cause) {
				failure = messageOf(cause);
			}
			if (run !== own) return;
			reset();
			showPeople();
			patchShare({ status: "connecting" });
			await new Promise((resolve) => setTimeout(resolve, RETRY_MS));
		}
		if (run === own)
			stop(hasJoined ? `${failure} Your copy stays in this file.` : failure);
	};

	return {
		start,
		join,
		stop: () => stop(),
		handleChange: () => {
			if (!run) return;
			queueScene();
			queueView();
		},
		handleView: queueView,
		handlePointer: ({
			pointer,
			button,
		}: Parameters<NonNullable<ExcalidrawProps["onPointerUpdate"]>>[0]) => {
			if (run && remotes.size > 0) batcher.push(pointer, button);
		},
		handleFollow: ({
			userToFollow,
			action,
		}: Parameters<NonNullable<ExcalidrawProps["onUserFollow"]>>[0]) => {
			store.setState({ following: action === "FOLLOW" ? userToFollow : null });
			if (action === "FOLLOW") showArea(userToFollow.socketId);
		},
	};
};
