// 確認画面の文言と流れ（2026-12-25 本人指示）。画面の部品は単体で描画できないため、ソースを読んで確かめる
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("確認の文言", () => {
  it("チャットを移動する確認（宛先から外したとき・別のチャットの返信元。「移動しますか？」と「移動」。2026-12-25）", () => {
    const compose = read("app/hooks/useCompose.ts");
    const find = read("app/hooks/useFindBar.ts");
    expect(compose).toContain("message: `${partnerLabel(room)}が宛先にないので、このチャットからは送れません。${displayRecipientName(target)}のチャットに移動しますか？`");
    expect(find).toContain("message: `このメールはこのチャットにはありません。${partnerLabel(otherRoom)}のチャットに移動しますか？`");
    for (const src of [compose, find]) { expect(src).toContain('confirmLabel: "移動",'); expect(src).not.toContain("移りますか"); }
  });
  it("下書き：「下書きを選択」に説明を出さず、衝突の画面は Gmail・Re:Mail のボタンと「元に戻す」の説明を出さない（× で入力を残して同期を再開）", () => {
    const home = read("app/HomePage.tsx");
    expect(home).toContain('<SheetPage title="下書きを選択" onClose={dismiss}>');
    expect(home).not.toContain("選んだ下書きを入力欄に出します");
    expect(home).not.toContain("「Gmail」にしても");
    expect(home).not.toContain("onUseGmail");
    expect(home).not.toContain(">Re:Mail</Button>");
    const inbound = read("app/hooks/useGmailDraftInbound.ts");
    expect(inbound).toContain("onDismiss: () => { void dismissConflict(room); },");
    expect(inbound).not.toContain("takeGmailVersion");
  });
  it("送信エラーの画面（3つとも sendConfirm）に警告マークを出さず、下書きの送信エラーに「本文は入力欄に…」を出さない", () => {
    const home = read("app/HomePage.tsx");
    const sheet = home.slice(home.indexOf("{state.sendConfirm && ("), home.indexOf("{/* 入力欄の確認画面"));
    expect(sheet).not.toContain("WarningIcon");
    expect(read("app/hooks/useSend.ts")).toContain('"この下書きは別の場所で削除されたか、送信済みです。新しいメールとして送りますか？"');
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
  it("ログアウト（設定・アカウントメニュー）は共通の LogoutConfirm で、ボタンは「ログアウト」1つ", () => {
    for (const f of ["app/components/modals/SettingsModal.tsx", "app/components/modals/AccountMenuModal.tsx"]) {
      const src = read(f);
      expect(src).toContain("このアカウントをログアウトします。");
      expect(src).toContain("すべてのアカウントをログアウトします。");
      expect(src.match(/<LogoutConfirm /g)).toHaveLength(2);
      expect(src).not.toContain(">はい</Button>");
    }
    const c = read("app/components/modals/ConfirmModals.tsx");
    const lc = c.slice(c.indexOf("export function LogoutConfirm"));
    expect(lc).toContain(">ログアウト</Button>");
    expect(lc).not.toContain(">いいえ</Button>");
    expect(lc).not.toContain(">はい</Button>");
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
    // フィルターの説明は出さない（2026-12-25）
    expect(src).not.toContain("Gmail のフィルター（");
    expect(src).not.toContain("フィルターは作らないので");
    expect(src).not.toContain("これから届くメールもアーカイブ\"");
  });
  it("チャットの「次へ」に件数を出さず、場所の選択に「対象にする場所を選んでください」の説明を出さない", () => {
    const src = read("app/components/modals/CategorizedActionSelect.tsx");
    expect(src).toContain('onClick={handleNext} disabled={!canProceed}>次へ</Button>');
    expect(src).not.toContain("対象にする場所を選んでください。");
  });
  it("アーカイブの解除は行き先ごとの件数の文を出し、フィルターがあるチャットだけ「新着メールをアーカイブする」（オンならフィルターを残す）", () => {
    const src = read("app/components/modals/ConfirmModals.tsx");
    const un = src.slice(src.indexOf("export function ConfirmUnarchiveModal"), src.indexOf("export function LogoutConfirm"));
    expect(un).toContain("{unarchiveConfirmText(archived)}");
    expect(un).toContain("rooms.some(r => app.actions.isArchivedRoom(r))");
    expect(un).toContain('{hasFilter && (');
    expect(un).toContain('<ToggleRow title="新着メールをアーカイブする"');
    expect(un).toContain("unarchiveChats(rooms, hasFilter && keepFilter, byRoom)");
    expect(read("app/hooks/useChatArchive.ts")).toContain("const ref = keepFilter ? undefined : archivedRooms.get(room);");
  });
  it("検索の結果の削除・アーカイブ・アーカイブの解除・移動は一覧と同じ部品・流れ（専用の確認は残さない）", () => {
    const src = read("app/components/modals/SearchModal.tsx");
    for (const c of ["<CategorizedActionSelect app={app} flow={flow} />", "<ConfirmDeleteModal app={app} flow={flow} />", "<ConfirmArchiveModal app={app} flow={flow} />", "<ConfirmUnarchiveModal app={app} flow={flow} />"]) expect(src).toContain(c);
    expect(src).not.toContain('label="削除の確認"');
    expect(src).not.toContain("archiveFuture");
    expect(src).not.toContain("moveConfirmText");
    expect(src).toContain("app.actions.runConfirmedAction(step,");
  });
  it("ピン留めの解除は確認を出さない", () => {
    expect(read("app/hooks/useMailboxActions.ts")).not.toContain("confirm_unpin");
    expect(read("app/components/Modals.tsx")).not.toContain("ConfirmUnpinModal");
  });
});
