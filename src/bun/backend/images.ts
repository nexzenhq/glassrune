// Port of Writer's `commands/images.rs`: pasted images are saved to
// `<stem>-assets/YYYYMMDD-HHMMSS-xxxx.<ext>` next to the Markdown file
// (UTC timestamp, as Writer's epoch math).

import { mkdirSync, writeFileSync } from "node:fs";
import { randomUUID } from "node:crypto";
import { basename, dirname, extname, join } from "node:path";
import type { ImageSaveResult } from "../../shared/rpc";
import { AppError } from "./errors";

const pad = (n: number, width = 2) => String(n).padStart(width, "0");

export function saveClipboardImage(
  markdownFilePath: string,
  imageData: number[] | Uint8Array,
  format: string,
  now = new Date(),
): ImageSaveResult {
  const mdDir = dirname(markdownFilePath);
  const stem = basename(markdownFilePath, extname(markdownFilePath));
  if (!stem) throw AppError.io("No file stem");

  const assetsDirName = `${stem}-assets`;
  const assetsDir = join(mdDir, assetsDirName);
  const ext = format === "jpeg" || format === "jpg" ? "jpg" : format === "webp" ? "webp" : "png";
  const stamp =
    `${pad(now.getUTCFullYear(), 4)}${pad(now.getUTCMonth() + 1)}${pad(now.getUTCDate())}-` +
    `${pad(now.getUTCHours())}${pad(now.getUTCMinutes())}${pad(now.getUTCSeconds())}`;
  const filename = `${stamp}-${randomUUID().slice(0, 4)}.${ext}`;
  const absolutePath = join(assetsDir, filename);

  try {
    mkdirSync(assetsDir, { recursive: true });
    writeFileSync(absolutePath, Uint8Array.from(imageData));
  } catch (error) {
    throw AppError.io(error instanceof Error ? error.message : String(error));
  }
  return { relative_path: `${assetsDirName}/${filename}`, absolute_path: absolutePath };
}
