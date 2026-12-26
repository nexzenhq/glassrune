export const REPO = "https://github.com/nexzenhq/glassrune";

/** Where each channel's builds are published. Electrobun bakes one build channel
 *  into the app ("stable" or "canary"); we call canary "nightly". */
export const RELEASE_CHANNELS = {
	stable: { build: "stable", url: `${REPO}/releases/latest/download` },
	nightly: { build: "canary", url: `${REPO}/releases/download/nightly` },
} as const;

export type ReleaseChannel = keyof typeof RELEASE_CHANNELS;

/** Our name for an Electrobun build channel. Dev builds have none. */
export const releaseChannelOf = (build: string): ReleaseChannel | null =>
	build === "stable" ? "stable" : build === "canary" ? "nightly" : null;
