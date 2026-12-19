import { describe, it, expect } from "vitest";
import { sanitizeSyncedSettings, syncedSettingsKey, sanitizeAccountSettings } from "./syncedSettings";
import { MAX_RECEIVE_ONLY_ADDRESSES } from "./ownAddresses";

describe("sanitizeSyncedSettings", () => {
  it("決まった名前・型の値だけを残す（知らない名前・違う型・自由な文字列は捨てる）", () => {
    expect(sanitizeSyncedSettings({ sendUndoSeconds: 0, note: "user@example.com", limit: 50 })).toEqual({ sendUndoSeconds: 0 });
    expect(sanitizeSyncedSettings({ sendUndoSeconds: "yes" })).toEqual({});
    expect(sanitizeSyncedSettings(null)).toEqual({});
    expect(sanitizeSyncedSettings([true])).toEqual({});
    expect(sanitizeSyncedSettings("{}")).toEqual({});
    // 外部の画像の設定は共通設定（2026-12-17 にアカウント設定から移動）
    expect(sanitizeSyncedSettings({ alwaysLoadImages: true, sendUndoSeconds: 5 })).toEqual({ alwaysLoadImages: true, sendUndoSeconds: 5 });
  });

  it("廃止した場所のチェックボックス（受信箱〜ゴミ箱）は、D1 に残っていても読まずに捨てる", () => {
    expect(sanitizeSyncedSettings({ inbox: false, archive: true, spam: true, trash: true, sent: false, sendUndoSeconds: 5 })).toEqual({ sendUndoSeconds: 5 });
  });

  it("廃止したアカウント・自分のアドレスの表示チェックボックス（accounts / ownAddresses）は、D1 に残っていても読まずに捨てる", () => {
    expect(sanitizeSyncedSettings({
      sendUndoSeconds: 5,
      accounts: { "a@example.com": false },
      ownAddresses: { "a@example.com sales@example.com": false },
    })).toEqual({ sendUndoSeconds: 5 });
    expect(sanitizeSyncedSettings({ accounts: ["a@example.com"], ownAddresses: "broken" })).toEqual({});
  });

  it("宛先の表示設定（送った・受け取ったメール）は共通設定として真偽値だけを読む", () => {
    expect(sanitizeSyncedSettings({ showSentRecipients: true, showReceivedRecipients: false })).toEqual({ showSentRecipients: true, showReceivedRecipients: false });
    expect(sanitizeSyncedSettings({ showSentRecipients: "true", showReceivedRecipients: 1 })).toEqual({});
  });
});

describe("syncedSettingsKey", () => {
  it("名前の順番が違っても同じ設定なら同じ値になり、値が違えば違う値になる", () => {
    expect(syncedSettingsKey({ sendUndoSeconds: 5, updatedAt: 1 })).toBe(syncedSettingsKey({ updatedAt: 1, sendUndoSeconds: 5 }));
    expect(syncedSettingsKey({ sendUndoSeconds: 5 })).not.toBe(syncedSettingsKey({ sendUndoSeconds: 0 }));
  });
});

