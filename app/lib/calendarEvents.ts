// 予定のカードの回答（Google Calendar API の予定）の純粋な判定。/api/calendar が使う（README §9.12・§13.20。2026-12-31）。
// 予定は iCalUID で探す（Gmail・Google カレンダーが自動で入れた予定もこれで見つかるので、二重に作らない）。
// 繰り返しの1回だけの招待は、その回（originalStartTime が RECURRENCE-ID と同じもの）を探す
import { ICS_LIMITS, readGuests, readIcsTime, sameInstance, wallClockMs, type IcsTime, type InviteGuest, type InviteResponse, type InviteStatus } from "./calendarInvite";

export type CalendarAttendee = {
  email?: string; displayName?: string; self?: boolean; responseStatus?: string; organizer?: boolean; optional?: boolean; resource?: boolean; comment?: string;
  [key: string]: unknown;
};
export type CalendarTime = { date?: string; dateTime?: string; timeZone?: string };
export type CalendarEvent = {
  id: string;
  iCalUID?: string;
  status?: string;
  summary?: string;
  start?: CalendarTime;
  end?: CalendarTime;
  recurrence?: string[];
  transparency?: string;
  eventType?: string;
  sequence?: number;
  recurringEventId?: string;
  originalStartTime?: { date?: string; dateTime?: string };
  attendees?: CalendarAttendee[];
  organizer?: { email?: string; displayName?: string; self?: boolean };
};
// 予定の重なり（その時間帯のほかの予定。カードに出す）
export type InviteConflict = { summary: string; start: IcsTime; end: IcsTime };
// カードに返す回答の状態。found：カレンダーに予定がある、invited：自分が出席者にいる（主催者が自分なら false）、organizer：自分が主催者、
// sequence：カレンダーの予定の版（招待より新しければ、このメールの内容は古い）、comment：自分の回答のメモ、
// guests：カレンダーのゲストとその回答（招待のメールより新しい）、start・end：カレンダーの予定の日時、recurring：繰り返しの予定、
// conflicts：その時間帯のほかの予定（調べたときだけ）、applied：提案をこの予定のみに承諾した（承諾の応答だけ）
export type InviteState = {
  found: boolean; invited: boolean; organizer?: boolean; response?: InviteStatus; comment?: string; sequence?: number;
  guests?: InviteGuest[]; guestTotal?: number; start?: IcsTime; end?: IcsTime; recurring?: boolean; conflicts?: InviteConflict[]; applied?: boolean;
};

const EVENT_FIELDS = "id,iCalUID,status,summary,start,end,recurrence,sequence,recurringEventId,originalStartTime,attendees(email,displayName,self,responseStatus,organizer,optional,resource,comment),organizer(email,displayName,self)";
export const CALENDAR_LIST_FIELDS = `items(${EVENT_FIELDS})`;
export const CALENDAR_EVENT_FIELDS = EVENT_FIELDS;
// 重なりを調べるときの一覧（その時間帯の予定。1回ずつに分けたもの）
export const CONFLICT_LIST_FIELDS = "items(id,iCalUID,status,summary,start,end,transparency,eventType,attendees(self,responseStatus))";
export const CONFLICT_MAX = 10;

const RESPONSES: readonly string[] = ["accepted", "declined", "tentative"];
export const isInviteResponse = (v: unknown): v is InviteResponse => typeof v === "string" && RESPONSES.includes(v);
const isStatus = (v: unknown): v is InviteStatus => v === "needsAction" || isInviteResponse(v);

export function parseCalendarEvent(v: unknown): CalendarEvent | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (typeof o.id !== "string" || !o.id) return null;
  return o as unknown as CalendarEvent;
}
export function parseCalendarEvents(v: unknown): CalendarEvent[] {
  const items = (v as { items?: unknown } | null)?.items;
  return Array.isArray(items) ? items.slice(0, 100).flatMap(i => { const e = parseCalendarEvent(i); return e ? [e] : []; }) : [];
}

// 一覧（iCalUID で探したもの）から、招待の予定を選ぶ。1回だけの招待はその回、無ければ元の予定（instances で探す）。
// 消された予定（status: cancelled）は無いものとする
export function pickEvent(items: CalendarEvent[], rid?: IcsTime): { event?: CalendarEvent; master?: CalendarEvent } {
  const live = items.filter(e => e.status !== "cancelled");
  const master = live.find(e => !e.recurringEventId);
  if (!rid) return { event: master };
  return { event: live.find(e => sameInstance(e.originalStartTime, rid)), master };
}

