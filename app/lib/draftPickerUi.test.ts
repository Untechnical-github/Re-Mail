import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");

describe("下書きを選ぶ・作成ボタン・一覧の編集／削除アイコン（2026-12-19 本人指示）", () => {
  it("「ほかに下書きが○件」は出さず、入力欄を開いても「下書きを選択」を勝手には出さない", () => {
    expect(read("app/components/Composer.tsx")).not.toContain("ほかに下書きが");
    const app = read("app/hooks/useMailApp.ts");
    expect(app).not.toContain("openOthersOnCompose");
    expect(app).toContain("composeActive, composeDialogOpen: !!composeDialog,");
  });

  it("下書きが2つ以上なら、選ぶまで入力欄に何も出さず、押したら入力欄を開かずに「下書きを選択」（2026-12-19 20:10 本人指示）", () => {
    const inbound = read("app/hooks/useGmailDraftInbound.ts");
    // 転送で退かした書きかけも数える（2026-12-31 本人指示）
    expect(inbound).toContain('if ((local && hasDraftText(local.content, room)) || total >= 2) setGate(');
    // 1つだけなら、そのまま入力欄に出す
    expect(inbound).toContain("pickDraft(room, othersWithText, othersWithText[0].draftId);");
    const composer = read("app/components/Composer.tsx");
    expect(composer).toContain('aria-label="下書きを選択"');
    expect(composer).toContain("onPointerDown={(e) => e.stopPropagation()} onFocus={(e) => e.stopPropagation()}");
    expect(composer).toContain("disabled={pickFirst ||");
    expect(read("app/HomePage.tsx")).toContain("const showComposeExtras = !state.draftPickerPending && (");
  });

  it("選んだ・閉じた・入力欄を使ったら、チャットを開き直すまで出さない", () => {
    const inbound = read("app/hooks/useGmailDraftInbound.ts");
    // 転送の内容を入れたチャットは開いても隠さない（2026-12-31 本人指示）
    expect(inbound).toContain('setGate(selectedSender && skipGateRoom === selectedSender ? { room: selectedSender, status: "done" } : null);');
    expect(inbound).toContain('if (composeActive && gateOf !== "done") setGate({ room: selectedSender, status: "done" });');
    expect(inbound).toContain('else if (gateOf === "picking" && !composeDialogOpen && pickBusy !== selectedSender) setGate({ room: selectedSender, status: "done" });');
  });

  it("入力欄が持っている下書きの件名は送るときと同じ（返信は欄の件名、空なら返信元から作る。「(件名なし)」にならない）", () => {
    const inbound = read("app/hooks/useGmailDraftInbound.ts");
    expect(inbound).toContain("const subjectOf = (c: { subject: string; replyToMessage: Email | null }) => (c.replyToMessage ? outgoingReplySubject(c.subject, c.replyToMessage.subject) : c.subject);");
    expect(inbound).toContain("inputItem.push({ key: INPUT_KEY, to, subject: subjectOf(c),");
  });

  it("「今の入力」は出さず、入力欄が持っている下書きもほかと同じに選べる・消せる（2026-12-19 20:52 本人指示）", () => {
    const home = read("app/HomePage.tsx");
    expect(home).not.toContain('"今の入力"');
    expect(home).not.toContain("it.current");
    const inbound = read("app/hooks/useGmailDraftInbound.ts");
    expect(inbound).not.toContain("current: true");
    expect(inbound).toContain("onDelete: (key: string) => (key === INPUT_KEY ? confirmDeleteInput(room, list) : isStashId(key) ? confirmDeleteStashed(room, key) : confirmDelete(room, list, key)),");
    // 保存と入れ違わないよう保存の列で消し、Gmail で書き換えられていれば消さない。消せたら入力欄を既定に戻す
    expect(inbound).toContain("const run = (): Promise<void> => core.enqueueTask(async () => {");
    expect(inbound).toContain('await core.deleteGmailDraft(core.accountOf(room), now.link.draftId, now.link.messageId ?? "")');
    expect(inbound).toContain("await resetInput(room);");
  });

  it("入力欄の「…」（引用・署名を開く）ボタンは出さない。引用・署名はたたんだまま送る", () => {
    const editor = read("app/components/ComposeEditor.tsx");
    expect(editor).not.toContain("引用・署名を表示");
    expect(editor).not.toContain("hasFoldable");
  });

  it("各下書きの右に削除ボタン。Gmail で書き換えられていれば消さない", () => {
    const home = read("app/HomePage.tsx");
    expect(home).toContain('aria-label="この下書きを削除"');
    const inbound = read("app/hooks/useGmailDraftInbound.ts");
    expect(inbound).toContain("core.deleteGmailDraft(core.accountOf(room), meta.draftId, meta.messageId)");
    expect(inbound).toContain('confirmLabel: "削除する"');
  });

  it("チャット作成ボタンは＋", () => {
    expect(read("app/components/ChatList.tsx")).toContain('<PlusIcon className="w-7 h-7" />');
    expect(read("app/components/NavBar.tsx")).toContain('<PlusIcon className="w-5 h-5" />');
  });

  it("フィルター・タブの編集／削除はアクションバーと同じアイコン・大きさ", () => {
    for (const f of ["app/components/modals/FilterTool.tsx", "app/components/modals/TabSettings.tsx"]) {
      const s = read(f);
      expect(s).toContain('import { ACTION_BAR_ICON, EditIcon, TrashIcon } from "../ui";');
      expect(s).not.toContain("const EditIcon = () =>");
      expect(s).toContain("w-12 h-12 inline-flex");
    }
    // タブ・フィルターの条件の削除は kit の ConditionList（2027-01-02）
    expect(read("app/components/kit.tsx")).toContain("<TrashIcon className={ACTION_BAR_ICON} />");
  });
});
