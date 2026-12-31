import { describe, it, expect } from "vitest";
import { ICS_LIMITS, inviteWhenText, timeRangeText, localToUtc, originalStartOf, parseContentLine, parseDuration, parseInvite, readInvite, repeatLabel, resolveIanaZone, sameInstance, unescapeText } from "./calendarInvite";

const ics = (method: string | null, event: string[], extra: string[] = []) =>
  ["BEGIN:VCALENDAR", "VERSION:2.0", ...(method ? [`METHOD:${method}`] : []), ...extra, "BEGIN:VEVENT", ...event, "END:VEVENT", "END:VCALENDAR"].join("\r\n");
const base = [
  "UID:abc123@google.com", "SEQUENCE:0", "DTSTART;TZID=Asia/Tokyo:20270105T100000", "DTEND;TZID=Asia/Tokyo:20270105T110000",
  "SUMMARY:定例\\, 第1回", "LOCATION:会議室A", "ORGANIZER;CN=主催 太郎:mailto:organizer@example.com",
  "ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=ACCEPTED;CN=主催 太郎:mailto:organizer@example.com",
  "ATTENDEE;ROLE=OPT-PARTICIPANT;PARTSTAT=NEEDS-ACTION;CN=\"自分; 本人\":mailto:user@example.com",
  "DESCRIPTION:説明\\n2行目",
];

describe("行の読み方", () => {
  it("引用符の中の ; : は区切りにしない。値が複数なら最初だけ", () => {
    expect(parseContentLine('ATTENDEE;CN="a;b:c";ROLE=X,Y:mailto:x@example.com')).toEqual({ name: "ATTENDEE", params: { CN: "a;b:c", ROLE: "X" }, value: "mailto:x@example.com" });
    expect(parseContentLine("SUMMARY:a:b")).toEqual({ name: "SUMMARY", params: {}, value: "a:b" });
    expect(parseContentLine('X;CN="unterminated:x')).toBeNull();
    expect(parseContentLine(":value")).toBeNull();
    expect(parseContentLine("NOCOLON")).toBeNull();
  });
  it("エスケープを戻し、上限で切る", () => {
    expect(unescapeText("a\\nb\\,c\;d\\\\e")).toBe("a\nb,c;d\\e");
    expect(unescapeText("x".repeat(ICS_LIMITS.text + 10)).length).toBe(ICS_LIMITS.text);
  });
  it("折り返しを戻す", () => {
    const text = ics("REQUEST", [...base.filter(l => !l.startsWith("SUMMARY")), "SUMMARY:長い", " タイトル"]);
    expect(parseInvite(text)?.invite.summary).toBe("長いタイトル");
  });
  it("DURATION", () => {
    expect(parseDuration("PT1H30M")).toBe(5_400_000);
    expect(parseDuration("P1D")).toBe(86_400_000);
    expect(parseDuration("P1W")).toBe(7 * 86_400_000);
    expect(parseDuration("P")).toBeNull();
    expect(parseDuration("PT")).toBeNull();
    expect(parseDuration("1H")).toBeNull();
  });
});

