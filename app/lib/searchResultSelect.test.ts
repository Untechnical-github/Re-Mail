import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

// 検索結果の選択（2026-12-16 20:05 の本人の指示）：スマホ（タッチ端末）では左の選択ボタンを出さず、
// チャット一覧・トークと同じく長押しで選択モードに入る。PC（マウス）は今のまま左のチェック
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const s = read("app/components/modals/SearchModal.tsx");

describe("検索結果の長押し選択", () => {
  it("チェックは選択モード中とマウスのある端末だけ出す（一覧・トークと同じ判定）", () => {
    expect(s).toContain("const showCheck = kind !== null || app.state.hasMouse;");
    expect(read("app/components/ChatList.tsx")).toContain("const showCheck = inChatSelection || state.hasMouse;");
    expect(read("app/components/TalkView.tsx")).toContain("const showCheck = inMsgSelection || state.hasMouse;");
    // チャット行・メール行とも showCheck のときだけ左のチェックを描く
    expect(s.match(/\{showCheck && \(/g)?.length).toBe(2);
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
