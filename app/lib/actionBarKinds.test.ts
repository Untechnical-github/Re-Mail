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

describe("チャットの選択のアクションバーの並び（メールの選択と揃える。2026-12-29 本人指示）", () => {
  const order = (src: string, words: string[]) => words.map(w => src.indexOf(w));
  const ascending = (xs: number[]) => xs.every((x, i) => x >= 0 && (i === 0 || x > xs[i - 1]));
  it("一覧・トーク：名前の変更・既読・ピン留め・スター・重要・ラベル・移動・アーカイブ・削除", () => {
    const ui = read("app/components/ui.tsx");
    const bar = ui.slice(ui.indexOf("export function ActionBar("));
    const chat = bar.slice(bar.indexOf("{isChat && ("));
    expect(ascending(order(chat, ['"名前の変更"', '"未読" : "既読"', '"ピン解除" : "ピン留め"', '"スター解除" : "スター"', '"重要解除" : "重要"', '"ラベル"', '"移動"', '"アーカイブ解除" : "アーカイブ"', '"削除"']))).toBe(true);
    // チャットのスター・重要・ラベルはチャット単位の操作（表示範囲のメール全体）へ
    expect(chat).toContain("chatsStarred ? \"unstar\" : \"star\"");
    expect(chat).toContain("`${modePrefix}_labels`");
  });
  it("検索のチャットの選択も同じ並びで、同じ処理（applyChatLabelOp・LabelEditor の rooms）", () => {
    const s = read("app/components/modals/SearchModal.tsx");
    const bar = s.slice(s.indexOf("const renderBulkBar"));
    const room = bar.slice(bar.indexOf("{isRoom ? ("), bar.indexOf(") : (", bar.indexOf("{isRoom ? (")));
    expect(ascending(order(room, ['label="名前の変更"', '"未読" : "既読"', '"ピン解除" : "ピン留め"', '"スター解除" : "スター"', '"重要解除" : "重要"', 'label="ラベル"', 'label="移動"', '"アーカイブ解除" : "アーカイブ"', 'label="削除"']))).toBe(true);
    expect(s).toContain("app.actions.applyChatLabelOp(chosenRooms");
    expect(s).toContain("rooms={chosenRooms} extra={searchExtra}");
  });
  it("チャットの既読・未読は、読み込み済みのメールが無くてもグレーアウトしない", () => {
    const ui = read("app/components/ui.tsx");
    expect(ui).toContain('!isChat && readTargets.length === 0 ? "opacity-30');
    const s = read("app/components/modals/SearchModal.tsx");
    expect(s).not.toContain("disabled={roomEmailsN === 0}");
  });
  it("チャットの既読・スター・重要・ラベルは、読み込み済みはすぐ、残りは集めてから Gmail へ（useMailboxActions の applyChatLabelOp）", () => {
    const h = read("app/hooks/useMailboxActions.ts");
    const fn = h.slice(h.indexOf("const applyChatLabelOp"), h.indexOf("// 削除のコア処理"));
    expect(fn).toContain("collectRooms(rooms, extra)");
    expect(fn).toContain("unloadedOf(r.emails, loaded, myEmail)");
    expect(fn).toContain("op.kind === \"read\" ? gmailSyncFailed(`メールの${label}`) : labelFailMessage(labelChangeFromSelection(op.selection))");
    expect(h).toContain("chunkIds(allIds, APPLY_CHUNK)");
  });
});
