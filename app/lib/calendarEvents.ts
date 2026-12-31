// 予定のカードの回答（Google Calendar API の予定）の純粋な判定。/api/calendar が使う（README §9.12・§13.20。2026-12-31）。
// 予定は iCalUID で探す（Gmail・Google カレンダーが自動で入れた予定もこれで見つかるので、二重に作らない）。
// 繰り返しの1回だけの招待は、その回（originalStartTime が RECURRENCE-ID と同じもの）を探す
import { ICS_LIMITS, localToUtc, readGuests, readIcsTime, sameInstance, wallClockMs, type IcsTime, type InviteGuest, type InviteResponse, type InviteStatus } from "./calendarInvite";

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
// その日の予定表の1件（Gmail のカードの日表示と同じく、主カレンダーと表示しているほかのカレンダーの予定）。
// busy：その時間を埋める予定（予定なし〔transparent〕・終日は false。重なりに数えるのは busy だけ）
export type AgendaItem = { summary: string; start: IcsTime; end: IcsTime; busy: boolean };
// カードに返す回答の状態。found：カレンダーに予定がある、invited：自分が出席者にいる（主催者が自分なら false）、organizer：自分が主催者、
// sequence：カレンダーの予定の版（招待より新しければ、このメールの内容は古い）、comment：自分の回答のメモ、
// guests：カレンダーのゲストとその回答（招待のメールより新しい）、start・end：カレンダーの予定の日時、recurring：繰り返しの予定、
// agenda・agendaDay：その日（端末の時刻帯の "YYYY-MM-DD"）のほかの予定（調べたときだけ）、applied：提案をこの予定のみに承諾した（承諾の応答だけ）
export type InviteState = {
  found: boolean; invited: boolean; organizer?: boolean; response?: InviteStatus; comment?: string; sequence?: number;
  guests?: InviteGuest[]; guestTotal?: number; start?: IcsTime; end?: IcsTime; recurring?: boolean; agenda?: AgendaItem[]; agendaDay?: string; applied?: boolean;
};

const EVENT_FIELDS = "id,iCalUID,status,summary,start,end,recurrence,sequence,recurringEventId,originalStartTime,attendees(email,displayName,self,responseStatus,organizer,optional,resource,comment),organizer(email,displayName,self)";
export const CALENDAR_LIST_FIELDS = `items(${EVENT_FIELDS})`;
export const CALENDAR_EVENT_FIELDS = EVENT_FIELDS;
// その日の予定表の一覧（1回ずつに分けたもの）と、読むカレンダーの一覧（calendarList。権限は calendar.readonly）
export const AGENDA_LIST_FIELDS = "items(id,iCalUID,status,summary,start,end,transparency,eventType,attendees(self,responseStatus))";
export const CALENDAR_LIST_ENTRY_FIELDS = "items(id,primary,selected,hidden)";
export const AGENDA_MAX = 30;
export const AGENDA_CALENDARS_MAX = 10;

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

// 読むカレンダー（Google カレンダーで表示しているもの〔selected〕。隠したもの〔hidden〕は除く）。主カレンダーを先に、上限まで
export function agendaCalendars(v: unknown): string[] {
  const items = (v as { items?: unknown } | null)?.items;
  const out = ["primary"];
  if (!Array.isArray(items)) return out;
  for (const i of items.slice(0, 250)) {
    const c = i as Record<string, unknown> | null;
    if (!c || typeof c.id !== "string" || !c.id || c.id.length > 300 || c.primary === true || c.selected !== true || c.hidden === true) continue;
    if (!out.includes(c.id)) out.push(c.id);
    if (out.length >= AGENDA_CALENDARS_MAX) break;
  }
  return out;
}

