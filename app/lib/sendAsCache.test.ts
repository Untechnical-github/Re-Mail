import { describe, it, expect } from "vitest";
import { readSendAsEntry, toSendAsEntry, SEND_AS_CACHE_VERSION, SEND_AS_CACHE_MAX } from "./sendAsCache";

const A = "me@example.com", B = "work@example.com";

describe("toSendAsEntry", () => {
  it("アドレスだけを小文字にそろえて置き、名前・署名などは持たない", () => {
    const e = toSendAsEntry(A.toUpperCase(), B, ["Work@Example.com", "alias@example.org"], ["work@example.com", "alias@example.org", "alias@example.org"]);
    expect(e).toEqual({ v: SEND_AS_CACHE_VERSION, owner: A, account: B, sendable: [B, "alias@example.org"], receive: [B, "alias@example.org"] });
  });
  it("壊れたアドレスは置かず、上限を超えた分は切る", () => {
    const many = Array.from({ length: SEND_AS_CACHE_MAX + 5 }, (_, i) => `a${i}@example.com`);
    const e = toSendAsEntry(A, A, ["not-an-address", ...many], []);
    expect(e.sendable).not.toContain("not-an-address");
    expect(e.sendable.length).toBeLessThanOrEqual(SEND_AS_CACHE_MAX);
  });
});

describe("readSendAsEntry", () => {
  const good = { v: SEND_AS_CACHE_VERSION, owner: A, account: B, sendable: [B], receive: [B, "alias@example.org"] };
  it("持ち主・アカウントが合えば読める（大文字小文字は問わない）", () => {
    expect(readSendAsEntry(good, A.toUpperCase(), B)).toMatchObject({ sendable: [B], receive: [B, "alias@example.org"] });
  });
  it("版・持ち主・アカウントが違う、形が壊れているものは使わない", () => {
    expect(readSendAsEntry({ ...good, v: 0 }, A, B)).toBeNull();
    expect(readSendAsEntry(good, "other@example.com", B)).toBeNull();
    expect(readSendAsEntry(good, A, "other@example.com")).toBeNull();
    expect(readSendAsEntry({ ...good, sendable: "x" }, A, B)).toBeNull();
    expect(readSendAsEntry({ ...good, receive: null }, A, B)).toBeNull();
    expect(readSendAsEntry(null, A, B)).toBeNull();
    expect(readSendAsEntry("x", A, B)).toBeNull();
  });
  it("配列の中の壊れた値は捨て、読むのは上限まで", () => {
    const many = Array.from({ length: SEND_AS_CACHE_MAX + 50 }, (_, i) => `a${i}@example.com`);
    const e = readSendAsEntry({ ...good, sendable: [1, null, "bad", B, ...many] }, A, B);
    expect(e?.sendable[0]).toBe(B);
    expect(e?.sendable.length).toBeLessThanOrEqual(SEND_AS_CACHE_MAX);
  });
});
