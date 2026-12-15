import { describe, it, expect } from "vitest";
import { encodeRoomKey, type RoomKeyStr } from "./roomKey";
import { blockableAddress, canBlockAny, planChatBlock } from "./chatBlock";
import { blockFilterFor } from "./gmailSettings";
import type { GmailFilter } from "./gmailFilters";

const ACC = "me@example.com";
const room = (local: string): RoomKeyStr => encodeRoomKey(ACC, local, ACC);
const A = room("a@example.com"), B = room("b@example.com"), G = room("group:g1"), SELF = room(ACC);
const partner = (r: RoomKeyStr) => (r === A ? "a@example.com" : r === B ? "B@Example.com" : r === SELF ? ACC : "");
const isGroup = (r: RoomKeyStr) => r === G;

describe("チャットのブロック", () => {
  it("個人チャットだけ。グループ・アドレス不明・自分のアドレスはできない（小文字にそろえる）", () => {
    expect(blockableAddress(A, false, "a@example.com")).toBe("a@example.com");
    expect(blockableAddress(B, false, "B@Example.com")).toBe("b@example.com");
    expect(blockableAddress(G, true, "a@example.com")).toBeNull();
    expect(blockableAddress(A, false, "")).toBeNull();
    expect(blockableAddress(SELF, false, ACC)).toBeNull();
  });
  it("1つでもできれば押せる。できないものだけなら押せない。空も押せない", () => {
    expect(canBlockAny([G, SELF], isGroup, partner)).toBe(false);
    expect(canBlockAny([G, A], isGroup, partner)).toBe(true);
    expect(canBlockAny([], isGroup, partner)).toBe(false);
  });
  it("作るフィルターは相手ごとに1つ。すでにブロック済み・できないものは数えて作らない", () => {
    const f = blockFilterFor("a@example.com");
    expect(f).not.toBeNull();
    const existing: GmailFilter[] = [{ id: "f1", criteria: f!.criteria, action: f!.action } as GmailFilter];
    const plan = planChatBlock([A, A, B, G], isGroup, partner, { [ACC]: existing });
    expect(plan.items.map(i => i.address)).toEqual(["b@example.com"]);
    expect(plan.already).toBe(1);
    expect(plan.unavailable).toBe(1);
    // フィルターを読めていないアカウントでも計画は立てる（作るかどうかは呼ぶ側が読めたアカウントで決める）
    expect(planChatBlock([A], isGroup, partner, {}).items).toHaveLength(1);
  });
  it("行き先を選ぶ：迷惑メールなら SPAM のフィルターを作り、もうブロック済みの相手は適用だけの一覧に入れる", () => {
    const plan = planChatBlock([A, B], isGroup, partner, {}, "spam");
    expect(plan.items.map(i => i.filter.action)).toEqual([{ addLabelIds: ["SPAM"] }, { addLabelIds: ["SPAM"] }]);
    expect(planChatBlock([A], isGroup, partner, {}).items[0].filter.action).toEqual({ addLabelIds: ["TRASH"] });
    const f = blockFilterFor("a@example.com", "spam")!;
    const again = planChatBlock([A, B], isGroup, partner, { [ACC]: [{ id: "f1", criteria: f.criteria, action: f.action } as GmailFilter] }, "trash");
    expect(again.items.map(i => i.address)).toEqual(["b@example.com"]);
    expect(again.alreadyItems).toEqual([{ account: ACC, address: "a@example.com" }]);
  });
});