// その日の予定表（カレンダーごとの一覧をまとめる）。この招待の予定（同じ iCalUID。カードが自分で描く）・消された予定・
// 自分が「いいえ」と答えた予定・勤務場所は出さない（Google カレンダーと同じ）。いくつものカレンダーに入った同じ予定は1つ。終日を先に、始まりの順
export function agendaOf(lists: CalendarEvent[][], uid: string): AgendaItem[] {
  const seen = new Set<string>();
  const out: AgendaItem[] = [];
  for (const e of lists.flat()) {
    if (e.status === "cancelled" || e.eventType === "workingLocation") continue;
    if (uid && e.iCalUID === uid) continue;
    if ((e.attendees || []).some(a => a.self && a.responseStatus === "declined")) continue;
    const start = icsTimeOf(e.start), end = icsTimeOf(e.end);
    if (!start || !end || start.kind === "floating" || end.kind === "floating") continue;
    const key = `${e.iCalUID || e.id} ${originalOrder(start)}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ summary: text(e.summary).trim(), start, end, busy: start.kind === "utc" && e.transparency !== "transparent" });
  }
  out.sort((x, y) => (x.start.kind === y.start.kind ? originalOrder(x.start) - originalOrder(y.start) : x.start.kind === "date" ? -1 : 1));
  return out.slice(0, AGENDA_MAX);
}
const originalOrder = (t: IcsTime): number => (t.kind === "utc" ? t.ms : t.kind === "date" ? Date.parse(`${t.date}T00:00:00Z`) : 0);

// 予定表のうち、招待の時間に重なる予定（時刻の決まった予定どうしだけ。Google カレンダーの「予定あり」と同じ）
export function agendaConflicts(agenda: readonly AgendaItem[] | undefined, start: IcsTime, end: IcsTime): AgendaItem[] {
  if (!agenda || start.kind !== "utc" || end.kind !== "utc") return [];
  return agenda.filter(a => a.busy && a.start.kind === "utc" && a.end.kind === "utc" && a.start.ms < end.ms && a.end.ms > start.ms && a.end.ms > a.start.ms);
}

// 予定表の日（端末の時刻帯 tz での、招待の始まりの日）と、その日を読む時間帯（UTC の ISO）。時刻帯が分からなければ UTC。決まらなければ null
export function agendaWindow(start: IcsTime | undefined, tz: string | undefined): { day: string; timeMin: string; timeMax: string } | null {
  if (!start || start.kind === "floating") return null;
  let zone = "UTC";
  if (tz && tz.length <= 64) {
    try { new Intl.DateTimeFormat("en-US", { timeZone: tz }); zone = tz; } catch { /* 知らない時刻帯は UTC */ }
  }
  const day = start.kind === "date" ? start.date : new Date(wallClockMs(start.ms, zone)).toISOString().slice(0, 10);
  const [y, m, d] = day.split("-").map(Number);
  const next = new Date(Date.UTC(y, m - 1, d + 1));
  const min = localToUtc({ y, m, d, hh: 0, mm: 0, ss: 0 }, zone);
  const max = localToUtc({ y: next.getUTCFullYear(), m: next.getUTCMonth() + 1, d: next.getUTCDate(), hh: 0, mm: 0, ss: 0 }, zone);
  if (!Number.isFinite(min) || !Number.isFinite(max) || max <= min) return null;
  return { day, timeMin: new Date(min).toISOString(), timeMax: new Date(max).toISOString() };
}

// 予定表の時間軸に並べる列（重なる予定は横に並べる。同じ塊の中の列の数が cols）。blocks は始まりの順でなくてよい
export function layoutAgenda(blocks: readonly { start: number; end: number }[]): { col: number; cols: number }[] {
  const order = blocks.map((b, i) => i).sort((a, b) => blocks[a].start - blocks[b].start || blocks[b].end - blocks[a].end);
  const out: { col: number; cols: number }[] = blocks.map(() => ({ col: 0, cols: 1 }));
  let group: number[] = [];
  let colEnds: number[] = [];
  let groupEnd = -Infinity;
  const close = () => { for (const i of group) out[i].cols = colEnds.length; group = []; colEnds = []; };
  for (const i of order) {
    const b = blocks[i];
    if (b.start >= groupEnd) { close(); groupEnd = -Infinity; }
    let col = colEnds.findIndex(e => e <= b.start);
    if (col === -1) { col = colEnds.length; colEnds.push(b.end); } else colEnds[col] = b.end;
    out[i].col = col;
    group.push(i);
    groupEnd = Math.max(groupEnd, b.end);
  }
  close();
  return out;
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

// 招待するアドレスの入力（カンマ・セミコロン・空白・改行で区切る）。同じアドレスは1つに、形が違うもの・多すぎるものは null
export const INVITE_ADD_MAX = 20;
const ADDRESS_RE = /^[^\s@<>,;"()[\]\\]{1,64}@[^\s@<>,;"()[\]\\]{1,255}\.[^\s@<>,;"()[\]\\]{2,63}$/;
export function parseInviteAddresses(input: string): string[] | null {
  if (input.length > 4000) return null;
  const out: string[] = [];
  for (const raw of input.split(/[\s,;]+/)) {
    if (!raw) continue;
    const a = raw.replace(/^<|>$/g, "");
    if (!ADDRESS_RE.test(a) || a.length > 320) return null;
    if (!out.some(x => x.toLowerCase() === a.toLowerCase())) out.push(a);
  }
  return out.length > 0 && out.length <= INVITE_ADD_MAX ? out : null;
}

// ゲストを足した出席者の一覧（今のゲストはそのまま。patch は配列を丸ごと置き換えるため全員を渡す）。すでにいるアドレスは足さない。
// 足すものが無い・上限（ICS_LIMITS.attendees）を超えるときは null
export function attendeesWithGuests(ev: CalendarEvent, emails: readonly string[]): CalendarAttendee[] | null {
  const cur = ev.attendees || [];
  const have = new Set(cur.map(a => text(a.email, 320).toLowerCase()));
  const add = emails.filter(e => !have.has(e.toLowerCase())).map((email): CalendarAttendee => ({ email }));
  if (!add.length || cur.length + add.length > ICS_LIMITS.attendees) return null;
  return [...cur, ...add];
}

// 地図で場所への道順を開く URL（Google マップ。押したときだけ開く）。場所が空なら null
export function routeUrl(location: string): string | null {
  const q = location.trim();
  return q ? `https://www.google.com/maps/dir/?api=1&destination=${encodeURIComponent(q.slice(0, ICS_LIMITS.text))}` : null;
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
  if (Array.isArray(o.agenda) && typeof o.agendaDay === "string" && /^\d{4}-\d{2}-\d{2}$/.test(o.agendaDay)) {
    st.agendaDay = o.agendaDay;
    st.agenda = o.agenda.slice(0, AGENDA_MAX).flatMap((c): AgendaItem[] => {
      const x = c as Record<string, unknown> | null;
      const cs = x ? readIcsTime(x.start) : null, ce = x ? readIcsTime(x.end) : null;
      return x && cs && ce ? [{ summary: text(x.summary), start: cs, end: ce, busy: x.busy === true }] : [];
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