describe("招待を読む", () => {
  it("Google の招待（TZID・主催者・場所）。回答でき、予定も作れる", () => {
    const r = parseInvite(ics("REQUEST", base))!;
    expect(r.invite).toMatchObject({
      method: "REQUEST", uid: "abc123@google.com", sequence: 0, summary: "定例, 第1回", location: "会議室A",
      organizer: { name: "主催 太郎", email: "organizer@example.com" }, cancelled: false, answerable: true, importable: true,
      start: { kind: "utc", ms: Date.UTC(2027, 0, 5, 1), tz: "Asia/Tokyo" }, end: { kind: "utc", ms: Date.UTC(2027, 0, 5, 2), tz: "Asia/Tokyo" },
    });
    expect(r.importEvent).toMatchObject({
      iCalUID: "abc123@google.com", start: { dateTime: "2027-01-05T01:00:00Z", timeZone: "Asia/Tokyo" }, description: "説明\n2行目",
      organizer: { email: "organizer@example.com", displayName: "主催 太郎" },
    });
    expect(r.importEvent!.attendees).toEqual([
      { email: "organizer@example.com", displayName: "主催 太郎", responseStatus: "accepted" },
      { email: "user@example.com", displayName: "自分; 本人", responseStatus: "needsAction", optional: true },
    ]);
  });
  it("METHOD は Content-Type の method= でも分かる。METHOD なしはただの予定（PUBLISH）。知らない METHOD はカードを出さない", () => {
    expect(parseInvite(ics(null, base), "REQUEST")?.invite.method).toBe("REQUEST");
    expect(parseInvite(ics(null, base))?.invite.method).toBe("PUBLISH");
    expect(parseInvite(ics("PUBLISH", base))?.invite.method).toBe("PUBLISH");
    expect(parseInvite(ics("ADD", base))).toBeNull();
    expect(parseInvite(ics("DECLINECOUNTER", base))).toBeNull();
  });
  it("ゲスト：主催者を先に（出席者の回答を使う）、設備・同じアドレスは除き、上限を超えた分は数だけ", () => {
    const g = parseInvite(ics("REQUEST", [...base, "ATTENDEE;CUTYPE=ROOM;CN=会議室:mailto:room@example.com", "ATTENDEE;PARTSTAT=DECLINED:mailto:USER@example.com",
      "ATTENDEE;PARTSTAT=TENTATIVE;CN=ほか:mailto:other@example.com"]))!.invite;
    expect(g.guests).toEqual([
      { name: "主催 太郎", email: "organizer@example.com", status: "accepted", organizer: true },
      { name: "自分; 本人", email: "user@example.com", status: "needsAction", optional: true },
      { name: "ほか", email: "other@example.com", status: "tentative" },
    ]);
    expect(g.guestTotal).toBe(3);
    const many = Array.from({ length: ICS_LIMITS.guests + 5 }, (_, i) => `ATTENDEE:mailto:g${i}@example.com`);
    const m = parseInvite(ics("REQUEST", [...base, ...many]))!.invite;
    expect(m.guests).toHaveLength(ICS_LIMITS.guests);
    expect(m.guestTotal).toBe(ICS_LIMITS.guests + 5 + 2);
    // 主催者が出席者にいなければ「はい」として先に置く
    const noOrgAtt = base.filter(l => !l.startsWith("ATTENDEE;CUTYPE"));
    expect(parseInvite(ics("REQUEST", noOrgAtt))!.invite.guests![0]).toEqual({ name: "主催 太郎", email: "organizer@example.com", status: "accepted", organizer: true });
    // 返事のメールにはゲストを付けない
    expect(parseInvite(ics("REPLY", base))!.invite.guests).toBeUndefined();
  });
  it("ゲストごとの回答のメモ（X-RESPONSE-COMMENT）を一覧に付け、キャッシュから読み戻せる", () => {
    const inv = parseInvite(ics("REQUEST", [...base.slice(0, 7), 'ATTENDEE;PARTSTAT=DECLINED;X-RESPONSE-COMMENT="出張中\\, すみません":mailto:a@example.com', "ATTENDEE:mailto:b@example.com"]))!.invite;
    expect(inv.guests!.map(g => g.comment)).toEqual([undefined, "出張中, すみません", undefined]);
    expect(readInvite(JSON.parse(JSON.stringify(inv)))!.guests![1].comment).toBe("出張中, すみません");
  });
  it("返事・提案のメモ（X-RESPONSE-COMMENT か COMMENT）。提案（COUNTER）の日時は提案の日時", () => {
    const reply = ["UID:abc123@google.com", "DTSTART:20270105T010000Z", "DTEND:20270105T020000Z", 'ATTENDEE;PARTSTAT=ACCEPTED;X-RESPONSE-COMMENT="遅れます, 10分":mailto:user@example.com'];
    expect(parseInvite(ics("REPLY", reply))!.invite.reply).toEqual({ name: "", email: "user@example.com", status: "accepted", comment: "遅れます, 10分" });
    const counter = ["UID:abc123@google.com", "DTSTART:20270106T010000Z", "DTEND:20270106T020000Z", "COMMENT:この日なら\, 行けます", "ATTENDEE;PARTSTAT=TENTATIVE:mailto:user@example.com"];
    const c = parseInvite(ics("COUNTER", counter))!.invite;
    expect(c).toMatchObject({ method: "COUNTER", answerable: false, importable: false, start: { kind: "utc", ms: Date.UTC(2027, 0, 6, 1) } });
    expect(c.reply).toEqual({ name: "", email: "user@example.com", status: "tentative", comment: "この日なら, 行けます" });
    expect(parseInvite(ics("REPLY", [...reply.slice(0, 3), `ATTENDEE;X-RESPONSE-COMMENT="${"x".repeat(ICS_LIMITS.comment + 5)}":mailto:a@example.com`]))!.invite.reply!.comment!.length).toBe(ICS_LIMITS.comment);
  });
  it("中止（CANCEL・STATUS:CANCELLED）は回答しない", () => {
    expect(parseInvite(ics("CANCEL", base))!.invite).toMatchObject({ cancelled: true, answerable: false, importable: false });
    expect(parseInvite(ics("REQUEST", [...base, "STATUS:CANCELLED"]))!.invite).toMatchObject({ cancelled: true, answerable: false });
  });
  it("返事（REPLY）は返事をした人と返事", () => {
    const r = parseInvite(ics("REPLY", ["UID:u1", "DTSTART:20270105T010000Z", "ATTENDEE;PARTSTAT=TENTATIVE;CN=相手:mailto:guest@example.com", "ORGANIZER:mailto:user@example.com"]))!;
    expect(r.invite.reply).toEqual({ name: "相手", email: "guest@example.com", status: "tentative" });
    expect(r.invite.answerable).toBe(false);
  });
  it("終日（DTEND なしは1日）と UTC", () => {
    const allDay = parseInvite(ics("REQUEST", ["UID:d1", "DTSTART;VALUE=DATE:20270105", "ORGANIZER:mailto:o@example.com"]))!;
    expect(allDay.invite.start).toEqual({ kind: "date", date: "2027-01-05" });
    expect(allDay.invite.end).toEqual({ kind: "date", date: "2027-01-06" });
    expect(allDay.importEvent).toMatchObject({ start: { date: "2027-01-05" }, end: { date: "2027-01-06" } });
    const utc = parseInvite(ics("REQUEST", ["UID:z1", "DTSTART:20270105T010000Z", "DURATION:PT45M", "ORGANIZER:mailto:o@example.com"]))!;
    expect(utc.invite.end).toEqual({ kind: "utc", ms: Date.UTC(2027, 0, 5, 1, 45), tz: "UTC" });
  });
  it("壊れた日時・UID なし・大きすぎる・予定が多すぎるものは読まない", () => {
    expect(parseInvite(ics("REQUEST", ["UID:x", "DTSTART:20271345T000000Z"]))).toBeNull();
    expect(parseInvite(ics("REQUEST", ["DTSTART:20270105T010000Z"]))).toBeNull();
    expect(parseInvite("x".repeat(ICS_LIMITS.chars + 1))).toBeNull();
    const many = ["BEGIN:VCALENDAR", "METHOD:REQUEST", ...Array.from({ length: ICS_LIMITS.events + 1 }, () => "BEGIN:VEVENT\r\nUID:a\r\nDTSTART:20270105T010000Z\r\nEND:VEVENT"), "END:VCALENDAR"].join("\r\n");
    expect(parseInvite(many)).toBeNull();
    expect(parseInvite("not ics")).toBeNull();
  });
  it("時刻帯の無い時刻（floating）は書かれたまま出し、予定は作らない（回答はできる）", () => {
    const r = parseInvite(ics("REQUEST", ["UID:f1", "DTSTART:20270105T100000", "DTEND:20270105T110000", "ORGANIZER:mailto:o@example.com"]))!;
    expect(r.invite.start).toEqual({ kind: "floating", local: "2027-01-05T10:00:00" });
    expect(r.invite).toMatchObject({ answerable: true, importable: false });
    expect(r.importEvent).toBeNull();
  });
});

