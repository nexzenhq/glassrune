// Port of Writer's `commands/search.rs`: the workspace Markdown index walk,
// fuzzy (substring) search over it, and find-by-basename.
//
// The walk mirrors the Rust `ignore::WalkBuilder` defaults Writer used:
// hidden entries skipped, `node_modules` skipped, `.ignore` files always
// honoured, and `.gitignore` / `.git/info/exclude` / the global git excludes
// file honoured only inside a git repository (`require_git`), including
// `.gitignore` files in parent directories up to the repository root.

import { existsSync, readFileSync, statSync } from "node:fs";
import { readdir } from "node:fs/promises";
import { homedir } from "node:os";
import { dirname, join, relative, sep } from "node:path";
import type { Ignore } from "ignore";
import type { SearchResult } from "../../mainview/types/fs";
import { modifiedTime } from "./fs-ops";
import { loadGitignoreFile, matchScoped } from "./ignore";
import type { CancelToken, IndexedFile } from "./window-state";

interface Scoped {
  scope: string;
  matcher: Ignore;
}

function findRepoRoot(start: string): string | null {
  let dir = start;
  for (;;) {
    if (existsSync(join(dir, ".git"))) return dir;
    const parent = dirname(dir);
    if (parent === dir) return null;
    dir = parent;
  }
}

function xdgConfigHome(): string {
  const xdg = process.env.XDG_CONFIG_HOME;
  return xdg && xdg !== "" ? xdg : join(homedir(), ".config");
}

/** `core.excludesFile` from a git config file, tilde-expanded. */
function excludesFileFrom(configPath: string): string | null {
  let text: string;
  try {
    text = readFileSync(configPath, "utf8");
  } catch {
    return null;
  }
  let inCore = false;
  let found: string | null = null;
  for (const raw of text.split("\n")) {
    const line = raw.replace(/[#;].*$/, "").trim();
    const section = line.match(/^\[\s*([^\]\s]+)[^\]]*\]$/);
    if (section) {
      inCore = section[1].toLowerCase() === "core";
      continue;
    }
    const kv = inCore ? line.match(/^excludesfile\s*=\s*(.*)$/i) : null;
    if (kv) found = kv[1].trim().replace(/^"(.*)"$/, "$1");
  }
  if (!found) return null;
  return found.startsWith("~/") ? join(homedir(), found.slice(2)) : found;
}

/** Git's global excludes file: `core.excludesFile` from ~/.gitconfig, then
 *  $XDG_CONFIG_HOME/git/config (git reads ~/.gitconfig last, so it wins),
 *  else the default $XDG_CONFIG_HOME/git/ignore. */
export function globalExcludesFile(): string {
  return (
    excludesFileFrom(join(homedir(), ".gitconfig")) ??
    excludesFileFrom(join(xdgConfigHome(), "git", "config")) ??
    join(xdgConfigHome(), "git", "ignore")
  );
}

function matchersFor(dir: string, inRepo: boolean): Scoped[] {
  const found: Scoped[] = [];
  const names = inRepo ? [".gitignore", ".ignore"] : [".ignore"];
  for (const name of names) {
    const file = join(dir, name);
    try {
      if (!statSync(file).isFile()) continue;
    } catch {
      continue;
    }
    const matcher = loadGitignoreFile(file);
    if (matcher) found.push({ scope: dir, matcher });
  }
  return found;
}

/** Matchers that apply at `root` before its own: repo-wide excludes and
 *  parent `.gitignore` files, shallowest first. */
function rootMatchers(root: string): { inRepo: boolean; stack: Scoped[] } {
  const repo = findRepoRoot(root);
  if (!repo) return { inRepo: false, stack: [] };
  const stack: Scoped[] = [];
  for (const file of [globalExcludesFile(), join(repo, ".git", "info", "exclude")]) {
    const matcher = existsSync(file) ? loadGitignoreFile(file) : null;
    if (matcher) stack.push({ scope: repo, matcher });
  }
  const chain: string[] = [];
  for (let dir = dirname(root); ; dir = dirname(dir)) {
    if (relative(repo, dir).startsWith("..")) break;
    chain.unshift(dir);
    if (dir === repo || dirname(dir) === dir) break;
  }
  for (const dir of chain) stack.push(...matchersFor(dir, true));
  return { inRepo: true, stack };
}

