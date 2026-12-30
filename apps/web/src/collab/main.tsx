/** The part of the website that opens shared canvases, at /collab/<room>#<key>. */
import { createRoot } from "react-dom/client";
import {
	createRootRoute,
	createRoute,
	createRouter,
	RouterProvider,
} from "@tanstack/react-router";
import { toShareAddress } from "@glassrune/canvas-share/links";
import { Card } from "./card";
import { SharedRoom } from "./shared-room";

declare global {
	interface Window {
		EXCALIDRAW_ASSET_PATH?: string;
	}
}
// Read when Excalidraw loads, which is after someone joins.
window.EXCALIDRAW_ASSET_PATH = `${location.origin}/assets/excalidraw/`;

const NoCanvas = () => (
	<Card title="This link doesn't open a canvas">
		<p>
			Part of it may be missing. Ask for the link again, and copy all of it, with the part
			after the #.
		</p>
	</Card>
);

const rootRoute = createRootRoute({ notFoundComponent: NoCanvas });
const indexRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/",
	component: NoCanvas,
});
const roomRoute = createRoute({
	getParentRoute: () => rootRoute,
	path: "/$room",
	component: function Room() {
		const { room } = roomRoute.useParams();
		const { hash } = roomRoute.useMatch({ select: () => location });
		const address = toShareAddress(room, hash.slice(1));
		return address ? <SharedRoom key={address.key} address={address} /> : <NoCanvas />;
	},
});
const router = createRouter({
	routeTree: rootRoute.addChildren([indexRoute, roomRoute]),
	basepath: "/collab",
});

declare module "@tanstack/react-router" {
	interface Register {
		router: typeof router;
	}
}

const root = document.getElementById("collab");
if (root) createRoot(root).render(<RouterProvider router={router} />);
