import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import { planBodyTasks, THREAD_FETCH_MIN, THREAD_ONLY_MAX } from "./bodyPlan";

const A = "a@example.com", B = "b@example.com";
const mail = (id: string, threadId: string, extra: Partial<Email> = {}): Email => ({ id, threadId, subject: "s", from: "x@example.com", to: A, date: "", body: "", snippet: "", labelIds: ["INBOX"], partial: true, accountId: A, ...extra });

describe("planBodyTasks", () => {
  it("同じスレッドで本文が未取得のメールが3通以上ならスレッド取得、2通以下なら ID 指定", () => {
    expect(THREAD_FETCH_MIN).toBe(3);
    const list = [mail("1", "t1"), mail("2", "t1"), mail("3", "t1"), mail("4", "t2"), mail("5", "t2")];
    const tasks = planBodyTasks(list, A, 20);
    expect(tasks).toEqual([
      { kind: "thread", account: A, threadId: "t1", emails: [list[0], list[1], list[2]] },
      { kind: "ids", account: A, emails: [list[3], list[4]] },
    ]);
  });
  it("ちょうど2通は ID 指定、3通でスレッド取得に切り替わる", () => {
    expect(planBodyTasks([mail("1", "t"), mail("2", "t")], A, 20).map(t => t.kind)).toEqual(["ids"]);
    expect(planBodyTasks([mail("1", "t"), mail("2", "t"), mail("3", "t")], A, 20).map(t => t.kind)).toEqual(["thread"]);
  });
  it("アカウントが違えば同じスレッド ID でも別に数える。accountId が無ければ既定のアカウント", () => {
    const list = [mail("1", "t", { accountId: A }), mail("2", "t", { accountId: B }), mail("3", "t", { accountId: undefined })];
    const tasks = planBodyTasks(list, A, 20);
    expect(tasks.map(t => t.kind)).toEqual(["ids", "ids"]);
    expect(tasks.map(t => t.account)).toEqual([A, B]);
    expect(tasks[0].emails.map(e => e.id)).toEqual(["1", "3"]);
  });
  it("threadId の無いメールは ID 指定。ID 指定は idsPerRequest 件ずつに分ける", () => {
    const list = Array.from({ length: 5 }, (_, i) => mail(`m${i}`, ""));
    expect(planBodyTasks(list, A, 2).map(t => t.emails.length)).toEqual([2, 2, 1]);
  });
  it("1つのスレッドで求めるのは THREAD_ONLY_MAX 通まで。あふれた分は ID 指定", () => {
    const list = Array.from({ length: THREAD_ONLY_MAX + 3 }, (_, i) => mail(`m${i}`, "big"));
    const tasks = planBodyTasks(list, A, 20);
    expect(tasks[0]).toMatchObject({ kind: "thread" });
    expect(tasks[0].emails).toHaveLength(THREAD_ONLY_MAX);
    expect(tasks.slice(1).flatMap(t => t.emails.map(e => e.id))).toEqual(["m100", "m101", "m102"]);
    expect(tasks.slice(1).every(t => t.kind === "ids")).toBe(true);
  });
});
