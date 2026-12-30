/**
 * What people on a shared canvas say to each other, encrypted with the key from the
 * share link. The server that introduces them only ever sees the room's name.
 */
import { z } from "zod";

/** Not offered on a canvas, and unsafe from a file or someone else. */
export const BLOCKED_TYPES: ReadonlySet<string> = new Set(["iframe", "magicframe"]);

const point = z.object({ x: z.number(), y: z.number() });

const number = z.number();
const text = z.string();
const pair = z.tuple([number, number]);
const binding = z.looseObject({ elementId: text });

/** The fields that Excalidraw takes as they are, and breaks on when they are wrong. */
const FIELDS: Record<string, z.ZodType> = {
	x: number,
	y: number,
	width: number,
	height: number,
	angle: number,
	opacity: number,
	strokeWidth: number,
	roughness: number,
	seed: number,
	lineHeight: number,
	baseHeight: number,
	strokeColor: text,
	backgroundColor: text,
	fillStyle: text,
	strokeStyle: text,
	index: text,
	frameId: text,
	name: text,
	containerId: text,
	originalText: text,
	textAlign: text,
	verticalAlign: text,
	fileId: text,
	fontFamily: z.union([text, number]),
	groupIds: z.array(text),
	boundElements: z.array(z.object({ id: text, type: text })),
	roundness: z.object({ type: number }),
	customData: z.looseObject({}),
	scale: pair,
	crop: z.object({
		x: number,
		y: number,
		width: number,
		height: number,
		naturalWidth: number,
		naturalHeight: number,
	}),
	startBinding: binding,
	endBinding: binding,
	fixedSegments: z.array(
		z.object({ start: pair, end: pair, index: z.int().nonnegative() }),
	),
};

/** Leaves out fields of the wrong kind, so that Excalidraw fills in its defaults. */
const element = z
	.looseObject({
		id: text.min(1),
		type: text,
		version: z.int().nonnegative(),
		versionNonce: number,
		isDeleted: z.boolean(),
	})
	.transform((el) => {
		for (const [name, type] of Object.entries(FIELDS))
			if (el[name] !== null && !type.safeParse(el[name]).success) delete el[name];
		return el;
	});

/** Room for the largest picture a canvas takes, written as text. */
const MAX_FILE_LENGTH = 16 * 1024 * 1024;
const file = z.object({
	id: z.string().min(1),
	mimeType: z.string().startsWith("image/"),
	dataURL: z.string().startsWith("data:image/").max(MAX_FILE_LENGTH),
	created: z.number(),
});

const name = z.string().max(60);
const person = z.object({ id: z.string(), name });

