import { memo, useCallback, useState } from "react";
import { HugeiconsIcon } from "@hugeicons/react";
import { GlobeIcon, PlayIcon } from "@hugeicons/core-free-icons";
import { useIsDark } from "@/hooks/use-theme";
import { useBoard } from "@/lib/canvas/board-store";
import { getPlayer, toShownPage } from "@/lib/canvas/players";
import { matchPicture, useSitePictures } from "@/lib/canvas/site-pictures";
import { radiusOf, type Underlay, type UnderlaySite } from "@/lib/canvas/underlay";
import { cn } from "@/lib/utils";

interface SiteCardProps {
	site: UnderlaySite;
	underlay: Underlay;
}

/**
 * One site under the canvas, placed and moved by the underlay. It shows how the
 * site last looked. A live one is behind the app, so its card gets out of the way.
 */
export const SiteCard = memo(function SiteCard({
	site: { id, data },
	underlay,
}: SiteCardProps) {
	const isInteractive = useBoard((board) => board.interactiveId === id);
	const isHinted = useBoard((board) => board.hintId === id);
	const status = useBoard((board) => board.sites[id]);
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
			style={{ borderRadius: radiusOf(data) }}
			className={cn(
				"pointer-events-none absolute overflow-hidden",
				!isShown &&
					"bg-[color-mix(in_srgb,var(--fg-base)_8%,var(--bg-base))] shadow-[0_4px_24px_-8px_rgb(0_0_0/45%)]",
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

/** The first picture that loads, trying them in order. */
const useFirstLoading = (sources: readonly (string | undefined)[]) => {
	const [failed, setFailed] = useState<readonly string[]>([]);
	const src = sources.find((source) => source && !failed.includes(source));
	const handleError = () => src && setFailed((known) => [...known, src]);
	return [src, handleError] as const;
};

/** A video's thumbnail, or how the site last looked here, else its icon and address. */
const SitePicture = ({ id, data }: UnderlaySite) => {
	const page = toShownPage(data, useIsDark());
	const thumbnail = getPlayer(data.url)?.thumbnail;
	const picture = useSitePictures((pictures) => matchPicture(pictures[id], page));
	const [src, handleError] = useFirstLoading([thumbnail, picture?.src]);

	if (!src) return <SiteFallback url={data.url} />;
	return (
		<>
			<img
				key={src}
				src={src}
				alt=""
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

/** The address as people write it: no protocol, no closing slash. */
const shortUrl = (url: string) => url.replace(/^https?:\/\//i, "").replace(/\/$/, "");

const SiteFallback = ({ url }: { url: string }) => {
	const { origin } = new URL(url);
	const [icon, handleError] = useFirstLoading([
		`${origin}/apple-touch-icon.png`,
		`${origin}/favicon.ico`,
	]);
	return (
		<div className="absolute inset-0 flex flex-col items-center justify-center gap-4 p-4 text-center text-[var(--text-muted)]">
			{icon ? (
				<img
					key={icon}
					src={icon}
					alt=""
					draggable={false}
					onError={handleError}
					className="size-16 rounded-xl object-contain"
				/>
			) : (
				<HugeiconsIcon icon={GlobeIcon} size={64} strokeWidth={1.2} />
			)}
			<p className="max-w-full truncate text-lg">{shortUrl(url)}</p>
		</div>
	);
};
