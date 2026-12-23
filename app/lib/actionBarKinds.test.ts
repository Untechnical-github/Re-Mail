import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 2026-12-15：長押しメニューの廃止（操作はアクションバーへ）、検索結果のアクションバー（チャットは一覧のもの、メールはトークのもの）。ブロックは 2026-12-17 に廃止
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("長押し・右クリックのメニューの廃止", () => {
  it("チャット一覧・トークに行／吹き出しのメニュー（Menu の行メニュー・「その他の操作」・runMessageAction）が残っていない", () => {
    const list = read("app/components/ChatList.tsx");
    expect(list).not.toContain("openMenu");
    expect(list).not.toContain("menuItems");
    expect(list).not.toContain("その他の操作");
    const talk = read("app/components/TalkView.tsx");
    expect(talk).not.toContain("msgMenu");
    expect(talk).not.toContain("messageMenuItems");
    expect(read("app/hooks/useMailboxActions.ts")).not.toContain("runMessageAction");
  });
  it("メニューにあった操作はアクションバーにある（ピン留め・既読・名前変更・アーカイブ・削除）。ブロックの入口は無い", () => {
    const ui = read("app/components/ui.tsx");
    const bar = ui.slice(ui.indexOf("export function ActionBar"));
    for (const w of ['"名前の変更"', '"ピン留め"', "削除"]) expect(bar).toContain(w);
    expect(bar).not.toContain('chat_block');
    expect(bar).not.toContain('"ブロック"');
  });
});

describe("検索結果のアクションバー", () => {
  const s = read("app/components/modals/SearchModal.tsx");
  it("チャットとメールは最初に選んだ種類で固定し、もう一方のチェックは押せない", () => {
    expect(s).toContain("selectionKind(selectedRooms.size, selected.size)");
    expect(s).toContain('canToggleKind(kind, "room")');
    expect(s).toContain('canToggleKind(kind, "mail")');
  });
  it("チャットには名前変更、メールには転送・リプライ（1件のとき）を出す。ブロックは出さない", () => {
    const bar = s.slice(s.indexOf("const renderBulkBar"));
    for (const w of ['label="名前の変更"', 'label="転送"', 'label="リプライ"', "disabled={!oneMail}", "disabled={!oneRoom}"]) expect(bar).toContain(w);
    expect(bar).not.toContain('label="ブロック"');
  });
});
