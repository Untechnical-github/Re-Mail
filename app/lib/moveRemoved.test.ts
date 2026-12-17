// チャット・トーク・検索から「移動」と迷惑メール行きの入口を無くしたことの確認（2026-12-15）。
// 画面の部品は単体で描画できないため、入口になる文字・値がソースに残っていないかを読んで確かめる
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");
const UI = ["app/components/ui.tsx", "app/components/ChatList.tsx", "app/components/TalkView.tsx", "app/components/modals/SearchModal.tsx", "app/components/modals/CategorizedActionSelect.tsx"];

describe("移動の入口が無い（チャット一覧・トーク・検索）", () => {
  it("アクションバー・検索のボタンや移動先の画面が無い", () => {
    for (const f of UI) {
      const src = read(f);
      expect(src, f).not.toMatch(/label="移動"|renderLabel\("移動"|移動先|_move\b|"move"|FolderIcon|executeBatchMove/);
    }
  });
  it("迷惑メール行きのボタン・移動先が無い", () => {
    for (const f of UI) expect(read(f), f).not.toMatch(/destination:\s*"SPAM"|\["SPAM", "迷惑メール"\]|"SPAM", label/);
    expect(read("app/lib/mailboxOps.ts")).not.toMatch(/case "SPAM"/);
  });
  it("選択モードに移動が無い", () => {
    expect(read("app/types/mail.ts")).not.toMatch(/chat_move|msg_move/);
    expect(read("app/lib/mailAppHelpers.ts")).not.toMatch(/chat_move|msg_move/);
  });
  it("確認画面（categorized_action_select）はアーカイブと削除だけ", () => {
    expect(read("app/hooks/useMailboxActions.ts")).not.toMatch(/categorized_action_select[^\n]*action: "move"/);
    expect(read("app/components/modals/CategorizedActionSelect.tsx")).toContain('"archive" | "delete"');
  });
});

describe("アーカイブ・迷惑メール・ゴミ箱のリストは無い（2026-12-17 に廃止。場所タブと検索が代わり）", () => {
  it("設定のアカウント画面に入口が無く、フィルターだけ残る", () => {
    const src = read("app/components/modals/SettingsModal.tsx");
    expect(src).not.toContain("ArchiveList");
    expect(src).not.toContain("BoxListPage");
    expect(src).not.toMatch(/title="アーカイブ"|title="迷惑メール"|title="ゴミ箱"/);
    expect(src).toContain('title="フィルター"');
    expect(read("app/types/mail.ts")).not.toMatch(/page: "archive"|page: "spam"|page: "trash"/);
  });
});
