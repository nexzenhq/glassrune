import { copyFileSync, existsSync, mkdirSync, renameSync } from "node:fs";
import { dirname, join } from "node:path";

const APP_DATA_FILES = [
	"config",
	"preferences.json",
	"recent_files.json",
	"recent_workspaces.json",
	"sessions.json",
];

/** Where settings, recents and sessions live.
 *
 *  Electrobun gives every channel its own folder and uninstalling removes it, so
 *  released builds share one next to them. Switching channels then keeps
 *  everything. The first launch copies what an older version left in the
 *  channel's folder. */
export function resolveDataDir(channelDir: string, isRelease: boolean): string {
	if (!isRelease) return channelDir;
	const shared = join(dirname(channelDir), "data");
	if (existsSync(shared)) return shared;
	// Named last, so a crash halfway starts over instead of losing the rest.
	const incoming = `${shared}.incoming`;
	mkdirSync(incoming, { recursive: true });
	for (const name of APP_DATA_FILES) {
		const old = join(channelDir, name);
		if (existsSync(old)) copyFileSync(old, join(incoming, name));
	}
	renameSync(incoming, shared);
	return shared;
}