/** Deepest matcher decides (git precedence); later entries are deeper. */
function isIgnored(stack: Scoped[], path: string, isDir: boolean): boolean {
  for (let i = stack.length - 1; i >= 0; i--) {
    const match = matchScoped(stack[i].matcher, stack[i].scope, path, isDir);
    if (match === "ignore") return true;
    if (match === "whitelist") return false;
  }
  return false;
}

/** Walk visible, non-ignored files under `root`, calling `onFile` for each.
 *  Yields to the event loop between directories and stops early when
 *  `cancel.cancelled` flips. */
async function walk(
  root: string,
  cancel: CancelToken,
  onFile: (path: string, name: string) => void,
): Promise<void> {
  const { inRepo, stack: base } = rootMatchers(root);

  const visit = async (dir: string, stack: Scoped[]) => {
    if (cancel.cancelled) return;
    const scoped = [...stack, ...matchersFor(dir, inRepo)];
    let entries;
    try {
      entries = await readdir(dir, { withFileTypes: true });
    } catch {
      return;
    }
    for (const entry of entries) {
      if (cancel.cancelled) return;
      if (entry.name.startsWith(".")) continue;
      const path = join(dir, entry.name);
      if (entry.isDirectory()) {
        if (entry.name === "node_modules") continue;
        if (isIgnored(scoped, path, true)) continue;
        await visit(path, scoped);
      } else if (entry.isFile()) {
        if (isIgnored(scoped, path, false)) continue;
        onFile(path, entry.name);
      }
    }
  };

  await visit(root, base);
}

export async function indexWorkspace(root: string, cancel: CancelToken): Promise<IndexedFile[]> {
  const files: IndexedFile[] = [];
  await walk(root, cancel, (path, name) => {
    if (!name.endsWith(".md")) return;
    files.push({
      path,
      relativePath: relative(root, path),
      name,
      modifiedAt: modifiedTime(path),
    });
  });
  return files;
}

/** Case-insensitive basename lookup; the shallowest match wins, ties broken
 *  lexicographically. */
export async function findFileByName(root: string, fileName: string): Promise<string | null> {
  const target = fileName.toLowerCase();
  const matches: string[] = [];
  await walk(root, { cancelled: false }, (path, name) => {
    if (name.toLowerCase() === target) matches.push(path);
  });
  const depth = (p: string) => p.split(sep).length;
  matches.sort((a, b) => depth(a) - depth(b) || (a < b ? -1 : a > b ? 1 : 0));
  return matches[0] ?? null;
}

const encoder = new TextEncoder();
const byteLength = (s: string) => encoder.encode(s).length;

/** Substring search over relative paths, trying the query as typed, with
 *  spaces as hyphens and with hyphens as spaces. Filename matches beat
 *  directory matches, earlier beats later, shorter paths tiebreak. */
export function fuzzySearch(query: string, index: IndexedFile[], limit: number): SearchResult[] {
  if (query === "") return [];
  const normalized = query.toLowerCase();
  const needles = [normalized];
  for (const variant of [normalized.split(" ").join("-"), normalized.split("-").join(" ")]) {
    if (!needles.includes(variant)) needles.push(variant);
  }

  const results: SearchResult[] = [];
  for (const file of index) {
    const haystack = file.relativePath.toLowerCase();
    let best: { start: number; needle: string } | null = null;
    for (const needle of needles) {
      const start = haystack.indexOf(needle);
      if (start >= 0 && (best === null || start < best.start)) best = { start, needle };
    }
    if (!best) continue;

    // Rust scores in UTF-8 byte offsets and reports char indices.
    const byteStart = byteLength(haystack.slice(0, best.start));
    // Spreading a string counts code points, not UTF-16 units.
    // oxlint-disable-next-line unicorn/no-useless-spread
    const charStart = [...haystack.slice(0, best.start)].length;
    const charLen = [...best.needle].length;
    const slash = file.relativePath.lastIndexOf("/");
    const filenameStartBytes = slash >= 0 ? byteLength(file.relativePath.slice(0, slash + 1)) : 0;

    let score = 0;
    if (byteStart >= filenameStartBytes) score += 1_000_000;
    score += Math.max(0, 10_000 - byteStart);
    score += Math.max(0, 1_000 - Math.min([...file.relativePath].length, 1_000));

    results.push({
      path: file.path,
      filename: file.name,
      relative_path: file.relativePath,
      score,
      match_indices: Array.from({ length: charLen }, (_, i) => charStart + i),
    });
  }

  // Stable sort keeps index order among equal scores, like Rust's sort_by.
  results.sort((a, b) => b.score - a.score);
  return results.slice(0, limit);
}
