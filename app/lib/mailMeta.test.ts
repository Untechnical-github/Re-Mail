import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { recipientsToggle, showsRecipients, toCcRecipients } from "./mailMeta";
import { sanitizeSyncedSettings } from "./syncedSettings";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");

// 2026-12-22 本人指示：「メールの表示」の「To/Cc/Bcc」。2026-12-31 本人指示で「転送元」（〇〇から転送）は廃止
describe("To/Cc/Bcc の表示", () => {
  it("既定オフで、以前の2つのトグルのどちらかがオンなら選んでいる扱い。押すと2つを揃えて反転する", () => {
    expect(showsRecipients(undefined)).toBe(false);
    expect(showsRecipients({})).toBe(false);
    expect(showsRecipients({ showSentRecipients: true })).toBe(true);
    expect(showsRecipients({ showReceivedRecipients: true })).toBe(true);
    expect(recipientsToggle({ showSentRecipients: true })).toEqual({ showSentRecipients: false, showReceivedRecipients: false });
    expect(recipientsToggle({})).toEqual({ showSentRecipients: true, showReceivedRecipients: true });
  });
  it("転送元の保存値（showForwardChain）は読まない", () => {
    expect(sanitizeSyncedSettings({ showForwardChain: true })).toEqual({});
    expect(sanitizeSyncedSettings({ showSentRecipients: true })).toEqual({ showSentRecipients: true });
  });
});

describe("toCcRecipients", () => {
  it("To・Cc ごとに自分も含め、同じ欄の同じアドレスは1つにして出す", () => {
    expect(toCcRecipients({ to: "A <a@example.com>, me@example.com, a@EXAMPLE.com", cc: "\"B, Inc\" <b@example.com>, Me+Alias@example.com" }))
      .toEqual({ to: [{ name: "A", address: "a@example.com" }, { name: "", address: "me@example.com" }], cc: [{ name: "B, Inc", address: "b@example.com" }, { name: "", address: "Me+Alias@example.com" }] });
    expect(toCcRecipients({ to: "" })).toEqual({ to: [], cc: [] });
  });
});

describe("画面", () => {
  it("設定の「メールの表示」は To/Cc/Bcc のトグルで、TalkView は差出人名の下に MailMetaLine を出す。「転送元」は無い", () => {
    const s = read("app/components/modals/SettingsModal.tsx");
    const message = s.slice(s.indexOf("function MessageSettings"), s.indexOf("function SearchSettings"));
    expect(message).toMatch(/<SettingsGroup title="メールの表示"[\s\S]*title="To\/Cc\/Bcc"/);
    expect(message).not.toContain('title="転送元"');
    const talk = read("app/components/TalkView.tsx");
    expect(talk).toContain("<MailMetaLine email={email} isMe={isMe}");
    const line = read("app/components/MailMetaLine.tsx");
    expect(line).not.toContain("から転送");
    expect(line).toContain('<InfoSheet title="To/Cc"');
  });
});
