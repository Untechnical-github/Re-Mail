import { describe, it, expect } from "vitest";
import { compareNewestFirst } from "./mailOrder";

describe("compareNewestFirst（メールの新しい順）", () => {
  const m = (id: string, date: string) => ({ id, date });
  it("Date の新しい順", () => {
    const list = [m("a1", "Mon, 1 Dec 2026 10:00:00 +0900"), m("a2", "Mon, 1 Dec 2026 11:00:00 +0900")];
    expect([...list].sort(compareNewestFirst).map(e => e.id)).toEqual(["a2", "a1"]);
  });
  it("Date が同じなら、並べる前の順にかかわらず ID の大きいほう（あとに届いたほう）が先", () => {
    const date = "Mon, 1 Dec 2026 10:00:00 +0900";
    const x = m("18c0000000000001", date), y = m("18c0000000000002", date);
    expect([x, y].sort(compareNewestFirst).map(e => e.id)).toEqual([y.id, x.id]);
    expect([y, x].sort(compareNewestFirst).map(e => e.id)).toEqual([y.id, x.id]);
  });
  it("ID の長さが違えば長いほうが大きい", () => {
    const date = "Mon, 1 Dec 2026 10:00:00 +0900";
    expect([m("fff", date), m("1000", date)].sort(compareNewestFirst).map(e => e.id)).toEqual(["1000", "fff"]);
  });
  it("読めない Date は一番古いものとして、並びが入れ替わらない", () => {
    const list = [m("b", ""), m("a", "not a date"), m("c", "Mon, 1 Dec 2026 10:00:00 +0900")];
    expect([...list].sort(compareNewestFirst).map(e => e.id)).toEqual(["c", "b", "a"]);
    expect([...list].reverse().sort(compareNewestFirst).map(e => e.id)).toEqual(["c", "b", "a"]);
  });
  it("同じメールどうしは 0", () => {
    expect(compareNewestFirst(m("a", "x"), m("a", "x"))).toBe(0);
  });
});
