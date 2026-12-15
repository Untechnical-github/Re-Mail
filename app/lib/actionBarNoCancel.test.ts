import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 選択モードのアクションバー（一覧・トーク・検索結果）にキャンセルボタンは無い（2026-12-15。全選択のトグルで解除し、戻る操作は今のまま）
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("アクションバーのキャンセル廃止", () => {
  it("ActionBar（一覧・トーク）にキャンセルのボタンが無く、全選択は全選択済みなら解除（safeBack）する", () => {
    const ui = read("app/components/ui.tsx");
    const bar = ui.slice(ui.indexOf("export function ActionBar"));
    expect(bar).not.toContain('"キャンセル"');
    expect(bar).toMatch(/allKeysSelected\(selectedIds, allIds\)\) \{ safeBack\(\)/);
  });
  it("検索結果のアクションバーにキャンセルのボタンが無く、全選択はトグル", () => {
    const s = read("app/components/modals/SearchModal.tsx");
    const bar = s.slice(s.indexOf("const renderBulkBar"), s.indexOf("const renderBulkBar") + 3500);
    expect(bar).not.toContain('label="キャンセル"');
    expect(bar).toContain("toggleAllKeys(prev, uniqueKeys)");
  });
  it("一覧とトークではアクションバーを重ねて出す（タブ2行・メッセージの位置が動かない）", () => {
    expect(read("app/components/ChatList.tsx")).toContain('<ActionBar app={app} isChat={true} overlay="cover" />');
    expect(read("app/components/TalkView.tsx")).toContain('<ActionBar app={app} isChat={false} overlay="float" />');
  });
});

describe("「n件選択中」の位置", () => {
  it("一覧・トーク・検索結果は共通部品 SelectedCountLabel でアイコンの下に出す", () => {
    expect(read("app/components/ui.tsx")).toContain("<SelectedCountLabel n={selectedIds.length} />");
    expect(read("app/components/modals/SearchModal.tsx")).toContain("<SelectedCountLabel n={n} />");
    expect(read("app/components/modals/SearchModal.tsx")).not.toContain("py-0.5\">{n}件選択中");
  });
});
