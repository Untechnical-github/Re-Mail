import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// チャット単位の削除・移動・アーカイブ・解除の件数と実行は、集めた表示範囲のそのチャットのメール全体（2026-12-29 本人指示）
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("場所の選択・確認の画面（チャット）", () => {
  it("選択・削除・アーカイブ・解除の画面は、集め終えるまで「読み込み中」、失敗は読み込み失敗＋再試行（共通の ChatCollectGate・LoadingNote・LoadFailed）", () => {
    const c = read("app/components/modals/ConfirmModals.tsx");
    const gate = c.slice(c.indexOf("export function ChatCollectGate"), c.indexOf("// 確認のモーダルで、選んだ"));
    expect(gate).toContain("<LoadingNote />");
    expect(gate).toContain('<LoadFailed target="メール"');
    expect(gate).toContain("app.actions.startCollection(rooms, flow.extra)");
    for (const w of ['title="メールを削除"', 'title="メールをアーカイブ"', 'title="アーカイブを解除"']) expect(c).toContain(w);
    expect(read("app/components/modals/CategorizedActionSelect.tsx")).toContain("<ChatCollectGate");
  });
  it("件数は集めたメール（アカウント×場所で1通）で数え、groupedEmails を直接数えない", () => {
    const s = read("app/components/modals/CategorizedActionSelect.tsx");
    expect(s).toContain('flow.emails([chatId], "chat")');
    expect(s).not.toContain("groupedEmails[chatId");
    expect(s).toContain("counted[key].add(email.id)");
  });
  it("実行は集めたメールのうち選んだ場所のものだけ（確認のあとに集め直さない）", () => {
    const f = read("app/components/modals/actionFlow.ts");
    expect(f).toContain('executeConfirmedAction(modal.targetMode === "chat" ? emails(modal.targets, "chat") : undefined)');
    const h = read("app/hooks/useMailboxActions.ts");
    expect(h).toContain("inSelectedBoxes(chatEmails ?? getActionableEmails(targets, targetMode), m.boxes, myEmail)");
    const c = read("app/components/modals/ConfirmModals.tsx");
    expect(c).toContain("app.actions.archiveChats(rooms, future, archivable)");
    expect(c).toContain("app.actions.unarchiveChats(rooms, hasFilter && keepFilter, byRoom)");
    const a = read("app/hooks/useChatArchive.ts");
    expect(a).not.toContain("idsOnly");
    expect(a).not.toContain("truncated");
  });
  it("操作を始めるたびに前の収集を捨てる（一覧・トークの runAction、検索の startRoomFlow）", () => {
    const h = read("app/hooks/useMailboxActions.ts");
    expect(h.match(/if \(targetMode === "chat"\) resetCollection\(\);/g)?.length).toBe(4);
    expect(read("app/components/modals/SearchModal.tsx")).toContain("app.actions.resetCollection();");
  });
  it("再試行は Gmail が受け付けなかったメールだけをもう一度動かす", () => {
    const a = read("app/hooks/useChatArchive.ts");
    expect(a).toContain("archiveChats(rooms, future, failedMails)");
    expect(a).toContain("unarchiveChats([...retryRooms.keys()], keepFilter, retryRooms)");
  });
});

describe("アーカイブ解除の表示範囲と、削除・移動のボタン（2026-12-29 本人指示）", () => {
  it("解除は一覧・トーク・検索のどの入口でも、表示設定・タブ・検索の場所によらずアーカイブを範囲に入れる（withArchive）", () => {
    expect(read("app/components/modals/actionFlow.ts")).toContain('modal.type === "confirm_unarchive" ? withArchive(a.chatScopeExtra)');
    const s = read("app/components/modals/SearchModal.tsx");
    expect(s).toContain('step.type === "confirm_unarchive" ? withArchive(searchExtra)');
    expect(s).toContain("extra: extraOf(step)");
  });
  it("チャットの削除・移動は、読み込み済みのメールだけが対象外でもグレーアウトしない（メールの決まり・ゴミ箱タブの削除は残る）", () => {
    const u = read("app/components/ui.tsx");
    expect(u).not.toContain("isChatActionRestricted");
    expect(u).toContain("isActionBoxRestricted(action, getFindBarBoxKey(msg))");
    expect(read("app/lib/chatListUi.ts")).toContain("deleteDisabled: activeChatTab === \"trash\"");
  });
});
