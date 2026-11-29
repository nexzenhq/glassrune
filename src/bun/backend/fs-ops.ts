// Port of Writer's `commands/fs.rs`.

import {
  closeSync,
  existsSync,
  mkdirSync,
  openSync,
  readFileSync,
  readSync,
  readdirSync,
  realpathSync,
  renameSync,
  rmSync,
  statSync,
  writeFileSync,
  writeSync,
  type Stats,
} from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, extname, join, relative, sep } from "node:path";
import type { DirEntry, FileContent, WriteResult } from "../../mainview/types/fs";
import { AppError } from "./errors";
import type { WorkspaceIgnore } from "./ignore";
import type { WindowState } from "./window-state";

/** The parts of a window's state the directory listing reads. */
export type ListingState = Pick<WindowState, "indexReady" | "dirsWithMarkdown" | "workspaceIgnore">;

const utf8 = new TextDecoder("utf-8", { fatal: true });

function secs(ms: number): number {
  return Math.floor(ms / 1000);
}

function statOrNull(path: string): Stats | null {
  try {
    return statSync(path);
  } catch {
    return null;
  }
}

export function modifiedTime(path: string): number {
  const st = statOrNull(path);
  return st ? secs(st.mtimeMs) : 0;
}

/** Birth time, falling back to mtime where the filesystem has none. */
export function createdTime(path: string): number {
  const st = statOrNull(path);
  if (!st) return 0;
  return secs(st.birthtimeMs > 0 ? st.birthtimeMs : st.mtimeMs);
}

function isMarkdownName(name: string): boolean {
  return extname(name) === ".md";
}

/** Title from YAML frontmatter `title:`, else a leading `# ` heading, read
 *  from the first 4 KB. */
export function extractTitle(path: string): string | null {
  let text: string;
  try {
    const fd = openSync(path, "r");
    try {
      const buf = Buffer.alloc(4096);
      const n = readSync(fd, buf, 0, 4096, 0);
      text = utf8.decode(buf.subarray(0, n));
    } finally {
      closeSync(fd);
    }
  } catch {
    return null;
  }

  const rest = text.startsWith("---\n")
    ? text.slice(4)
    : text.startsWith("---\r\n")
      ? text.slice(5)
      : null;
  if (rest !== null) {
    let endPos = rest.indexOf("\n---\n");
    if (endPos < 0) endPos = rest.indexOf("\n---\r\n");
    if (endPos >= 0) {
      for (const line of rest.slice(0, endPos).split("\n")) {
        const trimmed = line.trim();
        if (!trimmed.startsWith("title:")) continue;
        const value = trimmed.slice("title:".length).trim();
        let title = value;
        if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
          title = value.slice(1, -1);
        } else if (value.length >= 2 && value.startsWith("'") && value.endsWith("'")) {
          title = value.slice(1, -1);
        }
        if (title !== "") return title;
      }
      return extractLeadingH1(rest.slice(endPos + "\n---\n".length));
    }
  }
  return extractLeadingH1(text);
}

function extractLeadingH1(text: string): string | null {
  for (const raw of text.split("\n")) {
    const trimmed = raw.trim();
    if (trimmed === "") continue;
    if (trimmed.startsWith("# ")) {
      const title = trimmed.slice(2).trim();
      if (title !== "") return title;
    }
    return null;
  }
  return null;
}

type DirectoryContent = "markdown" | "empty" | "other";

function visibleEntries(path: string, ignore: WorkspaceIgnore | null) {
  return readdirSync(path, { withFileTypes: true }).filter(
    (entry) =>
      !entry.name.startsWith(".") &&
      !ignore?.isIgnored(join(path, entry.name), entry.isDirectory()),
  );
}

function wrapIo<T>(run: () => T): T {
  try {
    return run();
  } catch (error) {
    if (error instanceof AppError) throw error;
    throw AppError.io(error instanceof Error ? error.message : String(error));
  }
}

/** Folder-only trees count as empty (still shown, for authoring); any
 *  visible non-Markdown file makes it "other"; a Markdown file wins. */
