import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 検索結果の選択：スマホでは左の選択ボタンを足さず、アバター自体をチェックに変える（2026-12-17 本人指示。
// 選択前後で行の位置・幅が変わらない）。チャット一覧・トークも同じ。PC（マウス）は今のまま左のチェック。
// 2026-12-21 本人指示で、画面の幅ではなくマウスの有無（selectionInput.ts の共通の判定）で決める（タブレットを考慮）
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const s = read("app/components/modals/SearchModal.tsx");

describe("検索結果の長押し選択", () => {
  it("左のチェックはマウスのある端末だけ出し、無い端末はアバターがチェックに変わる（一覧・トーク・検索で同じ判定）", () => {
    const list = read("app/components/ChatList.tsx");
    const talk = read("app/components/TalkView.tsx");
    expect(s).toContain("const selectInput = selectionInput(app.state.hasMouse);");
    expect(list).toContain("const selectInput = selectionInput(state.hasMouse);");
    expect(talk).toContain("const selectInput = selectionInput(state.hasMouse);");
    for (const src of [s, list, talk]) {
      expect(src).toContain("const showCheck = selectInput.checkbox;");
      // 選択の見た目・長押しは画面の幅（isMobile）で決めない
      expect(src).not.toMatch(/isMobile && (<Avatar|inChatSelection|inMsgSelection|\(kind)/);
    }
    // 長押しも同じ判定
    expect(list).toContain("if (rowEl && room && selectInput.longPress) longPressRef");
    expect(talk).toContain("selectInput.longPress && !inMsgSelection");
    expect(talk).toContain("const bubbleTextSelectable = !selectInput.longPress || inMsgSelection;");
    // マウスの判定は useMailApp の hasMouse 1か所（共通のメディアクエリ）
    expect(read("app/hooks/useMailApp.ts")).toContain("window.matchMedia(MOUSE_QUERY)");
    // チャット行・メール行とも showCheck のときだけ左のチェックを描く
    expect(s.match(/\{showCheck && \(/g)?.length).toBe(2);
    // スマホの検索結果はアバターを常に出し、選んだ行だけチェックに変える
    expect(s.match(/selectInput\.avatarCheck && <Avatar /g)?.length).toBe(2);
    expect(list).toContain("selected={selectInput.avatarCheck && inChatSelection && isSelected}");
    expect(talk).toContain("selected={selectInput.avatarCheck && inMsgSelection && isSelected}");
    expect(talk).toContain("{selectInput.avatarCheck && inMsgSelection && isSelected && isMe && (");
    // アバターの selected は同じ大きさの丸のまま中身だけチェックになる
    expect(read("app/components/kit.tsx")).toContain("selected = false");
  });
  it("PCでもメール選択中に相手のアバターが消えず、選択中は場所の名前を出さない（2026-12-17）", () => {
    const talk = read("app/components/TalkView.tsx");
    expect(talk).toContain("const partnerAvatar = !isMe && <Avatar ");
    expect(talk).not.toContain("(state.isMobile || !inMsgSelection)");
    expect(talk).toContain("const showBoxName = !isCurrentBox;");
    expect(talk).not.toContain("const showBoxName = inMsgSelection");
  });
  it("PCでチャットをホバーしてもアーカイブ・既読のボタンは出ない（2026-12-17）", () => {
    const list = read("app/components/ChatList.tsx");
    expect(list).not.toContain("hoverBar");
    expect(list).not.toContain("group-hover:flex");
    expect(list).not.toContain("rowActionsOf");
  });
  it("ロゴは戻るボタンの場所を常に空けた右にあり、選択モードで動かない", () => {
    const list = read("app/components/ChatList.tsx");
    expect(list).toContain('className="w-9 h-9 pointer-coarse:w-tap pointer-coarse:h-tap flex-shrink-0"');
  });
  it("長押しはマウスの無い端末だけで、同じ時間・ずれ判定を使い、長押し直後のクリックで開かない", () => {
    expect(s).toContain('import { LONG_PRESS_MS, movedBeyondSlop } from "../../lib/chatListUi";');
    expect(s).toContain("if (e.touches.length !== 1 || !selectInput.longPress || !canToggle) return;");
    expect(s).toContain("movedBeyondSlop(t.clientX - s.x, t.clientY - s.y)");
    expect(s).toContain("suppressClickRef.current = true;");
    expect(s.match(/\{\.\.\.rowTouchHandlers\(toggle, canCheck\)\}/g)?.length).toBe(2);
  });
  it("選択モード中は行を押しても開かず、選ぶ／外す（一覧・トークと同じ）", () => {
    expect(s).toContain("if (kind !== null) toggle();");
    expect(s).toContain("onClick={rowClick(toggle, () => handleOpenChat(info.room))}");
    expect(s).toContain("onClick={rowClick(toggle, () => { if (room) handleJumpToMessage(room, email, field); })}");
  });
});
