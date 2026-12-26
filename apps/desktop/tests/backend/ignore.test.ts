// Ported from Writer's src-tauri/src/ignore.rs unit tests.
import { mkdirSync, mkdtempSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { describe, expect, test } from "vitest";
import { isGitignorePath, WorkspaceIgnore } from "../../src/bun/backend/ignore";

const tmp = () => mkdtempSync(join(tmpdir(), "glassrune-ignore-"));
function touch(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

describe("WorkspaceIgnore", () => {
  test("node_modules is always ignored", () => {
    const dir = tmp();
    const ig = WorkspaceIgnore.load(dir);
    expect(ig.isIgnored(join(dir, "node_modules"), true)).toBe(true);
    expect(ig.isIgnored(join(dir, "node_modules", "foo.md"), false)).toBe(true);
  });

  test("bootstrap enforces only the safety net", () => {
    const dir = tmp();
    const ig = WorkspaceIgnore.bootstrap();
    expect(ig.isIgnored(join(dir, "node_modules"), true)).toBe(true);
    expect(ig.isIgnored(join(dir, ".git", "HEAD"), false)).toBe(true);
    expect(ig.isIgnored(join(dir, "drafts"), true)).toBe(false);
    expect(ig.isIgnored(join(dir, "readme.md"), false)).toBe(false);
  });

  test(".git is always ignored", () => {
    const dir = tmp();
    expect(WorkspaceIgnore.load(dir).isIgnored(join(dir, ".git", "HEAD"), false)).toBe(true);
  });

  test("root .gitignore is applied", () => {
    const dir = tmp();
    touch(join(dir, ".gitignore"), "dist/\n*.log\n");
    touch(join(dir, "readme.md"), "# Readme");
    const ig = WorkspaceIgnore.load(dir);
    expect(ig.isIgnored(join(dir, "dist"), true)).toBe(true);
    expect(ig.isIgnored(join(dir, "dist", "bundle.js"), false)).toBe(true);
    expect(ig.isIgnored(join(dir, "error.log"), false)).toBe(true);
    expect(ig.isIgnored(join(dir, "readme.md"), false)).toBe(false);
  });

  test("nested * rule stays scoped to its directory", () => {
    const dir = tmp();
    touch(join(dir, ".vite-hooks", "_", ".gitignore"), "*\n");
    touch(join(dir, "readme.md"), "# Readme");
    touch(join(dir, "docs", "guide.md"), "# Guide");
    touch(join(dir, ".vite-hooks", "_", "hook.sh"), "#!/bin/sh");
    const ig = WorkspaceIgnore.load(dir);
    expect(ig.isIgnored(join(dir, "readme.md"), false)).toBe(false);
    expect(ig.isIgnored(join(dir, "docs"), true)).toBe(false);
    expect(ig.isIgnored(join(dir, "docs", "guide.md"), false)).toBe(false);
    expect(ig.isIgnored(join(dir, ".vite-hooks", "_", "hook.sh"), false)).toBe(true);
  });

  test("nested .gitignore is applied", () => {
    const dir = tmp();
    touch(join(dir, ".gitignore"), "# empty\n");
    touch(join(dir, "docs", ".gitignore"), "drafts/\n");
    touch(join(dir, "docs", "drafts", "wip.md"), "# wip");
    touch(join(dir, "docs", "final.md"), "# final");
    const ig = WorkspaceIgnore.load(dir);
    expect(ig.isIgnored(join(dir, "docs", "drafts"), true)).toBe(true);
    expect(ig.isIgnored(join(dir, "docs", "drafts", "wip.md"), false)).toBe(true);
    expect(ig.isIgnored(join(dir, "docs", "final.md"), false)).toBe(false);
  });

  test("deeper whitelist beats a shallower ignore", () => {
    const dir = tmp();
    touch(join(dir, ".gitignore"), "*.md\n");
    touch(join(dir, "keep", ".gitignore"), "!important.md\n");
    const ig = WorkspaceIgnore.load(dir);
    expect(ig.isIgnored(join(dir, "other.md"), false)).toBe(true);
    expect(ig.isIgnored(join(dir, "keep", "important.md"), false)).toBe(false);
  });

  test(".gitignore itself stays visible", () => {
    const dir = tmp();
    touch(join(dir, ".gitignore"), "dist/\n");
    expect(WorkspaceIgnore.load(dir).isIgnored(join(dir, ".gitignore"), false)).toBe(false);
  });

  test("unignored paths return false", () => {
    const dir = tmp();
    touch(join(dir, "notes", "hello.md"), "# hi");
    touch(join(dir, ".gitignore"), "dist/\n");
    const ig = WorkspaceIgnore.load(dir);
    expect(ig.isIgnored(join(dir, "notes"), true)).toBe(false);
    expect(ig.isIgnored(join(dir, "notes", "hello.md"), false)).toBe(false);
  });

  test("isGitignorePath matches the file name only", () => {
    expect(isGitignorePath("/a/b/.gitignore")).toBe(true);
    expect(isGitignorePath(".gitignore")).toBe(true);
    expect(isGitignorePath("/a/b/gitignore.txt")).toBe(false);
    expect(isGitignorePath("/a/b/.gitignore.bak")).toBe(false);
  });
});
