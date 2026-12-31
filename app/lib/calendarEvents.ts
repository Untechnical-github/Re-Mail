// 予定のカードの回答（Google Calendar API の予定）の純粋な判定。/api/calendar が使う（README §9.12・§13.20。2026-12-31）。
// 予定は iCalUID で探す（Gmail・Google カレンダーが自動で入れた予定もこれで見つかるので、二重に作らない）。
// 繰り返しの1回だけの招待は、その回（originalStartTime が RECURRENCE-ID と同じもの）を探す
import { sameInstance, type IcsTime, type InviteResponse, type InviteStatus } from "./calendarInvite";

export type CalendarAttendee = { email?: string; self?: boolean; responseStatus?: string; [key: string]: unknown };
export type CalendarEvent = {
  id: string;
  status?: string;
  sequence?: number;
  recurringEventId?: string;
  originalStartTime?: { date?: string; dateTime?: string };
  attendees?: CalendarAttendee[];
  organizer?: { email?: string; self?: boolean };
};
// カードに返す回答の状態。found：カレンダーに予定がある、invited：自分が出席者にいる（主催者が自分なら false）、
// sequence：カレンダーの予定の版（招待より新しければ、このメールの内容は古い）
export type InviteState = { found: boolean; invited: boolean; response?: InviteStatus; sequence?: number };

export const CALENDAR_LIST_FIELDS = "items(id,status,sequence,recurringEventId,originalStartTime,attendees(email,self,responseStatus),organizer(email,self))";
export const CALENDAR_EVENT_FIELDS = "id,status,sequence,recurringEventId,originalStartTime,attendees(email,self,responseStatus),organizer(email,self)";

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

export function eventState(ev: CalendarEvent | undefined, account: string): InviteState {
  if (!ev) return { found: false, invited: false };
  const me = ev.organizer?.self ? undefined : selfAttendee(ev, account);
  const state: InviteState = { found: true, invited: !!me };
  if (me) state.response = isStatus(me.responseStatus) ? me.responseStatus : "needsAction";
  if (typeof ev.sequence === "number") state.sequence = ev.sequence;
  return state;
}

// 自分の回答だけを変えた出席者の一覧（ほかの出席者・項目はそのまま。patch は配列を丸ごと置き換えるため全員を渡す）。自分がいなければ null
export function attendeesWithResponse(ev: CalendarEvent, account: string, response: InviteResponse): CalendarAttendee[] | null {
  const me = ev.organizer?.self ? undefined : selfAttendee(ev, account);
  if (!me) return null;
  return (ev.attendees || []).map(a => (a === me ? { ...a, responseStatus: response } : a));
}

// 招待から作る予定の出席者に自分がいるか（いなければ作らない。作っても回答できないため）
export function importIncludesSelf(attendees: readonly { email: string }[], account: string): boolean {
  const a = (account || "").trim().toLowerCase();
  return !!a && attendees.some(x => x.email.trim().toLowerCase() === a);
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