describe("時刻帯", () => {
  it("IANA・Windows の名前・前置き付きを IANA にする。分からなければ null", () => {
    expect(resolveIanaZone("Asia/Tokyo")).toBe("Asia/Tokyo");
    expect(resolveIanaZone("Tokyo Standard Time")).toBe("Asia/Tokyo");
    expect(resolveIanaZone("/mozilla.org/20050126_1/America/New_York")).toBe("America/New_York");
    expect(resolveIanaZone("Customized Time Zone")).toBeNull();
    expect(resolveIanaZone("")).toBeNull();
  });
  it("夏時間の切り替えの前後", () => {
    expect(localToUtc({ y: 2027, m: 7, d: 1, hh: 9, mm: 0, ss: 0 }, "America/New_York")).toBe(Date.UTC(2027, 6, 1, 13));
    expect(localToUtc({ y: 2027, m: 1, d: 1, hh: 9, mm: 0, ss: 0 }, "America/New_York")).toBe(Date.UTC(2027, 0, 1, 14));
  });
  const vtz = (tzid: string) => [
    "BEGIN:VTIMEZONE", `TZID:${tzid}`,
    "BEGIN:STANDARD", "DTSTART:16010101T020000", "TZOFFSETFROM:-0400", "TZOFFSETTO:-0500", "RRULE:FREQ=YEARLY;BYDAY=1SU;BYMONTH=11", "END:STANDARD",
    "BEGIN:DAYLIGHT", "DTSTART:16010101T020000", "TZOFFSETFROM:-0500", "TZOFFSETTO:-0400", "RRULE:FREQ=YEARLY;BYDAY=2SU;BYMONTH=3", "END:DAYLIGHT",
    "END:VTIMEZONE",
  ];
  it("名前で分からない TZID は VTIMEZONE の規則で読む（予定は1回だけなら作れる）", () => {
    const ev = ["UID:o1", "DTSTART;TZID=Customized Time Zone:20270701T090000", "DTEND;TZID=Customized Time Zone:20270701T100000", "ORGANIZER:mailto:o@example.com"];
    const r = parseInvite(ics("REQUEST", ev, vtz("Customized Time Zone")))!;
    expect(r.invite.start).toEqual({ kind: "utc", ms: Date.UTC(2027, 6, 1, 13) });
    expect(r.invite.importable).toBe(true);
    const winter = parseInvite(ics("REQUEST", ["UID:o2", "DTSTART;TZID=Customized Time Zone:20270115T090000", "ORGANIZER:mailto:o@example.com"], vtz("Customized Time Zone")))!;
    expect(winter.invite.start).toEqual({ kind: "utc", ms: Date.UTC(2027, 0, 15, 14) });
    // 繰り返しは Google に時刻帯の名前を渡す必要があるので作らない
    const rec = parseInvite(ics("REQUEST", [...ev, "RRULE:FREQ=WEEKLY;BYDAY=TH"], vtz("Customized Time Zone")))!;
    expect(rec.invite).toMatchObject({ answerable: true, importable: false, repeat: "毎週 木曜日" });
  });
  it("VTIMEZONE も読めない TZID は書かれたまま", () => {
    const r = parseInvite(ics("REQUEST", ["UID:o3", "DTSTART;TZID=Nowhere:20270115T090000", "ORGANIZER:mailto:o@example.com"]))!;
    expect(r.invite.start).toEqual({ kind: "floating", local: "2027-01-15T09:00:00" });
  });
});

