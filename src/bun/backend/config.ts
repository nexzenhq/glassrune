// Port of Writer's `config.rs`: Ghostty-style `key = value` config files and
// the three settings layers (schema defaults -> global -> workspace).
//
// Global config lives at `<userData>/config`; the workspace layer at
// `<workspace>/.glassrune/config` (Writer used `.writer/config`).

import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join } from "node:path";
import settingsSchema from "../../../shared/settings.schema.json";

export type ConfigValue = boolean | number | string | string[];
export type ConfigMap = Map<string, ConfigValue>;

export const WORKSPACE_CONFIG_DIR = ".glassrune";

interface SettingDef {
  key: string;
  default: ConfigValue;
  normalize?: "trim";
  scope?: "global";
}

const SCHEMA = settingsSchema.settings as SettingDef[];

export function defaultSettings(): ConfigMap {
  return new Map(SCHEMA.map((def) => [def.key, def.default]));
}

// Rust's `str::parse::<f64>` grammar (after trim), minus inf/nan which
// Writer rejects as non-finite anyway. `Number()` alone would also accept
// "", "0x10" and "0b1".
const FLOAT_RE = /^[+-]?(\d+\.?\d*|\.\d+)([eE][+-]?\d+)?$/;

function parseValue(s: string): ConfigValue {
  const trimmed = s.trim();
  if (trimmed.toLowerCase() === "true") return true;
  if (trimmed.toLowerCase() === "false") return false;
  if (FLOAT_RE.test(trimmed)) {
    const n = Number(trimmed);
    if (Number.isFinite(n)) return n;
  }
  return trimmed;
}

function scalarToString(value: ConfigValue): string {
  if (typeof value === "number") {
    return Number.isInteger(value) ? value.toFixed(0) : String(value);
  }
  if (Array.isArray(value)) return value.join(", ");
  return String(value);
}

function valueToString(value: ConfigValue): string {
  // Lists are serialized as repeated keys by the callers.
  return Array.isArray(value) ? "" : scalarToString(value);
}

function splitKeyValue(trimmed: string): [string, string] | null {
  const i = trimmed.indexOf("=");
  if (i < 0) return null;
  return [trimmed.slice(0, i).trim(), trimmed.slice(i + 1).trim()];
}

function lines(content: string): string[] {
  // Rust `str::lines`: split on \n, strip a trailing \r, no trailing empty line.
  if (content === "") return [];
  const parts = content.split("\n");
  if (parts[parts.length - 1] === "") parts.pop();
  return parts.map((line) => (line.endsWith("\r") ? line.slice(0, -1) : line));
}

/** Parse a config string. `#` comments and blank lines are skipped; repeated
 *  keys accumulate into a list; keys whose default is a string stay strings
 *  ("TRUE", "00123" keep their lexical form). */
export function parseConfig(content: string, defaults?: ConfigMap): ConfigMap {
  const map: ConfigMap = new Map();
  const listKeys = new Map<string, string[]>();

  for (const line of lines(content)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) continue;
    const kv = splitKeyValue(trimmed);
    if (!kv) continue;
    const [key, valueStr] = kv;

    const list = listKeys.get(key);
    if (list) {
      list.push(valueStr);
    } else if (map.has(key)) {
      const first = scalarToString(map.get(key)!);
      map.delete(key);
      listKeys.set(key, [first, valueStr]);
    } else {
      const value = typeof defaults?.get(key) === "string" ? valueStr : parseValue(valueStr);
      map.set(key, value);
    }
  }

  for (const [key, values] of listKeys) map.set(key, values);
  return map;
}

function pushEntry(out: string[], key: string, value: ConfigValue) {
  if (Array.isArray(value)) {
    for (const item of value) out.push(`${key} = ${item}\n`);
  } else {
    out.push(`${key} = ${valueToString(value)}\n`);
  }
}

/** Serialize `values` back to text, preserving comments, blank lines and
 *  key order from `original`. Keys missing from `values` are dropped; new
 *  keys are appended. */
export function serializeConfig(values: ConfigMap, original: string): string {
  const out: string[] = [];
  const written = new Set<string>();

  for (const line of lines(original)) {
    const trimmed = line.trim();
    if (trimmed === "" || trimmed.startsWith("#")) {
      out.push(`${line}\n`);
      continue;
    }
    const kv = splitKeyValue(trimmed);
    if (!kv) {
      out.push(`${line}\n`);
      continue;
    }
    const [key] = kv;
    if (written.has(key)) continue;
    const value = values.get(key);
    if (value !== undefined) {
      pushEntry(out, key, value);
      written.add(key);
    }
  }

  for (const [key, value] of values) {
    if (!written.has(key)) pushEntry(out, key, value);
  }
  return out.join("");
}

export function removeKeyFromConfig(key: string, original: string): string {
  const out: string[] = [];
  for (const line of lines(original)) {
    const kv = splitKeyValue(line.trim());
    if (kv && kv[0] === key) continue;
    out.push(`${line}\n`);
  }
  return out.join("");
}

function readOptional(path: string): string | null {
  try {
    return readFileSync(path, "utf8");
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
    throw error;
  }
}

