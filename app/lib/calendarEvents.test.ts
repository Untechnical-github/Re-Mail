import { describe, it, expect } from "vitest";
import {
  AGENDA_CALENDARS_MAX, AGENDA_MAX, agendaCalendars, agendaConflicts, agendaOf, agendaWindow, attendeesWithGuests, attendeesWithResponse, eventState, layoutAgenda, guestsOfEvent, INVITE_ADD_MAX, parseInviteAddresses, routeUrl, icsTimeOf, importIncludesSelf, isGmailMessageId, isInviteResponse,
  parseCalendarEvents, parseProposal, parseRecurrenceParam, pickEvent, proposalApplied, proposalPatch, readInviteState, seriesProposalPatch, shiftRecurrenceLine, type CalendarEvent,
} from "./calendarEvents";
import { ICS_LIMITS } from "./calendarInvite";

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
    expect(eventState(ev(), ME)).toEqual({
      found: true, invited: true, response: "needsAction", sequence: 2, comment: "残す", guestTotal: 3, guests: [
        { name: "", email: "organizer@example.com", status: "accepted", organizer: true },
        { name: "", email: "User@Example.com", status: "needsAction" },
        { name: "", email: "other@example.com", status: "declined" },
      ],
    });
    const noSelf = ev({ attendees: [{ email: "user@example.com", responseStatus: "tentative" }] });
    expect(eventState(noSelf, ME).response).toBe("tentative");
    expect(eventState(undefined, ME)).toEqual({ found: false, invited: false });
  });
  it("自分が主催者・出席者にいないときは invited: false", () => {
    expect(eventState(ev({ organizer: { self: true } }), ME)).toMatchObject({ invited: false, organizer: true });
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
  it("メモを渡したら自分のメモを書き、空なら消す", () => {
    expect(attendeesWithResponse(ev(), ME, "declined", "行けません")![1]).toEqual({ email: "User@Example.com", self: true, responseStatus: "declined", comment: "行けません" });
    expect(attendeesWithResponse(ev(), ME, "declined", "")![1]).toEqual({ email: "User@Example.com", self: true, responseStatus: "declined" });
    expect(attendeesWithResponse(ev(), ME, "declined", "x")![2]).toEqual({ email: "other@example.com", responseStatus: "declined" });
  });
  it("自分がいなければ null", () => {
    expect(importIncludesSelf(undefined, ME)).toBe(false);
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

describe("ゲスト", () => {
  it("主催者を先に、設備・アドレスの無いものは除き、上限を超えた分は数だけ", () => {
    const e = ev({ organizer: { email: "organizer@example.com" }, attendees: [
      { email: "a@example.com", displayName: "A", responseStatus: "accepted", optional: true },
      { email: "room@resource.calendar.google.com", resource: true },
      { email: "organizer@example.com", responseStatus: "accepted" },
      { displayName: "アドレスなし" },
      { email: "b@example.com", responseStatus: "bogus" },
    ] });
    expect(guestsOfEvent(e)).toEqual({ total: 3, guests: [
      { name: "", email: "organizer@example.com", status: "accepted", organizer: true },
      { name: "A", email: "a@example.com", status: "accepted", optional: true },
      { name: "", email: "b@example.com", status: "needsAction" },
    ] });
    const many = ev({ attendees: Array.from({ length: ICS_LIMITS.guests + 3 }, (_, i) => ({ email: `g${i}@example.com` })) });
    expect(guestsOfEvent(many).guests).toHaveLength(ICS_LIMITS.guests);
    expect(guestsOfEvent(many).total).toBe(ICS_LIMITS.guests + 3);
  });
  it("各自の回答のメモは一覧に出さない", () => {
    const g = guestsOfEvent(ev({ attendees: [{ email: "a@example.com", comment: " 遅れます " }] }));
    expect(g.guests[0]).not.toHaveProperty("comment");
    expect(readInviteState({ found: true, guests: [{ email: "a@example.com", comment: "メモ" }] })!.guests![0]).not.toHaveProperty("comment");
  });
  it("招待するアドレスの入力：区切り・重複・形・数の上限", () => {
    expect(parseInviteAddresses("a@example.com, b@example.com;A@Example.com\n<c@example.com>")).toEqual(["a@example.com", "b@example.com", "c@example.com"]);
    expect(parseInviteAddresses("")).toBeNull();
    expect(parseInviteAddresses("a@example.com x")).toBeNull();
    expect(parseInviteAddresses("a@b")).toBeNull();
    const n = (k: number) => Array.from({ length: k }, (_, i) => `g${i}@example.com`).join(" ");
    expect(parseInviteAddresses(n(INVITE_ADD_MAX))).toHaveLength(INVITE_ADD_MAX);
    expect(parseInviteAddresses(n(INVITE_ADD_MAX + 1))).toBeNull();
    expect(parseInviteAddresses("x".repeat(4001))).toBeNull();
  });
  it("ゲストを足した出席者（今の全員を残す・いるアドレスは足さない・上限）", () => {
    const e = ev({ attendees: [{ email: "a@example.com", responseStatus: "accepted" }] });
    expect(attendeesWithGuests(e, ["b@example.com", "A@example.com"])).toEqual([{ email: "a@example.com", responseStatus: "accepted" }, { email: "b@example.com" }]);
    expect(attendeesWithGuests(e, ["a@example.com"])).toBeNull();
    const full = ev({ attendees: Array.from({ length: ICS_LIMITS.attendees }, (_, i) => ({ email: `g${i}@example.com` })) });
    expect(attendeesWithGuests(full, ["z@example.com"])).toBeNull();
  });
  it("ルートの URL（場所があるときだけ。長さを切る）", () => {
    expect(routeUrl("  ")).toBeNull();
    expect(routeUrl("テスト会場 1-2")).toBe(`https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent("テスト会場 1-2")}`);
    expect(decodeURIComponent(routeUrl("x".repeat(ICS_LIMITS.text + 50))!.split("destination=")[1])).toHaveLength(ICS_LIMITS.text);
  });
  it("主催者が出席者にいなければ先に足す", () => {
    const g = guestsOfEvent(ev({ organizer: { email: "x@example.com", displayName: "X" }, attendees: [{ email: "a@example.com" }] }));
    expect(g).toEqual({ total: 2, guests: [{ name: "X", email: "x@example.com", status: "accepted", organizer: true }, { name: "", email: "a@example.com", status: "needsAction" }] });
  });
});

describe("その日の予定表", () => {
  const at = (h: number) => ({ dateTime: new Date(Date.UTC(2027, 0, 5, h)).toISOString() });
  const u = (h: number) => ({ kind: "utc" as const, ms: Date.UTC(2027, 0, 5, h) });
  it("ほかの予定を終日を先に始まりの順で。この招待・断った・消えた・勤務場所は出さず、ほかのカレンダーの同じ予定は1つ", () => {
    const items: CalendarEvent[] = [
      { id: "1", iCalUID: "same", summary: "この招待", start: at(1), end: at(2) },
      { id: "2", iCalUID: "x", summary: "会議", start: at(1), end: at(3) },
      { id: "3", summary: "予定なし", transparency: "transparent", start: at(1), end: at(2) },
      { id: "4", summary: "断った", attendees: [{ self: true, responseStatus: "declined" }], start: at(1), end: at(2) },
      { id: "5", summary: "終日", start: { date: "2027-01-05" }, end: { date: "2027-01-06" } },
      { id: "6", summary: "消えた", status: "cancelled", start: at(1), end: at(2) },
      { id: "7", summary: "勤務場所", eventType: "workingLocation", start: at(1), end: at(2) },
      { id: "8", start: at(0), end: at(2) },
    ];
    const other: CalendarEvent[] = [{ id: "z", iCalUID: "x", summary: "会議", start: at(1), end: at(3) }, { id: "9", summary: "家族", start: at(4), end: at(5) }];
    expect(agendaOf([items, other], "same")).toEqual([
      { summary: "終日", start: { kind: "date", date: "2027-01-05" }, end: { kind: "date", date: "2027-01-06" }, busy: false },
      { summary: "", start: u(0), end: u(2), busy: true },
      { summary: "会議", start: u(1), end: u(3), busy: true },
      { summary: "予定なし", start: u(1), end: u(2), busy: false },
      { summary: "家族", start: u(4), end: u(5), busy: true },
    ]);
    const many = Array.from({ length: AGENDA_MAX + 4 }, (_, i): CalendarEvent => ({ id: String(i), start: at(1), end: at(2) }));
    expect(agendaOf([many], "u")).toHaveLength(AGENDA_MAX);
  });
  it("重なりは招待の時間にかかる時刻の予定だけ（予定なし・終日・終日の招待は数えない）", () => {
    const agenda = agendaOf([[
      { id: "a", summary: "前", start: at(0), end: at(1) }, { id: "b", summary: "重なる", start: at(1), end: at(3) },
      { id: "c", summary: "予定なし", transparency: "transparent", start: at(1), end: at(2) }, { id: "d", summary: "終日", start: { date: "2027-01-05" }, end: { date: "2027-01-06" } },
    ]], "");
    expect(agendaConflicts(agenda, u(1), u(2)).map(a => a.summary)).toEqual(["重なる"]);
    expect(agendaConflicts(agenda, { kind: "date", date: "2027-01-05" }, { kind: "date", date: "2027-01-06" })).toEqual([]);
    expect(agendaConflicts(undefined, u(1), u(2))).toEqual([]);
  });
  it("読む日は端末の時刻帯での招待の始まりの日（終日はその日）。知らない時刻帯は UTC、時刻帯の分からない時刻は読まない", () => {
    expect(agendaWindow(u(16), "Asia/Tokyo")).toEqual({ day: "2027-01-06", timeMin: "2027-01-05T15:00:00.000Z", timeMax: "2027-01-06T15:00:00.000Z" });
    expect(agendaWindow({ kind: "date", date: "2027-01-05" }, "Asia/Tokyo")).toEqual({ day: "2027-01-05", timeMin: "2027-01-04T15:00:00.000Z", timeMax: "2027-01-05T15:00:00.000Z" });
    expect(agendaWindow(u(16), "Not/AZone")).toEqual({ day: "2027-01-05", timeMin: "2027-01-05T00:00:00.000Z", timeMax: "2027-01-06T00:00:00.000Z" });
    // 夏時間の始まる日は23時間
    const dst = agendaWindow({ kind: "date", date: "2027-03-14" }, "America/New_York")!;
    expect(Date.parse(dst.timeMax) - Date.parse(dst.timeMin)).toBe(23 * 3_600_000);
    expect(agendaWindow({ kind: "floating", local: "2027-01-05T10:00:00" }, "Asia/Tokyo")).toBeNull();
    expect(agendaWindow(undefined, "Asia/Tokyo")).toBeNull();
  });
  it("読むカレンダーは主カレンダーと、表示している隠していないもの（上限まで）", () => {
    expect(agendaCalendars({ items: [
      { id: "me@example.com", primary: true, selected: true }, { id: "family@group.calendar.google.com", selected: true },
      { id: "off@group.calendar.google.com", selected: false }, { id: "hidden@group.calendar.google.com", selected: true, hidden: true }, { id: 5, selected: true },
    ] })).toEqual(["primary", "family@group.calendar.google.com"]);
    expect(agendaCalendars(null)).toEqual(["primary"]);
    expect(agendaCalendars({ items: Array.from({ length: 30 }, (_, i) => ({ id: `c${i}`, selected: true })) })).toHaveLength(AGENDA_CALENDARS_MAX);
  });
  it("時間軸の列：重なる予定は横に並べ、重ならない塊は1列", () => {
    expect(layoutAgenda([{ start: 0, end: 10 }, { start: 5, end: 15 }, { start: 12, end: 20 }, { start: 30, end: 40 }])).toEqual([
      { col: 0, cols: 2 }, { col: 1, cols: 2 }, { col: 0, cols: 2 }, { col: 0, cols: 1 },
    ]);
    expect(layoutAgenda([{ start: 0, end: 10 }, { start: 0, end: 10 }, { start: 0, end: 10 }]).map(x => x.cols)).toEqual([3, 3, 3]);
    expect(layoutAgenda([])).toEqual([]);
  });
  it("Calendar API の日時", () => {
    expect(icsTimeOf({ dateTime: "2027-01-05T10:00:00+09:00", timeZone: "Asia/Tokyo" })).toEqual({ kind: "utc", ms: Date.UTC(2027, 0, 5, 1), tz: "Asia/Tokyo" });
    expect(icsTimeOf({ date: "2027-01-05" })).toEqual({ kind: "date", date: "2027-01-05" });
    expect(icsTimeOf({ dateTime: "x" })).toBeNull();
    expect(icsTimeOf(undefined)).toBeNull();
  });
});

describe("届いた状態を確かめる", () => {
  it("形の合う項目だけ残す", () => {
    const st = eventState(ev({ start: { dateTime: "2027-01-05T01:00:00Z" }, end: { dateTime: "2027-01-05T02:00:00Z" }, recurrence: ["RRULE:FREQ=DAILY"] }), ME);
    const back = readInviteState(JSON.parse(JSON.stringify({ ...st, agendaDay: "2027-01-05", agenda: [{ summary: "会議", start: st.start, end: st.end, busy: true }, { summary: "壊れ", start: 1 }] })));
    expect(back).toEqual({ ...st, agendaDay: "2027-01-05", agenda: [{ summary: "会議", start: st.start, end: st.end, busy: true }] });
    expect(readInviteState({ found: true, agenda: [], agendaDay: "bogus" })!.agenda).toBeUndefined();
    expect(back!.recurring).toBe(true);
    expect(readInviteState({ found: "yes" })).toBeUndefined();
    expect(readInviteState({ found: false, response: "bogus", guests: "x" })).toEqual({ found: false, invited: false });
  });
});

describe("別日時の提案", () => {
  const s = { kind: "utc" as const, ms: Date.UTC(2027, 0, 6, 1) }, e = { kind: "utc" as const, ms: Date.UTC(2027, 0, 6, 2) };
  it("届いた日時：同じ種類・終わりが後・31日以内だけ", () => {
    expect(parseProposal({ start: "2027-01-06T01:00:00Z", end: "2027-01-06T02:00:00Z" })).toEqual({ start: s, end: e });
    expect(parseProposal({ start: "2027-01-06", end: "2027-01-07" })).toEqual({ start: { kind: "date", date: "2027-01-06" }, end: { kind: "date", date: "2027-01-07" } });
    expect(parseProposal({ start: "2027-01-06T02:00:00Z", end: "2027-01-06T01:00:00Z" })).toBeNull();
    expect(parseProposal({ start: "2027-01-06T01:00:00Z", end: "2027-01-06T01:00:00Z" })).toBeNull();
    expect(parseProposal({ start: "2027-01-06", end: "2027-01-06T01:00:00Z" })).toBeNull();
    expect(parseProposal({ start: "2027-01-01", end: "2027-02-01" })).toEqual({ start: { kind: "date", date: "2027-01-01" }, end: { kind: "date", date: "2027-02-01" } });
    expect(parseProposal({ start: "2027-01-01", end: "2027-02-02" })).toBeNull();
    expect(parseProposal({ start: "x", end: "y" })).toBeNull();
    expect(parseProposal(undefined)).toBeNull();
  });
  it("承諾の patch はその予定の時刻帯のまま。繰り返しの元の予定は変えない", () => {
    expect(proposalPatch(ev({ start: { dateTime: "2027-01-05T10:00:00+09:00", timeZone: "Asia/Tokyo" } }), s, e)).toEqual({
      start: { dateTime: "2027-01-06T01:00:00Z", timeZone: "Asia/Tokyo" }, end: { dateTime: "2027-01-06T02:00:00Z", timeZone: "Asia/Tokyo" },
    });
    expect(proposalPatch(ev(), { kind: "date", date: "2027-01-06" }, { kind: "date", date: "2027-01-07" })).toEqual({ start: { date: "2027-01-06" }, end: { date: "2027-01-07" } });
    expect(proposalPatch(ev({ recurrence: ["RRULE:FREQ=DAILY"] }), s, e)).toBeNull();
    expect(proposalPatch(ev(), { kind: "floating", local: "2027-01-06T10:00:00" }, e)).toBeNull();
  });
  it("承諾済み（カレンダーの予定が提案の日時。この予定のみの承諾は applied）", () => {
    expect(proposalApplied({ found: true, invited: false, start: s, end: e }, s, e)).toBe(true);
    expect(proposalApplied(readInviteState({ found: true, applied: true }), s, e)).toBe(true);
    expect(proposalApplied({ found: true, invited: false, start: s, end: { ...e, ms: e.ms + 1 } }, s, e)).toBe(false);
    expect(proposalApplied(undefined, s, e)).toBe(false);
  });
});

describe("繰り返し全体を動かす承諾", () => {
  // 火曜 10:00（東京）の毎週の予定を、水曜 11:00 に
  const master = ev({ start: { dateTime: "2027-01-05T10:00:00+09:00", timeZone: "Asia/Tokyo" }, end: { dateTime: "2027-01-05T11:00:00+09:00", timeZone: "Asia/Tokyo" },
    recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=TU;UNTIL=20271231T000000Z", "EXDATE;TZID=Asia/Tokyo:20270112T100000", "EXDATE:20270119T010000Z"] });
  const s = { kind: "utc" as const, ms: Date.UTC(2027, 0, 6, 2) }, e = { kind: "utc" as const, ms: Date.UTC(2027, 0, 6, 3) };
  it("日時と曜日の規則・除いた回を同じだけずらす（時刻帯はその予定のまま）", () => {
    expect(seriesProposalPatch(master, s, e)).toEqual({
      start: { dateTime: "2027-01-06T02:00:00Z", timeZone: "Asia/Tokyo" }, end: { dateTime: "2027-01-06T03:00:00Z", timeZone: "Asia/Tokyo" },
      recurrence: ["RRULE:FREQ=WEEKLY;BYDAY=WE;UNTIL=20271231T000000Z", "EXDATE;TZID=Asia/Tokyo:20270113T110000", "EXDATE:20270120T020000Z"],
    });
  });
  it("終日の繰り返し。繰り返しでなければふつうの承諾", () => {
    const allDay = ev({ start: { date: "2027-01-31" }, end: { date: "2027-02-01" }, recurrence: ["RRULE:FREQ=MONTHLY;BYMONTHDAY=31", "EXDATE;VALUE=DATE:20270331"] });
    expect(seriesProposalPatch(allDay, { kind: "date", date: "2027-01-30" }, { kind: "date", date: "2027-01-31" })).toEqual({
      start: { date: "2027-01-30" }, end: { date: "2027-01-31" }, recurrence: ["RRULE:FREQ=MONTHLY;BYMONTHDAY=30", "EXDATE;VALUE=DATE:20270330"],
    });
    expect(seriesProposalPatch(ev(), s, e)).toEqual(proposalPatch(ev(), s, e));
  });
  it("ずらし方の決まらない規則・時刻帯の無い予定・種類の違う日時は null", () => {
    expect(seriesProposalPatch({ ...master, recurrence: ["RRULE:FREQ=YEARLY;BYYEARDAY=5"] }, s, e)).toBeNull();
    expect(seriesProposalPatch({ ...master, recurrence: ["RRULE:FREQ=MONTHLY;BYMONTHDAY=-1"] }, s, e)).toBeNull();
    expect(seriesProposalPatch({ ...master, start: { dateTime: "2027-01-05T01:00:00Z" } }, s, e)).toBeNull();
    expect(seriesProposalPatch(master, { kind: "date", date: "2027-01-06" }, { kind: "date", date: "2027-01-07" })).toBeNull();
  });
  it("1行のずらし方（日付が同じなら規則はそのまま、序数付きの曜日・境界の日付）", () => {
    expect(shiftRecurrenceLine("RRULE:FREQ=WEEKLY;BYDAY=MO,FR", 0, 3_600_000, 3_600_000)).toBe("RRULE:FREQ=WEEKLY;BYDAY=MO,FR");
    expect(shiftRecurrenceLine("RRULE:FREQ=MONTHLY;BYDAY=2SA", 1, 0, 0)).toBe("RRULE:FREQ=MONTHLY;BYDAY=2SU");
    expect(shiftRecurrenceLine("RRULE:FREQ=WEEKLY;BYDAY=SU", -1, 0, 0)).toBe("RRULE:FREQ=WEEKLY;BYDAY=SA");
    expect(shiftRecurrenceLine("RRULE:FREQ=MONTHLY;BYMONTHDAY=31", 1, 0, 0)).toBeNull();
    expect(shiftRecurrenceLine("RRULE:FREQ=MONTHLY;BYMONTHDAY=1", -1, 0, 0)).toBeNull();
    expect(shiftRecurrenceLine("RDATE;VALUE=PERIOD:20270101T000000Z/PT1H", 0, 0, 0)).toBeNull();
    expect(shiftRecurrenceLine("EXDATE:bogus", 0, 0, 0)).toBeNull();
    expect(shiftRecurrenceLine("NOCOLON", 0, 0, 0)).toBeNull();
    expect(shiftRecurrenceLine(`EXDATE:${"20270101,".repeat(300)}20270101`, 1, 0, 0)).toBeNull();
  });
});
