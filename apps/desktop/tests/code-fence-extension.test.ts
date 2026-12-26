import { describe, expect, test } from "vitest";
import { __testCodeFenceExtension } from "../src/mainview/lib/prosemark-core/codeFenceExtension";

describe("codeFenceTheme", () => {
  test("fenced code lines follow the editor font size while keeping the code font", () => {
    const fencedCodeLine = __testCodeFenceExtension.codeFenceThemeSpec[".cm-fenced-code-line"];

    expect(fencedCodeLine.fontSize).toBe("var(--writer-editor-font-size, 16px)");
    expect(fencedCodeLine.fontFamily).toContain("--pm-code-font");
  });
});
