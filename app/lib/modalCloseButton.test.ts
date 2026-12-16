import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 全モーダルは右上に × があり、主ボタン（保存・登録など）はフッターの中央にある（2026-12-16）。キャンセルのボタンは × と重なるので置かない
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const MODAL_FILES = [
  "app/components/modals/ConfirmModals.tsx",
  "app/components/modals/RenameModal.tsx",
  "app/components/modals/SelectSendAccountModal.tsx",
  "app/components/modals/ReplyTargetModal.tsx",
  "app/components/modals/CategorizedActionSelect.tsx",
  "app/components/modals/LabelEditModal.tsx",
  "app/components/modals/AccountMenuModal.tsx",
  "app/components/ComposeEditor.tsx",
  "app/HomePage.tsx",
];

describe("モーダルの × と中央の主ボタン", () => {
  it("SheetFooter は既定で中央、end を付けたときだけ右（検索ボタン）", () => {
    const kit = read("app/components/kit.tsx");
    expect(kit).toMatch(/end \? "justify-end" : "justify-center"/);
    expect(read("app/components/modals/SearchModal.tsx")).toContain("<SheetFooter end>");
  });
  it.each(MODAL_FILES)("%s にキャンセルのボタンが無い", (f) => {
    expect(read(f)).not.toContain(">キャンセル<");
  });
  it("確認・名前の変更・送信元・リンクの入力などは SheetPage（見出しの ×）で組む", () => {
    for (const f of ["app/components/modals/ConfirmModals.tsx", "app/components/modals/RenameModal.tsx", "app/components/modals/SelectSendAccountModal.tsx", "app/components/ComposeEditor.tsx"]) {
      expect(read(f)).toContain("<SheetPage");
    }
    for (const f of ["app/components/modals/ReplyTargetModal.tsx", "app/components/modals/CategorizedActionSelect.tsx", "app/components/modals/AccountMenuModal.tsx"]) {
      expect(read(f)).toContain("<SheetHeader");
    }
  });
  it("モーダルの枠はすべて page（見出しとフッターが動かない）", () => {
    expect(read("app/components/Modals.tsx")).toContain("<Sheet page>");
  });
});