describe("共通設定とアカウント設定", () => {
  it("updatedAt は 0 以上の数だけを残す", async () => {
    const { sanitizeSyncedSettings } = await import("./syncedSettings");
    expect(sanitizeSyncedSettings({ updatedAt: 5 })).toEqual({ updatedAt: 5 });
    expect(sanitizeSyncedSettings({ updatedAt: -1 })).toEqual({});
    expect(sanitizeSyncedSettings({ updatedAt: "5" })).toEqual({});
    expect(sanitizeSyncedSettings({ updatedAt: Infinity })).toEqual({});
  });

  it("画面が持つ共通設定だけを取り出す（updatedAt は外す）", async () => {
    const { pickCommonSettings } = await import("./syncedSettings");
    expect(pickCommonSettings({ sendUndoSeconds: 0, showSentRecipients: true, showReceivedRecipients: false, updatedAt: 9 }))
      .toEqual({ sendUndoSeconds: 0, showSentRecipients: true, showReceivedRecipients: false });
  });

  it("以前のアカウント設定の移した項目は、移行のために真偽値だけを読む", async () => {
    const { sanitizeAccountSettings } = await import("./syncedSettings");
    expect(sanitizeAccountSettings({ alwaysLoadImages: true, sendUndoSeconds: 5, note: "x" })).toEqual({ alwaysLoadImages: true });
    expect(sanitizeAccountSettings({ alwaysLoadImages: "yes" })).toEqual({});
    expect(sanitizeAccountSettings({ neverLoadImages: true })).toEqual({ neverLoadImages: true });
    expect(sanitizeAccountSettings({ neverLoadImages: "yes" })).toEqual({});
    expect(sanitizeAccountSettings(null)).toEqual({});
    expect(sanitizeAccountSettings({ showSentRecipients: true, showReceivedRecipients: false })).toEqual({ showSentRecipients: true, showReceivedRecipients: false });
    expect(sanitizeAccountSettings({ showSentRecipients: "true", showReceivedRecipients: 1 })).toEqual({});
  });

  it("以前のアカウント設定の移した項目を共通設定へ移行する（メインアカウント優先・共通設定にある値は上書きしない）", async () => {
    const { commonMailSettingsToMigrate } = await import("./syncedSettings");
    const accounts = { "main@example.com": { alwaysLoadImages: false, archiveDisplay: "show" as const }, "sub@example.com": { alwaysLoadImages: true, showSentRecipients: true } };
    expect(commonMailSettingsToMigrate({}, accounts, ["main@example.com", "sub@example.com"]))
      .toEqual({ alwaysLoadImages: false, archiveDisplay: "show", showSentRecipients: true });
    expect(commonMailSettingsToMigrate({ alwaysLoadImages: true }, accounts, ["main@example.com", "sub@example.com"]))
      .toEqual({ archiveDisplay: "show", showSentRecipients: true });
    expect(commonMailSettingsToMigrate({}, {}, ["main@example.com"])).toEqual({});
  });

  it("写しのうち一番新しいものを選び、同じ時刻ならログインのセッションを持つアカウントの分を選ぶ", async () => {
    const { newestCommonSettings } = await import("./syncedSettings");
    expect(newestCommonSettings([{ settings: { sendUndoSeconds: 5, updatedAt: 10 }, preferred: true }, { settings: { sendUndoSeconds: 0, updatedAt: 20 }, preferred: false }])).toEqual({ sendUndoSeconds: 0, updatedAt: 20 });
    expect(newestCommonSettings([{ settings: { sendUndoSeconds: 0 }, preferred: false }, { settings: { sendUndoSeconds: 5 }, preferred: true }])).toEqual({ sendUndoSeconds: 5 });
    expect(newestCommonSettings([])).toEqual({});
  });
});

describe("自分のアドレスの設定", () => {
  it("receiveOnlyAddresses は形の正しいアドレスだけ・小文字・重なりなし・上限まで", () => {
    const many = Array.from({ length: MAX_RECEIVE_ONLY_ADDRESSES + 3 }, (_, i) => `a${i}@example.org`);
    const s = sanitizeAccountSettings({ receiveOnlyAddresses: ["Info@Example.org", "info@example.org", "bad", 1, ...many] });
    expect(s.receiveOnlyAddresses?.[0]).toBe("info@example.org");
    expect(s.receiveOnlyAddresses?.length).toBe(MAX_RECEIVE_ONLY_ADDRESSES);
    expect(s.receiveOnlyAddresses).not.toContain("bad");
    expect(sanitizeAccountSettings({ receiveOnlyAddresses: "info@example.org" }).receiveOnlyAddresses).toBeUndefined();
  });
  it("廃止した除外リスト（excludedOwnAddresses）は、保存値が残っていても読まずに捨てる", () => {
    expect(sanitizeAccountSettings({ excludedOwnAddresses: ["me+shop@example.com"] })).toEqual({});
  });
  it("廃止したメッセージのピン留め（pinnedMessageIds）は、保存値が残っていても読まずに捨てる（D1 に書くピン留めはチャットだけ）", () => {
    expect(sanitizeAccountSettings({ pinnedMessageIds: ["18c0a1b2c3d4e5f6"] })).toEqual({});
    expect(sanitizeAccountSettings({ receiveOnlyAddresses: ["info@example.org"], pinnedMessageIds: ["18c0a1b2c3d4e5f6"] })).toEqual({ receiveOnlyAddresses: ["info@example.org"] });
  });
});