// 自分の出席者（self、無ければアカウントのアドレス）
export function selfAttendee(ev: CalendarEvent, account: string): CalendarAttendee | undefined {
  const a = (account || "").trim().toLowerCase();
  const list = ev.attendees || [];
  return list.find(x => x.self === true) || (a ? list.find(x => (x.email || "").trim().toLowerCase() === a) : undefined);
}

// Calendar API の日時（{ date } か { dateTime }）
export function icsTimeOf(t: CalendarTime | undefined): IcsTime | null {
  if (!t) return null;
  if (typeof t.date === "string" && /^\d{4}-\d{2}-\d{2}$/.test(t.date)) return { kind: "date", date: t.date };
  if (typeof t.dateTime === "string") {
    const ms = Date.parse(t.dateTime);
    if (Number.isFinite(ms)) return typeof t.timeZone === "string" && t.timeZone.length <= 64 ? { kind: "utc", ms, tz: t.timeZone } : { kind: "utc", ms };
  }
  return null;
}

const text = (v: unknown, max: number = ICS_LIMITS.text): string => (typeof v === "string" ? v.slice(0, max) : "");

// カレンダーのゲスト（Gmail のカードと同じく主催者を先に。設備は除く）と各自の回答のメモ。上限を超えた分は数だけ
export function guestsOfEvent(ev: CalendarEvent): { guests: InviteGuest[]; total: number } {
  const list = (ev.attendees || []).filter(a => !a.resource && text(a.email, 320).includes("@"));
  const orgEmail = text(ev.organizer?.email, 320).toLowerCase();
  const isOrg = (a: CalendarAttendee) => a.organizer === true || (!!orgEmail && text(a.email, 320).toLowerCase() === orgEmail);
  const sorted = [...list.filter(isOrg), ...list.filter(a => !isOrg(a))];
  const guests = sorted.slice(0, ICS_LIMITS.guests).map((a): InviteGuest => ({
    name: text(a.displayName).trim(), email: text(a.email, 320), status: isStatus(a.responseStatus) ? a.responseStatus : "needsAction",
    ...(isOrg(a) ? { organizer: true as const } : {}), ...(a.optional ? { optional: true as const } : {}),
    ...(text(a.comment, ICS_LIMITS.comment).trim() ? { comment: text(a.comment, ICS_LIMITS.comment).trim() } : {}),
  }));
  // 主催者が出席者にいない予定（Google で作った予定はふつう主催者も出席者に入る）は、主催者を先に足す
  if (orgEmail && !guests.some(g => g.organizer) && ev.organizer?.email) {
    guests.unshift({ name: text(ev.organizer.displayName).trim(), email: text(ev.organizer.email, 320), status: "accepted", organizer: true });
    return { guests: guests.slice(0, ICS_LIMITS.guests), total: sorted.length + 1 };
  }
  return { guests, total: sorted.length };
}

export function eventState(ev: CalendarEvent | undefined, account: string): InviteState {
  if (!ev) return { found: false, invited: false };
  const me = ev.organizer?.self ? undefined : selfAttendee(ev, account);
  const state: InviteState = { found: true, invited: !!me };
  if (ev.organizer?.self) state.organizer = true;
  if (me) state.response = isStatus(me.responseStatus) ? me.responseStatus : "needsAction";
  const comment = me ? text(me.comment, ICS_LIMITS.comment) : "";
  if (comment) state.comment = comment;
  if (typeof ev.sequence === "number") state.sequence = ev.sequence;
  const { guests, total } = guestsOfEvent(ev);
  if (guests.length) { state.guests = guests; state.guestTotal = total; }
  const start = icsTimeOf(ev.start), end = icsTimeOf(ev.end);
  if (start && end) { state.start = start; state.end = end; }
  if ((ev.recurrence && ev.recurrence.length) || ev.recurringEventId) state.recurring = true;
  return state;
}

