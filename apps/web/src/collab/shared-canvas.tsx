import "@excalidraw/excalidraw/index.css";
import "./shared-canvas.css";
import { useLayoutEffect, useRef, useState } from "react";
import { useBlocker } from "@tanstack/react-router";
import { createStore, useStore } from "zustand";
import {
	Excalidraw,
	getSceneVersion,
	MainMenu,
	MIME_TYPES,
	serializeAsJSON,
} from "@excalidraw/excalidraw";
import {
	createGoogleFontProvider,
	createGoogleFontResolver,
	GOOGLE_FONT_PROVIDER_KEY,
	registerFontResolvers,
} from "@excalidraw/excalidraw/fonts/google";
import type { ExcalidrawImperativeAPI, UIOptions } from "@excalidraw/excalidraw/types";
import {
	parseElementLink,
	toElementLink,
	type ShareAddress,
} from "@glassrune/canvas-share/links";
import { joinRoom, openRoom } from "@glassrune/canvas-share/peer";
import { createShareSession, type ShareUi } from "@glassrune/canvas-share/session";
import { Card } from "./card";

const FONT_PROVIDERS = { [GOOGLE_FONT_PROVIDER_KEY]: createGoogleFontProvider() };
registerFontResolvers({ [GOOGLE_FONT_PROVIDER_KEY]: createGoogleFontResolver() });

const UI_OPTIONS: Partial<UIOptions> = {
	// Opening another file would replace the canvas for everyone.
	canvasActions: { loadScene: false, toggleTheme: true },
};

/** Room for the toolbars, in pixels. */
const TOOLBAR_OFFSETS = { top: 96, right: 24, bottom: 72, left: 24 };
const goTo = (api: ExcalidrawImperativeAPI, id?: string) => {
	const target = api
		.getSceneElements()
		.filter((el) => !id || el.id === id || el.groupIds.includes(id));
	if (target.length > 0)
		api.setViewport({ target, fit: "scale-down", offsets: TOOLBAR_OFFSETS });
};

/** Changes with everything a saved copy holds. */
const versionOf = (api: ExcalidrawImperativeAPI) =>
	`${getSceneVersion(api.getSceneElements())} ${api.getAppState().viewBackgroundColor}`;

const saveCopy = (api: ExcalidrawImperativeAPI) => {
	const text = serializeAsJSON(
		api.getSceneElements(),
		api.getAppState(),
		api.getFiles(),
		"local",
	);
	const url = URL.createObjectURL(new Blob([text], { type: MIME_TYPES.excalidraw }));
	const link = document.createElement("a");
	link.href = url;
	link.download = "Shared canvas.excalidraw";
	link.click();
	setTimeout(() => URL.revokeObjectURL(url), 10_000);
};

