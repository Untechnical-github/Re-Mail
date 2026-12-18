import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 選択モードのアクションバー（一覧・トーク・検索結果）は、全選択の左にキャンセルがあり、全選択は解除しない（2026-12-18 本人指示）
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("アクションバーのキャンセルと全選択", () => {
  it("ActionBar（一覧・トーク）は全選択の左にキャンセルがあり、全選択は解除しない", () => {
    const ui = read("app/components/ui.tsx");
    const bar = ui.slice(ui.indexOf("export function ActionBar"));
    expect(bar.indexOf('"キャンセル"')).toBeGreaterThan(-1);
    expect(bar.indexOf('"キャンセル"')).toBeLessThan(bar.indexOf('"全選択"'));
    expect(bar).not.toContain("allKeysSelected(selectedIds, allIds)");
  });
  it("検索結果のアクションバーも全選択の左にキャンセルがあり、全選択は解除しない", () => {
    const s = read("app/components/modals/SearchModal.tsx");
    const bar = s.slice(s.indexOf("const renderBulkBar"), s.indexOf("const renderBulkBar") + 3500);
    expect(bar.indexOf('label="キャンセル"')).toBeGreaterThan(-1);
    expect(bar.indexOf('label="キャンセル"')).toBeLessThan(bar.indexOf('label="全選択"'));
    expect(bar).toContain("selectAllKeys(prev, uniqueKeys)");
    expect(bar).not.toContain("toggleAllKeys(prev, uniqueKeys)");
  });
  it("一覧とトークではアクションバーを重ねて出す（タブ2行・メッセージの位置が動かない）", () => {
    expect(read("app/components/ChatList.tsx")).toContain('<ActionBar app={app} isChat={true} overlay="cover" />');
    expect(read("app/components/TalkView.tsx")).toContain('<ActionBar app={app} isChat={false} overlay="float" />');
  });
});

describe("「n件選択中」の位置", () => {
  it("一覧・トーク・検索結果は共通の外枠 ActionBarShell でアイコンの下・中央固定に出す", () => {
    const ui = read("app/components/ui.tsx");
    // 件数ラベルは横スクロールするボタン行の外（外枠）に置くので、横に送っても中央から動かない（2026-12-16）
    expect(ui).toContain("<div className={rowClassName ?? ACTION_BAR_ROW}>{children}</div>");
    expect(ui).toContain("{count !== undefined && count > 0 && <SelectedCountLabel n={count} />}");
    expect(ui).toContain("count={showBanner ? selectedIds.length : undefined}");
    expect(read("app/components/modals/SearchModal.tsx")).toContain("<ActionBarShell className={ACTION_BAR_COVER} count={n}>");
    expect(read("app/components/modals/SearchModal.tsx")).not.toContain("py-0.5\">{n}件選択中");
  });
});