describe("繰り返し・更新", () => {
  it("繰り返しは RRULE・EXDATE をそのまま渡す", () => {
    const r = parseInvite(ics("REQUEST", [...base, "RRULE:FREQ=WEEKLY;BYDAY=TU", "EXDATE;TZID=Asia/Tokyo:20270112T100000", "SEQUENCE:3"].filter((l, i, a) => !(l === "SEQUENCE:0" && a.includes("SEQUENCE:3")))))!;
    expect(r.invite.repeat).toBe("毎週 火曜日");
    expect(r.invite.sequence).toBe(3);
    expect(r.importEvent!.recurrence).toEqual(["RRULE:FREQ=WEEKLY;BYDAY=TU", "EXDATE;TZID=Asia/Tokyo:20270112T100000"]);
  });
  it("繰り返しの1回だけの招待は、その回を探して回答する（予定は作らない）", () => {
    const r = parseInvite(ics("REQUEST", [...base, "RECURRENCE-ID;TZID=Asia/Tokyo:20270112T100000"]))!;
    expect(r.invite.recurrenceId).toEqual({ kind: "utc", ms: Date.UTC(2027, 0, 12, 1), tz: "Asia/Tokyo" });
    expect(r.invite).toMatchObject({ answerable: true, importable: false });
    expect(originalStartOf(r.invite.recurrenceId)).toBe("2027-01-12T01:00:00Z");
    expect(sameInstance({ dateTime: "2027-01-12T10:00:00+09:00" }, r.invite.recurrenceId!)).toBe(true);
    expect(sameInstance({ dateTime: "2027-01-19T10:00:00+09:00" }, r.invite.recurrenceId!)).toBe(false);
    expect(sameInstance({ date: "2027-01-12" }, { kind: "date", date: "2027-01-12" })).toBe(true);
    // 時刻の分からない回は探せないので回答しない
    expect(parseInvite(ics("REQUEST", [...base, "RECURRENCE-ID:20270112T100000"]))!.invite.answerable).toBe(false);
  });
  it("例外の回を含む招待は元の予定に回答できるが、予定は作らない。別の UID が混ざれば回答しない", () => {
    const two = (uid2: string) => ["BEGIN:VCALENDAR", "METHOD:REQUEST", "BEGIN:VEVENT", ...base, "RRULE:FREQ=DAILY", "END:VEVENT",
      "BEGIN:VEVENT", `UID:${uid2}`, "RECURRENCE-ID;TZID=Asia/Tokyo:20270106T100000", "DTSTART;TZID=Asia/Tokyo:20270106T120000", "END:VEVENT", "END:VCALENDAR"].join("\r\n");
    expect(parseInvite(two("abc123@google.com"))!.invite).toMatchObject({ answerable: true, importable: false, repeat: "毎日" });
    expect(parseInvite(two("other"))!.invite.answerable).toBe(false);
  });
  it("繰り返しの文", () => {
    expect(repeatLabel("FREQ=WEEKLY;BYDAY=MO,TU,WE,TH,FR")).toBe("毎週平日");
    expect(repeatLabel("FREQ=WEEKLY;INTERVAL=2;BYDAY=MO")).toBe("2週間ごと 月曜日");
    expect(repeatLabel("FREQ=MONTHLY;BYMONTHDAY=5")).toBe("毎月");
    expect(repeatLabel("FREQ=MONTHLY;BYDAY=2TU")).toBe("繰り返し");
    expect(repeatLabel("FREQ=YEARLY")).toBe("毎年");
    expect(repeatLabel("FREQ=HOURLY")).toBe("繰り返し");
  });
});

