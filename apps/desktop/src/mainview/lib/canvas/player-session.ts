/** How the players of a board are used: a click on their middle, as in Excalidraw. */
import type { ExcalidrawElement } from "@excalidraw/excalidraw/element/types";
import { toSite } from "./item-data";
import { getPlayer } from "./players";

/** Until then a click is not passed on: it may be a double click's second. */
const OPEN_DELAY_MS = 300;
const DRAG_DISTANCE = 4;

interface PlayerSessionOptions {
	root: HTMLElement;
	/** The topmost element under the pointer, if one can be picked there. */
	getPointed: (
		event: PointerEvent,
	) => { element: ExcalidrawElement; x: number; y: number } | null;
	isInteracting: () => boolean;
	setHint: (id: string) => void;
	toggle: (id: string) => void;
	interact: (id: string) => void;
}

export const createPlayerSession = ({
	root,
	getPointed,
	isInteracting,
	setHint,
	toggle,
	interact,
}: PlayerSessionOptions) => {
	let pressedAt = { clientX: 0, clientY: 0 };
	let dragged = false;
	let activatedAt = 0;
	let openTimer: ReturnType<typeof setTimeout> | undefined;

	const hideHint = () => setHint("");

	const cancelOpening = () => {
		clearTimeout(openTimer);
		openTimer = undefined;
	};

	const handlePress = ({ clientX, clientY }: PointerEvent) => {
		// Pressed elsewhere before it opened.
		cancelOpening();
		pressedAt = { clientX, clientY };
		dragged = false;
	};

	/**
	 * The player a click would use: the topmost thing under the pointer, in its
	 * middle third, and not one that is used already.
	 */
	const getHintId = (event: PointerEvent) => {
		if (event.altKey || event.shiftKey || event.metaKey || event.ctrlKey) return "";
		if (openTimer !== undefined || isInteracting()) return "";
		const pointed = getPointed(event);
		if (!pointed) return "";
		const { element, x, y } = pointed;
		if (!getPlayer(toSite(element)?.url ?? "")) return "";
		const isMiddle =
			Math.abs(x - element.x - element.width / 2) <= element.width / 6 &&
			Math.abs(y - element.y - element.height / 2) <= element.height / 6;
		return isMiddle ? element.id : "";
	};

	root.addEventListener("pointerdown", handlePress, true);

	return {
		hideHint,
		cancelOpening,
		/** A click on a player's middle. */
		handleClick: (id: string) => {
			// Excalidraw counts a quick drag as a click.
			if (dragged) return;
			// The second click of a double click, which opened it already.
			if (Date.now() - activatedAt < OPEN_DELAY_MS) return;
			activatedAt = Date.now();
			toggle(id);
			cancelOpening();
			hideHint();
			openTimer = setTimeout(() => {
				openTimer = undefined;
				interact(id);
			}, OPEN_DELAY_MS);
		},
		handlePointerMove: (event: PointerEvent) => {
			if (event.buttons === 0) {
				setHint(getHintId(event));
				return;
			}
			hideHint();
			dragged ||=
				Math.hypot(event.clientX - pressedAt.clientX, event.clientY - pressedAt.clientY) >
				DRAG_DISTANCE;
		},
		destroy: () => {
			cancelOpening();
			root.removeEventListener("pointerdown", handlePress, true);
		},
	};
};