// その時間帯のほかの予定（重なり）。この招待の予定（同じ iCalUID）・予定なし（transparent）・消された予定・
// 自分が「いいえ」と答えた予定・終日の予定・勤務場所は重なりに数えない（Google カレンダーの「予定あり」と同じ）
export function conflictsOf(items: CalendarEvent[], uid: string): InviteConflict[] {
  const out: InviteConflict[] = [];
  for (const e of items) {
    if (e.status === "cancelled" || e.transparency === "transparent" || e.eventType === "workingLocation") continue;
    if (uid && e.iCalUID === uid) continue;
    if ((e.attendees || []).some(a => a.self && a.responseStatus === "declined")) continue;
    const start = icsTimeOf(e.start), end = icsTimeOf(e.end);
    if (!start || !end || start.kind !== "utc" || end.kind !== "utc") continue;
    out.push({ summary: text(e.summary).trim(), start, end });
    if (out.length >= CONFLICT_MAX) break;
  }
  return out;
}

// 重なりを調べる時間帯（UTC の ISO）。時刻の決まった、終わっていない予定だけ（終日・過ぎた予定は調べない）。調べないなら null
export function conflictWindow(start: IcsTime | undefined, end: IcsTime | undefined, now: number): { timeMin: string; timeMax: string } | null {
  if (!start || !end || start.kind !== "utc" || end.kind !== "utc" || end.ms <= start.ms || end.ms <= now) return null;
  if (end.ms - start.ms > 7 * 86_400_000) return null;
  return { timeMin: new Date(start.ms).toISOString(), timeMax: new Date(end.ms).toISOString() };
}

// 自分の回答だけを変えた出席者の一覧（ほかの出席者・項目はそのまま。patch は配列を丸ごと置き換えるため全員を渡す）。自分がいなければ null。
// comment を渡したときは自分の回答のメモも書く（空ならメモを消す。Gmail の「メモを追加して返信」と同じく主催者へ届く）
export function attendeesWithResponse(ev: CalendarEvent, account: string, response: InviteResponse, comment?: string): CalendarAttendee[] | null {
  const me = ev.organizer?.self ? undefined : selfAttendee(ev, account);
  if (!me) return null;
  return (ev.attendees || []).map(a => {
    if (a !== me) return a;
    const next: CalendarAttendee = { ...a, responseStatus: response };
    if (comment !== undefined) {
      if (comment) next.comment = comment;
      else delete next.comment;
    }
    return next;
  });
}

// 招待から作る予定の出席者に自分がいるか（いなければ作らない。作っても回答できないため）
export function importIncludesSelf(attendees: readonly { email: string }[] | undefined, account: string): boolean {
  const a = (account || "").trim().toLowerCase();
  return !!a && !!attendees && attendees.some(x => x.email.trim().toLowerCase() === a);
}

// 1回だけの招待の RECURRENCE-ID を、画面とサーバーの間で渡す文字（"YYYY-MM-DD" か ISO の UTC）から戻す
export function parseRecurrenceParam(v: string | null): IcsTime | undefined | null {
  if (!v) return undefined;
  if (/^\d{4}-\d{2}-\d{2}$/.test(v)) return { kind: "date", date: v };
  if (v.length <= 30 && /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d{3})?Z$/.test(v)) {
    const ms = Date.parse(v);
    return Number.isFinite(ms) ? { kind: "utc", ms } : null;
  }
  return null;
}

// Gmail のメッセージ ID（URL のパスに入るので形を確かめる）
export const isGmailMessageId = (v: unknown): v is string => typeof v === "string" && /^[0-9a-fA-F]{1,32}$/.test(v);

// サーバーから届いた状態を確かめる（形の違うものは捨てる）。useCalendarInvites.ts が使う
export function readInviteState(v: unknown): InviteState | undefined {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || typeof o.found !== "boolean") return undefined;
  const st: InviteState = { found: o.found, invited: o.invited === true };
  if (o.organizer === true) st.organizer = true;
  if (isStatus(o.response)) st.response = o.response;
  const comment = text(o.comment, ICS_LIMITS.comment); if (comment) st.comment = comment;
  if (typeof o.sequence === "number") st.sequence = o.sequence;
  const g = readGuests(o.guests, o.guestTotal);
  if (g) { st.guests = g.guests; st.guestTotal = g.total; }
  const start = readIcsTime(o.start), end = readIcsTime(o.end);
  if (start && end) { st.start = start; st.end = end; }
  if (o.recurring === true) st.recurring = true;
  if (o.applied === true) st.applied = true;
  if (Array.isArray(o.conflicts)) {
    st.conflicts = o.conflicts.slice(0, CONFLICT_MAX).flatMap((c): InviteConflict[] => {
      const x = c as Record<string, unknown> | null;
      const cs = x ? readIcsTime(x.start) : null, ce = x ? readIcsTime(x.end) : null;
      return x && cs && ce ? [{ summary: text(x.summary), start: cs, end: ce }] : [];
    });
  }
  return st;
}

