// Port of Writer's `commands/shell_install.rs`: install/uninstall the
// `glassrune` command on the user's PATH.
//
// Writer's binary was multi-call (argv[0] == "writer" ran the CLI). The
// Electrobun launcher can't do that, so the CLI is a small shell script
// shipped in the bundle (cli/glassrune, see Writer's `writer_cli.rs`) and
// "install" symlinks /usr/local/bin/glassrune to it. Linking through the
// bundle path keeps the link valid when the app is replaced in place.

import { execFile } from "node:child_process";
import { lstatSync, mkdirSync, readlinkSync, realpathSync, rmSync, symlinkSync } from "node:fs";
import { dirname } from "node:path";
import type { CliInstallStatus } from "../../shared/rpc";

export const INSTALL_TARGET = "/usr/local/bin/glassrune";

export type CliInstallState = CliInstallStatus["state"];

/** Writer serialized `InstallError` as its Display text (not an AppError),
 *  so the handler wrapper passes this message through untouched. */
export class InstallError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "InstallError";
  }
  static sourceUnknown() {
    return new InstallError("could not determine the Glassrune CLI path (the app bundle is missing it).");
  }
  static targetOccupied(path: string) {
    return new InstallError(
      `${path} already exists and is not a symlink. Remove it manually if you want Glassrune to manage it.`,
    );
  }
  static elevation(message: string) {
    return new InstallError(`administrator authorization failed: ${message}`);
  }
}

function errnoCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code;
}

function isPermissionDenied(error: unknown) {
  const code = errnoCode(error);
  return code === "EACCES" || code === "EPERM";
}

function pathsEquivalent(a: string, b: string): boolean {
  try {
    return realpathSync(a) === realpathSync(b);
  } catch {
    return a === b;
  }
}

export function classifyTarget(target: string, source: string | null): CliInstallState {
  let st;
  try {
    st = lstatSync(target);
  } catch (error) {
    return errnoCode(error) === "ENOENT" ? "missing" : "foreign";
  }
  if (!st.isSymbolicLink()) return "foreign";
  let link: string;
  try {
    link = readlinkSync(target);
  } catch {
    return "foreign";
  }
  return source !== null && pathsEquivalent(link, source) ? "installed" : "stale";
}

/** `true` = created; `false` = permission denied (caller elevates). */
export function trySymlinkDirect(source: string, target: string): boolean {
  try {
    mkdirSync(dirname(target), { recursive: true });
  } catch (error) {
    if (isPermissionDenied(error)) return false;
    throw error;
  }

  let st;
  try {
    st = lstatSync(target);
  } catch (error) {
    if (errnoCode(error) !== "ENOENT") throw error;
  }
  if (st) {
    if (!st.isSymbolicLink()) throw InstallError.targetOccupied(target);
    try {
      rmSync(target);
    } catch (error) {
      if (isPermissionDenied(error)) return false;
      throw error;
    }
  }

  try {
    symlinkSync(source, target);
    return true;
  } catch (error) {
    if (isPermissionDenied(error)) return false;
    throw error;
  }
}

/** Paths go in as osascript argv so AppleScript's `quoted form` escapes
 *  them; user paths are never concatenated into a shell command. Async so
 *  the password prompt doesn't block the Bun thread (Writer used
 *  `spawn_blocking`). */
function runElevated(script: string, args: string[]): Promise<void> {
  return new Promise((resolve, reject) => {
    execFile("osascript", ["-e", script, "--", ...args], (error, _stdout, stderr) => {
      if (!error) return resolve();
      if (typeof error.code !== "number") return reject(error);
      const message = String(stderr ?? "").trim();
      reject(InstallError.elevation(message || "user cancelled or authorization declined"));
    });
  });
}

function elevateSymlink(source: string, target: string) {
  return runElevated(
    `on run argv
  set parentDir to item 1 of argv
  set srcPath to item 2 of argv
  set tgtPath to item 3 of argv
  do shell script "mkdir -p " & quoted form of parentDir & " && rm -f " & quoted form of tgtPath & " && ln -s " & quoted form of srcPath & " " & quoted form of tgtPath with administrator privileges
end run`,
    [dirname(target), source, target],
  );
}

function elevateUnlink(target: string) {
  return runElevated(
    `on run argv
  set tgtPath to item 1 of argv
  do shell script "rm -f " & quoted form of tgtPath with administrator privileges
end run`,
    [target],
  );
}

export function buildStatus(source: string | null, target = INSTALL_TARGET): CliInstallStatus {
  const state = classifyTarget(target, source);
  return { target, source, installed: state === "installed", state };
}

export function cliStatus(source: string | null, target = INSTALL_TARGET): CliInstallStatus {
  return buildStatus(source, target);
}

export async function installCli(
  source: string | null,
  target = INSTALL_TARGET,
): Promise<CliInstallStatus> {
  if (source === null) throw InstallError.sourceUnknown();
  if (!trySymlinkDirect(source, target)) await elevateSymlink(source, target);
  return buildStatus(source, target);
}

export async function uninstallCli(
  source: string | null,
  target = INSTALL_TARGET,
): Promise<CliInstallStatus> {
  const state = classifyTarget(target, source);
  if (state === "missing") return buildStatus(source, target);
  if (state === "foreign") throw InstallError.targetOccupied(target);
  try {
    rmSync(target);
  } catch (error) {
    if (!isPermissionDenied(error)) throw error;
    await elevateUnlink(target);
  }
  return buildStatus(source, target);
}
