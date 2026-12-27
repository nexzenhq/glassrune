import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, fontProviders } from "astro/config";

export default defineConfig({
	site: "https://glassrune.nexzen.sh",
	integrations: [sitemap()],
	// One URL per page: pages build to docs.html, served at /docs.
	trailingSlash: "never",
	build: { format: "file" },
	vite: { plugins: [tailwindcss()] },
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
