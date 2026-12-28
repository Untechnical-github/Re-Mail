import { describe, it, expect, vi } from "vitest";
import { labelChangeDone, verifyLabelChange, VERIFY_CHUNK, accountUnlinked, findGroupByName, groupRenamed, groupDeleted, membersChanged } from "./writeVerify";
import { labelChangeFor, readLabelChange } from "./mailboxOps";

const trash = labelChangeFor("TRASH")!;

describe("labelChangeDone", () => {
  it("付けるラベルがあり外すラベルが無ければ済み", () => {
    expect(labelChangeDone([{ id: "a1", labelIds: ["TRASH", "UNREAD"] }], ["a1"], [], trash)).toBe(true);
  });
  it("1通でも残っていれば済んでいない", () => {
    expect(labelChangeDone([{ id: "a1", labelIds: ["TRASH"] }, { id: "a2", labelIds: ["INBOX", "TRASH"] }], ["a1", "a2"], [], trash)).toBe(false);
    expect(labelChangeDone([{ id: "a1", labelIds: [] }], ["a1"], [], readLabelChange(false))).toBe(false);
  });
  it("読み直せなかったメールは済んでいない、無いメールは確かめない", () => {
    expect(labelChangeDone([], ["a1"], [], trash)).toBe(false);
    expect(labelChangeDone([], ["a1"], ["a1"], trash)).toBe(true);
  });
  it("labelIds が無いメールは外すだけの付け外しなら済み", () => {
    expect(labelChangeDone([{ id: "a1" }], ["a1"], [], readLabelChange(true))).toBe(true);
  });
});

describe("verifyLabelChange", () => {
  const ok = (body: unknown) => new Response(JSON.stringify(body), { status: 200 });
  it(`${VERIFY_CHUNK}通ずつ読み直し、アカウントを付ける`, async () => {
    const ids = Array.from({ length: VERIFY_CHUNK + 1 }, (_, i) => `m${i}`);
    const fetcher = vi.fn(async (url: string) => {
      const chunk = new URL(url, "http://x").searchParams.get("ids")!.split(",");
      return ok({ messages: chunk.map(id => ({ id, labelIds: ["TRASH"] })), missing: [], failedIds: [] });
    });
    expect(await verifyLabelChange(fetcher as unknown as typeof fetch, ids, trash, "&accountEmail=user%40example.com")).toBe(true);
    expect(fetcher).toHaveBeenCalledTimes(2);
    expect(fetcher.mock.calls[0][0]).toContain("&lite=1&accountEmail=user%40example.com");
    expect(new URL(fetcher.mock.calls[0][0], "http://x").searchParams.get("ids")!.split(",")).toHaveLength(VERIFY_CHUNK);
  });
  it("済んでいない・読めないメールがある・失敗の応答・通信できないなら false", async () => {
    const run = (f: () => Promise<Response>) => verifyLabelChange(vi.fn(f) as unknown as typeof fetch, ["a1"], trash, "");
    expect(await run(async () => ok({ messages: [{ id: "a1", labelIds: ["INBOX"] }] }))).toBe(false);
    expect(await run(async () => ok({ messages: [], failedIds: ["a1"] }))).toBe(false);
    expect(await run(async () => new Response("{}", { status: 500 }))).toBe(false);
    expect(await run(async () => { throw new Error("offline"); })).toBe(false);
  });
  it("メールが無ければ読み直さない", async () => {
    const fetcher = vi.fn();
    expect(await verifyLabelChange(fetcher as unknown as typeof fetch, [], trash, "")).toBe(true);
    expect(fetcher).not.toHaveBeenCalled();
  });
});

describe("accountUnlinked", () => {
  it("大文字小文字を区別せずに一覧に無ければ外れている", () => {
    expect(accountUnlinked([{ account_email: "User@Example.com" }], "user@example.com")).toBe(false);
    expect(accountUnlinked([{ account_email: "other@example.com" }], "user@example.com")).toBe(true);
    expect(accountUnlinked([], "user@example.com")).toBe(true);
  });
});

describe("コンタクトのラベル", () => {
  const groups = [{ id: "contactGroups/1", name: "Team", memberCount: 2 }];
  it("作ったラベルは名前（大文字小文字を区別しない）で探す", () => {
    expect(findGroupByName(groups, "team")?.id).toBe("contactGroups/1");
    expect(findGroupByName(groups, "Teams")).toBeUndefined();
  });
  it("名前の変更は同じ ID で新しい名前のとき済み", () => {
    expect(groupRenamed(groups, "contactGroups/1", "Team")?.id).toBe("contactGroups/1");
    expect(groupRenamed(groups, "contactGroups/1", "New")).toBeUndefined();
    expect(groupRenamed(groups, "contactGroups/2", "Team")).toBeUndefined();
  });
  it("削除は一覧に無ければ済み", () => {
    expect(groupDeleted(groups, "contactGroups/1")).toBe(false);
    expect(groupDeleted(groups, "contactGroups/2")).toBe(true);
  });
  it("メンバーの付け外し", () => {
    const members = [{ resourceName: "people/1", address: "a@example.com" }, { resourceName: "people/2", address: "B@example.com" }];
    expect(membersChanged(members, ["people/1"], ["people/3"], ["b@example.com"])).toBe(true);
    expect(membersChanged(members, ["people/3"], [], [])).toBe(false);
    expect(membersChanged(members, [], ["people/2"], [])).toBe(false);
    expect(membersChanged(members, [], [], ["c@example.com"])).toBe(false);
    expect(membersChanged([], [], [], [])).toBe(true);
  });
});