// 別日時の提案の日時（画面から届いた { start, end }。終日は "YYYY-MM-DD"、時刻は UTC の ISO）。
// 同じ種類で、終わりが始まりより後、31日以内のものだけ。無ければ undefined、形が違えば null
export function parseProposal(v: unknown): { start: IcsTime; end: IcsTime } | null {
  const o = v as Record<string, unknown> | null;
  if (!o || typeof o !== "object" || typeof o.start !== "string" || typeof o.end !== "string") return null;
  const start = parseRecurrenceParam(o.start), end = parseRecurrenceParam(o.end);
  if (!start || !end || start.kind !== end.kind) return null;
  const ms = (t: IcsTime) => (t.kind === "utc" ? t.ms : t.kind === "date" ? Date.parse(`${t.date}T00:00:00Z`) : NaN);
  const d = ms(end) - ms(start);
  return d > 0 && d <= 31 * 86_400_000 ? { start, end } : null;
}

// 提案の日時に予定を変える patch（主催者が承諾したとき）。繰り返しの元の予定（全体を動かす）・時刻帯の分からない時刻は変えない（null）。
// 時刻はその予定の時刻帯のまま
export function proposalPatch(ev: CalendarEvent, start: IcsTime, end: IcsTime): { start: CalendarTime; end: CalendarTime } | null {
  if (ev.recurrence?.length) return null;
  if (start.kind === "date" && end.kind === "date") return { start: { date: start.date }, end: { date: end.date } };
  if (start.kind !== "utc" || end.kind !== "utc") return null;
  const tz = ev.start?.timeZone;
  const t = (ms: number): CalendarTime => ({ dateTime: new Date(ms).toISOString().replace(/\.000Z$/, "Z"), ...(tz ? { timeZone: tz } : {}) });
  return { start: t(start.ms), end: t(end.ms) };
}

// 繰り返し全体を提案の日時に動かす patch（主催者が「すべての予定」で承諾したとき。Google カレンダーで全体の日時を変えるのと同じく、
// 曜日・日付の規則〔BYDAY・BYMONTHDAY〕と除いた回・足した回〔EXDATE・RDATE〕も同じだけずらす）。繰り返しでなければ proposalPatch。
// ずらし方の決まらない規則（BYYEARDAY・BYWEEKNO・月末からの日付・期間の RDATE）を日付ごと動かすときは null
export function seriesProposalPatch(ev: CalendarEvent, start: IcsTime, end: IcsTime): { start: CalendarTime; end: CalendarTime; recurrence?: string[] } | null {
  if (!ev.recurrence?.length) return proposalPatch(ev, start, end);
  let oldWall: number, newWall: number, msDelta: number;
  let times: { start: CalendarTime; end: CalendarTime };
  if (start.kind === "date" && end.kind === "date" && ev.start?.date) {
    oldWall = Date.parse(`${ev.start.date}T00:00:00Z`); newWall = Date.parse(`${start.date}T00:00:00Z`); msDelta = newWall - oldWall;
    times = { start: { date: start.date }, end: { date: end.date } };
  } else if (start.kind === "utc" && end.kind === "utc" && ev.start?.dateTime && ev.start.timeZone) {
    const tz = ev.start.timeZone;
    const oldMs = Date.parse(ev.start.dateTime);
    if (!Number.isFinite(oldMs)) return null;
    try { oldWall = wallClockMs(oldMs, tz); newWall = wallClockMs(start.ms, tz); } catch { return null; }
    msDelta = start.ms - oldMs;
    const t = (ms: number): CalendarTime => ({ dateTime: new Date(ms).toISOString().replace(/\.000Z$/, "Z"), timeZone: tz });
    times = { start: t(start.ms), end: t(end.ms) };
  } else return null;
  if (!Number.isFinite(oldWall) || !Number.isFinite(newWall)) return null;
  const dayDelta = Math.floor(newWall / 86_400_000) - Math.floor(oldWall / 86_400_000);
  const recurrence: string[] = [];
  for (const line of ev.recurrence.slice(0, 50)) {
    const next = shiftRecurrenceLine(line, dayDelta, newWall - oldWall, msDelta);
    if (next === null) return null;
    recurrence.push(next);
  }
  return { ...times, recurrence };
}

