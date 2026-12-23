import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import { attachmentProbeQuery, attachmentProbeTargets, probeKey, PROBE_MAX_ADDRESSES } from "./attachmentProbe";

const mail = (id: string, o: Partial<Email> = {}): Email => ({ id, threadId: "t", subject: "s", from: "a@x.test", to: "b@x.test", date: "2026-01-01T00:00:00Z", body: "", labelIds: [], partial: true, ...o } as Email);

describe("attachmentProbeQuery", () => {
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
});
