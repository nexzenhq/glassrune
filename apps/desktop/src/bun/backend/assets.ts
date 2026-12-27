// Stand-in for Tauri's asset protocol (`convertFileSrc`). Electrobun's
// `views://` scheme only serves bundled files, so local images referenced
// from notes are served by a loopback-only HTTP server. Every URL carries a
// per-launch random token, so other local processes can't read files
// through it.

import { randomBytes } from "node:crypto";
import { statSync } from "node:fs";
import { isAbsolute } from "node:path";

export interface AssetServer {
	/** e.g. `http://127.0.0.1:53124/<token>`; append `/<encodeURIComponent(path)>`. */
	base: string;
	stop(): void;
}

export function startAssetServer(): AssetServer {
	const token = randomBytes(24).toString("hex");
	const server = Bun.serve({
		hostname: "127.0.0.1",
		port: 0,
		fetch(request) {
			if (request.method !== "GET" && request.method !== "HEAD") {
				return new Response("Method Not Allowed", { status: 405 });
			}
			const url = new URL(request.url);
			const prefix = `/${token}/`;
			if (!url.pathname.startsWith(prefix))
				return new Response("Not Found", { status: 404 });
			let path: string;
			try {
				path = decodeURIComponent(url.pathname.slice(prefix.length));
			} catch {
				return new Response("Bad Request", { status: 400 });
			}
			try {
				if (!isAbsolute(path) || !statSync(path).isFile()) {
					return new Response("Not Found", { status: 404 });
				}
			} catch {
				return new Response("Not Found", { status: 404 });
			}
			return new Response(Bun.file(path), {
				headers: {
					"Cache-Control": "no-cache",
					// The token keeps others out; a board reads the bytes of its images.
					"Access-Control-Allow-Origin": "*",
				},
			});
		},
	});
	return {
		base: `http://127.0.0.1:${server.port}/${token}`,
		stop: () => server.stop(true),
	};
}