function classifyDirectoryContent(path: string, ignore: WorkspaceIgnore | null): DirectoryContent {
  let content: DirectoryContent = "empty";
  for (const entry of visibleEntries(path, ignore)) {
    const entryPath = join(path, entry.name);
    if (entry.isFile()) {
      if (isMarkdownName(entry.name)) return "markdown";
      content = "other";
    } else if (entry.isDirectory()) {
      const child = classifyDirectoryContent(entryPath, ignore);
      if (child === "markdown") return "markdown";
      if (child === "other") content = "other";
    }
  }
  return content;
}

function directoryTreeIsEmpty(path: string, ignore: WorkspaceIgnore | null): boolean {
  for (const entry of visibleEntries(path, ignore)) {
    if (entry.isFile()) return false;
    if (entry.isDirectory() && !directoryTreeIsEmpty(join(path, entry.name), ignore)) return false;
  }
  return true;
}

export function directoryIsSidebarVisible(path: string, state: ListingState | null): boolean {
  return wrapIo(() => {
    if (state) {
      if (state.indexReady && state.dirsWithMarkdown.has(path)) return true;
      if (state.indexReady) return directoryTreeIsEmpty(path, state.workspaceIgnore);
      return classifyDirectoryContent(path, state.workspaceIgnore) !== "other";
    }
    return classifyDirectoryContent(path, null) !== "other";
  });
}

function byLowerName(a: DirEntry, b: DirEntry): number {
  const x = a.name.toLowerCase();
  const y = b.name.toLowerCase();
  return x < y ? -1 : x > y ? 1 : 0;
}

export function readDirectory(path: string, state: ListingState | null): DirEntry[] {
  if (!existsSync(path)) throw AppError.notFound(path);
  return wrapIo(() => {
    const ignore = state?.workspaceIgnore ?? null;
    const dirs: DirEntry[] = [];
    const files: DirEntry[] = [];

    for (const entry of readdirSync(path, { withFileTypes: true })) {
      const name = entry.name;
      if (name.startsWith(".")) continue;
      const entryPath = join(path, name);
      if (ignore?.isIgnored(entryPath, entry.isDirectory())) continue;

      if (entry.isDirectory()) {
        if (directoryIsSidebarVisible(entryPath, state)) {
          dirs.push({
            name,
            path: entryPath,
            is_dir: true,
            is_markdown: false,
            modified_at: modifiedTime(entryPath),
            created_at: createdTime(entryPath),
            title: null,
          });
        }
      } else if (entry.isFile() && isMarkdownName(name)) {
        files.push({
          name,
          path: entryPath,
          is_dir: false,
          is_markdown: true,
          modified_at: modifiedTime(entryPath),
          created_at: createdTime(entryPath),
          title: extractTitle(entryPath),
        });
      }
    }

    dirs.sort(byLowerName);
    files.sort(byLowerName);
    return [...dirs, ...files];
  });
}

export function readFile(path: string): FileContent {
  if (!existsSync(path)) throw AppError.notFound(path);
  return wrapIo(() => ({
    path,
    content: readFileSync(path, "utf8"),
    modified_at: modifiedTime(path),
  }));
}

/** Atomic write: temp file in the same directory, then rename. */
export function writeFile(path: string, content: string): WriteResult {
  return wrapIo(() => {
    const temp = join(dirname(path), `.~${randomUUID()}`);
    writeFileSync(temp, content);
    try {
      renameSync(temp, path);
    } catch (error) {
      rmSync(temp, { force: true });
      throw error;
    }
    return { path, modified_at: modifiedTime(path) };
  });
}

/** Case-insensitive `.md` check, as Writer's `markdown_file_entry`. */
export function markdownFileEntry(path: string): DirEntry | null {
  const st = statOrNull(path);
  if (!st?.isFile() || extname(path).toLowerCase() !== ".md") return null;
  return {
    name: basename(path),
    path,
    is_dir: false,
    is_markdown: true,
    modified_at: modifiedTime(path),
    created_at: createdTime(path),
    title: extractTitle(path),
  };
}

export function readRecentFiles(state: WindowState, limit: number, offset: number): DirEntry[] {
  return state
    .recentFilesSlice(offset, limit)
    .map((file) => markdownFileEntry(file.path))
    .filter((entry): entry is DirEntry => entry !== null);
}

