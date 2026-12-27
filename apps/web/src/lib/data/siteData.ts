import type { TSiteData, TtwitterMetaData, TMetadataIcons, TLink } from "~/types";

// Edit public/site.webmanifest to change the install name, icons and colours.
export const siteData: TSiteData = {
	name: "Glassrune: plain markdown files, behind glass",
	shortName: "Glassrune",
	publisher: "glassrune.nexzen.sh",
	baseUrl: import.meta.env.SITE, // set in astro.config.ts
	description:
		"A free, open-source markdown editor for macOS and Windows that works on your own folders of plain files, in a window made of glass.",
	// regenerate with `bun run generate:og`
	ogImage: {
		src: "/ogImage.webp",
		alt: "The Glassrune window over glowing runes.",
		width: 2400,
		height: 1260,
	},
	metadata_color: { light: "#0b0d1a", dark: "#0b0d1a" },
	author: { name: "Ardzero", url: "https://ardzero.com" },
	keywords: [
		"Glassrune",
		"markdown editor",
		"macOS markdown editor",
		"Windows markdown editor",
		"local notes",
		"plain text notes",
		"open source",
	],
	robotsDefault: { index: true, follow: true },
};

// regenerate with `bun run generate:icons` from public/favicon.svg
export const icons: TMetadataIcons = {
	icon: [
		{ url: "/favicon.svg", type: "image/svg+xml" },
		{ url: "/favicons/favicon.ico", sizes: "any" },
		{ url: "/favicons/favicon-32x32.png", sizes: "32x32", type: "image/png" },
		{ url: "/favicons/favicon-48x48.png", sizes: "48x48", type: "image/png" },
	],
	shortcut: "/favicons/favicon.ico",
	apple: [{ url: "/favicons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
};

// Defaults; a route can override them.
export const twitterMetaData: TtwitterMetaData = {
	card: "summary_large_image",
	title: siteData.name,
	description: siteData.description,
	image: siteData.ogImage.src,
	creator: "@ardzero_",
};

export const REPO = "https://github.com/nexzenhq/glassrune";
export const WRITER = "https://github.com/joelbqz/writer-computer";

/** File names are fixed per channel, so these always point at the newest build.
 *  They match what .github/workflows/release.yml uploads. */
export const channels = {
	stable: {
		label: "Stable",
		about: "Tested releases.",
		mac: `${REPO}/releases/latest/download/macos-arm64-Glassrune.dmg`,
		win: `${REPO}/releases/latest/download/win-x64-Glassrune-Setup.zip`,
	},
	nightly: {
		label: "Nightly",
		about: "Newest changes first. Can break.",
		mac: `${REPO}/releases/download/nightly/canary-macos-arm64-Glassrune-canary.dmg`,
		win: `${REPO}/releases/download/nightly/canary-win-x64-Glassrune-Setup-canary.zip`,
	},
};

export const navLinks: TLink[] = [
	{ label: "Docs", href: "/docs" },
	{ label: "What's new", href: "/whats-new" },
	{ label: "Privacy", href: "/privacy" },
];

export const footerLinks: { title: string; links: TLink[] }[] = [
	{
		title: "Product",
		links: [
			{ label: "Download", href: "/#download" },
			{ label: "What's new", href: "/whats-new" },
			{ label: "Privacy", href: "/privacy" },
		],
	},
	{
		title: "Resources",
		links: [
			{ label: "Docs", href: "/docs" },
			{ label: "Source code", href: REPO, external: true },
			{ label: "Report a bug", href: `${REPO}/issues/new`, external: true },
		],
	},
];
