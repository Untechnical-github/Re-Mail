// 別日時の提案のメール（iTIP の COUNTER。RFC 5546 §3.2.7）を組み立てる純粋関数（README §9.12・§13.20。2026-12-31）。
// Google Calendar API に「提案」の仕組みが無いので、Outlook などと同じく主催者へ COUNTER の招待を付けたメールを送る。
// 本文はテキストと text/calendar（method=COUNTER）の multipart/alternative。全体を 7bit の ASCII にする（mime.ts と同じ）。
// 返信として送る（In-Reply-To・References・threadId）。送信は送り直さない（/api/calendar）。
// 主催者が提案を断るときは同じ形で DECLINECOUNTER（RFC 5546 §3.2.8）を提案した人へ送る
import { encodeHeaderText, formatAddressHeader, stripLineBreaks, utf8ToBase64 } from "./mime";
import { ICS_LIMITS, inviteWhenText, type IcsTime, type InvitePerson, type InviteStatus } from "./calendarInvite";

export type CounterInput = {
  uid: string;
  sequence: number;
  // 繰り返しの1回への提案（その回の元の始まり）
  recurrenceId?: IcsTime;
  summary: string;
  organizer: InvitePerson;
  self: InvitePerson;
  status: InviteStatus;
  start: IcsTime;
  end: IcsTime;
  comment: string;
  now: number;
};

const PARTSTAT: Record<InviteStatus, string> = { accepted: "ACCEPTED", declined: "DECLINED", tentative: "TENTATIVE", needsAction: "NEEDS-ACTION" };

// TEXT の値のエスケープ（\ ; , と改行）
export function escapeIcsText(v: string): string {
  return v.replace(/\\/g, "\\\\").replace(/;/g, "\\;").replace(/,/g, "\\,").replace(/\r\n|\r|\n/g, "\\n");
}
// パラメータの値（CN）。引用符と改行は入れられないので除き、引用符で囲む
const paramText = (v: string) => `"${stripLineBreaks(v).replace(/"/g, "")}"`;

const pad = (n: number) => String(n).padStart(2, "0");
function utcStamp(ms: number): string {
  const d = new Date(ms);
  return `${d.getUTCFullYear()}${pad(d.getUTCMonth() + 1)}${pad(d.getUTCDate())}T${pad(d.getUTCHours())}${pad(d.getUTCMinutes())}${pad(d.getUTCSeconds())}Z`;
}
// 日時の行（終日は VALUE=DATE、時刻は UTC）。時刻帯の分からない時刻は書けない（null）
function timeLine(name: string, t: IcsTime): string | null {
  if (t.kind === "date") return `${name};VALUE=DATE:${t.date.replace(/-/g, "")}`;
  if (t.kind === "utc") return `${name}:${utcStamp(t.ms)}`;
  return null;
}

// 75 オクテットで折り返す（UTF-8 の文字の途中では切らない）
export function foldIcsLine(line: string): string {
  const enc = new TextEncoder();
  const out: string[] = [];
  let cur = "";
  let bytes = 0;
  for (const ch of Array.from(line)) {
    const n = enc.encode(ch).length;
    const limit = out.length ? 74 : 75;
    if (bytes + n > limit) { out.push(cur); cur = ""; bytes = 0; }
    cur += ch;
    bytes += n;
  }
  out.push(cur);
  return out.join("\r\n ");
}