const messageSchema = z.discriminatedUnion("type", [
	/** First message of a guest. */
	z.object({ type: z.literal("hello"), name }),
	/** The owner's answer; the whole canvas follows. */
	z.object({
		type: z.literal("welcome"),
		id: z.string(),
		canEdit: z.boolean(),
		background: z.string(),
	}),
	z.object({ type: z.literal("scene"), elements: z.array(element) }),
	z.object({ type: z.literal("file"), file }),
	z.object({
		type: z.literal("background"),
		color: z.string().regex(/^(?:transparent|#[0-9a-f]{3,8})$/i),
	}),
	z.object({ type: z.literal("people"), people: z.array(person) }),
	z.object({
		type: z.literal("pointer"),
		from: z.string(),
		pointer: point.extend({
			tool: z.enum(["pointer", "laser"]),
			renderCursor: z.boolean().optional(),
			selectionBoxOrigin: point.optional(),
			lassoOrigin: point.optional(),
		}),
		button: z.enum(["up", "down"]),
		samples: z.array(point.extend({ t: z.number() })).max(1000),
		withScene: z.boolean(),
	}),
	/** What someone has selected, and the part of the canvas they see. */
	z.object({
		type: z.literal("view"),
		from: z.string(),
		selected: z.array(z.string()),
		area: point.extend({ width: z.number(), height: z.number() }),
	}),
	/** The owner stopped sharing. */
	z.object({ type: z.literal("end") }),
]);
export type Message = z.infer<typeof messageSchema>;

/** A connection to one other computer. Messages arrive whole and in order. */
export interface Wire {
	send: (data: Uint8Array<ArrayBuffer>) => void;
	/** Whether so much is waiting that a moving pointer is better left out. */
	isBusy: () => boolean;
	close: () => void;
	onData?: (data: Uint8Array<ArrayBuffer>) => void;
	onClose?: () => void;
}

export interface Channel {
	send: (message: Message) => void;
	isBusy: () => boolean;
	close: () => void;
}

const IV_LENGTH = 12;
const toBase64Url = (bytes: Uint8Array) =>
	btoa(String.fromCharCode(...bytes))
		.replaceAll("+", "-")
		.replaceAll("/", "_")
		.replaceAll("=", "");

export const createKey = () => toBase64Url(crypto.getRandomValues(new Uint8Array(32)));
export const createRoom = () => crypto.randomUUID().replaceAll("-", "");

export const importKey = (key: string) =>
	crypto.subtle.importKey(
		"raw",
		Uint8Array.from(atob(key.replaceAll("-", "+").replaceAll("_", "/")), (char) =>
			char.charCodeAt(0),
		),
		"AES-GCM",
		false,
		["encrypt", "decrypt"],
	);

const seal = async (key: CryptoKey, message: Message) => {
	const iv = crypto.getRandomValues(new Uint8Array(IV_LENGTH));
	const text = new TextEncoder().encode(JSON.stringify(message));
	const sealed = await crypto.subtle.encrypt({ name: "AES-GCM", iv }, key, text);
	const data = new Uint8Array(IV_LENGTH + sealed.byteLength);
	data.set(iv);
	data.set(new Uint8Array(sealed), IV_LENGTH);
	return data;
};

const unseal = (key: CryptoKey, data: Uint8Array<ArrayBuffer>) =>
	crypto.subtle
		.decrypt(
			{ name: "AES-GCM", iv: data.subarray(0, IV_LENGTH) },
			key,
			data.subarray(IV_LENGTH),
		)
		.catch(() => null);

/**
 * Encrypts what goes over a connection. The key that opens the first message is used
 * from then on, so `onMessage` learns which of `keys` the other side has.
 */
export const openChannel = (
	wire: Wire,
	keys: readonly CryptoKey[],
	{
		onMessage,
		onClose,
	}: { onMessage: (message: Message, key: CryptoKey) => void; onClose: () => void },
): Channel => {
	let known = keys.length === 1 ? keys[0] : undefined;
	let isClosed = false;
	// Encrypting takes a moment, so both directions queue to stay in order.
	let sending = Promise.resolve();
	let receiving = Promise.resolve();

	const finish = () => {
		if (isClosed) return;
		isClosed = true;
		onClose();
	};
	const close = () => {
		wire.close();
		finish();
	};

	const receive = async (data: Uint8Array<ArrayBuffer>) => {
		if (isClosed) return;
		for (const key of known ? [known] : keys) {
			const text = await unseal(key, data);
			if (!text) continue;
			known = key;
			const message = messageSchema.safeParse(JSON.parse(new TextDecoder().decode(text)));
			// A newer app may say things this one doesn't know.
			if (message.success && !isClosed) onMessage(message.data, key);
			return;
		}
		close();
	};

	wire.onData = (data) => {
		receiving = receiving
			.then(() => receive(data))
			.catch((cause: unknown) => {
				console.warn("Ignored a message on a shared canvas.", cause);
			});
	};
	// What came in before still counts, above all that sharing ended.
	wire.onClose = () => void receiving.then(finish);

	return {
		send: (message) => {
			sending = sending
				.then(async () => {
					if (known && !isClosed) wire.send(await seal(known, message));
				})
				.catch((cause: unknown) => {
					console.warn("Could not reach someone on a shared canvas.", cause);
				});
		},
		isBusy: wire.isBusy,
		/** Lets what was sent before go out first. */
		close: () => void sending.then(close),
	};
};