function writeWithParents(path: string, content: string) {
  mkdirSync(dirname(path), { recursive: true });
  writeFileSync(path, content);
}

export class InvalidInputError extends Error {}

export interface WorkspaceSettingsLayer {
  values: ConfigMap;
  raw: string;
  path: string;
}

export function readWorkspaceLayer(workspaceRoot: string): WorkspaceSettingsLayer {
  const path = join(workspaceRoot, WORKSPACE_CONFIG_DIR, "config");
  let raw = "";
  if (existsSync(path)) {
    try {
      raw = readFileSync(path, "utf8");
    } catch {
      raw = "";
    }
  }
  return { values: raw ? parseConfig(raw, defaultSettings()) : new Map(), raw, path };
}

/** defaults -> global -> workspace. Every global write re-reads the file
 *  first, so several windows (each with its own Settings) never drop each
 *  other's keys. */
export class Settings {
  readonly defaults = defaultSettings();
  private readonly normalizers = new Map(
    SCHEMA.filter((d) => d.normalize).map((d) => [d.key, d.normalize!]),
  );
  private readonly globalOnly = new Set(
    SCHEMA.filter((d) => d.scope === "global").map((d) => d.key),
  );
  private global: ConfigMap = new Map();
  private globalRaw = "";
  private workspace: ConfigMap = new Map();
  private workspaceRaw = "";
  private workspacePath: string | null = null;
  readonly globalPath: string;

  constructor(globalConfigDir: string) {
    this.globalPath = join(globalConfigDir, "config");
    this.reloadGlobal();
  }

  reloadGlobal() {
    const raw = readOptional(this.globalPath) ?? "";
    this.global = raw ? parseConfig(raw, this.defaults) : new Map();
    this.globalRaw = raw;
  }

  installWorkspaceLayer(layer: WorkspaceSettingsLayer) {
    this.workspace = layer.values;
    this.workspaceRaw = layer.raw;
    this.workspacePath = layer.path;
  }

  loadWorkspace(workspaceRoot: string) {
    this.installWorkspaceLayer(readWorkspaceLayer(workspaceRoot));
  }

  clearWorkspace() {
    this.workspace = new Map();
    this.workspaceRaw = "";
    this.workspacePath = null;
  }

  get(key: string): ConfigValue | undefined {
    if (this.globalOnly.has(key)) return this.getGlobalOrDefault(key);
    return this.workspace.get(key) ?? this.global.get(key) ?? this.defaults.get(key);
  }

  getGlobalOrDefault(key: string): ConfigValue | undefined {
    return this.global.get(key) ?? this.defaults.get(key);
  }

  merged(): ConfigMap {
    const result = new Map(this.defaults);
    for (const [k, v] of this.global) result.set(k, v);
    for (const [k, v] of this.workspace) {
      if (!this.globalOnly.has(k)) result.set(k, v);
    }
    return result;
  }

  private normalize(key: string, value: ConfigValue): ConfigValue {
    return this.normalizers.get(key) === "trim" && typeof value === "string"
      ? value.trim()
      : value;
  }

  setGlobal(key: string, value: ConfigValue) {
    this.reloadGlobal();
    const normalized = this.normalize(key, value);
    const current = parseConfig(this.globalRaw, this.defaults);
    current.set(key, normalized);
    const nextRaw = serializeConfig(current, this.globalRaw);
    writeWithParents(this.globalPath, nextRaw);
    this.global = current;
    this.globalRaw = nextRaw;
  }

  setWorkspace(key: string, value: ConfigValue) {
    if (this.globalOnly.has(key)) throw new InvalidInputError(`setting ${key} is global-only`);
    const normalized = this.normalize(key, value);
    if (!this.workspacePath) throw new Error("no workspace config path");
    this.workspace.set(key, normalized);
    const current = parseConfig(this.workspaceRaw, this.defaults);
    current.set(key, normalized);
    this.workspaceRaw = serializeConfig(current, this.workspaceRaw);
    writeWithParents(this.workspacePath, this.workspaceRaw);
  }

  resetGlobal(key: string) {
    this.reloadGlobal();
    const current = parseConfig(this.globalRaw, this.defaults);
    current.delete(key);
    const nextRaw = removeKeyFromConfig(key, this.globalRaw);
    writeWithParents(this.globalPath, nextRaw);
    this.global = current;
    this.globalRaw = nextRaw;
  }

  resetWorkspace(key: string) {
    if (!this.workspacePath) throw new Error("no workspace config path");
    this.workspace.delete(key);
    this.workspaceRaw = removeKeyFromConfig(key, this.workspaceRaw);
    writeFileSync(this.workspacePath, this.workspaceRaw);
  }
}

/** JSON <-> ConfigValue (Writer's `config_value_to_json` / `json_to_config_value`). */
export function toJson(value: ConfigValue | undefined): unknown {
  return value ?? null;
}

export function fromJson(value: unknown): ConfigValue | null {
  if (typeof value === "boolean" || typeof value === "string") return value;
  if (typeof value === "number") return Number.isFinite(value) ? value : null;
  if (Array.isArray(value)) return value.filter((v): v is string => typeof v === "string");
  return null;
}

export function mapToObject(map: ConfigMap): Record<string, unknown> {
  return Object.fromEntries(map);
}
