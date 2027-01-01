import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import { unrepliedLastAt, unrepliedRooms, UNREPLIED_MS } from "./unreplied";

const NOW = Date.UTC(2027, 0, 10, 0, 0, 0);
const mail = (id: string, agoMs: number, labelIds: string[] = ["INBOX"]) =>
  ({ id, labelIds, date: new Date(NOW - agoMs).toUTCString() }) as unknown as Email;
const opts = (over: Partial<Parameters<typeof unrepliedRooms>[1]> = {}) =>
  ({ archived: () => false, pinned: () => false, isGroup: () => false, now: NOW, ...over });

describe("unrepliedRooms", () => {
  it("最後が3日ちょうど・それ以上前なら出し、3日に1秒足りなければ出さない", () => {
    const g = { a: [mail("1", UNREPLIED_MS)], b: [mail("2", UNREPLIED_MS - 1000)], c: [mail("3", UNREPLIED_MS + 1000)] };
    expect(unrepliedRooms(g, opts()).sort()).toEqual(["a", "c"]);
  });
  it("最後のメールで判定する（古い受信があっても新しい送信が3日未満なら出さない）", () => {
    expect(unrepliedRooms({ a: [mail("1", 10 * UNREPLIED_MS), mail("2", 1000, ["SENT"])] }, opts())).toEqual([]);
  });
  it("最後が自分の送信でも3日以上たっていれば出す", () => {
    expect(unrepliedRooms({ a: [mail("1", 9 * UNREPLIED_MS), mail("2", 4 * UNREPLIED_MS, ["SENT"])] }, opts())).toEqual(["a"]);
  });
  it("ゴミ箱・迷惑メール・下書き・仮のメールは数えない", () => {
    const g = { a: [mail("1", 9 * UNREPLIED_MS), mail("2", 1000, ["TRASH"]), mail("3", 1000, ["SPAM"]), mail("4", 1000, ["DRAFT"]), mail("fake-5", 1000)] };
    expect(unrepliedRooms(g, opts())).toEqual(["a"]);
    expect(unrepliedRooms({ a: [mail("2", 9 * UNREPLIED_MS, ["TRASH"])] }, opts())).toEqual([]);
  });
  it("カテゴリのメールだけのチャットは出さず、普通のメールが混ざれば出す", () => {
    const promo = mail("1", 9 * UNREPLIED_MS, ["INBOX", "CATEGORY_PROMOTIONS"]);
    expect(unrepliedRooms({ a: [promo] }, opts())).toEqual([]);
    expect(unrepliedRooms({ a: [promo, mail("2", 8 * UNREPLIED_MS)] }, opts())).toEqual(["a"]);
  });
  it("グループ・アーカイブしたチャットは出さない", () => {
    const g = { a: [mail("1", 9 * UNREPLIED_MS)], b: [mail("2", 9 * UNREPLIED_MS)], c: [mail("3", 9 * UNREPLIED_MS)] };
    expect(unrepliedRooms(g, opts({ isGroup: r => r === "a", archived: r => r === "b" }))).toEqual(["c"]);
  });
  it("並びはピン留めが先、そのあと最後のメールの新しい順", () => {
    const g = { a: [mail("1", 9 * UNREPLIED_MS)], b: [mail("2", 5 * UNREPLIED_MS)], c: [mail("3", 7 * UNREPLIED_MS)] };
    expect(unrepliedRooms(g, opts())).toEqual(["b", "c", "a"]);
    expect(unrepliedRooms(g, opts({ pinned: r => r === "a" }))).toEqual(["a", "b", "c"]);
  });
  it("日付が読めないメールは最後の判定に使わない・メールが無いチャットは出さない", () => {
    const bad = { id: "x", labelIds: ["INBOX"], date: "???" } as unknown as Email;
    expect(unrepliedLastAt([bad])).toBeNull();
    expect(unrepliedRooms({ a: [bad, mail("1", 9 * UNREPLIED_MS)], b: [] }, opts())).toEqual(["a"]);
  });
});
