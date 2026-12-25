// チャット・トーク・検索のアクションバーの「移動」を廃止前と同じ仕様で復活させたことの確認（2026-12-17）。
// 画面の部品は単体で描画できないため、入口になる文字・値がソースにあるかを読んで確かめる
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("移動の入口がある（チャット一覧・トーク・検索。2026-12-17 復活）", () => {
  it("一覧・トークのアクションバーに「移動」ボタンがある", () => {
    const src = read("app/components/ui.tsx");
    expect(src).toContain('renderLabel("移動"');
    expect(src).toContain("FolderIcon");
    expect(src).toContain("_move`");
  });
  it("検索のアクションバー（チャット・メールとも）に「移動」があり、一覧と同じ場所の選択・確認の画面へ進む（2026-12-25 専用の移動先の画面は廃止）", () => {
    const src = read("app/components/modals/SearchModal.tsx");
    expect(src.match(/label="移動"/g)).toHaveLength(2);
    expect(src).toContain('onClick={() => startRoomFlow("move")}');
    expect(src).toContain('onClick={() => startMailFlow("move")}');
    expect(src).toContain("<CategorizedActionSelect app={app} flow={flow} />");
    expect(src).not.toContain('label="移動先"');
  });
  it("確認画面（categorized_action_select）は場所ごとに移動先を選べる（受信箱・アーカイブ・迷惑メール・ゴミ箱。2026-12-19 にアーカイブを追加）", () => {
    expect(read("app/hooks/useMailboxActions.ts")).toMatch(/categorized_action_select[^\n]*action: "move"/);
    const src = read("app/components/modals/CategorizedActionSelect.tsx");
    expect(src).toContain('"archive" | "delete" | "move"');
    expect(src).toContain('MOVE_DEST_BOXES = ["INBOX", "ARCHIVE", "SPAM", "TRASH"]');
    expect(src).toContain("flow.move(groups)");
    expect(read("app/components/modals/actionFlow.ts")).toContain("a.executeBatchMove(groups)");
  });
  it("移動も場所の選択のあとに確認画面を挟み、確認画面では移動先だけを選ぶ（「移動先を選んでください」は出さない。2026-12-25）", () => {
    const src = read("app/components/modals/CategorizedActionSelect.tsx");
    expect(src).toContain('if (action === "move" && !moveConfirm) { setMoveConfirm(true); return; }');
    expect(src).toContain('<SheetPage title="メールを移動"');
    expect(src).not.toContain("移動先を選んでください");
    // 確認画面で押せるのは移動先のラジオだけ（場所のチェックボックスは出さない）
    const confirm = src.slice(src.indexOf("if (moveConfirm) {"), src.indexOf("  return (\n    <SheetPage title={actionTitle[action]}"));
    expect(confirm).toContain("<RadioGroup");
    expect(confirm).not.toContain("<Checkbox");
  });
  it("迷惑メールへの移動は SPAM ラベルの付け外し（「報告」とは名乗らない）", () => {
    expect(read("app/lib/mailboxOps.ts")).toContain('case "SPAM"');
    for (const f of ["app/components/ui.tsx", "app/components/modals/SearchModal.tsx", "app/components/modals/CategorizedActionSelect.tsx"]) {
      expect(read(f), f).not.toContain("迷惑メールとして報告");
    }
  });
  it("選択モードに移動がある", () => {
    expect(read("app/types/mail.ts")).toMatch(/chat_move/);
    expect(read("app/types/mail.ts")).toMatch(/msg_move/);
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
