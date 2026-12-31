import { describe, it, expect } from "vitest";
import { buildCounterIcs, buildCounterMime, buildDeclineCounterIcs, counterSubject, declineCounterSubject, counterText, escapeIcsText, foldIcsLine, replyReferences, type CounterInput } from "./calendarCounter";
import { ICS_LIMITS, parseInvite } from "./calendarInvite";

const u = (h: number) => ({ kind: "utc" as const, ms: Date.UTC(2027, 0, 6, h) });
const input: CounterInput = {
  uid: "abc123@google.com", sequence: 2, summary: "定例, 第1回", organizer: { name: "主催 太郎", email: "organizer@example.com" },
  self: { name: "自分", email: "user@example.com" }, status: "tentative", start: u(1), end: u(2), comment: "この日なら;\n行けます", now: Date.UTC(2027, 0, 1),
};

describe("別日時の提案（COUNTER）", () => {
  it("提案の招待を組み、こちらの読み方で読み戻せる", () => {
    const ics = buildCounterIcs(input)!;
    expect(ics).toContain("METHOD:COUNTER");
    expect(ics).toContain("DTSTART:20270106T010000Z");
    expect(ics).toContain("SEQUENCE:2");
    const back = parseInvite(ics)!.invite;
    expect(back).toMatchObject({ method: "COUNTER", uid: "abc123@google.com", sequence: 2, summary: "定例, 第1回", start: u(1), end: u(2) });
    expect(back.organizer).toEqual({ name: "主催 太郎", email: "organizer@example.com" });
    expect(back.reply).toEqual({ name: "自分", email: "user@example.com", status: "tentative" });
    // 送る側はメモを入れる（読む側はカードに出さない）
    expect(ics).toContain("COMMENT:");
  });
  it("1回への提案は RECURRENCE-ID、終日は VALUE=DATE。時刻帯の分からない時刻・アドレスの無いものは作らない", () => {
    expect(buildCounterIcs({ ...input, recurrenceId: u(0) })).toContain("RECURRENCE-ID:20270106T000000Z");
    expect(buildCounterIcs({ ...input, start: { kind: "date", date: "2027-01-06" }, end: { kind: "date", date: "2027-01-07" } })).toContain("DTSTART;VALUE=DATE:20270106");
    expect(buildCounterIcs({ ...input, start: { kind: "floating", local: "2027-01-06T10:00:00" } })).toBeNull();
    expect(buildCounterIcs({ ...input, recurrenceId: { kind: "floating", local: "2027-01-06T10:00:00" } })).toBeNull();
    expect(buildCounterIcs({ ...input, organizer: { name: "", email: "" } })).toBeNull();
  });
  it("メモは上限で切り、改行・区切りはエスケープ。名前の引用符・改行は除く", () => {
    const ics = buildCounterIcs({ ...input, comment: "x".repeat(ICS_LIMITS.comment + 50), self: { name: 'a"b\r\nc', email: "user@example.com" } })!;
    expect(ics.replace(/\r\n /g, "").match(/COMMENT:(x+)/)![1].length).toBe(ICS_LIMITS.comment);
    expect(ics.replace(/\r\n /g, "")).toContain('CN="ab c"');
    expect(escapeIcsText("a\\b;c,d\ne")).toBe("a\\\\b\\;c\\,d\\ne");
  });
  it("75オクテットで折り返し、文字の途中で切らない", () => {
    const folded = foldIcsLine(`SUMMARY:${"あ".repeat(60)}`);
    for (const l of folded.split("\r\n")) expect(new TextEncoder().encode(l).length).toBeLessThanOrEqual(75);
    expect(folded.split("\r\n").map((l, i) => (i ? l.slice(1) : l)).join("")).toBe(`SUMMARY:${"あ".repeat(60)}`);
    expect(foldIcsLine("short")).toBe("short");
  });
  it("件名・本文・MIME（返信のヘッダー・method=COUNTER・7bit）", () => {
    expect(counterSubject("定例", u(1), u(2), "Asia/Tokyo")).toBe("新しい時間の提案: 定例 @ 2027年1月6日(水) 10:00～11:00");
    expect(counterText(input.summary, input.start, input.end, input.comment, "Asia/Tokyo")).toBe("定例, 第1回\r\n2027年1月6日(水) 10:00～11:00\r\n\r\nこの日なら;\n行けます\r\n");
    const mime = buildCounterMime({ to: '"主催 太郎" <organizer@example.com>', subject: "新しい時間の提案: 定例", inReplyTo: "<a@example.com>", references: "<r@example.com> <a@example.com>", messageId: "<m@mail.gmail.com>", ics: buildCounterIcs(input)!, text: "x" });
    expect(mime).toContain("References: <r@example.com> <a@example.com>\r\nIn-Reply-To: <a@example.com>\r\n");
    expect(mime).toContain("Message-ID: <m@mail.gmail.com>");
    expect(mime).toContain("To: =?UTF-8?B?");
    expect(mime).toContain('Content-Type: text/calendar; charset="UTF-8"; method=COUNTER');
    expect(/^[\x00-\x7F]*$/.test(mime)).toBe(true);
    expect(mime.split("\r\n").every(l => l.length <= 998)).toBe(true);
    const noReply = buildCounterMime({ to: "organizer@example.com", subject: "s", messageId: "<m@mail.gmail.com>", ics: "x", text: "y" });
    expect(noReply).not.toContain("In-Reply-To");
  });
  it("返信の References：元の References のあとに元の Message-ID、重ならず20件まで", () => {
    expect(replyReferences("<a@x> <b@x>", "<c@x>")).toBe("<a@x> <b@x> <c@x>");
    expect(replyReferences("", "<c@x>")).toBe("<c@x>");
    expect(replyReferences("<c@x> <a@x>", "<c@x>")).toBe("<a@x> <c@x>");
    const many = Array.from({ length: 30 }, (_, i) => `<r${i}@x>`).join(" ");
    const r = replyReferences(many, "<last@x>").split(" ");
    expect(r).toHaveLength(20);
    expect(r[19]).toBe("<last@x>");
  });
});

