// Port of Writer's `commands/fonts.rs`: system font families for the
// Typography selects. Writer enumerated faces with fontdb; Glassrune asks
// AppKit (NSFontManager.availableFontFamilies) through the dylib.

import { AppError } from "./errors";

/** Hide macOS-internal leading-dot families, sort case-insensitively (ties
 *  broken by the raw name), dedupe exact duplicates. */
export function normalizeFamilyNames(families: Iterable<string>): string[] {
  const sorted = [...families]
    .filter((name) => !name.startsWith("."))
    .sort((a, b) => {
      const la = a.toLowerCase();
      const lb = b.toLowerCase();
      if (la !== lb) return la < lb ? -1 : 1;
      return a < b ? -1 : a > b ? 1 : 0;
    });
  return sorted.filter((name, i) => i === 0 || name !== sorted[i - 1]);
}

let cached: string[] | null = null;

/** Enumerated once per process; a newly installed font appears after a
 *  restart (as in Writer). */
export function listSystemFonts(load: () => string[]): string[] {
  if (cached) return [...cached];
  const fonts = normalizeFamilyNames(load());
  if (fonts.length === 0) throw AppError.io("No installed font families were found");
  cached = fonts;
  return [...fonts];
}
