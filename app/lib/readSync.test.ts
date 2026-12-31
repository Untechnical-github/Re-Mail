import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { READ_TIMING_CHOICES, UNREAD_STYLE_CHOICES, homeUnreadCount, isReadSyncOn, readTimingOf, readTimingSettings, showsChatUnreadCount, showsNavUnreadCount, showsUnreadAccent, showsUnreadBold, showsTalkUnreadAccent, showsTalkUnreadBold, talkUnreadStylePicked, talkUnreadStyleToggle, unreadStylePicked, unreadStyleToggle } from "./readSync";
import { sanitizeUiPrefs } from "./uiPrefs";

// 2026-12-21 本人指示：未読の太字・アクションバーの「既読」・未読の数は Gmail と既読を同期しているときだけ。差出人は「送信」の中の「差出人」から開く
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

  // 2026-12-22 16:24 本人指示：「Gmail でも既読にする」のチェックボックスを「既読にするタイミング」のラジオボタン（既読にしない／チャットを開く／メールを開く）に
  it("既読にするタイミングは3つのうち1つで、保存の形（autoReadOnOpenChat / autoReadOnOpenMail）は変えない", () => {
    expect(READ_TIMING_CHOICES.map(c => c.label)).toEqual(["既読にしない", "チャットを開く", "メールを開く"]);
    expect(readTimingOf(undefined)).toBe("never");
    expect(readTimingOf({})).toBe("never");
    expect(readTimingOf({ autoReadOnOpenChat: true })).toBe("chat");
    expect(readTimingOf({ autoReadOnOpenMail: true })).toBe("mail");
    expect(readTimingOf({ autoReadOnOpenChat: true, autoReadOnOpenMail: true })).toBe("chat");
    expect(readTimingSettings("never")).toEqual({ autoReadOnOpenChat: false, autoReadOnOpenMail: false });
    expect(readTimingSettings("chat")).toEqual({ autoReadOnOpenChat: true, autoReadOnOpenMail: true });
    expect(readTimingSettings("mail")).toEqual({ autoReadOnOpenChat: false, autoReadOnOpenMail: true });
    for (const c of READ_TIMING_CHOICES) {
      expect(readTimingOf(readTimingSettings(c.value))).toBe(c.value);
      expect(isReadSyncOn(readTimingSettings(c.value))).toBe(c.value !== "never");
    }
  });

  it("未読の見せ方の∨は「太字で表示する」「アクセントカラーで囲む」の2つだけで、同期していなければどちらも選んでいない表示", () => {
    expect(UNREAD_STYLE_CHOICES.map(c => c.value)).toEqual(["bold", "accent"]);
    const on = { autoReadOnOpenMail: true };
    expect(unreadStylePicked(on, {})).toEqual(["bold"]);
    expect(unreadStylePicked(on, { unreadBold: false })).toEqual([]);
    expect(unreadStylePicked(on, { unreadAccent: true })).toEqual(["bold", "accent"]);
    expect(unreadStylePicked(on, { unreadBold: false, unreadAccent: true })).toEqual(["accent"]);
    expect(unreadStylePicked({}, { unreadAccent: true })).toEqual([]);
    // 太字は既定オン（未保存）を外すと false、外したものを選ぶと true。アクセントは既定オフ
    expect(unreadStyleToggle({}, "bold")).toEqual({ unreadBold: false });
    expect(unreadStyleToggle({ unreadBold: false }, "bold")).toEqual({ unreadBold: true });
    expect(unreadStyleToggle({}, "accent")).toEqual({ unreadAccent: true });
    expect(unreadStyleToggle({ unreadAccent: true }, "accent")).toEqual({ unreadAccent: false });
    expect(sanitizeUiPrefs(unreadStyleToggle({}, "bold"))).toEqual({ unreadBold: false });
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

  // 2026-12-22 本人指示で名前を「送信元」→「宛先」→「差出人」、「差出人に表示するアドレス」に改名
  it("差出人に表示するアドレスは「送信」の中の「差出人」から開く画面に出す", () => {
    const s = read("app/components/modals/SettingsModal.tsx");
    expect(s).toContain('onSenders={() => push({ page: "senders" })}');
    expect(s).toContain('top.page === "senders") return <SheetPage title="差出人"');
    expect(s).toContain('<SettingsGroup title="差出人に表示するアドレス"');
    const send = s.slice(s.indexOf("function SendSettings"), s.indexOf("function CommonSettings"));
    expect(send).toContain('title="差出人" onClick={onSenders}');
    expect(send).toContain('title="Enterキーで送信する"');
    expect(send).not.toContain("<SenderSettings");
    expect(s).toContain('<SettingsGroup title="ナビゲーションバーの表示"');
    expect(s).toContain('<SettingsGroup title="チャットの表示"');
  });

  // 2026-12-21 21:55 本人指示：「送信」はメッセージへ、未読の数はホームへ、未読の見せ方はホームとメッセージの両方、既読と未読の見せ方は∨、スクロールで隠すのヘッダー・ナビゲーションバーは共通へ
  it("複数選べる∨の行は ∨（indicator=\"modal\"）で開き、モーダルの中は全部外せるチェックボックス（CheckList）と「決定」", () => {
    const kit = read("app/components/kit.tsx");
    const row = kit.slice(kit.indexOf("export function SettingsMultiRow"), kit.indexOf("// ---- 日付選択"));
    expect(row).toContain('indicator="modal"');
    expect(row).toContain("<CheckList label={label} options={options} picked={picked} onToggle={onToggle} allowEmpty />");
    expect(row).toContain(">決定</Button>");
    expect(kit).toContain("const last = !allowEmpty && on && picked.length === 1;");
  });

  // 22:10 本人指示：どの画面の動きを変えるかで置く（ブラウザのツールバーはどの画面にも効くので共通）。複数選べる∨は SettingsMultiRow（モーダルの中はチェックボックス）
  it("設定の置き場所：送信はメッセージの中、未読の数はホーム、未読の見せ方は別々、ヘッダー・ナビゲーションバー・ブラウザのツールバーは共通", () => {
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
    expect(message).toContain("<TalkUnreadStyleGroup app={app} />");
    expect(message).toMatch(/<SelectRow icon=\{<RowIcon [^}]*\} title="既読にするタイミング" value=\{readTimingOf\(app\.state\.commonMailSettings\)\} options=\{READ_TIMING_CHOICES\}/);
    expect(message).not.toContain('title="Gmail でも既読にする"');
    // 2026-12-22 16:24 本人指示でメッセージの「未読の見せ方」「未読メールの見せ方」は「未読のメール」に改名
    expect(s.slice(s.indexOf("function TalkUnreadStyleGroup"), s.indexOf("function MessageSettings"))).toMatch(/<SettingsGroup title="未読のメール"[\s\S]*UNREAD_STYLE_CHOICES\.map[\s\S]*<ToggleRow /);
    // 2026-12-22 本人指示でホームの「未読の見せ方」は「未読のチャット」に改名
    expect(home + s.slice(s.indexOf("function UnreadStyleGroup"), s.indexOf("function TalkUnreadStyleGroup"))).toMatch(/<SettingsGroup title="未読のチャット"[\s\S]*UNREAD_STYLE_CHOICES\.map[\s\S]*<ToggleRow /);
    expect(s).not.toContain("<Checkbox");
    expect(s).not.toContain("<CheckList");
    expect(common).toContain('setScrollHide("homeHeader", on)');
    expect(common).toContain('setScrollHide("navBar", on)');
    expect(home).not.toContain('setScrollHide("homeHeader"');
    expect(home).not.toContain('setScrollHide("navBar"');
    expect(home).toContain('setScrollHide("tabBar", on)');
    expect(home).not.toContain('setScrollHide("browserToolbar"');
    // ブラウザのツールバーを隠す設定は 2026-12-22 本人指示で廃止（入口も消す）
    expect(common).not.toContain("browserToolbar");
    expect(common).not.toContain('title="ブラウザのツールバー"');
    expect(message).not.toContain('title="ヘッダー"');
  });

  it("ナビゲーションバーのLiquid Glassのトグルは共通にあり、既定オン・オフで下端に貼り付くバーになる", () => {
    expect(sanitizeUiPrefs({ navGlass: false })).toEqual({ navGlass: false });
    expect(sanitizeUiPrefs({ navGlass: "no" })).toEqual({});
    const common = read("app/components/modals/SettingsModal.tsx");
    expect(common).toContain('title="ナビゲーションバーをLiquid Glassにする"');
    expect(common).toContain("checked={app.state.uiPrefs.navGlass !== false} disabled={uiVariant === \"original\"}");
    expect(read("app/components/NavBar.tsx")).toContain("state.uiPrefs.navGlass === false");
  });

  it("スクロールバー（PC版だけ。既定は表示）は決まった値だけ残り、リセットの対象で、非表示はマウスのある画面の CSS だけで効く", () => {
    expect(sanitizeUiPrefs({ scrollbar: "hide" })).toEqual({ scrollbar: "hide" });
    expect(sanitizeUiPrefs({ scrollbar: "show" })).toEqual({ scrollbar: "show" });
    expect(sanitizeUiPrefs({ scrollbar: "none" })).toEqual({});
    expect(read("app/lib/prefsReset.ts")).toContain('keys: ["scrollbar"]');
    expect(read("app/components/modals/SettingsModal.tsx")).toContain("disabled={!app.state.hasMouse}");
    const css = read("app/globals.css");
    expect(css).toMatch(/@media \(any-pointer: fine\) \{\s*html\[data-scrollbar="hide"\]/);
  });
  it("ラジオボタンとチェックボックスを表示するトグルは共通にあり、既定オンで値を保存するだけ。返信元は左のラジオボタンで選ぶ", () => {
    expect(sanitizeUiPrefs({ showChoiceMarks: false })).toEqual({ showChoiceMarks: false });
    expect(sanitizeUiPrefs({ showChoiceMarks: "no" })).toEqual({});
    expect(read("app/components/modals/SettingsModal.tsx")).toContain("checked={app.state.uiPrefs.showChoiceMarks !== false}");
    const modal = read("app/components/modals/ReplyTargetModal.tsx");
    expect(modal).toContain("<RadioMark on={isCurrent} />");
    expect(modal).not.toContain("          選択\n");
  });

  // 22:22 本人指示：ナビゲーションバーのホームの未読の数は共通へ。共通のヘッダーのスクロールで隠すは検索・設定の画面のヘッダーにも効かせる
  it("ナビゲーションバーの未読の数は共通にあり、ヘッダーを隠すのは検索・設定のヘッダーにも効く", () => {
    const s = read("app/components/modals/SettingsModal.tsx");
    const part = (from: string, to: string) => s.slice(s.indexOf(from), s.indexOf(to));
    const home = part("function HomeSettings", "function UnreadStyleGroup");
    const common = part("function CommonSettings", "function NotificationSettings");
    expect(home).not.toContain("navUnreadCount");
    expect(home).toContain("setUiPrefs({ chatUnreadCount: on })");
    expect(common).toContain('<SettingsGroup title="ナビゲーションバーの表示"');
    expect(common).toContain("setUiPrefs({ navUnreadCount: on })");
    expect(common).toContain("const navUnreadOff = !readSyncOn || uiVariant === \"original\";");
    // 検索・設定の画面のヘッダー（スマホで枠に浮かせるとき）にホームのヘッダーと同じ隠す印を付け、HomePage の進み具合（useNavProgress）で動かす
    const kit = read("app/components/kit.tsx");
    const header = kit.slice(kit.indexOf("export function SheetHeader"), kit.indexOf("export function useSubSheetNav"));
    expect(header).toContain('nav.appHeader && "absolute inset-x-0 top-0 z-30 rm-home-header"');
    expect(header).toMatch(/className="absolute inset-x-0 top-0 z-30 [^"]*rm-home-header"/);
    expect(read("app/components/modals/SearchModal.tsx")).toContain("absolute inset-x-0 top-[var(--rm-inset-top,0px)] rm-follow-header");
    expect(read("app/globals.css")).toContain('[data-home-head-hide="1"] .rm-follow-header');
    const homePage = read("app/HomePage.tsx");
    expect(homePage).toContain("useNavProgress(drawNavProgress)");
    // 検索の条件⇄結果・設定の画面の切り替えでは、隠れたヘッダーの「＜」を押せなくしないよう出し直す（新しい枠は上端から出るのでスクロールで出せない）
    expect(homePage).toContain("onShowBars={showBars}");
    expect(read("app/components/modals/SearchModal.tsx")).toContain("if (floatBars) onShowBars?.();");
    expect(read("app/components/modals/SettingsModal.tsx")).toContain("onShowBars?.();");
  });
});

