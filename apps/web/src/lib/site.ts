export const REPO = "https://github.com/nexzenhq/glassrune";
export const WRITER = "https://github.com/joelbqz/writer-computer";

export const description =
	"A markdown editor for macOS and Windows that works on your own folders of plain files, in a window made of glass.";

/** File names are fixed per channel, so these always point at the newest build.
 *  They match what .github/workflows/release.yml uploads. */
export const downloads = [
	{
		channel: "Stable",
		about: "Tested releases.",
		mac: `${REPO}/releases/latest/download/macos-arm64-Glassrune.dmg`,
		win: `${REPO}/releases/latest/download/win-x64-Glassrune-Setup.zip`,
	},
	{
		channel: "Nightly",
		about: "Newest changes first. Can break.",
		mac: `${REPO}/releases/download/nightly/canary-macos-arm64-Glassrune-canary.dmg`,
		win: `${REPO}/releases/download/nightly/canary-win-x64-Glassrune-Setup-canary.zip`,
	},
] as const;
