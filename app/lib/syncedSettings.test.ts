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
    // 外部の画像の設定は今はアカウント設定なので、共通設定には残さない
    expect(sanitizeSyncedSettings({ alwaysLoadImages: true, sendUndoSeconds: 5 })).toEqual({ sendUndoSeconds: 5 });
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

  it("以前の共通設定にあった宛先の表示設定（送った・受け取ったメール）は、写すために真偽値だけを読む", () => {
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
    // 宛先の表示は今はアカウント設定なので、共通設定としては保存しない
    expect(pickCommonSettings({ sendUndoSeconds: 0, showSentRecipients: true, showReceivedRecipients: false, updatedAt: 9 }))
      .toEqual({ sendUndoSeconds: 0 });
  });

  it("アカウント設定は決まった名前の真偽値だけを残す", async () => {
    const { sanitizeAccountSettings } = await import("./syncedSettings");
    expect(sanitizeAccountSettings({ alwaysLoadImages: true, sendUndoSeconds: 5, note: "x" })).toEqual({ alwaysLoadImages: true });
    expect(sanitizeAccountSettings({ alwaysLoadImages: "yes" })).toEqual({});
    expect(sanitizeAccountSettings(null)).toEqual({});
    expect(sanitizeAccountSettings({ showSentRecipients: true, showReceivedRecipients: false })).toEqual({ showSentRecipients: true, showReceivedRecipients: false });
    expect(sanitizeAccountSettings({ showSentRecipients: "true", showReceivedRecipients: 1 })).toEqual({});
  });

  it("以前の共通設定の宛先の表示を、まだ決めていないアカウントにだけ写す", async () => {
    const { legacyAccountSettingsToCopy } = await import("./syncedSettings");
    const accounts = { "a@example.com": {}, "b@example.com": { showSentRecipients: false }, "c@example.com": { showSentRecipients: true, showReceivedRecipients: false } };
    expect(legacyAccountSettingsToCopy({ showSentRecipients: true, showReceivedRecipients: true }, accounts)).toEqual({
      "a@example.com": { showSentRecipients: true, showReceivedRecipients: true },
      "b@example.com": { showReceivedRecipients: true },
    });
    // 共通設定に無い・読めなかったときは何も写さない
    expect(legacyAccountSettingsToCopy({ sendUndoSeconds: 5 }, accounts)).toEqual({});
    expect(legacyAccountSettingsToCopy(null, accounts)).toEqual({});
    expect(legacyAccountSettingsToCopy({ showSentRecipients: false }, {})).toEqual({});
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
});

describe("廃止した文字／アイコンの設定と uiPrefs", () => {
  it("iconLabels は読まずに捨てる", () => {
    expect(sanitizeSyncedSettings({ iconLabels: true })).toEqual({});
  });
  it("uiPrefs は決まった値だけ残す", () => {
    expect(sanitizeSyncedSettings({ uiPrefs: { chatSort: "unread", theme: "x", evil: 1 } })).toEqual({ uiPrefs: { chatSort: "unread" } });
  });
});

describe("アーカイブ・迷惑メール・ゴミ箱の表示設定（アカウント設定として同期）", () => {
  it("show / button / hidden だけ残し、それ以外の値は捨てる（捨てた分は既定のボタン読み込みになる）", () => {
    const s = sanitizeAccountSettings({ archiveDisplay: "show", spamDisplay: "hidden", trashDisplay: "bad" });
    expect(s.archiveDisplay).toBe("show");
    expect(s.spamDisplay).toBe("hidden");
    expect(s.trashDisplay).toBeUndefined();
    expect(sanitizeAccountSettings({ archiveDisplay: true, spamDisplay: 1 })).toEqual({});
  });
});
