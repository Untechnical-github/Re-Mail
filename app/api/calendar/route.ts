// 招待メールの予定のカード（README §9.12・§13.20。2026-12-31）。権限は calendar.events（googleScopes.ts）。
// - GET  ?messageId=&uid=[&rid=][&accountEmail=]：カレンダーの予定の自分の回答（uid は招待の UID、rid は1回だけの招待の回）。
//        uid が無いとき（招待が添付にしか無いメール）は、サーバーが Gmail から招待を読み、{ invite } と状態を返す
// - POST { messageId, response, accountEmail }：自分の回答（accepted / declined / tentative）を Google カレンダーに書き、主催者へ知らせる（sendUpdates=all）。
//        招待はサーバーが Gmail から読み直す（画面から受け取った予定の中身は使わない）。予定は iCalUID で探し、無ければ招待から作る（events.import）
// 予定・本文はどこにも保存せず、ログにも出さない（safeLog には処理名と HTTP ステータス・理由コードだけ）。書き込みは送り直さない
import { NextResponse } from "next/server";
import { auth } from "../../../auth";
import { resolveAccessToken } from "../../lib/serverAccessToken";
import { fetchWithRetry } from "../../lib/gmailFetch";
import { logError, logWarn } from "../../lib/safeLog";
import { gmailErrorReason } from "../../lib/sendVerify";
import { classifyPeopleFailure } from "../../lib/contactGroups";
import { decodeBase64Url, invitePartsOf, type GmailMessage } from "../../lib/messageParse";
import { originalStartOf, parseInvite, type IcsTime, type ParsedInvite } from "../../lib/calendarInvite";
import {
  CALENDAR_EVENT_FIELDS, CALENDAR_LIST_FIELDS, attendeesWithResponse, eventState, importIncludesSelf, isGmailMessageId, isInviteResponse,
  parseCalendarEvent, parseCalendarEvents, parseRecurrenceParam, pickEvent, type CalendarEvent,
} from "../../lib/calendarEvents";

const CAL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const GMAIL = "https://gmail.googleapis.com/gmail/v1/users/me/messages";

