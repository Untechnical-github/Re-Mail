// 確認画面の文言と流れ（2026-12-25 本人指示）。画面の部品は単体で描画できないため、ソースを読んで確かめる
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("確認の文言", () => {
  // 別のチャットの返信元へ移る確認は 2026-12-31 本人指示で廃止（返信チップはモーダルで開くだけ。mailChip.test.ts）
  it("チャットを移動する確認（宛先から外したとき。「移動しますか？」と「移動」。2026-12-25）", () => {
    const compose = read("app/hooks/useCompose.ts");
    expect(compose).toContain("message: `${partnerLabel(room)}が宛先にないので、このチャットからは送れません。${displayRecipientName(target)}のチャットに移動しますか？`");
    expect(compose).toContain('confirmLabel: "移動",');
    expect(compose).not.toContain("cancelLabel");
    expect(compose).not.toContain("移りますか");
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
    // Gmail のほかの下書き・入力欄が持っている下書き・転送で退かした書きかけ（2026-12-31）
    expect(read("app/hooks/useGmailDraftInbound.ts").match(/message: "この下書きを削除します。"/g)).toHaveLength(3);
    const home = read("app/HomePage.tsx");
    expect(home).not.toContain("下書きの衝突");
    expect(home).toContain('className="flex items-center mb-2 rounded-xl bg-surface overflow-hidden"');
  });
  it("フィルター・ラベル・連絡先ラベル・タブの削除", () => {
    expect(read("app/components/modals/FilterTool.tsx").match(/"このフィルターを削除します。"/g)).toHaveLength(1);
    expect(read("app/components/modals/LabelAliasSettings.tsx")).toContain('"このラベルを削除します。"');
    expect(read("app/components/modals/ContactGroupSettings.tsx")).toContain('"この連絡先ラベルを削除します。"');
    expect(read("app/components/modals/TabSettings.tsx")).toContain('"このタブを削除します。"');
  });
  it("ログアウト（設定・アカウントメニュー）は共通の LogoutConfirm で、ボタンは「キャンセル」と「ログアウト」", () => {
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
    expect(lc).toContain("<CancelButton onClick={onClose} />");
    expect(lc).not.toContain(">いいえ</Button>");
    expect(lc).not.toContain(">はい</Button>");
  });
});

describe("確認画面の選択肢（2026-12-31 本人指示）", () => {
  it("送信エラーは「再送」「キャンセル」、下書きが無くなっていたときは「送信」「キャンセル」", () => {
    const home = read("app/HomePage.tsx");
    const sheet = home.slice(home.indexOf("{state.sendConfirm && ("), home.indexOf("{/* 入力欄の確認画面"));
    expect(sheet).toContain(">キャンセル</Button>");
    expect(sheet).toContain('state.sendConfirm.actionLabel || "再送"');
    expect(sheet).not.toContain("再送しない");
    expect(sheet).not.toContain("送らない");
    const send = read("app/hooks/useSend.ts");
    expect(send).toContain('actionLabel: "送信",');
    expect(send).not.toContain('actionLabel: "送る"');
  });
  it("入力欄の確認画面（チャットの移動・下書きの削除）にも「キャンセル」を出す", () => {
    const home = read("app/HomePage.tsx");
    expect(home).toContain('d.onCancel?.(); }}>キャンセル</Button>');
    expect(read("app/hooks/useMailApp.ts")).not.toContain("cancelLabel");
  });
  it("繰り返しの予定の変更は「変更」「キャンセル」", () => {
    const card = read("app/components/InviteCard.tsx");
    const sheet = card.slice(card.indexOf("function ApplyScopeSheet"), card.indexOf("function useLoadWhenVisible"));
    expect(sheet).toContain(">キャンセル</Button>");
    expect(sheet).toContain(">変更</Button>");
    expect(sheet).not.toContain(">OK</Button>");
  });
  it("削除・アーカイブ・アーカイブ解除・ログアウト・翻訳の確認はすべて「キャンセル」を持つ", () => {
    const src = read("app/components/modals/ConfirmModals.tsx");
    // 主ボタンのフッターは SheetFooter ごとに CancelButton を先頭に置く（読み込み中の画面を含む）
    const footers = src.match(/<SheetFooter>.*?<\/SheetFooter>/g) || [];
    expect(footers).toHaveLength(8);
    for (const f of footers) expect(f.startsWith("<SheetFooter><CancelButton ")).toBe(true);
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
