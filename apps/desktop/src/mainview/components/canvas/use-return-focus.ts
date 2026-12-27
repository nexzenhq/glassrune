import { useBoard } from "@/lib/canvas/board-store";

/** The canvas gets the keyboard back when a menu closes. */
export const useReturnFocus = () => {
	const controller = useBoard((board) => board.controller);
	return () => {
		controller?.focus();
		return false;
	};
};
