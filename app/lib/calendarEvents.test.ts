import { describe, it, expect } from "vitest";
import { attendeesWithResponse, eventState, importIncludesSelf, isGmailMessageId, isInviteResponse, parseCalendarEvents, parseRecurrenceParam, pickEvent, type CalendarEvent } from "./calendarEvents";

const ME = "user@example.com";
const ev = (over: Partial<CalendarEvent> = {}): CalendarEvent => ({
  id: "e1", sequence: 2, attendees: [
    { email: "organizer@example.com", responseStatus: "accepted", organizer: true },
    { email: "User@Example.com", self: true, responseStatus: "needsAction", comment: "残す" },
    { email: "other@example.com", responseStatus: "declined" },
  ], ...over,
});

describe("予定を選ぶ", () => {
  it("元の予定（recurringEventId なし）。消された予定は無いものとする", () => {
    expect(pickEvent([ev({ id: "x", recurringEventId: "e1" }), ev()]).event?.id).toBe("e1");
    expect(pickEvent([ev({ status: "cancelled" })]).event).toBeUndefined();
    expect(pickEvent([]).event).toBeUndefined();
  });
  it("1回だけの招待はその回。無ければ元の予定を返す（instances で探す）", () => {
    const rid = { kind: "utc" as const, ms: Date.UTC(2027, 0, 12, 1) };
    const inst = ev({ id: "e1_x", recurringEventId: "e1", originalStartTime: { dateTime: "2027-01-12T10:00:00+09:00" } });
    expect(pickEvent([ev(), inst], rid).event?.id).toBe("e1_x");
    const r = pickEvent([ev()], rid);
    expect(r.event).toBeUndefined();
    expect(r.master?.id).toBe("e1");
  });
  it("一覧の形が違うものは捨てる", () => {
    expect(parseCalendarEvents({ items: [{ id: "a" }, { x: 1 }, null] }).map(e => e.id)).toEqual(["a"]);
    expect(parseCalendarEvents(null)).toEqual([]);
  });
});

describe("回答の状態", () => {
  it("自分（self、無ければアドレス）の回答と版", () => {
    expect(eventState(ev(), ME)).toEqual({ found: true, invited: true, response: "needsAction", sequence: 2 });
    const noSelf = ev({ attendees: [{ email: "user@example.com", responseStatus: "tentative" }] });
    expect(eventState(noSelf, ME).response).toBe("tentative");
    expect(eventState(undefined, ME)).toEqual({ found: false, invited: false });
  });
  it("自分が主催者・出席者にいないときは invited: false", () => {
    expect(eventState(ev({ organizer: { self: true } }), ME).invited).toBe(false);
    expect(eventState(ev({ attendees: [] }), "someone@example.com").invited).toBe(false);
  });
});

describe("回答を書く出席者", () => {
  it("自分の回答だけを変え、ほかの出席者・項目は残す", () => {
    const list = attendeesWithResponse(ev(), ME, "accepted")!;
    expect(list).toEqual([
      { email: "organizer@example.com", responseStatus: "accepted", organizer: true },
      { email: "User@Example.com", self: true, responseStatus: "accepted", comment: "残す" },
      { email: "other@example.com", responseStatus: "declined" },
    ]);
  });
  it("自分がいなければ null", () => {
    expect(attendeesWithResponse(ev({ attendees: [{ email: "a@example.com" }] }), ME, "declined")).toBeNull();
    expect(attendeesWithResponse(ev({ organizer: { self: true } }), ME, "declined")).toBeNull();
    expect(importIncludesSelf([{ email: "USER@example.com" }], ME)).toBe(true);
    expect(importIncludesSelf([{ email: "a@example.com" }], ME)).toBe(false);
    expect(importIncludesSelf([{ email: "a@example.com" }], "")).toBe(false);
  });
});

describe("受け取る値の形", () => {
  it("回答・メッセージ ID・回の文字", () => {
    expect(["accepted", "declined", "tentative"].every(isInviteResponse)).toBe(true);
    expect(isInviteResponse("needsAction")).toBe(false);
    expect(isGmailMessageId("18c2f0a1b2")).toBe(true);
    expect(isGmailMessageId("../x")).toBe(false);
    expect(isGmailMessageId("a".repeat(33))).toBe(false);
    expect(parseRecurrenceParam(null)).toBeUndefined();
    expect(parseRecurrenceParam("2027-01-12")).toEqual({ kind: "date", date: "2027-01-12" });
    expect(parseRecurrenceParam("2027-01-12T01:00:00Z")).toEqual({ kind: "utc", ms: Date.UTC(2027, 0, 12, 1) });
    expect(parseRecurrenceParam("2027-01-12T01:00:00+09:00")).toBeNull();
    expect(parseRecurrenceParam("x")).toBeNull();
  });
});