const WEEKDAY_CODES = ["SU", "MO", "TU", "WE", "TH", "FR", "SA"];
const icsStamp = (ms: number, withTime: boolean, z: boolean) => {
  const d = new Date(ms);
  const p = (n: number) => String(n).padStart(2, "0");
  const date = `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}`;
  return withTime ? `${date}T${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}${z ? "Z" : ""}` : date;
};
const stampMs = (v: string): number => Date.UTC(+v.slice(0, 4), +v.slice(4, 6) - 1, +v.slice(6, 8), v.length > 8 ? +v.slice(9, 11) : 0, v.length > 8 ? +v.slice(11, 13) : 0, v.length > 8 ? +v.slice(13, 15) : 0);

// 繰り返しの1行（RRULE・EXDATE・RDATE）を、日付は dayDelta 日、壁時計の時刻は wallDelta、UTC の時刻は msDelta だけずらす。ずらせなければ null
export function shiftRecurrenceLine(line: string, dayDelta: number, wallDelta: number, msDelta: number): string | null {
  const colon = line.indexOf(":");
  if (colon <= 0 || line.length > 2000) return null;
  const head = line.slice(0, colon), value = line.slice(colon + 1);
  const name = head.split(";")[0].toUpperCase();
  if (name === "RRULE" || name === "EXRULE") {
    if (!dayDelta) return line;
    const parts = value.split(";").map(kv => {
      const eq = kv.indexOf("=");
      const k = kv.slice(0, eq).toUpperCase(), v = kv.slice(eq + 1);
      if (k === "BYYEARDAY" || k === "BYWEEKNO") return null;
      if (k === "BYDAY") {
        const days = v.split(",").map(d => {
          const m = /^([+-]?\d{1,2})?(SU|MO|TU|WE|TH|FR|SA)$/.exec(d.trim().toUpperCase());
          return m ? `${m[1] || ""}${WEEKDAY_CODES[(((WEEKDAY_CODES.indexOf(m[2]) + dayDelta) % 7) + 7) % 7]}` : null;
        });
        return days.includes(null) ? null : `${k}=${days.join(",")}`;
      }
      if (k === "BYMONTHDAY") {
        const days = v.split(",").map(d => { const n = /^\d{1,2}$/.test(d.trim()) ? +d + dayDelta : NaN; return n >= 1 && n <= 31 ? String(n) : null; });
        return days.includes(null) ? null : `${k}=${days.join(",")}`;
      }
      return kv;
    });
    return parts.includes(null) ? null : `${head}:${parts.join(";")}`;
  }
  if (name === "EXDATE" || name === "RDATE") {
    if (/;VALUE=PERIOD/i.test(head)) return null;
    const out = value.split(",").slice(0, 500).map(v => {
      const t = v.trim();
      if (/^\d{8}$/.test(t)) return icsStamp(stampMs(t) + dayDelta * 86_400_000, false, false);
      if (/^\d{8}T\d{6}$/.test(t)) return icsStamp(stampMs(t) + wallDelta, true, false);
      if (/^\d{8}T\d{6}Z$/.test(t)) return icsStamp(stampMs(t) + msDelta, true, true);
      return null;
    });
    return out.includes(null) ? null : `${head}:${out.join(",")}`;
  }
  return line;
}

// 提案の日時がカレンダーの予定に入っているか（承諾済み）
export function proposalApplied(state: InviteState | undefined, start: IcsTime, end: IcsTime): boolean {
  const same = (a: IcsTime | undefined, b: IcsTime) => !!a && (a.kind === "utc" && b.kind === "utc" ? a.ms === b.ms : a.kind === "date" && b.kind === "date" ? a.date === b.date : false);
  return !!state?.found && (state.applied === true || (same(state.start, start) && same(state.end, end)));
}