export function buildCounterIcs(c: CounterInput): string | null {
  const start = timeLine("DTSTART", c.start), end = timeLine("DTEND", c.end);
  const rid = c.recurrenceId ? timeLine("RECURRENCE-ID", c.recurrenceId) : "";
  if (!start || !end || rid === null || !c.organizer.email || !c.self.email) return null;
  const person = (p: InvitePerson) => `${p.name ? `;CN=${paramText(p.name)}` : ""}:mailto:${stripLineBreaks(p.email)}`;
  const lines = [
    "BEGIN:VCALENDAR", "PRODID:-//Calendar//Calendar//EN", "VERSION:2.0", "CALSCALE:GREGORIAN", "METHOD:COUNTER",
    "BEGIN:VEVENT", start, end, `DTSTAMP:${utcStamp(c.now)}`,
    `ORGANIZER${person(c.organizer)}`, `UID:${stripLineBreaks(c.uid)}`,
    `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT;PARTSTAT=${PARTSTAT[c.status]}${person(c.self)}`,
    ...(rid ? [rid] : []), `SEQUENCE:${Math.max(0, Math.floor(c.sequence))}`,
    `SUMMARY:${escapeIcsText(c.summary)}`,
    ...(c.comment ? [`COMMENT:${escapeIcsText(c.comment.slice(0, ICS_LIMITS.comment))}`] : []),
    "END:VEVENT", "END:VCALENDAR",
  ];
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

export type DeclineCounterInput = {
  uid: string;
  sequence: number;
  recurrenceId?: IcsTime;
  summary: string;
  // 主催者（自分）と、提案をした人
  organizer: InvitePerson;
  attendee: InvitePerson;
  // 今の予定の日時（書けない形なら付けない）
  start?: IcsTime;
  end?: IcsTime;
  now: number;
};

export function buildDeclineCounterIcs(c: DeclineCounterInput): string | null {
  const rid = c.recurrenceId ? timeLine("RECURRENCE-ID", c.recurrenceId) : "";
  if (rid === null || !c.organizer.email || !c.attendee.email) return null;
  const start = c.start ? timeLine("DTSTART", c.start) : null, end = c.end ? timeLine("DTEND", c.end) : null;
  const person = (p: InvitePerson) => `${p.name ? `;CN=${paramText(p.name)}` : ""}:mailto:${stripLineBreaks(p.email)}`;
  const lines = [
    "BEGIN:VCALENDAR", "PRODID:-//Calendar//Calendar//EN", "VERSION:2.0", "CALSCALE:GREGORIAN", "METHOD:DECLINECOUNTER",
    "BEGIN:VEVENT", ...(start && end ? [start, end] : []), `DTSTAMP:${utcStamp(c.now)}`,
    `ORGANIZER${person(c.organizer)}`, `UID:${stripLineBreaks(c.uid)}`,
    `ATTENDEE;CUTYPE=INDIVIDUAL;ROLE=REQ-PARTICIPANT${person(c.attendee)}`,
    ...(rid ? [rid] : []), `SEQUENCE:${Math.max(0, Math.floor(c.sequence))}`,
    `SUMMARY:${escapeIcsText(c.summary)}`,
    "END:VEVENT", "END:VCALENDAR",
  ];
  return lines.map(foldIcsLine).join("\r\n") + "\r\n";
}

// 断ったときの件名（日時は提案の日時）
export function declineCounterSubject(summary: string, start: IcsTime, end: IcsTime, timeZone?: string): string {
  return `新しい時間の提案の拒否: ${summary || "(タイトルなし)"} @ ${inviteWhenText(start, end, timeZone)}`;
}

// 件名（Gmail・Google カレンダーの提案のメールと同じ形）
export function counterSubject(summary: string, start: IcsTime, end: IcsTime, timeZone?: string): string {
  return `新しい時間の提案: ${summary || "(タイトルなし)"} @ ${inviteWhenText(start, end, timeZone)}`;
}

// 本文のテキスト（提案の日時とメモ）
export function counterText(summary: string, start: IcsTime, end: IcsTime, comment: string, timeZone?: string): string {
  return [summary || "(タイトルなし)", inviteWhenText(start, end, timeZone), ...(comment ? ["", comment] : [])].join("\r\n") + "\r\n";
}

// 返信の References（元の References のあとに元の Message-ID。長すぎる References は新しいほうの ID だけ残す）
export function replyReferences(references: string, inReplyTo: string): string {
  const ids: string[] = `${references.slice(0, 20_000)} ${inReplyTo}`.match(/<[^<>\s]{1,250}>/g) ?? [];
  const out: string[] = [];
  for (const id of ids) {
    const i = out.indexOf(id);
    if (i !== -1) out.splice(i, 1);
    out.push(id);
  }
  return out.slice(-20).join(" ");
}

export type CounterMail = { to: string; subject: string; inReplyTo?: string; references?: string; messageId: string; ics: string; text: string; method?: "COUNTER" | "DECLINECOUNTER" };

// メール全体（MIME）。From は付けない（Gmail がアカウントの既定の差出人を入れる。純正と同じ）
export function buildCounterMime(m: CounterMail): string {
  const b = `remail_${crypto.randomUUID().replace(/-/g, "")}`;
  const h: string[] = ["MIME-Version: 1.0"];
  const inReplyTo = m.inReplyTo ? stripLineBreaks(m.inReplyTo).trim() : "";
  const references = m.references ? stripLineBreaks(m.references).trim() : inReplyTo;
  if (references) h.push(`References: ${references}`);
  if (inReplyTo) h.push(`In-Reply-To: ${inReplyTo}`);
  h.push(`Message-ID: ${stripLineBreaks(m.messageId).trim()}`);
  h.push(`Subject: ${encodeHeaderText(m.subject)}`);
  h.push(`To: ${formatAddressHeader(m.to)}`);
  h.push(`Content-Type: multipart/alternative; boundary="${b}"`);
  const wrap = (s: string) => (s.match(/.{1,76}/g) || []).join("\r\n");
  return [
    h.join("\r\n"), "",
    `--${b}`, 'Content-Type: text/plain; charset="UTF-8"', "Content-Transfer-Encoding: base64", "", wrap(utf8ToBase64(m.text)),
    `--${b}`, `Content-Type: text/calendar; charset="UTF-8"; method=${m.method || "COUNTER"}`, "Content-Transfer-Encoding: base64", "", wrap(utf8ToBase64(m.ics)),
    `--${b}--`, "",
  ].join("\r\n");
}
