import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 検索結果の選択：スマホでは左の選択ボタンを足さず、アバター自体をチェックに変える（2026-12-17 本人指示。
// 選択前後で行の位置・幅が変わらない）。チャット一覧・トークも同じ。PC（マウス）は今のまま左のチェック
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const s = read("app/components/modals/SearchModal.tsx");

describe("検索結果の長押し選択", () => {
  it("左のチェックはPCだけ出し、スマホはアバターがチェックに変わる（一覧・トーク・検索で同じ）", () => {
    expect(s).toContain("const showCheck = !app.state.isMobile && (kind !== null || app.state.hasMouse);");
    expect(read("app/components/ChatList.tsx")).toContain("const showCheck = !state.isMobile && (inChatSelection || state.hasMouse);");
    expect(read("app/components/TalkView.tsx")).toContain("const showCheck = !state.isMobile && (inMsgSelection || state.hasMouse);");
    // チャット行・メール行とも showCheck のときだけ左のチェックを描く
    expect(s.match(/\{showCheck && \(/g)?.length).toBe(2);
    // スマホの検索結果はアバターを常に出し、選んだ行だけチェックに変える
    expect(s.match(/app\.state\.isMobile && <Avatar /g)?.length).toBe(2);
    expect(read("app/components/ChatList.tsx")).toContain("selected={state.isMobile && inChatSelection && isSelected}");
    expect(read("app/components/TalkView.tsx")).toContain("selected={state.isMobile && inMsgSelection && isSelected}");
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
  it("長押しはタッチ端末だけで、同じ時間・ずれ判定を使い、長押し直後のクリックで開かない", () => {
    expect(s).toContain('import { LONG_PRESS_MS, movedBeyondSlop } from "../../lib/chatListUi";');
    expect(s).toContain("if (e.touches.length !== 1 || app.state.hasMouse || !canToggle) return;");
    expect(s).toContain("movedBeyondSlop(t.clientX - s.x, t.clientY - s.y)");
    expect(s).toContain("suppressClickRef.current = true;");
    expect(s.match(/\{\.\.\.rowTouchHandlers\(toggle, canCheck\)\}/g)?.length).toBe(2);
  });
  it("選択モード中は行を押しても開かず、選ぶ／外す（一覧・トークと同じ）", () => {
    expect(s).toContain("if (kind !== null) toggle();");
    expect(s).toContain("onClick={rowClick(toggle, () => handleOpenChat(info.room))}");
    expect(s).toContain("onClick={rowClick(toggle, () => { if (room) handleJumpToMessage(room, email.id, field); })}");
  });
});
