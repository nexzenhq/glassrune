import sitemap from "@astrojs/sitemap";
import tailwindcss from "@tailwindcss/vite";
import { defineConfig, fontProviders } from "astro/config";

export default defineConfig({
	site: "https://glassrune.ardzero.dev",
	integrations: [sitemap()],
	// One URL per page: pages build to docs.html, served at /docs.
	trailingSlash: "never",
	build: { format: "file" },
	vite: { plugins: [tailwindcss()] },
	fonts: [
		{
			provider: fontProviders.fontsource(),
			name: "Familjen Grotesk",
			cssVariable: "--font-familjen",
			weights: ["400 700"],
			fallbacks: ["system-ui", "sans-serif"],
		},
	],
});
