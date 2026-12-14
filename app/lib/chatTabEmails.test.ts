import { describe, it, expect } from "vitest";
import { emailsForChatTab, latestTabEmail, sortRoomsByTabLatest } from "./chatTabEmails";
import { isListedOtp } from "./otpDetect";
import { isListedStarred } from "./starred";
import type { Email } from "../types/email";

const mail = (id: string, labelIds: string[], date: string, extra: Partial<Email> = {}) => ({ id, labelIds, date, subject: id, body: "", ...extra }) as unknown as Email;
const isPromo = (e: Email) => !!e.labelIds?.includes("CATEGORY_PROMOTIONS");

describe("emailsForChatTab（そのタブのトークに出すメール）", () => {
  const promo = mail("a", ["INBOX", "CATEGORY_PROMOTIONS"], "Mon, 1 Dec 2026 10:00:00 +0900");
  const other = mail("b", ["INBOX"], "Tue, 2 Dec 2026 10:00:00 +0900");
  const archivedPromo = mail("c", ["CATEGORY_PROMOTIONS"], "Wed, 3 Dec 2026 10:00:00 +0900");
  it("対象のメールだけ（別の場所の対象メールは、そのメールだけ）", () => {
    expect(emailsForChatTab(isPromo, [promo, other, archivedPromo])).toEqual([promo, archivedPromo]);
    expect(emailsForChatTab(isPromo, [other])).toEqual([]);
  });
  it("filter が null（個人チャット・グループ）は全メール", () => {
    expect(emailsForChatTab(null, [promo, other, archivedPromo])).toEqual([promo, other, archivedPromo]);
  });
  it("OTP・スター付きでも同じ", () => {
    const otp = { id: "o", subject: "確認コード", body: "確認コード 482913", labelIds: ["INBOX"] } as unknown as Email;
    expect(emailsForChatTab(isListedOtp, [otp, other])).toEqual([otp]);
    const star = mail("s", ["STARRED"], "Mon, 1 Dec 2026 10:00:00 +0900");
    expect(emailsForChatTab(isListedStarred, [star, other])).toEqual([star]);
  });
});

describe("latestTabEmail（一覧の行の件名・時刻）", () => {
  const chat = mail("c", ["INBOX"], "Fri, 5 Dec 2026 10:00:00 +0900");
  const promoNew = mail("n", ["INBOX", "CATEGORY_PROMOTIONS"], "Wed, 3 Dec 2026 10:00:00 +0900");
  const promoOld = mail("o", ["INBOX", "CATEGORY_PROMOTIONS"], "Mon, 1 Dec 2026 10:00:00 +0900");
  const archivedPromo = mail("a", ["CATEGORY_PROMOTIONS"], "Sun, 7 Dec 2026 10:00:00 +0900");
  it("最新のメールが対象でなくても、最新の対象メール", () => {
    expect(latestTabEmail(isPromo, [chat, promoNew, promoOld], [chat, promoNew, promoOld])).toBe(promoNew);
  });
  it("表示中の場所に対象が無ければ、別の場所の最新の対象メール。どこにも無ければ undefined", () => {
    expect(latestTabEmail(isPromo, [chat], [archivedPromo, chat])).toBe(archivedPromo);
    expect(latestTabEmail(isPromo, [chat], [chat])).toBeUndefined();
  });
  it("filter が null なら undefined（呼ぶ側が従来どおり決める）", () => {
    expect(latestTabEmail(null, [chat], [chat])).toBeUndefined();
  });
});

describe("sortRoomsByTabLatest（一覧の並び）", () => {
  const grouped: Record<string, Email[]> = {
    // A: 最新のメールは新しいが対象ではない。B: 対象が新しい。C: 対象が古い。D: メール0通
    A: [mail("1", ["INBOX"], "Fri, 5 Dec 2026 10:00:00 +0900"), mail("2", ["CATEGORY_PROMOTIONS"], "Mon, 1 Dec 2026 10:00:00 +0900")],
    B: [mail("3", ["CATEGORY_PROMOTIONS"], "Wed, 3 Dec 2026 10:00:00 +0900")],
    C: [mail("4", ["CATEGORY_PROMOTIONS"], "Tue, 2 Dec 2026 10:00:00 +0900")],
    D: [],
  };
  const rooms = ["A", "B", "C", "D"];
  const emailsOf = (r: string) => grouped[r];
  const none = { pinned: () => false };
  it("対象メールのうち最新のものの新しい順", () => {
    expect(sortRoomsByTabLatest(rooms, emailsOf, isPromo, none)).toEqual(["B", "C", "A", "D"]);
  });
  it("filter が null ならチャットの最新メール順", () => {
    expect(sortRoomsByTabLatest(rooms, emailsOf, null, none)).toEqual(["A", "B", "C", "D"]);
  });
  it("ピン留めが先、下書きがそのさらに先", () => {
    expect(sortRoomsByTabLatest(rooms, emailsOf, isPromo, { pinned: r => r === "A" })).toEqual(["A", "B", "C", "D"]);
    expect(sortRoomsByTabLatest(rooms, emailsOf, isPromo, { pinned: r => r === "A", draft: r => r === "D" })).toEqual(["D", "A", "B", "C"]);
  });
  it("日時が読めないメールは 0 として扱い、元の順を保つ（固定の並び）", () => {
    const g = { X: [mail("x", ["CATEGORY_PROMOTIONS"], "bad")], Y: [mail("y", ["CATEGORY_PROMOTIONS"], "bad")] };
    expect(sortRoomsByTabLatest(["X", "Y"], r => g[r as "X" | "Y"], isPromo, none)).toEqual(["X", "Y"]);
  });
});
