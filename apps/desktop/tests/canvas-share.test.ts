import type { OrderedExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import type { ExcalidrawImperativeAPI } from "@excalidraw/excalidraw/types";
import { afterEach, expect, test, vi } from "vitest";

vi.mock("@/lib/native", () => ({ invoke: vi.fn(() => Promise.resolve()) }));
// Needs a browser. The merge below follows the same rule: the newest version wins.
vi.mock("@excalidraw/excalidraw", () => ({
	CaptureUpdateAction: { NEVER: "NEVER" },
	PointerBatcher: class {
		push() {}
		flush() {}
		reset() {}
	},
	restoreElements: (elements: unknown) => elements,
	reconcileElements: (
		local: readonly OrderedExcalidrawElement[],
		remote: readonly OrderedExcalidrawElement[],
	) => {
		const merged = new Map(local.map((el) => [el.id, el]));
		for (const el of remote)
			if (el.version > (merged.get(el.id)?.version ?? 0)) merged.set(el.id, el);
		return [...merged.values()];
	},
	throttleCollabUpdate: (send: () => void) => {
		let timer: ReturnType<typeof setTimeout> | undefined;
		const cancel = () => clearTimeout(timer);
		return Object.assign(
			() => {
				cancel();
				timer = setTimeout(send);
			},
			{ cancel },
		);
	},
}));

import { createBoardStore } from "../src/mainview/lib/canvas/board-store";
import { withOwnSiteMode } from "../src/mainview/lib/canvas/site-data";
import {
	importKey,
	openChannel,
	createKey,
	createRoom,
	type Message,
	type Wire,
} from "@glassrune/canvas-share/channel";
import { createShareSession, type Transport } from "@glassrune/canvas-share/session";
import { parseShareLink, toAppLink, toShareLink } from "@glassrune/canvas-share/links";

/** Two ends of a connection inside this test. */
const createWires = () => {
	const end = (): Wire => ({ send: () => {}, isBusy: () => false, close: () => {} });
	const [a, b] = [end(), end()];
	const close = () =>
		void setTimeout(() => {
			a.onClose?.();
			b.onClose?.();
		});
	a.send = (data) => void setTimeout(() => b.onData?.(data.slice()));
	b.send = (data) => void setTimeout(() => a.onData?.(data.slice()));
	a.close = b.close = close;
	return [a, b] as const;
};

const rooms = new Map<string, (wire: Wire) => void>();
const transport: Transport = {
	openRoom: (room, onWire) => {
		rooms.set(room, onWire);
		return Promise.resolve(() => void rooms.delete(room));
	},
	joinRoom: (room) => {
		const onWire = rooms.get(room);
		if (!onWire) return Promise.reject(new Error("not shared"));
		const [guest, owner] = createWires();
		onWire(owner);
		return Promise.resolve(guest);
	},
};

const shape = (id: string, version = 1) => ({
	id,
	type: "rectangle",
	version,
	versionNonce: version,
	isDeleted: false,
});

const createPerson = (name: string, start: ReturnType<typeof shape>[] = []) => {
	let elements = start as unknown as OrderedExcalidrawElement[];
	const store = createBoardStore("#ffffff");
	const api = {
		getSceneElementsIncludingDeleted: () => elements,
		getAppState: () => ({ selectedElementIds: {}, zoom: { value: 1 } }),
		getFiles: () => ({}),
		updateScene: (scene: { elements?: OrderedExcalidrawElement[] }) => {
			if (!scene.elements) return;
			elements = scene.elements;
			session.handleChange();
		},
	} as unknown as ExcalidrawImperativeAPI;
	const session = createShareSession({
		api,
		store,
		transport,
		getName: () => name,
		setBackground: (background) => store.setState({ background }),
		adopt: withOwnSiteMode,
		onJoin: () => {},
		onNotice: () => {},
		copyNote: "",
	});
	return {
		...session,
		join: (link: string) => session.join(parseShareLink(link)!),
		store,
		/** What this person draws or changes. */
		draw: (...next: object[]) => {
			const drawn = next as unknown as OrderedExcalidrawElement[];
			const ids = new Set(drawn.map((el) => el.id));
			elements = [...elements.filter((el) => !ids.has(el.id)), ...drawn];
			session.handleChange();
		},
		get: (id: string) => elements.find((el) => el.id === id),
		has: () =>
			elements.filter((el) => !el.isDeleted).map((el) => `${el.id}${el.version}`),
	};
};

const share = async (start?: ReturnType<typeof shape>[]) => {
	const owner = createPerson("Ann", start);
	await owner.start();
	const links = owner.store.getState().share?.links;
	if (!links) throw new Error("not shared");
	const join = async (name: string, link: string) => {
		const guest = createPerson(name);
		void guest.join(link);
		await vi.waitFor(() => expect(guest.has()).toEqual(owner.has()));
		return guest;
	};
	return { owner, links, join };
};
const settle = () => new Promise((resolve) => setTimeout(resolve, 60));

afterEach(() => rooms.clear());

test("everyone ends up with the same canvas", async () => {
	const { owner, links, join } = await share([shape("a")]);
	const bo = await join("Bo", links.edit);
	const cy = await join("Cy", links.edit);

	bo.draw(shape("b"));
	owner.draw(shape("a", 2));
	cy.draw({ ...shape("c"), isDeleted: true }, shape("d"));

	await vi.waitFor(() => {
		for (const { has } of [owner, bo, cy])
			expect(has().toSorted()).toEqual(["a2", "b1", "d1"]);
	});
	expect(cy.store.getState().share).toMatchObject({ status: "live", people: 2 });
});

test("a view link shows the canvas but cannot change it", async () => {
	const { owner, links, join } = await share([shape("a")]);
	const viewer = await join("Vi", links.view);
	expect(viewer.store.getState().share?.canEdit).toBe(false);

	// Even an app that ignores this is turned down by the owner.
	viewer.store.setState({
		share: { role: "guest", status: "live", canEdit: true, people: 1 },
	});
	viewer.draw(shape("a", 5), shape("x"));
	await settle();
	expect(owner.has()).toEqual(["a1"]);
});

test("a change without a newer version still reaches everyone", async () => {
	const { owner, links, join } = await share([shape("a", 3)]);
	const guest = await join("Bo", links.edit);
	// An older version of the file came back on disk.
	owner.draw(shape("a", 1));
	await vi.waitFor(() => expect(guest.has()).toEqual(["a4"]));
});

test("a guest keeps their copy when sharing stops", async () => {
	const { owner, links, join } = await share([shape("a")]);
	const guest = await join("Bo", links.edit);
	owner.stop();
	await vi.waitFor(() => expect(guest.store.getState().share).toBeNull());
	expect(guest.has()).toEqual(["a1"]);
});

test("a wrong key opens nothing", async () => {
	const { owner, links } = await share([shape("a")]);
	const address = parseShareLink(links.edit)!;
	const wire = await transport.joinRoom(address.room);
	const onMessage = vi.fn<(message: Message) => void>();
	const onClose = vi.fn();
	const key = await importKey(createKey());
	openChannel(wire, [key], { onMessage, onClose }).send({ type: "hello", name: "Eve" });
	await vi.waitFor(() => expect(onClose).toHaveBeenCalled());
	expect(onMessage).not.toHaveBeenCalled();
	expect(owner.store.getState().share?.people).toBe(0);
});

test("someone with a link from before cannot enter once sharing starts again", async () => {
	const { owner, links } = await share([shape("a")]);
	const address = parseShareLink(links.edit)!;
	const late = openChannel(
		await transport.joinRoom(address.room),
		[await importKey(address.key)],
		{ onMessage: () => {}, onClose: () => {} },
	);
	owner.stop();
	await owner.start();
	late.send({ type: "hello", name: "Late" });
	await settle();
	expect(owner.store.getState().share?.people).toBe(0);
});

test("a field of the wrong kind is left out of a shape", async () => {
	const { owner, links, join } = await share([shape("a")]);
	const guest = await join("Bo", links.edit);
	guest.draw({ ...shape("b"), groupIds: 1, x: "1", y: 2, frameId: null });
	await vi.waitFor(() => expect(owner.has()).toEqual(["a1", "b1"]));
	expect(owner.get("b")).toEqual({ ...shape("b"), y: 2, frameId: null });
});

test("a change made right before leaving still reaches everyone", async () => {
	const { owner, links, join } = await share([shape("a")]);
	const guest = await join("Bo", links.edit);
	guest.draw(shape("b"));
	guest.stop();
	await vi.waitFor(() => expect(owner.has()).toEqual(["a1", "b1"]));
	expect(owner.store.getState().share?.people).toBe(0);
});

test("someone who leaves while still connecting is not counted", async () => {
	const { owner, links } = await share([shape("a")]);
	const guest = createPerson("Bo");
	void guest.join(links.edit);
	// The owner has let them in, and the answer is on its way.
	while (owner.store.getState().share?.people !== 1)
		await new Promise((resolve) => setImmediate(resolve));
	guest.stop();
	await settle();
	expect(owner.store.getState().share?.people).toBe(0);
});

test("a website runs only where someone chose to run it", async () => {
	const site = (version: number, mode: string, url = "https://example.com/") => ({
		...shape("s", version),
		type: "embeddable",
		width: 800,
		link: url,
		customData: { glassrune: { kind: "site", url, title: "", siteWidth: 800, mode } },
	});
	const modeOf = (person: ReturnType<typeof createPerson>) =>
		person.get("s")?.customData?.glassrune.mode;
	const { owner, links, join } = await share([site(1, "live") as never]);
	const guest = await join("Bo", links.edit);
	expect(modeOf(guest)).toBe("auto");

	guest.draw(site(2, "auto"));
	await vi.waitFor(() => expect(owner.has()).toEqual(["s2"]));
	expect(modeOf(owner)).toBe("live");

	guest.draw(site(3, "live", "https://other.example/"));
	await vi.waitFor(() => expect(owner.has()).toEqual(["s3"]));
	expect(modeOf(owner)).toBe("auto");
});

test("web and app links hold the same address, and only the key follows the #", () => {
	const address = { room: createRoom(), key: createKey() };
	expect(new URL(toShareLink(address)).pathname).toBe(`/collab/${address.room}`);
	for (const link of [toShareLink(address), toAppLink(address)])
		expect(parseShareLink(` ${link}\n`)).toEqual(address);
	expect(parseShareLink(toShareLink({ ...address, key: "short" }))).toBeNull();
});
