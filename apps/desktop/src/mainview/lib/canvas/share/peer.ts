/** Connects computers directly with WebRTC. PeerJS's public server introduces them. */
import type { DataConnection, Peer } from "peerjs";
import type { Wire } from "./channel";

const CONNECT_TIMEOUT_MS = 30_000;
const RECONNECT_MS = 3_000;
/** How long what is still on its way out gets before a connection is cut. */
const CLOSE_MS = 10_000;
const BUSY_BYTES = 256 * 1024;

/** An error whose message is for the person using the app. */
export class ShareError extends Error {}

const toWire = (connection: DataConnection, onClosed?: () => void): Wire => {
	const wire: Wire = {
		send: (data) => void connection.send(data),
		isBusy: () => (connection.dataChannel?.bufferedAmount ?? 0) > BUSY_BYTES,
		close: () => {
			// The other side closes once it has everything.
			connection.close({ flush: true });
			setTimeout(() => connection.close(), CLOSE_MS);
		},
	};
	connection.on("data", (data) => {
		// PeerJS sends long messages in parts, and hands those over as a Uint8Array.
		if (data instanceof ArrayBuffer) wire.onData?.(new Uint8Array(data));
		else if (data instanceof Uint8Array) wire.onData?.(new Uint8Array(data));
	});
	connection.on("close", () => {
		wire.onClose?.();
		onClosed?.();
	});
	connection.on("error", (cause) => console.warn("A shared canvas lost someone.", cause));
	return wire;
};

const withTimeout = <T>(start: (resolve: (value: T) => void, reject: Reject) => void) =>
	new Promise<T>((resolve, reject) => {
		const timer = setTimeout(
			() => reject(new ShareError("Connecting took too long. Try again.")),
			CONNECT_TIMEOUT_MS,
		);
		start(
			(value) => {
				clearTimeout(timer);
				resolve(value);
			},
			(cause) => {
				clearTimeout(timer);
				reject(cause);
			},
		);
	});
type Reject = (cause: unknown) => void;

const openPeer = async (room?: string) => {
	const { Peer } = await import("peerjs");
	const peer = room ? new Peer(room, { debug: 0 }) : new Peer({ debug: 0 });
	try {
		await withTimeout<void>((resolve, reject) => {
			peer.once("open", () => resolve());
			peer.once("error", () =>
				reject(new ShareError("Couldn't connect. Check your internet connection.")),
			);
		});
	} catch (cause) {
		peer.destroy();
		throw cause;
	}
	return peer;
};

/** Stays reachable under `room` until closed. */
export const openRoom = async (room: string, onWire: (wire: Wire) => void) => {
	const peer: Peer = await openPeer(room);
	let isClosed = false;
	peer.on("connection", (connection) =>
		connection.on("open", () => onWire(toWire(connection))),
	);
	peer.on("error", (cause) => console.warn("Sharing a canvas had a problem.", cause));
	// People already here stay connected; this lets new ones in again.
	peer.on("disconnected", () => {
		setTimeout(() => {
			if (!isClosed && !peer.destroyed && peer.disconnected) peer.reconnect();
		}, RECONNECT_MS);
	});
	return () => {
		isClosed = true;
		setTimeout(() => peer.destroy(), CLOSE_MS);
	};
};

export const joinRoom = async (room: string) => {
	const peer = await openPeer();
	const connection = peer.connect(room, { reliable: true });
	// Attached before it opens, as the first messages follow right behind.
	const wire = toWire(connection, () => peer.destroy());
	try {
		await withTimeout<void>((resolve, reject) => {
			connection.once("open", () => resolve());
			peer.on("error", (cause) =>
				reject(
					new ShareError(
						cause.type === "peer-unavailable"
							? "This canvas isn't being shared right now."
							: "Couldn't connect. Check your internet connection.",
					),
				),
			);
		});
	} catch (cause) {
		peer.destroy();
		throw cause;
	}
	return wire;
};