describe("廃止した文字／アイコンの設定と uiPrefs", () => {
  it("iconLabels は読まずに捨てる", () => {
    expect(sanitizeSyncedSettings({ iconLabels: true })).toEqual({});
  });
  it("uiPrefs は決まった値だけ残す", () => {
    expect(sanitizeSyncedSettings({ uiPrefs: { chatSort: "unread", theme: "x", evil: 1 } })).toEqual({ uiPrefs: { chatSort: "unread" } });
  });
});

describe("アーカイブ・迷惑メール・ゴミ箱の表示設定（共通設定として同期。以前のアカウント設定からも移行のために読む）", () => {
  it("show / button / hidden だけ残し、それ以外の値は捨てる（捨てた分は既定のボタン読み込みになる）", () => {
    const s = sanitizeAccountSettings({ archiveDisplay: "show", spamDisplay: "hidden", trashDisplay: "bad" });
    expect(s.archiveDisplay).toBe("show");
    expect(s.spamDisplay).toBe("hidden");
    expect(s.trashDisplay).toBeUndefined();
    expect(sanitizeAccountSettings({ archiveDisplay: true, spamDisplay: 1 })).toEqual({});
  });
});

describe("mailBodyMode（メールの本文の見せ方）", () => {
  it("決まった3つの文字列だけ残し、共通設定として選び出す", async () => {
    expect(sanitizeSyncedSettings({ mailBodyMode: "hidden" })).toEqual({ mailBodyMode: "hidden" });
    expect(sanitizeSyncedSettings({ mailBodyMode: "off" })).toEqual({});
    const { pickCommonSettings } = await import("./syncedSettings");
    expect(pickCommonSettings({ mailBodyMode: "excerpt", updatedAt: 1 })).toEqual({ mailBodyMode: "excerpt" });
  });
  it("以前の showMailBody（boolean）も残す。アカウント設定からの移行でも同じ", () => {
    expect(sanitizeSyncedSettings({ showMailBody: false })).toEqual({ showMailBody: false });
    expect(sanitizeSyncedSettings({ showMailBody: "false" })).toEqual({});
    expect(sanitizeAccountSettings({ mailBodyMode: "hidden", showMailBody: false })).toEqual({ mailBodyMode: "hidden", showMailBody: false });
    expect(sanitizeAccountSettings({ mailBodyMode: 1 })).toEqual({});
  });
  it("mailBodyModeOf：新しい値が先、無ければオン→表示・オフ→省略、どちらも無ければ表示", async () => {
    const { mailBodyModeOf } = await import("./syncedSettings");
    expect(mailBodyModeOf(undefined)).toBe("show");
    expect(mailBodyModeOf({})).toBe("show");
    expect(mailBodyModeOf({ showMailBody: true })).toBe("show");
    expect(mailBodyModeOf({ showMailBody: false })).toBe("excerpt");
    expect(mailBodyModeOf({ mailBodyMode: "hidden", showMailBody: false })).toBe("hidden");
    expect(mailBodyModeOf({ mailBodyMode: "bogus", showMailBody: false })).toBe("excerpt");
  });
});

describe("searchTapAction（検索結果をタップしたときの動き）", () => {
  it("決まった3つの文字列だけ残し、共通設定として選び出す", async () => {
    expect(sanitizeSyncedSettings({ searchTapAction: "modal" })).toEqual({ searchTapAction: "modal" });
    expect(sanitizeSyncedSettings({ searchTapAction: "chatModal" })).toEqual({ searchTapAction: "chatModal" });
    expect(sanitizeSyncedSettings({ searchTapAction: "open" })).toEqual({});
    expect(sanitizeAccountSettings({ searchTapAction: 1 })).toEqual({});
    const { pickCommonSettings } = await import("./syncedSettings");
    expect(pickCommonSettings({ searchTapAction: "chat", updatedAt: 1 })).toEqual({ searchTapAction: "chat" });
  });
  it("searchTapActionOf：無い・不正なら従来のチャットへ移動", async () => {
    const { searchTapActionOf } = await import("./syncedSettings");
    expect(searchTapActionOf(undefined)).toBe("chat");
    expect(searchTapActionOf({ searchTapAction: "bogus" })).toBe("chat");
    expect(searchTapActionOf({ searchTapAction: "modal" })).toBe("modal");
  });
});