describe("提案の拒否（DECLINECOUNTER）", () => {
  const decline = { uid: "abc123@google.com", sequence: 3, summary: "定例", organizer: { name: "自分", email: "user@example.com" }, attendee: { name: "提案 花子", email: "a@example.com" }, start: u(0), end: u(1), now: Date.UTC(2027, 0, 1) };
  it("主催者・提案した人・今の日時・版を書く。1回への提案は RECURRENCE-ID", () => {
    const ics = buildDeclineCounterIcs(decline)!.replace(/\r\n /g, "");
    expect(ics).toContain("METHOD:DECLINECOUNTER");
    expect(ics).toContain("ORGANIZER;CN=\"自分\":mailto:user@example.com");
    expect(ics).toContain("ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;CN=\"提案 花子\":mailto:a@example.com");
    expect(ics).toContain("DTSTART:20270106T000000Z");
    expect(ics).toContain("SEQUENCE:3");
    expect(buildDeclineCounterIcs({ ...decline, recurrenceId: u(0) })).toContain("RECURRENCE-ID:20270106T000000Z");
  });
  it("日時の分からない予定は日時を付けず、アドレスの無いもの・時刻の分からない回は作らない", () => {
    expect(buildDeclineCounterIcs({ ...decline, start: undefined, end: undefined })).not.toContain("DTSTART");
    expect(buildDeclineCounterIcs({ ...decline, attendee: { name: "", email: "" } })).toBeNull();
    expect(buildDeclineCounterIcs({ ...decline, recurrenceId: { kind: "floating", local: "2027-01-06T10:00:00" } })).toBeNull();
  });
  it("件名と MIME の method", () => {
    expect(declineCounterSubject("定例", u(1), u(2), "Asia/Tokyo")).toBe("新しい時間の提案の拒否: 定例 @ 2027年1月6日(水) 10:00～11:00");
    const raw = buildCounterMime({ to: "a@example.com", subject: "s", messageId: "<x@example.com>", ics: "BEGIN:VCALENDAR\r\n", text: "t", method: "DECLINECOUNTER" });
    expect(raw).toContain('Content-Type: text/calendar; charset="UTF-8"; method=DECLINECOUNTER');
    expect(buildCounterMime({ to: "a@example.com", subject: "s", messageId: "<x@example.com>", ics: "x", text: "t" })).toContain("method=COUNTER");
  });
});
