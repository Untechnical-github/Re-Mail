import { describe, expect, it } from "vitest";
import { contactMemberAddresses, contactTabDisplayName, contactTabGone, contactTabRooms, contactTabsOf, contactTabValue, isContactTabValue, parseContactTab } from "./contactTabs";

const g = (id: string, name: string) => ({ id: `contactGroups/${id}`, name, memberCount: 1 });
const byAccount = {
  "a@example.com": { status: "ok", groups: [g("aaa1", "家族"), g("aaa2", "仕事")] },
  "b@example.com": { status: "ok", groups: [g("bbb1", "仕事")] },
  "c@example.com": { status: "scope", groups: [g("ccc1", "友人")] },
};

describe("contactTabs", () => {
  it("アカウント順にラベルをタブにし、値からアカウントとラベルを戻せる", () => {
    const tabs = contactTabsOf(byAccount, ["a@example.com", "b@example.com", "c@example.com"]);
    expect(tabs.map(t => `${t.account}/${t.name}`)).toEqual(["a@example.com/家族", "a@example.com/仕事", "b@example.com/仕事"]);
    expect(parseContactTab(tabs[0].value)).toEqual({ account: "a@example.com", groupId: "contactGroups/aaa1" });
    expect(contactTabValue("A@example.com", "contactGroups/aaa1")).toBe(tabs[0].value);
  });
  it("権限が無い・ログイン切れ・People API が無効のアカウントは出さず、読み直し中・一時的な失敗は前の一覧のまま出す", () => {
    for (const status of ["scope", "reauth", "apiDisabled"]) {
      expect(contactTabsOf({ "a@example.com": { status, groups: [g("x1", "家族")] } }, ["a@example.com"])).toEqual([]);
    }
    for (const status of ["ok", "loading", "error"]) {
      expect(contactTabsOf({ "a@example.com": { status, groups: [g("x1", "家族")] } }, ["a@example.com"])).toHaveLength(1);
    }
    expect(contactTabsOf({}, ["a@example.com"])).toEqual([]);
  });
  it("同じアカウントを2度数えず、大文字のアカウントでも引ける", () => {
    expect(contactTabsOf(byAccount, ["A@example.com", "a@example.com"])).toHaveLength(2);
  });
  it("壊れた値・Gmail のラベルタブの値はコンタクトのタブとして読まない", () => {
    expect(isContactTabValue("label:a%40example.com:Label_1")).toBe(false);
    expect(isContactTabValue("contact:a%40example.com:")).toBe(false);
    expect(isContactTabValue("contact:a%40example.com:bad/id")).toBe(false);
    expect(isContactTabValue(`contact:a%40example.com:${"x".repeat(65)}`)).toBe(false);
    expect(isContactTabValue(`contact:a%40example.com:${"x".repeat(64)}`)).toBe(true);
    expect(isContactTabValue("contact:%E0%A4%A:abc")).toBe(false);
    expect(isContactTabValue(null)).toBe(false);
  });
  it("無くなったかは読み終えたときだけ決める", () => {
    const ref = { account: "a@example.com", groupId: "contactGroups/aaa1" };
    expect(contactTabGone(byAccount, ref)).toBe(false);
    expect(contactTabGone(byAccount, { ...ref, groupId: "contactGroups/zzz" })).toBe(true);
    expect(contactTabGone({}, ref)).toBe(false);
    expect(contactTabGone({ "a@example.com": { status: "loading", groups: [] } }, ref)).toBe(false);
    expect(contactTabGone({ "a@example.com": { status: "error", groups: [] } }, ref)).toBe(false);
    expect(contactTabGone({ "a@example.com": { status: "scope", groups: [g("aaa1", "家族")] } }, ref)).toBe(true);
  });
  it("同名は別アカウントならアカウントを、Gmail のラベルと同名なら「コンタクト」を添える", () => {
    const tabs = contactTabsOf(byAccount, ["a@example.com", "b@example.com"]);
    expect(contactTabDisplayName(tabs[0], tabs)).toBe("家族");
    expect(contactTabDisplayName(tabs[1], tabs)).toBe("仕事（a@example.com）");
    expect(contactTabDisplayName(tabs[0], tabs, ["家族"])).toBe("家族（コンタクト）");
  });
  it("ラベルのアカウントのチャットで、相手のアドレスがメンバーのものだけを並びのまま出す", () => {
    const rooms = ["r1", "r2", "r3", "r4", "r5"];
    const info: Record<string, { account: string; address: string | null }> = {
      r1: { account: "a@example.com", address: "Friend@example.com" },
      r2: { account: "b@example.com", address: "friend@example.com" },
      r3: { account: "a@example.com", address: "other@example.com" },
      r4: { account: "A@example.com", address: "boss@example.com" },
      r5: { account: "a@example.com", address: null },
    };
    const members = contactMemberAddresses([
      { resourceName: "people/1", address: "friend@example.com" },
      { resourceName: "people/2", address: "BOSS@example.com", name: "上司" },
    ]);
    expect(contactTabRooms(rooms, { account: "a@example.com" }, members, r => info[r])).toEqual(["r1", "r4"]);
    expect(contactTabRooms(rooms, { account: "a@example.com" }, new Set(), r => info[r])).toEqual([]);
    expect(contactTabRooms(rooms, { account: "a@example.com" }, contactMemberAddresses(undefined), () => null)).toEqual([]);
  });
});
