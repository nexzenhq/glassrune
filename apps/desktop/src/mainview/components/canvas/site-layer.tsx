import { memo, useCallback, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { GlobeIcon, LinkSquare02Icon, PlayIcon } from "@hugeicons/core-free-icons";
import { useIsDark } from "@/hooks/use-theme";
import { useBoard } from "@/lib/canvas/board-store";
import type { SitesManager, UnderlaySite } from "@/lib/canvas/live";
import { getPlayer, radiusOf, toShownPage } from "@/lib/canvas/site-data";
import { matchPicture, useSitePictures } from "@/lib/canvas/site-pictures";
import { openUrl } from "@/lib/native";
import { cn } from "@/lib/utils";
import { keepCanvasFocus } from "./bar-ui";

const useFirstLoading = (sources: readonly (string | undefined)[]) => {
	const [failed, setFailed] = useState<readonly string[]>([]);
	const src = sources.find((s) => s && !failed.includes(s));
	return [src, () => src && setFailed((known) => [...known, src])] as const;
};

/** One site under the canvas, showing its snapshot/fallback until live. */
export const SiteCard = memo(function SiteCard({
	site: { id, data },
	underlay,
}: {
	site: UnderlaySite;
	underlay: SitesManager;
}) {
	const isInteractive = useBoard((b) => b.interactiveId === id);
	const isHinted = useBoard((b) => b.hintId === id);
	const status = useBoard((b) => b.sites[id]);
	const isShown = status === "loaded" || status === "reloading";
	const setNode = useCallback(
		(node: HTMLDivElement | null) => (node ? underlay.setNode(id, node) : undefined),
		[id, underlay],
	);

	return (
		<div
			ref={setNode}
			data-site={id}
			data-status={status}
			style={{ borderRadius: radiusOf(data), contentVisibility: "auto" }}
			className={cn(
				"pointer-events-none absolute top-0 left-0 overflow-hidden",
				!isShown &&
					"bg-[color-mix(in_srgb,var(--fg-base)_8%,var(--bg-base))] ring-1 ring-black/15",
				isInteractive && "outline-3 outline-[var(--accent)]",
			)}
		>
			{!isShown && <SitePicture id={id} data={data} />}
			{(status === "loading" || status === "reloading") && (
				<span className="absolute inset-x-0 top-0 h-1 animate-pulse bg-[var(--accent)]" />
			)}
			{status === "failed" && (
				<p className="absolute inset-x-0 bottom-0 bg-black/70 px-3 py-2 text-center text-sm text-white">
					This site couldn't be loaded. Right-click it to try again.
				</p>
			)}
			{isHinted && (
				<span className="absolute top-1/2 left-1/2 -translate-1/2 rounded-md bg-black/60 px-3 py-1.5 text-xs font-semibold whitespace-nowrap text-white">
					Click to interact
				</span>
			)}
		</div>
	);
});

const SitePicture = ({ id, data }: UnderlaySite) => {
	const page = toShownPage(data, useIsDark());
	const thumbnail = getPlayer(data.url)?.thumbnail;
	const picture = useSitePictures((pics) => matchPicture(pics[id], page));
	const [src, handleError] = useFirstLoading([thumbnail, picture?.src]);
	const { origin } = new URL(data.url);
	const [icon, iconError] = useFirstLoading(
		src ? [] : [`${origin}/apple-touch-icon.png`, `${origin}/favicon.ico`],
	);

	if (!src) {
		return (
			<div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-4 text-center text-[var(--text-muted)]">
				{icon ? (
					<img
						key={icon}
						src={icon}
						alt=""
						loading="lazy"
						decoding="async"
						draggable={false}
						onError={iconError}
						className="size-16 rounded-xl object-contain"
					/>
				) : (
					<HugeiconsIcon icon={GlobeIcon} size={64} strokeWidth={1.2} />
				)}
				<p className="max-w-full truncate text-lg">
					{data.url.replace(/^https?:\/\//i, "").replace(/\/$/, "")}
				</p>
			</div>
		);
	}
	return (
		<>
			<img
				key={src}
				src={src}
				alt=""
				loading="lazy"
				decoding="async"
				draggable={false}
				onError={handleError}
				className={cn(
					"absolute top-0 left-0 w-full max-w-none",
					thumbnail ? "h-full object-cover" : "h-auto",
				)}
			/>
			{thumbnail && (
				<span className="absolute top-1/2 left-1/2 flex size-12 -translate-1/2 items-center justify-center rounded-full bg-black/60 text-white">
					<HugeiconsIcon icon={PlayIcon} size={20} fill="currentColor" />
				</span>
			)}
		</>
	);
};

/** Corner "open in browser" buttons above the canvas, forwarding wheel events. */
export function SiteLinks({
	sites,
	underlay,
}: {
	sites: readonly UnderlaySite[];
	underlay: SitesManager;
}) {
	const clickable = useBoard(({ tool }) => tool === "selection" || tool === "hand");
	const setLayer = useCallback(
		(layer: HTMLDivElement | null) => {
			if (!layer) return;
			const onWheel = (event: WheelEvent) => {
				event.preventDefault();
				layer
					.closest(".glassrune-canvas")
					?.querySelector("canvas.interactive")
					?.dispatchEvent(new WheelEvent("wheel", event));
			};
			layer.addEventListener("wheel", onWheel, { passive: false });
			const remove = underlay.addLayer(layer);
			return () => {
				layer.removeEventListener("wheel", onWheel);
				remove();
			};
		},
		[underlay],
	);

	if (sites.length === 0) return null;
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

const SiteLink = memo(function SiteLink({
	site: { id, data },
	clickable,
	underlay,
}: {
	site: UnderlaySite;
	clickable: boolean;
	underlay: SitesManager;
}) {
	const setNode = useCallback(
		(node: HTMLDivElement | null) =>
			node ? underlay.setNode(id, node, { isClipped: false }) : undefined,
		[id, underlay],
	);
	const label = `Open ${data.title || data.url} in the browser`;
	return (
		<div ref={setNode} className="absolute top-0 left-0">
			<button
				type="button"
				aria-label={label}
				title={label}
				data-site-link
				onMouseDown={keepCanvasFocus}
				onDoubleClick={(e) => e.stopPropagation()}
				onClick={() => void openUrl(data.url)}
				className={cn(
					"absolute bottom-full left-full mb-[calc(8px/var(--zoom))] ml-[calc(8px/var(--zoom))] p-1 text-[var(--text-muted)] transition-colors hover:text-[var(--accent)]",
					clickable && "pointer-events-auto",
				)}
			>
				<HugeiconsIcon icon={LinkSquare02Icon} size={20} strokeWidth={1.8} />
			</button>
		</div>
	);
});
