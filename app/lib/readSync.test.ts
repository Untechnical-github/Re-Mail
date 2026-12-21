import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { READ_ON_OPEN_CHOICES, UNREAD_STYLE_CHOICES, homeUnreadCount, isReadSyncOn, readOnOpenOf, readOnOpenSettings, showsChatUnreadCount, showsNavUnreadCount, showsUnreadAccent, showsUnreadBold, unreadStyleOf, unreadStylePrefs } from "./readSync";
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

  it("既読の∨は2つの真偽値の組み合わせと行き来する（保存の形は変えない）", () => {
    expect(readOnOpenOf(undefined)).toBe("off");
    expect(readOnOpenOf({})).toBe("off");
    expect(readOnOpenOf({ autoReadOnOpenChat: true })).toBe("chat");
    expect(readOnOpenOf({ autoReadOnOpenMail: true })).toBe("mail");
    expect(readOnOpenOf({ autoReadOnOpenChat: true, autoReadOnOpenMail: true })).toBe("both");
    for (const { value } of READ_ON_OPEN_CHOICES) expect(readOnOpenOf(readOnOpenSettings(value))).toBe(value);
    expect(readOnOpenSettings("off")).toEqual({ autoReadOnOpenChat: false, autoReadOnOpenMail: false });
    expect(isReadSyncOn(readOnOpenSettings("off"))).toBe(false);
  });

  it("未読の見せ方の∨は太字・アクセントの組み合わせと行き来し、同期していなければ「強調しない」と出す", () => {
    const on = { autoReadOnOpenMail: true };
    expect(unreadStyleOf(on, {})).toBe("bold");
    expect(unreadStyleOf(on, { unreadBold: false })).toBe("none");
    expect(unreadStyleOf(on, { unreadAccent: true })).toBe("both");
    expect(unreadStyleOf(on, { unreadBold: false, unreadAccent: true })).toBe("accent");
    expect(unreadStyleOf({}, { unreadAccent: true })).toBe("none");
    for (const { value } of UNREAD_STYLE_CHOICES) expect(unreadStyleOf(on, unreadStylePrefs(value))).toBe(value);
    expect(sanitizeUiPrefs(unreadStylePrefs("accent"))).toEqual({ unreadBold: false, unreadAccent: true });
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

  // 2026-12-21 21:55 本人指示：「送信」はメッセージへ、未読の数はホームへ、未読の見せ方はホームとメッセージの両方、既読と未読の見せ方は∨、スクロールで隠すのヘッダー・ナビゲーションバーは共通へ
  it("設定の置き場所：送信はメッセージの中、未読の数はホーム、未読の見せ方は両方、ヘッダー・ナビゲーションバーは共通", () => {
    const s = read("app/components/modals/SettingsModal.tsx");
    const part = (from: string, to: string) => s.slice(s.indexOf(from), s.indexOf(to));
    const home = part("function HomeSettings", "function UnreadStyleGroup");
    const message = part("function MessageSettings", "function SearchSettings");
    const common = part("function CommonSettings", "function NotificationSettings");
    expect(s).not.toContain('push({ page: "send" })');
    expect(s).toContain('"tabs", "send"].includes');
    expect(message).toContain("<SendSettings app={app} onSenders={onSenders} />");
    expect(home).toContain('title="未読の数"');
    expect(message).not.toContain('title="未読の数"');
    expect(home).toContain("<UnreadStyleGroup app={app} />");
    expect(message).toContain("<UnreadStyleGroup app={app} />");
    expect(message).toContain("options={READ_ON_OPEN_CHOICES}");
    expect(s).toContain("options={UNREAD_STYLE_CHOICES}");
    expect(s).not.toContain("<Checkbox");
    expect(common).toContain('setScrollHide("homeHeader", on)');
    expect(common).toContain('setScrollHide("navBar", on)');
    expect(home).not.toContain('setScrollHide("homeHeader"');
    expect(home).not.toContain('setScrollHide("navBar"');
    expect(home).toContain('setScrollHide("tabBar", on)');
    expect(home).toContain('setScrollHide("browserToolbar", on)');
    expect(message).toContain("setUiPrefs({ hideTalkHeaderOnScroll: on })");
  });
});
