import { describe, it, expect } from "vitest";
import { moveGroupsFor } from "./archiveMove";
import type { Email } from "../types/email";

describe("moveGroupsFor（受信箱・送信済みへ戻す）", () => {
  const m = (id: string, labelIds: string[]) => ({ id, threadId: id, subject: "s", from: "a@example.com", to: "me@example.com", date: "", body: "", snippet: "", labelIds }) as Email;
  it("受け取ったメールは受信箱、送ったメール（SENT）は送信済み", () => {
    const list = [m("r1", ["TRASH"]), m("s1", ["TRASH", "SENT"]), m("r2", ["SPAM", "UNREAD"])];
    expect(moveGroupsFor("RESTORE", list)).toEqual([{ destination: "INBOX", ids: ["r1", "r2"] }, { destination: "SENT", ids: ["s1"] }]);
    expect(moveGroupsFor("RESTORE", [list[1]])).toEqual([{ destination: "SENT", ids: ["s1"] }]);
    expect(moveGroupsFor("RESTORE", [])).toEqual([]);
  });
});
