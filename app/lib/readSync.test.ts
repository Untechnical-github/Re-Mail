import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { homeUnreadCount, isReadSyncOn, showsChatUnreadCount, showsNavUnreadCount, showsUnreadAccent, showsUnreadBold } from "./readSync";
import { sanitizeUiPrefs } from "./uiPrefs";

// 2026-12-21 本人指示：未読の太字・アクションバーの「既読」・未読の数は Gmail と既読を同期しているときだけ。送信元は「送信」の中の「送信元」から開く
const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

describe("既読の同期", () => {
  it("「チャットを開いたら既読にする」「メールを開いたら既読にする」のどちらかがオンなら同期している", () => {
    expect(isReadSyncOn(undefined)).toBe(false);
    expect(isReadSyncOn({})).toBe(false);
    expect(isReadSyncOn({ autoReadOnOpenChat: false, autoReadOnOpenMail: false })).toBe(false);
    expect(isReadSyncOn({ autoReadOnOpenChat: true })).toBe(true);
    expect(isReadSyncOn({ autoReadOnOpenMail: true })).toBe(true);
  });

  it("チャットの行の未読の数は既定で表示（false で隠す）。同期していなければ出さない", () => {
    expect(showsChatUnreadCount({ autoReadOnOpenChat: true }, {})).toBe(true);
    expect(showsChatUnreadCount({ autoReadOnOpenChat: true }, { chatUnreadCount: false })).toBe(false);
    expect(showsChatUnreadCount({}, {})).toBe(false);
    expect(showsChatUnreadCount({}, { chatUnreadCount: true })).toBe(false);
  });

  it("未読の太字は既定で有効（false で外す）、アクセントの枠は既定で無効。同期していなければどちらも出さない", () => {
    const on = { autoReadOnOpenChat: true };
    expect(showsUnreadBold(on, {})).toBe(true);
    expect(showsUnreadBold(on, { unreadBold: false })).toBe(false);
    expect(showsUnreadBold({}, { unreadBold: true })).toBe(false);
    expect(showsUnreadAccent(on, {})).toBe(false);
    expect(showsUnreadAccent(on, { unreadAccent: true })).toBe(true);
    expect(showsUnreadAccent({}, { unreadAccent: true })).toBe(false);
    expect(sanitizeUiPrefs({ unreadBold: false, unreadAccent: true, x: 1 })).toEqual({ unreadBold: false, unreadAccent: true });
  });

  it("ナビゲーションバーの未読の数は既定で出さない。同期していなければオンでも出さない", () => {
    expect(showsNavUnreadCount({ autoReadOnOpenMail: true }, {})).toBe(false);
    expect(showsNavUnreadCount({ autoReadOnOpenMail: true }, { navUnreadCount: true })).toBe(true);
    expect(showsNavUnreadCount({}, { navUnreadCount: true })).toBe(false);
  });

  it("ホームの未読の数は、渡したチャットの未読メールの数（自分のメール・送信直後の仮 ID・ゴミ箱・迷惑メールは数えない）", () => {
    const mails: Record<string, { id: string; labelIds: string[]; own?: boolean }[]> = {
      a: [{ id: "1", labelIds: ["INBOX", "UNREAD"] }, { id: "2", labelIds: ["INBOX"] }, { id: "2b", labelIds: [] }, { id: "3", labelIds: ["UNREAD"], own: true }],
      b: [{ id: "4", labelIds: ["UNREAD"] }, { id: "fake-5", labelIds: ["UNREAD"] }, { id: "6", labelIds: ["UNREAD", "TRASH"] }, { id: "7", labelIds: ["UNREAD", "SPAM"] }],
      c: [{ id: "8", labelIds: ["UNREAD"] }],
    };
    expect(homeUnreadCount(["a", "b"], r => mails[r] || [], e => !!e.own)).toBe(2);
    expect(homeUnreadCount([], r => mails[r] || [], () => false)).toBe(0);
    expect(homeUnreadCount(["x"], r => mails[r] || [], () => false)).toBe(0);
  });

  it("未読の数の設定は真偽値だけ保存する", () => {
    expect(sanitizeUiPrefs({ chatUnreadCount: false, navUnreadCount: true })).toEqual({ chatUnreadCount: false, navUnreadCount: true });
    expect(sanitizeUiPrefs({ chatUnreadCount: "no", navUnreadCount: 1 })).toEqual({});
  });
});

describe("画面のつなぎ", () => {
  it("チャット一覧の太字・バッジ、一覧と検索のアクションバーの「既読」は同期しているときだけ", () => {
    const list = read("app/components/ChatList.tsx");
    expect(list).toContain("const unreadCount = readSyncOn ?");
    expect(list).toContain("{hasUnread && showUnreadCount && (");
    expect(read("app/components/ui.tsx")).toContain("{isReadSyncOn(app.state.commonMailSettings) && <button");
    expect(read("app/components/modals/SearchModal.tsx").match(/\{readSyncOn && <ActionBarButton label=\{allRead/g)?.length).toBe(2);
  });

  it("ナビゲーションバーのホームに未読の数のバッジ（設定と同期で決める）", () => {
    const nav = read("app/components/NavBar.tsx");
    expect(nav).toContain("showsNavUnreadCount(state.commonMailSettings, state.uiPrefs)");
    expect(nav).toContain('listForChatTab("unread", ALL_ACCOUNT_TAB)');
  });

  it("送信元に表示するアドレスは「送信」の中の「送信元」から開く画面に出す", () => {
    const s = read("app/components/modals/SettingsModal.tsx");
    expect(s).toContain('onSenders={() => push({ page: "senders" })}');
    expect(s).toContain('top.page === "senders") return <SheetPage title="送信元"');
    const send = s.slice(s.indexOf("function SendSettings"), s.indexOf("function CommonSettings"));
    expect(send).not.toContain("<SenderSettings");
    expect(s).toContain('title="ナビゲーションバーのホームに表示する"');
    expect(s).toContain('title="チャットの横に表示する"');
  });
});