describe("日時の文", () => {
  it("時刻は指定の時刻帯で、同じ日なら終わりの時刻だけ", () => {
    const r = parseInvite(ics("REQUEST", base))!.invite;
    expect(inviteWhenText(r.start, r.end, "Asia/Tokyo")).toBe("2027年1月5日(火) 10:00～11:00");
    expect(inviteWhenText(r.start, r.end, "UTC")).toBe("2027年1月5日(火) 01:00～02:00");
  });
  it("終日は終わりを1日戻す", () => {
    expect(inviteWhenText({ kind: "date", date: "2027-01-05" }, { kind: "date", date: "2027-01-06" })).toBe("2027年1月5日(火)");
    expect(inviteWhenText({ kind: "date", date: "2027-01-05" }, { kind: "date", date: "2027-01-08" })).toBe("2027年1月5日(火)～1月7日(木)");
    expect(inviteWhenText({ kind: "date", date: "2026-12-31" }, { kind: "date", date: "2027-01-02" })).toBe("2026年12月31日(木)～2027年1月1日(金)");
  });
  it("日をまたぐ時刻・時刻帯の分からない時刻", () => {
    expect(inviteWhenText({ kind: "utc", ms: Date.UTC(2027, 0, 5, 14) }, { kind: "utc", ms: Date.UTC(2027, 0, 5, 16) }, "Asia/Tokyo")).toBe("2027年1月5日(火) 23:00～1月6日(水) 01:00");
    expect(inviteWhenText({ kind: "floating", local: "2027-01-05T10:00:00" }, { kind: "floating", local: "2027-01-05T10:00:00" })).toBe("2027年1月5日(火) 10:00");
  });
});