export default function SharedCanvas({
	address,
	name,
	appLink,
}: {
	address: ShareAddress;
	name: string;
	appLink?: string | undefined;
}) {
	const [store] = useState(() =>
		createStore<ShareUi>(() => ({ share: null, following: null, background: "" })),
	);
	const [api, setApi] = useState<ExcalidrawImperativeAPI | null>(null);
	const sessionRef = useRef<ReturnType<typeof createShareSession> | null>(null);
	/** The background Excalidraw showed last, as it applies a new one a moment later. */
	const shownBackground = useRef("");
	const savedVersion = useRef("");
	const [hasCanvas, setHasCanvas] = useState(false);
	const [notice, setNotice] = useState("");
	const share = useStore(store, (s) => s.share);
	const following = useStore(store, (s) => s.following);

	// A layout effect, as the last edits must go out before Excalidraw empties its scene.
	useLayoutEffect(() => {
		if (!api) return;
		const session = createShareSession({
			api,
			store,
			transport: { openRoom, joinRoom },
			getName: () => name,
			setBackground: (background) => {
				store.setState({ background });
				api.updateScene({ appState: { viewBackgroundColor: background } });
			},
			onJoin: () => {
				setHasCanvas(true);
				goTo(api);
			},
			onNotice: setNotice,
			copyNote: "Save a copy to keep it.",
		});
		sessionRef.current = session;
		void session.join(address);

		const onHide = () => document.hidden && session.flush();
		document.addEventListener("visibilitychange", onHide);
		return () => {
			document.removeEventListener("visibilitychange", onHide);
			session.stop();
		};
	}, [api, address, name, store]);

	/** While not connected, the only copy of new changes is on this page. */
	const hasUnsaved = () => {
		if (!api?.getSceneElements().length) return false;
		if (store.getState().share?.status === "live") return false;
		return versionOf(api) !== savedVersion.current;
	};
	useBlocker({
		enableBeforeUnload: hasUnsaved,
		// Never settles to stay here: `true` would reload the page after a change to its address.
		shouldBlockFn: () =>
			hasUnsaved() && !confirm("Leave this canvas without saving a copy?")
				? new Promise<never>(() => {})
				: false,
	});

	const joinAgain = () => {
		setNotice("");
		void sessionRef.current?.join(address);
	};

	return (
		<div
			className="shared-canvas relative h-full"
			// Excalidraw replaces the canvas with a dropped one, unless Shift is held: then it
			// adds it.
			onDropCapture={({ nativeEvent }) =>
				Object.defineProperty(nativeEvent, "shiftKey", { value: true })
			}
		>
			<Excalidraw
				onInitialize={setApi}
				initialData={{ appState: { theme: "dark" } }}
				UIOptions={UI_OPTIONS}
				fontProviders={FONT_PROVIDERS}
				aiEnabled={false}
				handleKeyboardGlobally
				isCollaborating={share !== null}
				viewModeEnabled={!hasCanvas || share?.canEdit === false || undefined}
				generateLinkForSelection={toElementLink}
				onLinkOpen={(element, event) => {
					const id = element.link && parseElementLink(element.link);
					if (!id || !api) return;
					event.preventDefault();
					goTo(api, id);
				}}
				userToFollow={following}
				onUserFollow={(follow) => sessionRef.current?.handleFollow(follow)}
				onPointerUpdate={(update) => sessionRef.current?.handlePointer(update)}
				onScrollChange={() => sessionRef.current?.handleView()}
				onChange={(_, { viewBackgroundColor }) => {
					if (viewBackgroundColor !== shownBackground.current) {
						shownBackground.current = viewBackgroundColor;
						store.setState({ background: viewBackgroundColor });
					}
					sessionRef.current?.handleChange();
				}}
				renderTopRightUI={(isMobile) =>
					appLink && !isMobile ? (
						<a href={appLink} className="shared-canvas-app-link">
							Open in Glassrune
						</a>
					) : null
				}
			>
				<MainMenu>
					<MainMenu.DefaultItems.SaveAsImage />
					<MainMenu.DefaultItems.Export />
					<MainMenu.DefaultItems.SearchMenu />
					<MainMenu.DefaultItems.Help />
					<MainMenu.DefaultItems.ClearCanvas />
					<MainMenu.Separator />
					<MainMenu.ItemLink href="/">Get Glassrune</MainMenu.ItemLink>
					<MainMenu.Separator />
					<MainMenu.DefaultItems.ToggleTheme allowSystemTheme={false} />
					<MainMenu.DefaultItems.ChangeCanvasBackground />
				</MainMenu>
			</Excalidraw>
			{!hasCanvas && (
				<div className="absolute inset-0 z-10 bg-night">
					<Card title={share || !notice ? "Connecting..." : "Couldn't open the canvas"}>
						{share || !notice ? (
							<p aria-live="polite">The person sharing it needs to have it open.</p>
						) : (
							<>
								<p role="alert">{notice}</p>
								<button type="button" className="button w-fit" onClick={joinAgain}>
									Try again
								</button>
							</>
						)}
					</Card>
				</div>
			)}
			{hasCanvas && share?.status !== "live" && (
				<div
					role="status"
					className="absolute inset-x-4 top-20 z-10 mx-auto flex w-fit flex-wrap items-center gap-x-4 gap-y-2 rounded-2xl border border-line bg-pane px-5 py-3 text-sm text-frost shadow-xl"
				>
					{share ? "Connection lost. Trying again..." : notice}
					{!share && (
						<>
							<button
								type="button"
								className="cursor-pointer link"
								onClick={() => {
									if (!api) return;
									saveCopy(api);
									savedVersion.current = versionOf(api);
								}}
							>
								Save a copy
							</button>
							<button type="button" className="cursor-pointer link" onClick={joinAgain}>
								Join again
							</button>
						</>
					)}
				</div>
			)}
		</div>
	);
}
