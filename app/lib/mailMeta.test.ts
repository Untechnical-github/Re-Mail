import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { MAIL_META_CHOICES, MAX_FORWARD_CHAIN, forwardChain, forwardedSenders, mailMetaPicked, mailMetaToggle, toCcRecipients, showsForwardChain, showsRecipients } from "./mailMeta";
import { sanitizeSyncedSettings } from "./syncedSettings";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const MARK = "---------- Forwarded message ---------";

// 2026-12-22 16:24 本人指示：「宛先の表示」を「メールの表示」にし、∨のモーダルで「転送元」「To/Cc/Bcc」をチェックボックスで選ぶ。選んだものは各メールの差出人名の下に出す
describe("メールの表示の選択", () => {
  it("選べるのは「転送元」「To/Cc/Bcc」の2つで、どちらも既定オフ", () => {
    expect(MAIL_META_CHOICES.map(c => c.label)).toEqual(["転送元", "To/Cc/Bcc"]);
    expect(mailMetaPicked(undefined)).toEqual([]);
    expect(mailMetaPicked({})).toEqual([]);
  });
  it("To/Cc/Bcc は以前の2つのトグルのどちらかがオンなら選んでいる扱いで、押すと2つを揃えて反転する", () => {
    expect(mailMetaPicked({ showSentRecipients: true })).toEqual(["recipients"]);
    expect(mailMetaPicked({ showReceivedRecipients: true })).toEqual(["recipients"]);
    expect(mailMetaToggle({ showSentRecipients: true }, "recipients")).toEqual({ showSentRecipients: false, showReceivedRecipients: false });
    expect(mailMetaToggle({}, "recipients")).toEqual({ showSentRecipients: true, showReceivedRecipients: true });
    expect(showsRecipients(mailMetaToggle({}, "recipients"))).toBe(true);
  });
  it("転送元は showForwardChain（共通設定に boolean だけ保存する）", () => {
    expect(mailMetaToggle({}, "forward")).toEqual({ showForwardChain: true });
    expect(mailMetaToggle({ showForwardChain: true }, "forward")).toEqual({ showForwardChain: false });
    expect(mailMetaPicked({ showForwardChain: true, showSentRecipients: true })).toEqual(["forward", "recipients"]);
    expect(showsForwardChain({ showForwardChain: true })).toBe(true);
    expect(sanitizeSyncedSettings({ showForwardChain: true })).toEqual({ showForwardChain: true });
    expect(sanitizeSyncedSettings({ showForwardChain: "yes" })).toEqual({});
  });
});

describe("forwardedSenders", () => {
  it("Gmail の転送の見出しの From: を、本文に出てくる順に読む（改行あり・名前なし・Apple の見出し）", () => {
    const body = [
      "よろしく", MARK, "From: 山田 <b@example.com>", "Date: 2026年12月1日(火) 10:00", "Subject: Fwd: 件名", "To: <c@example.com>", "",
      MARK, "From: a@example.com", "Date: x", "",
      "Begin forwarded message:", "", "From: \"Z, Inc\" <z@example.com>",
    ].join("\n");
    expect(forwardedSenders(body)).toEqual([
      { name: "山田", address: "b@example.com" },
      { name: "", address: "a@example.com" },
      { name: "Z, Inc", address: "z@example.com" },
    ]);
  });
  it("改行が詰められた抜粋・文字参照のままの見出しも、次の Date: の手前まで読む", () => {
    expect(forwardedSenders(`${MARK} From: 山田 &lt;b@example.com&gt; Date: 2026年12月1日 Subject: x`)).toEqual([{ name: "山田", address: "b@example.com" }]);
  });
  it("引用行（> で始まる）の見出し・From: の無い見出し・形の正しくないアドレスは数えない。空の本文は空", () => {
    expect(forwardedSenders(`> ${MARK}\n> From: a@example.com`)).toEqual([]);
    expect(forwardedSenders(`${MARK}\nDate: x`)).toEqual([]);
    expect(forwardedSenders(`${MARK}\nFrom: 山田`)).toEqual([]);
    expect(forwardedSenders("")).toEqual([]);
    expect(forwardedSenders(undefined)).toEqual([]);
  });
  it(`たどる転送は ${MAX_FORWARD_CHAIN} 個まで`, () => {
    const body = Array.from({ length: MAX_FORWARD_CHAIN + 1 }, (_, i) => `${MARK}\nFrom: u${i}@example.com`).join("\n");
    const got = forwardedSenders(body);
    expect(got.length).toBe(MAX_FORWARD_CHAIN);
    expect(got[MAX_FORWARD_CHAIN - 1].address).toBe(`u${MAX_FORWARD_CHAIN - 1}@example.com`);
  });
  it("見出しの無い長い本文でも固まらない", () => {
    const start = Date.now();
    expect(forwardedSenders("From: ".repeat(100_000) + "forwarded message " + "x".repeat(300_000))).toEqual([]);
    expect(Date.now() - start).toBeLessThan(1000);
  });
});

