import { describe, it, expect } from "vitest";
import { sanitizeSyncedSettings, syncedSettingsKey, sanitizeAccountSettings } from "./syncedSettings";
import { MAX_RECEIVE_ONLY_ADDRESSES } from "./ownAddresses";

describe("sanitizeSyncedSettings", () => {
  it("決まった名前・型の値だけを残す（知らない名前・違う型・自由な文字列は捨てる）", () => {
    expect(sanitizeSyncedSettings({ iconLabels: false, note: "user@example.com", limit: 50 })).toEqual({ iconLabels: false });
    expect(sanitizeSyncedSettings({ iconLabels: "yes" })).toEqual({});
    expect(sanitizeSyncedSettings(null)).toEqual({});
    expect(sanitizeSyncedSettings([true])).toEqual({});
    expect(sanitizeSyncedSettings("{}")).toEqual({});
    // 外部の画像の設定は今はアカウント設定なので、共通設定には残さない
    expect(sanitizeSyncedSettings({ alwaysLoadImages: true, iconLabels: true })).toEqual({ iconLabels: true });
  });

  it("廃止した場所のチェックボックス（受信箱〜ゴミ箱）は、D1 に残っていても読まずに捨てる", () => {
    expect(sanitizeSyncedSettings({ inbox: false, archive: true, spam: true, trash: true, sent: false, iconLabels: true })).toEqual({ iconLabels: true });
  });

  it("廃止したアカウント・自分のアドレスの表示チェックボックス（accounts / ownAddresses）は、D1 に残っていても読まずに捨てる", () => {
    expect(sanitizeSyncedSettings({
      iconLabels: true,
      accounts: { "a@example.com": false },
      ownAddresses: { "a@example.com sales@example.com": false },
    })).toEqual({ iconLabels: true });
    expect(sanitizeSyncedSettings({ accounts: ["a@example.com"], ownAddresses: "broken" })).toEqual({});
  });

  it("以前の共通設定にあった宛先の表示設定（送った・受け取ったメール）は、写すために真偽値だけを読む", () => {
    expect(sanitizeSyncedSettings({ showSentRecipients: true, showReceivedRecipients: false })).toEqual({ showSentRecipients: true, showReceivedRecipients: false });
    expect(sanitizeSyncedSettings({ showSentRecipients: "true", showReceivedRecipients: 1 })).toEqual({});
  });
});

describe("syncedSettingsKey", () => {
  it("名前の順番が違っても同じ設定なら同じ値になり、値が違えば違う値になる", () => {
    expect(syncedSettingsKey({ iconLabels: true, updatedAt: 1 })).toBe(syncedSettingsKey({ updatedAt: 1, iconLabels: true }));
    expect(syncedSettingsKey({ iconLabels: true })).not.toBe(syncedSettingsKey({ iconLabels: false }));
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
    expect(pickCommonSettings({ iconLabels: false, showSentRecipients: true, showReceivedRecipients: false, updatedAt: 9 }))
      .toEqual({ iconLabels: false });
  });

  it("アカウント設定は決まった名前の真偽値だけを残す", async () => {
    const { sanitizeAccountSettings } = await import("./syncedSettings");
    expect(sanitizeAccountSettings({ alwaysLoadImages: true, iconLabels: true, note: "x" })).toEqual({ alwaysLoadImages: true });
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
    expect(legacyAccountSettingsToCopy({ iconLabels: true }, accounts)).toEqual({});
    expect(legacyAccountSettingsToCopy(null, accounts)).toEqual({});
    expect(legacyAccountSettingsToCopy({ showSentRecipients: false }, {})).toEqual({});
  });

  it("写しのうち一番新しいものを選び、同じ時刻ならログインのセッションを持つアカウントの分を選ぶ", async () => {
    const { newestCommonSettings } = await import("./syncedSettings");
    expect(newestCommonSettings([{ settings: { iconLabels: true, updatedAt: 10 }, preferred: true }, { settings: { iconLabels: false, updatedAt: 20 }, preferred: false }])).toEqual({ iconLabels: false, updatedAt: 20 });
    expect(newestCommonSettings([{ settings: { iconLabels: false }, preferred: false }, { settings: { iconLabels: true }, preferred: true }])).toEqual({ iconLabels: true });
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
