import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import { attachmentProbeQuery, attachmentProbeTargets, probeKey, probeNextStep, PROBE_MAX_ADDRESSES, PROBE_RETRY_DELAYS_MS } from "./attachmentProbe";

const mail = (id: string, o: Partial<Email> = {}): Email => ({ id, threadId: "t", subject: "s", from: "a@x.test", to: "b@x.test", date: "2026-01-01T00:00:00Z", body: "", labelIds: [], partial: true, ...o } as Email);

describe("attachmentProbeQuery", () => {
  it("予定カードを出す設定のときは招待（has:invite・.ics の名前）も含める", () => {
    expect(attachmentProbeQuery(["A@x.test"], 1_700_000_000_000, true)).toBe(`(has:attachment OR has:invite OR filename:ics) after:${1_700_000_000 - 86_400} (from:a@x.test OR to:a@x.test OR cc:a@x.test)`);
    expect(attachmentProbeQuery([], 1, true)).toBeNull();
  });
  it("相手のアドレスと日付で絞る", () => {
    expect(attachmentProbeQuery(["A@x.test"], 1_700_000_000_000)).toBe(`has:attachment after:${1_700_000_000 - 86_400} (from:a@x.test OR to:a@x.test OR cc:a@x.test)`);
  });
  it("使えないアドレスは除き、無ければ null", () => {
    expect(attachmentProbeQuery(["bad address", "x\"@y"], 1)).toBeNull();
    expect(attachmentProbeQuery([], 1)).toBeNull();
    expect(attachmentProbeQuery(["a@x.test"], NaN)).toBeNull();
  });
  it("アドレスは上限まで・重複なし", () => {
    const many = Array.from({ length: PROBE_MAX_ADDRESSES + 5 }, (_, i) => `u${i}@x.test`);
    expect(attachmentProbeQuery([...many, "u0@x.test"], 0)!.match(/from:/g)).toHaveLength(PROBE_MAX_ADDRESSES);
  });
});

describe("attachmentProbeTargets", () => {
  it("添付が分かっているメール・確認済み・fake・本文取得済みは対象にしない", () => {
    const list = [
      mail("1"), mail("2", { hasAttachment: false }), mail("3", { attachments: [{ filename: "f", mimeType: "a/b", size: 1, attachmentId: "x" }] }),
      mail("4"), mail("fake-5"), mail("6", { partial: false }),
    ];
    const out = attachmentProbeTargets(list, new Set([probeKey(list[3], "me@x.test")]), "me@x.test");
    expect(out.map(e => e.id)).toEqual(["1"]);
  });
  it("予定カードを出す設定のときは、添付が分かっているメール（端末のキャッシュ）も対象にする", () => {
    const list = [
      mail("1"), mail("2", { hasAttachment: true }), mail("3", { attachments: [{ filename: "invite.ics", mimeType: "text/calendar", size: 1, attachmentId: "x" }] }),
      mail("fake-4"), mail("5", { partial: false }),
    ];
    expect(attachmentProbeTargets(list, new Set(), "me@x.test", true).map(e => e.id)).toEqual(["1", "2", "3"]);
    expect(attachmentProbeTargets(list, new Set([probeKey(list[2], "me@x.test")]), "me@x.test", true).map(e => e.id)).toEqual(["1", "2"]);
  });
});

describe("probeNextStep", () => {
  const fail = (keys: string[], retryable = true) => ({ keys, retryable });
  it("取り直せる失敗は、回数を使い切るまで知らせずに待って取り直す（利用上限も同じ）", () => {
    PROBE_RETRY_DELAYS_MS.forEach((ms, i) => expect(probeNextStep(i, fail(["a"]), new Set())).toEqual({ kind: "retry", delayMs: ms }));
    expect(probeNextStep(PROBE_RETRY_DELAYS_MS.length - 1, fail(["a"]), new Set())).toEqual({ kind: "retry", delayMs: 30_000 });
  });
  it("使い切ったら知らせる（黙って捨てない）", () => {
    expect(probeNextStep(PROBE_RETRY_DELAYS_MS.length, fail(["a"]), new Set())).toEqual({ kind: "notify" });
  });
  it("取り直しても変わらない失敗は待たずに知らせる", () => {
    expect(probeNextStep(0, fail(["a"], false), new Set())).toEqual({ kind: "notify" });
  });
  it("知らせ済みのメールだけの失敗は、開き直しても繰り返し知らせない。新しいメールの失敗があれば知らせる", () => {
    const n = PROBE_RETRY_DELAYS_MS.length;
    expect(probeNextStep(n, fail(["a", "b"]), new Set(["a", "b"]))).toEqual({ kind: "quiet" });
    expect(probeNextStep(n, fail(["a", "c"]), new Set(["a", "b"]))).toEqual({ kind: "notify" });
    expect(probeNextStep(0, fail(["a"], false), new Set(["a"]))).toEqual({ kind: "quiet" });
  });
  it("失敗したメールが無ければ何もしない", () => {
    expect(probeNextStep(0, fail([]), new Set())).toEqual({ kind: "quiet" });
  });
});