describe("forwardChain", () => {
  const mine = ["me@example.com", "me+alias@example.com"];
  const body = `メモ\n${MARK}\nFrom: B <b@example.com>\nDate: x\n\n${MARK}\nFrom: A <a@example.com>\nDate: y`;
  it("受け取ったメール：元の差出人 → … → 差出人 → 自分（名前がヘッダーに無ければプロフィールの名前）", () => {
    const chain = forwardChain({ from: "C <c@example.com>", to: "x@example.com, me+alias@example.com", body, isForward: true }, mine, false, "わたし");
    expect(chain).toEqual([
      { name: "A", address: "a@example.com" }, { name: "B", address: "b@example.com" },
      { name: "C", address: "c@example.com" }, { name: "わたし", address: "me+alias@example.com" },
    ]);
  });
  it("自分が To にいなくても Cc・Delivered-To から自分を見つける。見つからなければ自分を付けない", () => {
    const e = { from: "C <c@example.com>", to: "x@example.com", body, isForward: true };
    expect(forwardChain({ ...e, cc: "\"Me\" <ME@example.com>" }, mine, false)?.at(-1)).toEqual({ name: "Me", address: "ME@example.com" });
    expect(forwardChain({ ...e, deliveredTo: "me@example.com" }, mine, false)?.at(-1)).toEqual({ name: "", address: "me@example.com" });
    expect(forwardChain(e, mine, false)?.at(-1)?.address).toBe("c@example.com");
  });
  it("送ったメール：元の差出人 → 自分（差出人）で終わる。同じアドレスが続くときは1つにまとめる", () => {
    expect(forwardChain({ from: "Me <me@example.com>", to: "x@example.com", body: `${MARK}\nFrom: a@example.com\n\n${MARK}\nFrom: a@example.com`, isForward: true }, mine, true))
      .toEqual([{ name: "", address: "a@example.com" }, { name: "Me", address: "me@example.com" }]);
  });
  it("転送メールでない・見出しが見つからないときは null（「〇〇から転送」を出さない）", () => {
    expect(forwardChain({ from: "c@example.com", to: "me@example.com", body, isForward: false }, mine, false)).toBeNull();
    expect(forwardChain({ from: "c@example.com", to: "me@example.com", body: "Fwd: だけ", isForward: true }, mine, false)).toBeNull();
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
  it("設定の「メールの表示」は転送元・To/Cc/Bcc のトグル（ToggleRow）で、TalkView は差出人名の下に MailMetaLine を出す（時間の横の宛先の表示はやめた）", () => {
    const s = read("app/components/modals/SettingsModal.tsx");
    const message = s.slice(s.indexOf("function MessageSettings"), s.indexOf("function SearchSettings"));
    expect(message).toMatch(/<SettingsGroup title="メールの表示"[\s\S]*MAIL_META_CHOICES\.map\(c => \(\s*<ToggleRow/);
    expect(message).not.toContain('title="宛先の表示"');
    const talk = read("app/components/TalkView.tsx");
    expect(talk).toContain("<MailMetaLine email={email} isMe={isMe}");
    expect(talk).not.toContain("sentRecipientCounts(email)");
    const line = read("app/components/MailMetaLine.tsx");
    expect(line).toContain("から転送</button>");
    expect(line).toContain('<InfoSheet title="転送元"');
    expect(line).toContain('<InfoSheet title="To/Cc"');
  });
});
