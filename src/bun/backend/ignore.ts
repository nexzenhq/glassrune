// Port of Writer's `ignore.rs`: a per-workspace gitignore matcher built from
// every `.gitignore` below the root, each scoped to its own directory, with
// `node_modules` / `.git` always hidden.

import { readFileSync, readdirSync, statSync } from "node:fs";
import { basename, join, relative, sep } from "node:path";
import ignore, { type Ignore } from "ignore";

interface ScopedGitignore {
  scope: string;
  depth: number;
  matcher: Ignore;
}

function depthOf(path: string): number {
  return path.split(sep).filter(Boolean).length;
}

export function loadGitignoreFile(path: string): Ignore | null {
  try {
    return ignore({ allowRelativePaths: true }).add(readFileSync(path, "utf8"));
  } catch {
    return null;
  }
}

/** Ignore result for one scoped matcher: "ignore", "whitelist" or null. */
export function matchScoped(
  matcher: Ignore,
  scope: string,
  path: string,
  isDir: boolean,
): "ignore" | "whitelist" | null {
  const rel = relative(scope, path).split(sep).join("/");
  if (rel === "" || rel.startsWith("..")) return null;
  const result = matcher.test(isDir ? `${rel}/` : rel);
  if (result.ignored) return "ignore";
  if (result.unignored) return "whitelist";
  return null;
}

export function pathHasSafetyComponent(path: string): boolean {
  return path.split(sep).some((part) => part === "node_modules" || part === ".git");
}

export function isGitignorePath(path: string): boolean {
  return basename(path) === ".gitignore";
}

export class WorkspaceIgnore {
  private constructor(private readonly gitignores: ScopedGitignore[]) {}

  /** Only the node_modules / .git safety net, while `load` runs. */
  static bootstrap(): WorkspaceIgnore {
    return new WorkspaceIgnore([]);
  }

  /** Walk directories under `root` (skipping `.git`, `node_modules` and
   *  directories already ignored by a parent's rules), probing each for a
   *  `.gitignore`. */
  static load(root: string): WorkspaceIgnore {
    const found: ScopedGitignore[] = [];

    const visit = (dir: string, inherited: ScopedGitignore[]) => {
      const scoped = [...inherited];
      const candidate = join(dir, ".gitignore");
      try {
        if (statSync(candidate).isFile()) {
          const matcher = loadGitignoreFile(candidate);
          if (matcher) {
            const entry = { scope: dir, depth: depthOf(dir), matcher };
            found.push(entry);
            scoped.unshift(entry);
          }
        }
      } catch {
        // no .gitignore here
      }

      let entries;
      try {
        entries = readdirSync(dir, { withFileTypes: true });
      } catch {
        return;
      }
      for (const entry of entries) {
        if (!entry.isDirectory()) continue;
        if (entry.name === ".git" || entry.name === "node_modules") continue;
        const child = join(dir, entry.name);
        if (WorkspaceIgnore.matchStack(scoped, child, true) === "ignore") continue;
        visit(child, scoped);
      }
    };

    visit(root, []);
    found.sort((a, b) => b.depth - a.depth);
    return new WorkspaceIgnore(found);
  }

  private static matchStack(
    stack: ScopedGitignore[],
    path: string,
    isDir: boolean,
  ): "ignore" | "whitelist" | null {
    for (const scoped of stack) {
      const match = matchScoped(scoped.matcher, scoped.scope, path, isDir);
      if (match) return match;
    }
    return null;
  }

  isIgnored(path: string, isDir: boolean): boolean {
    if (pathHasSafetyComponent(path)) return true;
    return WorkspaceIgnore.matchStack(this.gitignores, path, isDir) === "ignore";
  }
}