async function sessionToken(accountEmail: string | null): Promise<{ token: string; account: string } | { res: NextResponse }> {
  const session = await auth();
  if (!session || !session.user?.email || session.error === "RefreshAccessTokenError") {
    return { res: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  try {
    const token = await resolveAccessToken(session, accountEmail);
    if (!token) return { res: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
    return { token, account: accountEmail || session.user.email };
  } catch (e) {
    logError("token.resolve", {}, e);
    return { res: NextResponse.json({ error: "Internal Server Error" }, { status: 500 }) };
  }
}

// Google の失敗を画面向けの形にする（401 は再ログイン、権限不足は SCOPE_MISSING、Calendar API が無効なら API_DISABLED）。
// 判定はコンタクトと同じ（Google の API の共通の形。contactGroups.ts の classifyPeopleFailure）
class ApiFailure extends Error {
  constructor(readonly res: NextResponse) { super("api"); }
}
async function failure(name: string, res: Response): Promise<ApiFailure> {
  const body = await res.json().catch(() => null);
  const kind = classifyPeopleFailure(res.status, body);
  if (kind === "unauthorized") return new ApiFailure(NextResponse.json({ error: "Unauthorized" }, { status: 401 }));
  if (kind === "scope") return new ApiFailure(NextResponse.json({ error: "SCOPE_MISSING" }, { status: 403 }));
  logWarn(name, { status: res.status, reason: gmailErrorReason(body) });
  if (kind === "apiDisabled") return new ApiFailure(NextResponse.json({ error: "API_DISABLED" }, { status: 503 }));
  if (kind === "notFound") return new ApiFailure(NextResponse.json({ error: "NOT_FOUND" }, { status: 404 }));
  if (kind === "rejected") return new ApiFailure(NextResponse.json({ error: "REJECTED" }, { status: 400 }));
  return new ApiFailure(NextResponse.json({ error: "FAILED" }, { status: 502 }));
}

// Gmail のメールから招待を読む（本文に入っているもの、無ければ添付の .ics を取りに行く）
async function loadInvite(headers: HeadersInit, messageId: string): Promise<ParsedInvite | null> {
  const res = await fetchWithRetry(`${GMAIL}/${messageId}?format=full&fields=${encodeURIComponent("payload(mimeType,filename,headers,body,parts)")}`, { headers });
  if (!res.ok) throw await failure("calendar.message.get", res);
  const message = await res.json() as Pick<GmailMessage, "payload">;
  for (const p of invitePartsOf(message.payload)) {
    let data = p.data;
    if (!data && p.attachmentId) {
      const a = await fetchWithRetry(`${GMAIL}/${messageId}/attachments/${encodeURIComponent(p.attachmentId)}?fields=data`, { headers });
      if (!a.ok) throw await failure("calendar.attachment.get", a);
      data = ((await a.json()) as { data?: string }).data;
    }
    const parsed = data ? parseInvite(decodeBase64Url(data, p.charset), p.method) : null;
    if (parsed) return parsed;
  }
  return null;
}

// カレンダーの予定を iCalUID で探す。1回だけの招待は、その回が一覧に無ければ元の予定の instances で探す
async function findEvent(headers: HeadersInit, uid: string, rid: IcsTime | undefined): Promise<CalendarEvent | undefined> {
  const res = await fetchWithRetry(`${CAL}?iCalUID=${encodeURIComponent(uid)}&maxResults=50&fields=${encodeURIComponent(CALENDAR_LIST_FIELDS)}`, { headers });
  if (!res.ok) throw await failure("calendar.events.list", res);
  const { event, master } = pickEvent(parseCalendarEvents(await res.json()), rid);
  if (event || !rid || !master) return event;
  const start = originalStartOf(rid);
  if (!start) return undefined;
  const r = await fetchWithRetry(`${CAL}/${encodeURIComponent(master.id)}/instances?originalStart=${encodeURIComponent(start)}&maxResults=1&fields=${encodeURIComponent(CALENDAR_LIST_FIELDS)}`, { headers });
  if (!r.ok) throw await failure("calendar.events.instances", r);
  return pickEvent(parseCalendarEvents(await r.json()).map(e => ({ ...e, recurringEventId: e.recurringEventId || master.id })), rid).event;
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const messageId = searchParams.get("messageId");
  const uid = searchParams.get("uid");
  const rid = parseRecurrenceParam(searchParams.get("rid"));
  if (!isGmailMessageId(messageId) || (uid !== null && (!uid || uid.length > 1000)) || rid === null) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const got = await sessionToken(searchParams.get("accountEmail"));
  if ("res" in got) return got.res;
  const headers = { Authorization: `Bearer ${got.token}` };
  try {
    if (uid) return NextResponse.json({ state: eventState(await findEvent(headers, uid, rid), got.account) });
    const parsed = await loadInvite(headers, messageId);
    if (!parsed) return NextResponse.json({ invite: null });
    const inv = parsed.invite;
    const state = inv.answerable ? eventState(await findEvent(headers, inv.uid, inv.recurrenceId), got.account) : undefined;
    return NextResponse.json({ invite: inv, ...(state ? { state } : {}) });
  } catch (e) {
    if (e instanceof ApiFailure) return e.res;
    logError("calendar.get", {}, e);
    return NextResponse.json({ error: "FAILED" }, { status: 502 });
  }
}

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const raw = await request.json();
    if (!raw || typeof raw !== "object") return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    body = raw as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const { messageId, response } = body;
  if (!isGmailMessageId(messageId) || !isInviteResponse(response)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const got = await sessionToken(typeof body.accountEmail === "string" ? body.accountEmail : null);
  if ("res" in got) return got.res;
  const headers = { Authorization: `Bearer ${got.token}`, "Content-Type": "application/json" };
  try {
    const parsed = await loadInvite(headers, messageId);
    if (!parsed || !parsed.invite.answerable) return NextResponse.json({ error: "NOT_ANSWERABLE" }, { status: 400 });
    const inv = parsed.invite;
    let found = await findEvent(headers, inv.uid, inv.recurrenceId);
    if (!found) {
      // カレンダーに無い（自動で入らない設定・消した）：招待から予定を作る。作れない形・自分のいない招待は作らない
      if (!parsed.importEvent) return NextResponse.json({ error: "NOT_IMPORTABLE" }, { status: 400 });
      if (!importIncludesSelf(parsed.importEvent.attendees, got.account)) return NextResponse.json({ error: "NOT_INVITED" }, { status: 409 });
      const res = await fetch(`${CAL}/import?fields=${encodeURIComponent(CALENDAR_EVENT_FIELDS)}`, { method: "POST", headers, body: JSON.stringify(parsed.importEvent) });
      if (!res.ok) throw await failure("calendar.events.import", res);
      found = parseCalendarEvent(await res.json()) || undefined;
      if (!found) return NextResponse.json({ error: "FAILED" }, { status: 502 });
    }
    // 出席者は全員の項目が要る（patch は配列を丸ごと置き換える）ので、その予定を読み直す
    const cur = await fetchWithRetry(`${CAL}/${encodeURIComponent(found.id)}?fields=${encodeURIComponent("id,sequence,attendees,organizer(email,self)")}`, { headers });
    if (!cur.ok) throw await failure("calendar.events.get", cur);
    const event = parseCalendarEvent(await cur.json());
    const attendees = event ? attendeesWithResponse(event, got.account, response) : null;
    if (!event || !attendees) return NextResponse.json({ error: "NOT_INVITED" }, { status: 409 });
    const res = await fetch(`${CAL}/${encodeURIComponent(event.id)}?sendUpdates=all&fields=${encodeURIComponent(CALENDAR_EVENT_FIELDS)}`, { method: "PATCH", headers, body: JSON.stringify({ attendees }) });
    if (!res.ok) throw await failure("calendar.events.patch", res);
    return NextResponse.json({ state: eventState(parseCalendarEvent(await res.json()) || undefined, got.account) });
  } catch (e) {
    if (e instanceof ApiFailure) return e.res;
    logError("calendar.respond", {}, e);
    return NextResponse.json({ error: "FAILED" }, { status: 502 });
  }
}
