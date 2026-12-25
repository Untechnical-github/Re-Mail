// 確認画面の文言と流れ（2026-12-25 本人指示）。画面の部品は単体で描画できないため、ソースを読んで確かめる
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("確認の文言", () => {
  it("チャットを移る確認（宛先から外したとき・別のチャットの返信元）", () => {
    expect(read("app/hooks/useCompose.ts")).toContain("message: `${partnerLabel(room)}が宛先にないので、このチャットからは送れません。${displayRecipientName(target)}のチャットに移りますか？`");
    expect(read("app/hooks/useFindBar.ts")).toContain("message: `このメールはこのチャットにはありません。${partnerLabel(otherRoom)}のチャットに移りますか？`");
  });
  it("下書き：削除の確認・衝突の見出しは「確認」・削除ボタンは枠の中", () => {
    expect(read("app/hooks/useGmailDraftInbound.ts").match(/message: "この下書きを削除します。"/g)).toHaveLength(2);
    const home = read("app/HomePage.tsx");
    expect(home).not.toContain("下書きの衝突");
    expect(home).toContain('className="flex items-center mb-2 rounded-xl bg-surface overflow-hidden"');
  });
  it("フィルター・ラベル・連絡先ラベル・タブの削除", () => {
    expect(read("app/components/modals/FilterTool.tsx").match(/"このフィルターを削除します。"/g)).toHaveLength(2);
    expect(read("app/components/modals/LabelAliasSettings.tsx")).toContain('"このラベルを削除します。"');
    expect(read("app/components/modals/ContactGroupSettings.tsx")).toContain('"この連絡先ラベルを削除します。"');
    expect(read("app/components/modals/TabSettings.tsx")).toContain('"このタブを削除します。"');
  });
  it("ログアウト（設定・アカウントメニュー）", () => {
    for (const f of ["app/components/modals/SettingsModal.tsx", "app/components/modals/AccountMenuModal.tsx"]) {
      const src = read(f);
      expect(src).toContain("このアカウントをログアウトします。");
      expect(src).toContain("すべてのアカウントをログアウトします。");
    }
  });
});

describe("削除・アーカイブ・ピン留め解除の流れ", () => {
  it("削除・アーカイブの確認は場所ごとの件数の文だけ（lib/boxSummary.ts）", () => {
    const src = read("app/components/modals/ConfirmModals.tsx");
    expect(src).toContain('moveConfirmText(liveEmails, "ゴミ箱")');
    expect(src).toContain('moveConfirmText(archivable, "アーカイブ")');
    expect(src).not.toContain("処理の内訳");
  });
  it("チャットのアーカイブも場所の選択画面を通り、すべての場所のときだけ「新着メールもアーカイブする」を出す", () => {
    const actions = read("app/hooks/useMailboxActions.ts");
    expect(actions).toContain('setModal({ type: "categorized_action_select", targetMode: targetMode as ModalTargetMode, targets, action: "archive" })');
    const src = read("app/components/modals/ConfirmModals.tsx");
    expect(src).toContain('{all && (');
    expect(src).toContain('<ToggleRow title="新着メールもアーカイブする"');
    expect(src).toContain("useState(true)");
    expect(src).not.toContain("これから届くメールもアーカイブ\"");
  });
  it("チャットの「次へ」に件数を出さない", () => {
    expect(read("app/components/modals/CategorizedActionSelect.tsx")).toContain('targetMode === "chat" ? "次へ"');
  });
  it("ピン留めの解除は確認を出さない", () => {
    expect(read("app/hooks/useMailboxActions.ts")).not.toContain("confirm_unpin");
    expect(read("app/components/Modals.tsx")).not.toContain("ConfirmUnpinModal");
  });
});
