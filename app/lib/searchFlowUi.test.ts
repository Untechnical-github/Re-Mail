import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 検索から転送・返信、アクションバーの共通化と大きさ、ブロックの選択（2026-12-15 の指示）。画面の構造を、ソースの形で確かめる
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const search = read("app/components/modals/SearchModal.tsx");
const ui = read("app/components/ui.tsx");

describe("検索から転送", () => {
  it("検索のシートの上に重なる画面で、← は検索へ戻り × は検索ごと閉じ、転送したら検索ごと閉じる", () => {
    expect(search).toContain("setForwardMsg(oneMail)");
    expect(search).toMatch(/nav=\{\{ onBack: \(\) => setForwardMsg\(null\), onCloseAll: handleClose, onForwarded/);
    expect(search).not.toMatch(/forwardOne = \(\) => \{[^}]*setModal/);
  });
  it("転送の画面は見出し（←／×）とフッター（右下の転送だけ。左下のキャンセルは無い）を固定し、中身だけスクロールする", () => {
    const c = read("app/components/modals/ComposeNewChatModal.tsx");
    expect(c).toContain("<SheetHeader");
    expect(c).toContain("<SheetFooter>");
    expect(c).not.toContain("onCancel");
    expect(c).not.toContain("max-h-[80vh]");
    expect(c).toContain("headerNav = nav ? { onBack: nav.onBack, onClose: nav.onCloseAll } : { onClose: safeBack }");
    expect(read("app/components/Modals.tsx")).toContain('modal.type === "compose_new_chat"');
  });
});

describe("検索から返信", () => {
  it("チャットが開き、下書きの読み戻し（返信先を上書きする）が終わってから返信先を選ぶ", () => {
    const app = read("app/hooks/useMailApp.ts");
    expect(app).toContain("selectedSender !== pendingReply.room || draftReadyRoom !== pendingReply.room");
    expect(app).toContain("[pendingReply, selectedSender, draftReadyRoom]");
    expect(search).toContain("app.actions.setPendingReply({ room, msg: oneMail })");
  });
});

describe("アクションバーの共通化と大きさ", () => {
  it("検索は一覧・トークと同じ部品（ボタン・枠・件数ラベル）で、並び順の行に重ねる", () => {
    expect(search).toContain("<ActionBarShell className={ACTION_BAR_COVER} count={n}>");
    expect(search).toContain("{kind !== null && renderBulkBar()}");
    // 並び順の行はスクロール領域の外に固定し、結果をスクロールしてもアクションバーが上下に動かない（2026-12-16）
    expect(search).not.toContain("sticky top-0");
    expect(search.indexOf(">新しい順</Chip>")).toBeLessThan(search.indexOf("handleLoadMoreChats();")); // 並び順の行はスクロール領域（onScroll）より前
    expect(search).not.toContain("ACTION_BAR_MSG");
    expect(ui).toContain("const btnBase = ACTION_BAR_BTN_BASE;");
    expect(ui).toContain("? ACTION_BAR_COVER");
    expect(ui).toContain("? ACTION_BAR_FLOAT");
  });
  it("ボタンはアイコン24px・文字12px・高さ56px（タッチは64px）で、はみ出す分は横スクロール", () => {
    expect(ui).toContain('ACTION_BAR_ICON = "w-6 h-6"');
    expect(ui).toMatch(/ACTION_BAR_BTN_BASE = "[^"]*min-h-14 pointer-coarse:min-h-16[^"]*text-xs/);
    // 横スクロールは中のボタン行だけ。外枠はスクロールしないので「n件選択中」が中央に固定される（2026-12-16）
    expect(ui).toMatch(/ACTION_BAR_ROW = "[^"]*overflow-x-auto/);
    expect(ui).not.toMatch(/ACTION_BAR_COVER = "[^"]*overflow-x-auto/);
    expect(ui).not.toMatch(/ACTION_BAR_FLOAT = "[^"]*overflow-x-auto/);
  });
});

describe("ブロックの選択", () => {
  it("チャットのアクションバー・検索結果・設定のブロック追加の3か所に、同じ選択（これまでのメールも対象にするか。行き先はゴミ箱だけ）を当てる", () => {
    expect(read("app/components/modals/ConfirmModals.tsx")).toContain("<BlockOptions value={choice} onChange={setChoice} />");
    expect(search).toContain("<BlockOptions value={blockChoice} onChange={setBlockChoice} />");
    expect(read("app/components/modals/GmailAccountSettings.tsx")).toContain("<BlockOptions value={choice} onChange={setChoice} />");
  });
  it("ゴミ箱行きのフィルターを作り、これまでのメールは既存適用（applyFilterToExisting）で当てる", () => {
    const h = read("app/hooks/useChatArchive.ts");
    expect(h).toContain("planChatBlock(rooms, r => !!chatConfigsRef.current[r]?.isGroup, getRoomAddress, existing)");
    expect(h).toContain("applyFilterToExisting(t.account, { from: t.address }, blockApplyAction())");
    expect(read("app/components/modals/GmailAccountSettings.tsx")).toContain("blockFilterFor(text)");
  });
  it("行き先の選択も表示もない（迷惑メール行きはない）", () => {
    for (const f of ["shared.tsx", "ConfirmModals.tsx", "GmailAccountSettings.tsx", "SearchModal.tsx"]) expect(read(`app/components/modals/${f}`)).not.toContain("BLOCK_DESTINATION");
  });
});
