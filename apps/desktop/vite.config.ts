/// <reference types="vitest/config" />
import { defineConfig } from "vite";
import react from "@vitejs/plugin-react";
import tailwindcss from "@tailwindcss/vite";
import { resolve } from "node:path";
import { excalidraw } from "@glassrune/canvas-share/vite";
import { electrobunViteAliases } from "./.hutch/devkit/api/config/electrobun-vite";

export default defineConfig({
	plugins: [
		react({
			jsxImportSource: "@welldone-software/why-did-you-render",
		}),
		tailwindcss(),
		excalidraw(),
	],
	resolve: {
		alias: [
			...electrobunViteAliases(resolve(__dirname, ".hutch/devkit")),
			{ find: /^@\//, replacement: `${resolve(__dirname, "src/mainview")}/` },
			{ find: /^@shared\//, replacement: `${resolve(__dirname, "shared")}/` },
		],
	},
	root: "src/mainview",
	clearScreen: false,
	build: {
		outDir: "../../dist",
		emptyOutDir: true,
	},
	server: {
		port: 5173,
		strictPort: true,
		fs: {
			// `shared/` lives outside the Vite root.
			allow: [resolve(__dirname)],
		},
	},
	test: {
		root: __dirname,
		environment: "node",
		include: ["tests/**/*.test.{ts,tsx}"],
	},
});
