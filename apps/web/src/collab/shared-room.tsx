import { lazy, Suspense, useState } from "react";
import { toAppLink, type ShareAddress } from "@glassrune/canvas-share/links";
import { Card } from "./card";

const SharedCanvas = lazy(() => import("./shared-canvas"));

const NAME_KEY = "glassrune.share-name";
/** Only macOS opens `glassrune://` links. An iPad says it is a Mac, but has touch. */
const canOpenApp = /Mac/.test(navigator.platform) && navigator.maxTouchPoints === 0;

/** Asks for a name first, so nobody joins by only following a link. */
export const SharedRoom = ({ address }: { address: ShareAddress }) => {
	const [name, setName] = useState(() => localStorage.getItem(NAME_KEY) ?? "");
	const [hasJoined, setHasJoined] = useState(false);
	const appLink = canOpenApp ? toAppLink(address) : undefined;

	if (hasJoined)
		return (
			<Suspense fallback={<Card title="Opening the canvas...">{null}</Card>}>
				<SharedCanvas address={address} name={name} appLink={appLink} />
			</Suspense>
		);

	return (
		<Card title="Join a shared canvas">
			<form
				className="grid gap-5"
				onSubmit={(event) => {
					event.preventDefault();
					localStorage.setItem(NAME_KEY, name);
					setHasJoined(true);
				}}
			>
				<label className="grid gap-2 text-sm">
					Your name
					<input
						value={name}
						maxLength={60}
						autoComplete="nickname"
						placeholder="Shown next to your cursor"
						onChange={(event) => setName(event.target.value)}
						className="h-11 rounded-xl border border-line bg-night px-4 text-base text-frost placeholder:text-haze/60"
					/>
				</label>
				<div className="flex flex-wrap items-center gap-3">
					<button type="submit" className="button cursor-pointer">
						Join in the browser
					</button>
					{appLink && (
						<a href={appLink} className="px-2 text-sm link">
							Open in Glassrune
						</a>
					)}
				</div>
			</form>
			<p className="text-sm">
				The canvas goes straight between your computers, encrypted. The people on it can
				see your IP address.{" "}
				<a href="/privacy#sharing" className="link">
					Privacy
				</a>
			</p>
			{!appLink && (
				<p className="text-sm">
					Have Glassrune? Copy this page's address and choose Join Shared Canvas there.
				</p>
			)}
		</Card>
	);
};
