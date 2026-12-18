import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { LOCKED_VIEWPORT_CONTENT, VIEWPORT_CONTENT, restoredViewportContent } from "./viewportMeta";

describe("viewportMeta（Safari のツールバーの下にもコンテンツを表示する）", () => {
  it("通常時も拡大を止めている間も viewport-fit=cover を保つ", () => {
    expect(VIEWPORT_CONTENT).toContain("viewport-fit=cover");
    expect(LOCKED_VIEWPORT_CONTENT).toContain("viewport-fit=cover");
    expect(LOCKED_VIEWPORT_CONTENT).toContain("user-scalable=no");
  });

  it("拡大を止めた値を元の値として読んでいても、復元時に拡大禁止を残さない", () => {
    expect(restoredViewportContent(LOCKED_VIEWPORT_CONTENT)).toBe(VIEWPORT_CONTENT);
    expect(restoredViewportContent("width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no")).toBe(VIEWPORT_CONTENT);
    expect(restoredViewportContent("")).toBe(VIEWPORT_CONTENT);
  });

  it("viewport を書き換える箇所は共通の値を使い、viewport-fit を落とす文字列を持たない", () => {
    for (const file of [
      "app/hooks/useEmailModals.ts",
      "app/components/modals/EmailModal.tsx",
      "app/components/modals/AttachmentModal.tsx",
    ]) {
      const source = readFileSync(file, "utf8");
      expect(source).toContain("LOCKED_VIEWPORT_CONTENT");
      expect(source).not.toContain("width=device-width,initial-scale=1,maximum-scale=1,user-scalable=no");
    }
  });
});