describe("重なる予定の時刻", () => {
  it("同じ日なら時刻だけ、ほかは日付から", () => {
    const u = (d: number, h: number) => ({ kind: "utc" as const, ms: Date.UTC(2027, 0, d, h) });
    expect(timeRangeText(u(5, 1), u(5, 2), u(5, 0), "Asia/Tokyo")).toBe("10:00～11:00");
    expect(timeRangeText(u(5, 14), u(5, 16), u(5, 0), "Asia/Tokyo")).toBe("2027年1月5日(火) 23:00～1月6日(水) 01:00");
    expect(timeRangeText(u(4, 1), u(4, 2), u(5, 0), "Asia/Tokyo")).toBe("2027年1月4日(月) 10:00～11:00");
  });
});

describe("端末のキャッシュから読み戻す", () => {
  it("形の合うものだけ戻す", () => {
    const inv = parseInvite(ics("REQUEST", [...base, "RRULE:FREQ=DAILY"]))!.invite;
    expect(readInvite(JSON.parse(JSON.stringify(inv)))).toEqual(inv);
    expect(readInvite({ ...inv, method: "ADD" })).toBeNull();
    expect(inv.guests?.length).toBe(2);
    expect(readInvite({ ...inv, guests: [{ email: "" }, { email: "x@example.com", status: "bogus", organizer: "yes" }], guestTotal: -1 })).toMatchObject({ guests: [{ name: "", email: "x@example.com", status: "needsAction" }], guestTotal: 1 });
    expect(readInvite({ ...inv, guests: "x" })!.guests).toBeUndefined();
    const c = parseInvite(ics("COUNTER", ["UID:u", "DTSTART:20270106T010000Z", "COMMENT:メモ", "ATTENDEE:mailto:a@example.com"]))!.invite;
    expect(readInvite(JSON.parse(JSON.stringify(c)))).toEqual(c);
    expect(readInvite({ ...inv, start: { kind: "utc", ms: "x" } })).toBeNull();
    expect(readInvite(null)).toBeNull();
  });
});

describe("いくつもの予定をまとめた .ics", () => {
  const multi = (method: string, uids: string[]) => ["BEGIN:VCALENDAR", "VERSION:2.0", `METHOD:${method}`,
    ...uids.flatMap((u, i) => ["BEGIN:VEVENT", `UID:${u}`, `DTSTART:202701${String(i + 1).padStart(2, "0")}T010000Z`, `DTEND:202701${String(i + 1).padStart(2, "0")}T020000Z`, `SUMMARY:予定${i + 1}`, "END:VEVENT"]), "END:VCALENDAR"].join("\r\n");
  it("ただの予定は UID ごとの予定（items）にし、それぞれ追加できる形。上の項目は最初の予定", () => {
    const r = parseInvite(multi("PUBLISH", ["a", "b", "c"]))!;
    expect(r.invite.uid).toBe("a");
    expect(r.invite.items!.map(i => [i.uid, i.summary, i.importable])).toEqual([["a", "予定1", true], ["b", "予定2", true], ["c", "予定3", true]]);
    expect(r.items!.map(i => i.importEvent!.iCalUID)).toEqual(["a", "b", "c"]);
    expect(readInvite(JSON.parse(JSON.stringify(r.invite)))!.items!.map(i => i.uid)).toEqual(["a", "b", "c"]);
  });
  it("予定の数の上限・読めない予定は飛ばす・1つしか読めなければふつうの予定。招待（REQUEST）はまとめず回答しない", () => {
    expect(parseInvite(multi("PUBLISH", Array.from({ length: ICS_LIMITS.items + 3 }, (_, i) => `u${i}`)))!.invite.items).toHaveLength(ICS_LIMITS.items);
    const one = parseInvite(multi("PUBLISH", ["a", ""]))!;
    expect(one.invite.items).toBeUndefined();
    expect(one.invite.uid).toBe("a");
    const req = parseInvite(multi("REQUEST", ["a", "b"]))!;
    expect(req.invite.items).toBeUndefined();
    expect(req.invite.answerable).toBe(false);
  });
});
