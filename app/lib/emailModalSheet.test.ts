import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const emailModal = readFileSync("app/components/modals/EmailModal.tsx", "utf8");
const searchModal = readFileSync("app/components/modals/SearchModal.tsx", "utf8");

describe("メールのモーダル（設定・検索と同じ部品）", () => {
  it("「Gmail で開く」の入口が無い", () => {
    expect(emailModal).not.toMatch(/Gmail\s*で開く/);
    expect(emailModal).not.toMatch(/gmailOpenUrl|gmailLink/);
  });
  it("× は設定・検索と共通の SheetHeader で、独自の × ボタンを持たない", () => {
    expect(emailModal).toMatch(/import \{[^}]*\bSheet\b[^}]*\bSheetHeader\b[^}]*\} from "\.\.\/kit"/);
    expect(emailModal).toMatch(/<SheetHeader [^>]*onClose=\{closeEmailModal\}/);
    expect(emailModal).not.toMatch(/>\s*×\s*</);
  });
  it("本文 iframe の sandbox を増やしていない", () => {
    expect(emailModal).toContain('sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin"');
  });
  it("検索画面は下スクロールの判定（nextControlsState）で入力欄より下を入力欄の裏へ隠す", () => {
    expect(searchModal).toContain("nextControlsState");
    expect(searchModal).toMatch(/busyControls = showAdvanced \|\| controlsFocused/);
  });
});
