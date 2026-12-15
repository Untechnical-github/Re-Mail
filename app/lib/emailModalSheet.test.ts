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
  it("検索画面は詳細条件を常に表示し、下スクロールで隠す動き（nextControlsState）を持たない", () => {
    expect(searchModal).not.toContain("nextControlsState");
    expect(searchModal).not.toContain("showAdvanced");
  });
  it("検索結果は専用画面：← で条件へ戻り（SheetHeader の onBack）、結果の画面に入力欄を出さない", () => {
    expect(searchModal).toMatch(/<SheetHeader title="検索結果" onBack=\{leaveResults\}/);
    const results = searchModal.slice(searchModal.indexOf('<SheetHeader title="検索結果"'));
    expect(results).not.toContain('aria-label="キーワード"');
    expect(results).not.toContain("<Select ");
  });
  it("ブラウザバックは ← と同じ（結果専用画面の間は menuHistory に履歴を積む）", () => {
    expect(searchModal).toMatch(/view !== "results"\) return;\s*return menuHistory\.enter\(/);
  });

});
