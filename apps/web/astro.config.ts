import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { excalidraw } from "@glassrune/canvas-share/vite";
import type { AstroIntegration } from "astro";
import { defineConfig, fontProviders } from "astro/config";

/** Serves every shared canvas with one page while developing. `vercel.json` does it live. */
const collabPage: AstroIntegration = {
	name: "collab-page",
	hooks: {
		"astro:server:setup": ({ server }) => {
			server.middlewares.use((request, _, next) => {
				if (request.url?.startsWith("/collab/")) request.url = "/collab";
				next();
			});
		},
	},
};

export default defineConfig({
	site: "https://glassrune.nexzen.sh",
	integrations: [sitemap({ filter: (page) => !page.endsWith("/collab") }), collabPage],
	// One URL per page: pages build to docs.html, served at /docs.
	trailingSlash: "never",
	build: { format: "file" },
	vite: { plugins: [tailwindcss(), excalidraw()] },
	fonts: [
		{
			provider: fontProviders.fontsource(),
			name: "Sora",
			cssVariable: "--font-sora",
			weights: ["300 800"],
			fallbacks: ["sans-serif"],
		},
		{
			provider: fontProviders.fontsource(),
			name: "Bricolage Grotesque",
			cssVariable: "--font-bricolage",
			weights: ["200 800"],
			fallbacks: ["sans-serif"],
		},
	],
});