describe("メッセージ画面の未読メールの見せ方（ホームとは別の設定）", () => {
  const on = { autoReadOnOpenMail: true };
  it("既定は太字のみ（同期しているとき）", () => {
    expect(showsTalkUnreadBold(on, {})).toBe(true);
    expect(showsTalkUnreadBold(on, { talkUnreadBold: false })).toBe(false);
    expect(showsTalkUnreadAccent(on, {})).toBe(false);
    expect(talkUnreadStylePicked(on, {})).toEqual(["bold"]);
  });
  // 2026-12-22 17:53 本人指示：同期していなければチャット一覧と同じくどちらも出さず、設定はグレーアウト
  it("同期していなければ太字も枠も出さない（保存値は残す）", () => {
    expect(showsTalkUnreadBold({}, { talkUnreadBold: true })).toBe(false);
    expect(showsTalkUnreadAccent(undefined, { talkUnreadAccent: true })).toBe(false);
    expect(talkUnreadStylePicked({ autoReadOnOpenChat: false, autoReadOnOpenMail: false }, { talkUnreadAccent: true })).toEqual([]);
    expect(showsTalkUnreadAccent({ autoReadOnOpenChat: true }, { talkUnreadAccent: true })).toBe(true);
    const settings = read("app/components/modals/SettingsModal.tsx");
    expect(settings).toContain("talkUnreadStylePicked(app.state.commonMailSettings, app.state.uiPrefs).includes(c.value)} disabled={!readSyncOn}");
    expect(read("app/components/TalkView.tsx")).toContain("showsTalkUnreadBold(state.commonMailSettings, state.uiPrefs)");
  });
  it("ホームの設定とは独立に保存・反転する", () => {
    expect(talkUnreadStyleToggle({}, "accent")).toEqual({ talkUnreadAccent: true });
    expect(talkUnreadStyleToggle({ talkUnreadBold: false }, "bold")).toEqual({ talkUnreadBold: true });
    expect(talkUnreadStylePicked(on, { talkUnreadBold: false, talkUnreadAccent: true })).toEqual(["accent"]);
    expect(sanitizeUiPrefs({ talkUnreadBold: false, talkUnreadAccent: true })).toEqual({ talkUnreadBold: false, talkUnreadAccent: true });
  });
});
