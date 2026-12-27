import { useCallback } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { LinkSquare02Icon } from "@hugeicons/core-free-icons";
import { useBoard } from "@/lib/canvas/board-store";
import type { Underlay, UnderlaySite } from "@/lib/canvas/underlay";
import { openUrl } from "@/lib/native";
import { cn } from "@/lib/utils";
import { keepCanvasFocus } from "./bar-button";

/** Tools that draw must be able to start under a link. */
const POINTING_TOOLS = new Set(["selection", "hand"]);

interface SiteLinksProps {
	sites: readonly UnderlaySite[];
	underlay: Underlay;
}

/**
 * An "open in the browser" icon at each site's corner. Above the canvas, so it
 * can be clicked, in a layer that moves and zooms with the sites.
 */
export function SiteLinks({ sites, underlay }: SiteLinksProps) {
	const clickable = useBoard(({ tool }) => POINTING_TOOLS.has(tool));

	const setLayer = useCallback(
		(layer: HTMLDivElement | null) => {
			if (!layer) return;
			// Scrolling over a link pans and zooms the canvas under it.
			const handleWheel = (event: WheelEvent) => {
				event.preventDefault();
				layer
					.closest(".glassrune-canvas")
					?.querySelector("canvas.interactive")
					?.dispatchEvent(new WheelEvent("wheel", event));
			};
			layer.addEventListener("wheel", handleWheel, { passive: false });
			const removeLayer = underlay.addLayer(layer);
			return () => {
				layer.removeEventListener("wheel", handleWheel);
				removeLayer();
			};
		},
		[underlay],
	);

	return (
		<div className="pointer-events-none absolute inset-0 z-10 overflow-hidden">
			<div ref={setLayer} className="absolute top-0 left-0 size-0 origin-top-left">
				{sites.map((site) => (
					<SiteLink key={site.id} site={site} clickable={clickable} underlay={underlay} />
				))}
			</div>
		</div>
	);
}

interface SiteLinkProps {
	site: UnderlaySite;
	clickable: boolean;
	underlay: Underlay;
}

const SiteLink = ({ site: { id, data }, clickable, underlay }: SiteLinkProps) => {
	const setNode = useCallback(
		(node: HTMLDivElement | null) =>
			node ? underlay.setNode(id, node, { isClipped: false }) : undefined,
		[id, underlay],
	);
	const label = `Open ${data.title || data.url} in the browser`;

	return (
		<div ref={setNode} className="absolute">
			<button
				type="button"
				aria-label={label}
				title={label}
				data-site-link
				onMouseDown={keepCanvasFocus}
				onDoubleClick={(event) => event.stopPropagation()}
				onClick={() => void openUrl(data.url)}
				className={cn(
					// Clear of the corner's resize handle, whose size is the same at any zoom.
					"absolute bottom-full left-full mb-[calc(8px/var(--zoom))] ml-[calc(8px/var(--zoom))] p-1 text-[var(--text-muted)] transition-colors hover:text-[var(--accent)]",
					clickable && "pointer-events-auto",
				)}
			>
				<HugeiconsIcon icon={LinkSquare02Icon} size={20} strokeWidth={1.8} />
			</button>
		</div>
	);
};
