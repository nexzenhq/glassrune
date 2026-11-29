// Electrobun postBuild hook: add Writer's "Folder" document type to the
// bundle's Info.plist so folders can be dropped on the Dock icon or opened
// with "Open With". Electrobun's `fileAssociations` only takes extensions.
//
// Runs before signing (phase 6 will need to keep it that way).
import { existsSync, readdirSync, statSync } from "node:fs";
import { join, resolve } from "node:path";

const root = resolve(import.meta.dir, "..");
const PLIST_BUDDY = "/usr/libexec/PlistBuddy";

function bundles(): string[] {
  const fromEnv = [process.env.ELECTROBUN_APP_PATH, process.env.ELECTROBUN_BUNDLE_PATH].filter(
    (p): p is string => !!p && p.endsWith(".app") && existsSync(p),
  );
  if (fromEnv.length > 0) return fromEnv;
  const buildDir = join(root, "build");
  if (!existsSync(buildDir)) return [];
  return readdirSync(buildDir)
    .map((dir) => join(buildDir, dir))
    .filter((dir) => statSync(dir).isDirectory())
    .flatMap((dir) => readdirSync(dir).filter((n) => n.endsWith(".app")).map((n) => join(dir, n)));
}

function plist(path: string, command: string) {
  return Bun.spawnSync([PLIST_BUDDY, "-c", command, path], { stdout: "pipe", stderr: "pipe" });
}

if (process.platform !== "darwin") process.exit(0);

for (const app of bundles()) {
  const info = join(app, "Contents/Info.plist");
  if (!existsSync(info)) continue;
  if (plist(info, "Print :CFBundleDocumentTypes").exitCode !== 0) {
    plist(info, "Add :CFBundleDocumentTypes array");
  }
  const types = plist(info, "Print :CFBundleDocumentTypes").stdout.toString();
  if (types.includes("public.folder")) continue;
  const count = (types.match(/^ {4}Dict \{/gm) ?? []).length;
  const base = `:CFBundleDocumentTypes:${count}`;
  for (const command of [
    `Add ${base} dict`,
    `Add ${base}:CFBundleTypeName string Folder`,
    `Add ${base}:CFBundleTypeRole string Viewer`,
    `Add ${base}:LSHandlerRank string Alternate`,
    `Add ${base}:LSItemContentTypes array`,
    `Add ${base}:LSItemContentTypes:0 string public.folder`,
  ]) {
    const result = plist(info, command);
    if (result.exitCode !== 0) {
      console.error(`post-build: ${command} failed: ${result.stderr.toString().trim()}`);
      process.exit(1);
    }
  }
  console.log(`post-build: folder document type added to ${info}`);
}
