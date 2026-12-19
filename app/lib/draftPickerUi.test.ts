import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");

describe("下書きを選ぶ・作成ボタン・一覧の編集／削除アイコン（2026-12-19 本人指示）", () => {
  it("「ほかに下書きが○件」は出さず、入力欄を開いたら先に「下書きを選ぶ」を出す（ほかの確認画面があれば出さない）", () => {
    expect(read("app/components/Composer.tsx")).not.toContain("ほかに下書きが");
    const app = read("app/hooks/useMailApp.ts");
    expect(app).toContain("if (gmailInbound.othersCount > 0) gmailInbound.openOthersOnCompose();");
    expect(app).toContain("}, [composeActive, selectedSender]);");
    const inbound = read("app/hooks/useGmailDraftInbound.ts");
    expect(inbound).toContain("setComposeDialog(prev => (auto && prev ? prev : dialog));");
  });

  it("各下書きの右に削除ボタン。今の入力には出さず、Gmail で書き換えられていれば消さない", () => {
    const home = read("app/HomePage.tsx");
    expect(home).toContain('aria-label="この下書きを削除"');
    expect(home).toContain("{it.current ? <span");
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
    expect(read("app/components/modals/AdvancedConditionsEditor.tsx")).toContain("<TrashIcon className={ACTION_BAR_ICON} />");
  });
});
