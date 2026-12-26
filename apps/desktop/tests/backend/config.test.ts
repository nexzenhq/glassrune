// Ported from Writer's src-tauri/src/config.rs unit tests.
import { mkdtempSync, mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { describe, expect, test } from "vitest";
import {
  parseConfig,
  removeKeyFromConfig,
  serializeConfig,
  Settings,
  WORKSPACE_CONFIG_DIR,
} from "../../src/bun/backend/config";

const tmp = () => mkdtempSync(join(tmpdir(), "glassrune-config-"));

describe("parseConfig", () => {
  test("simple values", () => {
    const result = parseConfig("key = value\nnumber = 42\nbool = true\n");
    expect(result.get("key")).toBe("value");
    expect(result.get("number")).toBe(42);
    expect(result.get("bool")).toBe(true);
  });

  test("comments and blanks", () => {
    const result = parseConfig("# comment\n\nkey = value\n# another comment\n");
    expect(result.size).toBe(1);
    expect(result.get("key")).toBe("value");
  });

  test("dotted keys", () => {
    const result = parseConfig("editor.font-size = 16\nappearance.theme = dark\n");
    expect(result.get("editor.font-size")).toBe(16);
    expect(result.get("appearance.theme")).toBe("dark");
  });

  test("repeated keys become lists", () => {
    const result = parseConfig(
      "files.exclude = node_modules\nfiles.exclude = .DS_Store\nfiles.exclude = dist\n",
    );
    expect(result.get("files.exclude")).toEqual(["node_modules", ".DS_Store", "dist"]);
  });

  test("value with equals sign keeps everything after the first =", () => {
    expect(parseConfig("template = title: My Title\n").get("template")).toBe("title: My Title");
    expect(parseConfig("a = b = c\n").get("a")).toBe("b = c");
  });

  test("false and float values", () => {
    expect(parseConfig("editor.spell-check = false\n").get("editor.spell-check")).toBe(false);
    expect(parseConfig("editor.line-height = 1.6\n").get("editor.line-height")).toBe(1.6);
  });

  test("only Rust f64 syntax parses as a number", () => {
    const result = parseConfig("a = 0x10\nb = 1e3\nc =\nd = .5\ne = inf\n");
    expect(result.get("a")).toBe("0x10");
    expect(result.get("b")).toBe(1000);
    expect(result.get("c")).toBe("");
    expect(result.get("d")).toBe(0.5);
    expect(result.get("e")).toBe("inf");
  });
});

describe("serializeConfig / removeKeyFromConfig", () => {
  test("preserves comments", () => {
    const original = "# My settings\ntheme = dark\n\n# Font settings\nfont-size = 14\n";
    const result = serializeConfig(
      new Map<string, string | number>([
        ["theme", "light"],
        ["font-size", 16],
      ]),
      original,
    );
    expect(result).toBe("# My settings\ntheme = light\n\n# Font settings\nfont-size = 16\n");
  });

  test("appends new keys", () => {
    const result = serializeConfig(
      new Map<string, string | number>([
        ["theme", "dark"],
        ["font-size", 14],
      ]),
      "theme = dark\n",
    );
    expect(result).toBe("theme = dark\nfont-size = 14\n");
  });

  test("remove key", () => {
    const result = removeKeyFromConfig("font-size", "theme = dark\nfont-size = 14\nline-height = 1.6\n");
    expect(result).toBe("theme = dark\nline-height = 1.6\n");
  });

  test("roundtrip", () => {
    const input = "editor.font-size = 16\nappearance.theme = system\n";
    const parsed = parseConfig(input);
    expect(parseConfig(serializeConfig(parsed, input))).toEqual(parsed);
  });
});

describe("Settings", () => {
  test("merge order: default then global", () => {
    const settings = new Settings(tmp());
    expect(settings.get("editor.font-size")).toBe(16);
    settings.setGlobal("editor.font-size", 18);
    expect(settings.get("editor.font-size")).toBe(18);
  });

  test("workspace override", () => {
    const settings = new Settings(tmp());
    settings.setGlobal("editor.font-size", 18);
    settings.loadWorkspace(tmp());
    settings.setWorkspace("editor.font-size", 20);
    expect(settings.get("editor.font-size")).toBe(20);
  });

  test("reset falls back to default", () => {
    const settings = new Settings(tmp());
    settings.setGlobal("editor.font-size", 18);
    settings.resetGlobal("editor.font-size");
    expect(settings.get("editor.font-size")).toBe(16);
  });

  test("stale instances merge each other's global writes and resets", () => {
    const dir = tmp();
    const first = new Settings(dir);
    const second = new Settings(dir);
    first.setGlobal("workspace.default-terminal", "Ghostty");
    second.setGlobal("appearance.sidebar-visible", false);

    const afterWrite = new Settings(dir);
    expect(afterWrite.get("workspace.default-terminal")).toBe("Ghostty");
    expect(afterWrite.get("appearance.sidebar-visible")).toBe(false);

    second.resetGlobal("appearance.sidebar-visible");
    expect(new Settings(dir).get("workspace.default-terminal")).toBe("Ghostty");
  });

  test("reload treats missing as empty and preserves memory on read error", () => {
    const settings = new Settings(tmp());
    settings.setGlobal("workspace.default-terminal", "Ghostty");
    rmSync(settings.globalPath);
    settings.reloadGlobal();
    expect(settings.get("workspace.default-terminal")).toBe("");

    settings.setGlobal("workspace.default-terminal", "Ghostty");
    rmSync(settings.globalPath);
    mkdirSync(settings.globalPath);
    expect(() => settings.reloadGlobal()).toThrow();
    expect(settings.get("workspace.default-terminal")).toBe("Ghostty");
    expect(() => settings.setGlobal("appearance.sidebar-visible", false)).toThrow();
  });

  test("string settings keep their lexical value across reload and reset", () => {
    for (const value of ["TRUE", "00123", "1e3"]) {
      const dir = tmp();
      new Settings(dir).setGlobal("workspace.default-terminal", value);
      const reloaded = new Settings(dir);
      expect(reloaded.get("workspace.default-terminal")).toBe(value);
      reloaded.resetGlobal("workspace.default-terminal");
      expect(new Settings(dir).get("workspace.default-terminal")).toBe("");
    }
  });

  test("terminal setting is trimmed at the settings boundary", () => {
    const settings = new Settings(tmp());
    settings.setGlobal("workspace.default-terminal", "  Ghostty  ");
    expect(settings.get("workspace.default-terminal")).toBe("Ghostty");
    settings.setGlobal("workspace.default-terminal", "   ");
    expect(settings.get("workspace.default-terminal")).toBe("");
  });

  test("global-only settings ignore workspace overrides", () => {
    const settings = new Settings(tmp());
    const workspace = tmp();
    settings.setGlobal("workspace.default-terminal", "Ghostty");
    mkdirSync(join(workspace, WORKSPACE_CONFIG_DIR), { recursive: true });
    writeFileSync(
      join(workspace, WORKSPACE_CONFIG_DIR, "config"),
      "workspace.default-terminal = OtherTerminal\n",
    );
    settings.loadWorkspace(workspace);

    expect(settings.getGlobalOrDefault("workspace.default-terminal")).toBe("Ghostty");
    expect(() => settings.setWorkspace("workspace.default-terminal", "OtherTerminal")).toThrow(
      /global-only/,
    );
    expect(settings.get("workspace.default-terminal")).toBe("Ghostty");
    expect(settings.merged().get("workspace.default-terminal")).toBe("Ghostty");
  });

  test("global writes land on disk in config format", () => {
    const settings = new Settings(tmp());
    settings.setGlobal("theme.dark.translucent", 50);
    settings.setGlobal("appearance.theme", "dark");
    expect(readFileSync(settings.globalPath, "utf8")).toBe(
      "theme.dark.translucent = 50\nappearance.theme = dark\n",
    );
  });
});