function isWithin(root: string, path: string): boolean {
  const rel = relative(root, path);
  return rel === "" || (!rel.startsWith(`..${sep}`) && rel !== ".." && !rel.startsWith(sep));
}

export function readFileEntries(paths: string[], root: string): DirEntry[] {
  return paths
    .filter((path) => isWithin(root, path))
    .map((path) => markdownFileEntry(path))
    .filter((entry): entry is DirEntry => entry !== null);
}

export function createFile(path: string): FileContent {
  const defaultContent = "# ";
  return wrapIo(() => {
    mkdirSync(dirname(path), { recursive: true });
    let fd: number;
    try {
      fd = openSync(path, "wx");
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw AppError.alreadyExists(path);
      throw error;
    }
    try {
      writeSync(fd, defaultContent);
    } catch (error) {
      closeSync(fd);
      rmSync(path, { force: true });
      throw error;
    }
    closeSync(fd);
    return { path, content: defaultContent, modified_at: modifiedTime(path) };
  });
}

export function createDirectory(path: string): DirEntry {
  return wrapIo(() => {
    mkdirSync(dirname(path), { recursive: true });
    try {
      mkdirSync(path);
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "EEXIST") throw AppError.alreadyExists(path);
      throw error;
    }
    return {
      name: basename(path),
      path,
      is_dir: true,
      is_markdown: false,
      modified_at: modifiedTime(path),
      created_at: createdTime(path),
      title: null,
    };
  });
}

export type SidebarEntryKind = "file" | "folder";

function createSidebarCandidate(candidate: string, kind: SidebarEntryKind): DirEntry {
  if (kind === "folder") return createDirectory(candidate);
  createFile(candidate);
  const entry = markdownFileEntry(candidate);
  if (!entry) throw AppError.io("Created Markdown file is unreadable");
  return entry;
}

function canonical(path: string): string | null {
  try {
    return realpathSync(path);
  } catch {
    return null;
  }
}

/** Create "Untitled.md" / "Untitled Folder" under `parentPath`, numbering
 *  ("Untitled 2.md", ...) past existing names without overwriting. Before
 *  each attempt `guard` can reject the write (stale workspace). */
export function createSidebarEntry(
  parentPath: string,
  workspaceRoot: string,
  kind: SidebarEntryKind,
  guard: () => void = () => {},
): DirEntry {
  const root = canonical(workspaceRoot);
  if (!root) throw AppError.io(`No such file or directory: ${workspaceRoot}`);
  const parent = canonical(parentPath);
  if (!parent) throw AppError.notFound(parentPath);
  if (!statOrNull(parent)?.isDirectory() || !isWithin(root, parent)) {
    throw AppError.invalidPath(parentPath);
  }

  for (let suffix = 1; ; suffix++) {
    const numbered = (base: string) => (suffix === 1 ? base : `${base} ${suffix}`);
    const name = kind === "file" ? `${numbered("Untitled")}.md` : numbered("Untitled Folder");
    guard();
    const liveRoot = canonical(workspaceRoot);
    if (liveRoot !== root) {
      throw AppError.invalidPath("Workspace folder changed before the sidebar entry could be created");
    }
    const liveParent = canonical(parentPath);
    if (!liveParent) throw AppError.notFound(parentPath);
    if (!statOrNull(liveParent)?.isDirectory() || !isWithin(liveRoot, liveParent)) {
      throw AppError.invalidPath(parentPath);
    }
    try {
      return createSidebarCandidate(join(liveParent, name), kind);
    } catch (error) {
      if (error instanceof AppError && error.kind === "alreadyExists") continue;
      throw error;
    }
  }
}

export function renameEntry(oldPath: string, newPath: string) {
  if (!existsSync(oldPath)) throw AppError.notFound(oldPath);
  if (existsSync(newPath)) throw AppError.alreadyExists(newPath);
  wrapIo(() => renameSync(oldPath, newPath));
}

/** `trash` moves the entry to the system Trash (Electrobun's
 *  `Utils.moveToTrash` in the app). */
export function deleteEntry(path: string, trash: (path: string) => void) {
  if (!existsSync(path)) throw AppError.notFound(path);
  wrapIo(() => trash(path));
}

export function fileExists(path: string): boolean {
  return existsSync(path);
}
