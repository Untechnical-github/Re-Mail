import { describe, expect, it } from "vitest";
import { join } from "node:path";
import { extractUiTexts } from "./uiText.testutil";

// 画面に出る「Gmail」の文言を固定する（2027-01-02 本人指示。Outlook・iCloud 追加の第1段階）。
// ここにあるのは、Gmail 固有の機能・設定か、Gmail のデータの扱いの説明だけ。新しい「Gmail」文言が増えたら落ちる
// （メールの種類によらない文言には「Gmail」を付けない。固有の文言なら、Gmail のアカウントの文脈でだけ出ることを確かめてここに足す）
const KEPT: readonly { file: string; text: string }[] = [
  { file: "components/modals/FilterTool.tsx", text: "Gmail の形式で入力する" },
  { file: "components/modals/GmailAccountSettings.tsx", text: "Gmail の設定" },
  { file: "components/modals/LabelAliasSettings.tsx", text: "Gmailのラベルを編集" },
  { file: "components/modals/LabelAliasSettings.tsx", text: "Gmailのラベルの名前" },
  { file: "components/modals/SettingsModal.tsx", text: "Gmailのラベル" },
  { file: "components/modals/SettingsModal.tsx", text: "Gmailのラベル" },
  { file: "privacy/page.tsx", text: "Gmail のデータ" },
  { file: "privacy/page.tsx", text: "下書きを Gmail に保存し、Gmail の下書きを本サービスに表示する" },
  { file: "privacy/page.tsx", text: "既読・ボックスの移動・ゴミ箱への移動・完全な削除など、利用者が本サービスで行った操作を Gmail に反映する" },
  { file: "privacy/page.tsx", text: "Gmail のデータは、利用者が使う本サービスの機能を提供するためだけに使います。" },
  { file: "privacy/page.tsx", text: "」から Re:Mail のアクセスを取り消すと、本サービスは Gmail に一切アクセスできなくなります。サーバーに暗号化したトークンが残っていた場合も、そのトークンは使えなくなります。" },
];

// 画面に出る文字列（日本語を含む文字列・英語の文字列）のうち「Gmail」（大文字で始まる表記）を含むもの。
// コードの名前・URL・CSS のクラス名（gmail_quote など）・import のパスは小文字や識別子なので対象外
const shown = extractUiTexts(join(process.cwd(), "app"), t => /Gmail/.test(t) && !/^[.\/@\w:-]+$/.test(t) && !/^https?:/.test(t))
  .map(o => ({ file: o.file, text: o.text }));
const key = (o: { file: string; text: string }) => `${o.file}\t${o.text}`;

describe("画面に出る Gmail の文言", () => {
  it("Gmail 固有の文脈の文言だけが残り、一覧と一致する", () => {
    expect(shown.map(key).sort()).toEqual(KEPT.map(key).sort());
  });

  it("共通にした文言に Gmail が入っていない", () => {
    const all = extractUiTexts(join(process.cwd(), "app")).map(o => o.text);
    for (const t of ["メールの下書き", "下書きを同期する", "メールをチャットの形で読み書きする"]) expect(all).toContain(t);
    expect(all.filter(t => /Gmail/.test(t) && t.length < 12 && !KEPT.some(k => k.text === t))).toEqual([]);
  }, 30000);
});
