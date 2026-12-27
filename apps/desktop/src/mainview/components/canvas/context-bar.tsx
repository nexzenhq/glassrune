import { getPlayer } from "@/lib/canvas/players";
import { useBoard } from "@/lib/canvas/board-store";
import { Bar } from "./bar-button";
import { ContextBarArrange } from "./context-bar-arrange";
import { ContextBarSite } from "./context-bar-site";
import { ContextBarStyle } from "./context-bar-style";

/** Options for the selection or the active tool, above the bottom bar. */
export function ContextBar() {
	const controller = useBoard((board) => board.controller);
	const selection = useBoard((board) => board.selection);
	const style = useBoard((board) => board.style);
	const interactive = useBoard((board) => board.interactiveId !== "");
	const { site, ids } = selection;
	const [id] = ids;

	if (!controller || interactive || (!id && !style)) return null;
	// A player has no modes or widths to choose from.
	if (site && getPlayer(site.url)) return null;

	return (
		<Bar label="Selection options" className="flex-wrap justify-center">
			{site && id && <ContextBarSite id={id} site={site} controller={controller} />}
			{!site && style && (
				<ContextBarStyle
					style={style}
					imageFileId={selection.imageFileId}
					controller={controller}
				/>
			)}
			{ids.length > 1 && (
				<ContextBarArrange selection={selection} controller={controller} />
			)}
		</Bar>
	);
}
