import { marked } from "marked";
import { channels, REPO } from "./data/siteData";

interface GitHubRelease {
	name: string | null;
	tag_name: string;
	html_url: string;
	published_at: string | null;
	prerelease: boolean;
	draft: boolean;
	body: string | null;
}

// Notes include pull request titles from anyone, so raw HTML is dropped and links
// may only go to web pages.
marked.use({
	renderer: { html: () => "" },
	walkTokens: (token) => {
		if (token.type !== "link" && token.type !== "image") return;
		if (!/^https?:/i.test(token.href)) token.href = "#";
	},
});

/** GitHub releases, read while the site builds, so a new release shows after the
 *  next deploy. Empty when GitHub can't be reached or the repo is private. */
async function getReleases() {
	try {
		const token = process.env.GITHUB_TOKEN;
		const response = await fetch(
			`https://api.github.com/repos${new URL(REPO).pathname}/releases?per_page=20`,
			{ headers: token ? { authorization: `Bearer ${token}` } : {} },
		);
		if (!response.ok) throw new Error(`GitHub answered ${response.status}`);
		const releases = (await response.json()) as GitHubRelease[];
		return releases
			.filter((release) => !release.draft)
			.map((release) => ({
				name: release.name || release.tag_name,
				url: release.html_url,
				published: release.published_at ? new Date(release.published_at) : null,
				isNightly: release.prerelease,
				html: marked.parse(release.body ?? "", { async: false }),
			}));
	} catch (error) {
		console.warn(`Could not load releases: ${String(error)}`);
		return [];
	}
}

/** Read once per build and shared by every page. */
export const releases = await getReleases();

/** Stable's links only work once there is a stable release, so until then the
 *  site offers Nightly alone. The first entry is the one to recommend. */
export const downloads = releases.some((release) => !release.isNightly)
	? [channels.stable, channels.nightly]
	: [channels.nightly];
