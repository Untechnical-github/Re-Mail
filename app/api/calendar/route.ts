// 招待メールの予定のカード（README §9.12・§13.20。2026-12-31）。権限は calendar.events（googleScopes.ts）。
// - GET  ?messageId=&uid=[&rid=][&cs=[&tz=][&counter=1]][&accountEmail=]：カレンダーの予定の自分の回答・ゲスト（uid は招待の UID、rid は1回だけの招待の回）。
//        cs（招待の始まり。UTC の ISO か "YYYY-MM-DD"）を付けたときは、その日（tz の時刻帯）の予定表も返す（カレンダーに予定があればその日で。counter は提案の日のまま）。
//        予定表は主カレンダーと、Google カレンダーで表示しているほかのカレンダー（calendarList。calendar.readonly に同意する前のアカウントは主カレンダーだけで、
//        calendarListScope: false を付けて再ログインを促す）。
//        uid が無いとき（招待が添付にしか無いメール）は、サーバーが Gmail から招待を読み、{ invite } と状態を返す
// - POST { messageId, accountEmail, action? }：招待はサーバーが Gmail から読み直す（画面から受け取った予定の中身は使わない）。予定は iCalUID で探す
//   - action "respond"（既定）{ response, comment?, scope? }：自分の回答（accepted / declined / tentative）とメモを Google カレンダーに書き、主催者へ知らせる
//        （sendUpdates=all）。予定が無ければ招待から作る（events.import）。scope "instance" は繰り返しの予定のカードの回だけ（例外の回を作る）
//   - action "propose" { proposal: { start, end }, response?, comment?, scope? }：別日時の提案。回答があれば先に書き、主催者へ COUNTER のメールを送る（Gmail で送信。送り直さない）
//   - action "applyProposal" { scope? }：提案（COUNTER）のメールの日時に、自分が主催者の予定を変えて知らせる（sendUpdates=all）。
//        繰り返し全体への提案は scope が要る（"instance" はカードの回だけ、"all" は全体。付けなければ変えない）
//   - action "declineProposal"：提案を断る。提案した人へ DECLINECOUNTER のメールを返信として送る（予定は変えない。送り直さない）
//   - action "invite" { emails }：自分が主催者の予定にゲストを足す（Google カレンダーの予定に書き、足したゲストへ招待のメールが送られる。sendUpdates=all。送り直さない）
//   - action "add" { uid? }：ただの予定の .ics（PUBLISH）を自分のカレンダーに入れる（events.import。主催者・出席者は付けず、誰にも知らせない）。
//        いくつもの予定をまとめた .ics は uid の予定だけ
// 予定・本文はどこにも保存せず、ログにも出さない（safeLog には処理名と HTTP ステータス・理由コードだけ）。書き込みは送り直さない
import { NextResponse } from "next/server";
import { auth } from "../../../auth";
import { resolveAccessToken } from "../../lib/serverAccessToken";
import { fetchWithRetry } from "../../lib/gmailFetch";
import { logError, logWarn } from "../../lib/safeLog";
import { gmailErrorReason } from "../../lib/sendVerify";
import { classifyPeopleFailure } from "../../lib/contactGroups";
import { decodeBase64Url, getHeader, invitePartsOf, type GmailMessage } from "../../lib/messageParse";
import { ICS_LIMITS, canLookUp, checksConflicts, originalStartOf, parseInvite, type IcsTime, type InviteResponse, type ParsedInvite } from "../../lib/calendarInvite";
import { buildCounterIcs, buildCounterMime, buildDeclineCounterIcs, counterSubject, counterText, declineCounterSubject, replyReferences } from "../../lib/calendarCounter";
import { buildGmailUploadBody } from "../../lib/mime";
import { classifySendStatus, isValidMessageId, makeMessageId } from "../../lib/sendVerify";
import {
  AGENDA_LIST_FIELDS, AGENDA_MAX, CALENDAR_EVENT_FIELDS, CALENDAR_LIST_ENTRY_FIELDS, CALENDAR_LIST_FIELDS, agendaCalendars, agendaOf, agendaWindow, attendeesWithGuests, attendeesWithResponse, eventState, importIncludesSelf,
  icsTimeOf, isGmailMessageId, isInviteResponse, parseCalendarEvent, parseCalendarEvents, parseInviteAddresses, parseProposal, parseRecurrenceParam, pickEvent, proposalPatch, selfAttendee, seriesProposalPatch,
  type CalendarEvent, type InviteState,
} from "../../lib/calendarEvents";

const CAL = "https://www.googleapis.com/calendar/v3/calendars/primary/events";
const CALS = "https://www.googleapis.com/calendar/v3/calendars";
const CAL_LIST = "https://www.googleapis.com/calendar/v3/users/me/calendarList";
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

// Gmail のメールから招待を読む（本文に入っているもの、無ければ添付の .ics を取りに行く）。
// meta は提案のメールを返信として送るためのスレッドとヘッダー（POST の propose だけで使う）
type MessageMeta = { threadId?: string; messageIdHeader: string; references: string };
async function loadInvite(headers: HeadersInit, messageId: string): Promise<(ParsedInvite & { meta: MessageMeta }) | null> {
  const res = await fetchWithRetry(`${GMAIL}/${messageId}?format=full&fields=${encodeURIComponent("threadId,payload(mimeType,filename,headers,body,parts)")}`, { headers });
  if (!res.ok) throw await failure("calendar.message.get", res);
  const message = await res.json() as Pick<GmailMessage, "payload" | "threadId">;
  const h = message.payload?.headers || [];
  const meta: MessageMeta = { threadId: message.threadId, messageIdHeader: getHeader(h, "Message-ID").trim(), references: getHeader(h, "References").trim() };
  for (const p of invitePartsOf(message.payload)) {
    let data = p.data;
    if (!data && p.attachmentId) {
      const a = await fetchWithRetry(`${GMAIL}/${messageId}/attachments/${encodeURIComponent(p.attachmentId)}?fields=data`, { headers });
      if (!a.ok) throw await failure("calendar.attachment.get", a);
      data = ((await a.json()) as { data?: string }).data;
    }
    const parsed = data ? parseInvite(decodeBase64Url(data, p.charset), p.method) : null;
    if (parsed) return { ...parsed, meta };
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

// 予定表に読むカレンダー。calendarList を読めなければ主カレンダーだけ（権限に同意する前なら scope: false）
async function calendarsToRead(headers: HeadersInit): Promise<{ ids: string[]; scope: boolean }> {
  const res = await fetchWithRetry(`${CAL_LIST}?minAccessRole=reader&maxResults=250&fields=${encodeURIComponent(CALENDAR_LIST_ENTRY_FIELDS)}`, { headers });
  if (res.ok) return { ids: agendaCalendars(await res.json().catch(() => null)), scope: true };
  const kind = classifyPeopleFailure(res.status, await res.json().catch(() => null));
  if (kind !== "scope") logWarn("calendar.calendarList.list", { status: res.status });
  return { ids: ["primary"], scope: kind !== "scope" };
}

// その日の予定表。カレンダーに予定があればその日（更新された招待でも今の日）、提案は提案の日で読む。
// 読めないカレンダーは飛ばし、どれも読めなくてもカードのほかの表示は止めない（予定表を出さないだけ）
async function withAgenda(headers: HeadersInit, uid: string, state: InviteState, start: IcsTime | undefined, tz: string | undefined, counter: boolean): Promise<{ state: InviteState; scope: boolean }> {
  const win = agendaWindow(!counter && state.found && state.start ? state.start : start, tz);
  if (!win) return { state, scope: true };
  const { ids, scope } = await calendarsToRead(headers);
  const q = `timeMin=${encodeURIComponent(win.timeMin)}&timeMax=${encodeURIComponent(win.timeMax)}&singleEvents=true&orderBy=startTime&maxResults=${AGENDA_MAX + 10}&fields=${encodeURIComponent(AGENDA_LIST_FIELDS)}`;
  const lists = await Promise.all(ids.map(async id => {
    const res = await fetchWithRetry(`${CALS}/${encodeURIComponent(id)}/events?${q}`, { headers }).catch(() => null);
    if (!res?.ok) { logWarn("calendar.agenda.list", { status: res?.status ?? 0 }); return null; }
    return parseCalendarEvents(await res.json().catch(() => null));
  }));
  const read = lists.filter((l): l is CalendarEvent[] => !!l);
  if (!read.length) return { state, scope };
  return { state: { ...state, agenda: agendaOf(read, uid), agendaDay: win.day }, scope };
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const messageId = searchParams.get("messageId");
  const uid = searchParams.get("uid");
  const rid = parseRecurrenceParam(searchParams.get("rid"));
  const cs = parseRecurrenceParam(searchParams.get("cs"));
  const tz = (searchParams.get("tz") || "").slice(0, 64) || undefined;
  if (!isGmailMessageId(messageId) || (uid !== null && (!uid || uid.length > 1000)) || rid === null || cs === null) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const got = await sessionToken(searchParams.get("accountEmail"));
  if ("res" in got) return got.res;
  const headers = { Authorization: `Bearer ${got.token}` };
  try {
    if (uid) {
      const state = eventState(await findEvent(headers, uid, rid), got.account);
      if (!cs) return NextResponse.json({ state });
      const a = await withAgenda(headers, uid, state, cs, tz, searchParams.get("counter") === "1");
      return NextResponse.json({ state: a.state, ...(a.scope ? {} : { calendarListScope: false }) });
    }
    const parsed = await loadInvite(headers, messageId);
    if (!parsed) return NextResponse.json({ invite: null });
    const inv = parsed.invite;
    let state = canLookUp(inv) ? eventState(await findEvent(headers, inv.uid, inv.recurrenceId), got.account) : undefined;
    let scopeOk = true;
    if (state && checksConflicts(inv)) ({ state, scope: scopeOk } = await withAgenda(headers, inv.uid, state, inv.start, tz, inv.method === "COUNTER"));
    return NextResponse.json({ invite: inv, ...(state ? { state } : {}), ...(scopeOk ? {} : { calendarListScope: false }) });
  } catch (e) {
    if (e instanceof ApiFailure) return e.res;
    logError("calendar.get", {}, e);
    return NextResponse.json({ error: "FAILED" }, { status: 502 });
  }
}

// カレンダーの予定を探し、無ければ招待から作る（作れない形・自分のいない招待は作らない）
async function ensureEvent(headers: HeadersInit, parsed: ParsedInvite, account: string): Promise<CalendarEvent | NextResponse> {
  const inv = parsed.invite;
  const found = await findEvent(headers, inv.uid, inv.recurrenceId);
  if (found) return found;
  // カレンダーに無い（自動で入らない設定・消した）：招待から予定を作る
  if (!parsed.importEvent) return NextResponse.json({ error: "NOT_IMPORTABLE" }, { status: 400 });
  if (inv.method !== "PUBLISH" && !importIncludesSelf(parsed.importEvent.attendees, account)) return NextResponse.json({ error: "NOT_INVITED" }, { status: 409 });
  const res = await fetch(`${CAL}/import?fields=${encodeURIComponent(CALENDAR_EVENT_FIELDS)}`, { method: "POST", headers, body: JSON.stringify(parsed.importEvent) });
  if (!res.ok) throw await failure("calendar.events.import", res);
  return parseCalendarEvent(await res.json()) || NextResponse.json({ error: "FAILED" }, { status: 502 });
}

// 繰り返しの予定のカードの回（元の予定の始まり）を探す。無ければ null
async function firstInstance(headers: HeadersInit, master: CalendarEvent): Promise<CalendarEvent | null> {
  const start = originalStartOf(icsTimeOf(master.start) || undefined);
  if (!start || master.recurringEventId || !master.recurrence?.length) return null;
  const r = await fetchWithRetry(`${CAL}/${encodeURIComponent(master.id)}/instances?originalStart=${encodeURIComponent(start)}&maxResults=1&fields=${encodeURIComponent(CALENDAR_LIST_FIELDS)}`, { headers });
  if (!r.ok) throw await failure("calendar.events.instances", r);
  return parseCalendarEvents(await r.json()).find(e => e.status !== "cancelled") || null;
}

// 自分の回答（とメモ）を書く。出席者は全員の項目が要る（patch は配列を丸ごと置き換える）ので、その予定を読み直す
async function writeResponse(headers: HeadersInit, target: CalendarEvent, account: string, response: InviteResponse, comment: string | undefined): Promise<CalendarEvent | NextResponse> {
  const cur = await fetchWithRetry(`${CAL}/${encodeURIComponent(target.id)}?fields=${encodeURIComponent("id,sequence,attendees,organizer(email,self)")}`, { headers });
  if (!cur.ok) throw await failure("calendar.events.get", cur);
  const event = parseCalendarEvent(await cur.json());
  const attendees = event ? attendeesWithResponse(event, account, response, comment) : null;
  if (!event || !attendees) return NextResponse.json({ error: "NOT_INVITED" }, { status: 409 });
  const res = await fetch(`${CAL}/${encodeURIComponent(event.id)}?sendUpdates=all&fields=${encodeURIComponent(CALENDAR_EVENT_FIELDS)}`, { method: "PATCH", headers, body: JSON.stringify({ attendees }) });
  if (!res.ok) throw await failure("calendar.events.patch", res);
  return parseCalendarEvent(await res.json()) || NextResponse.json({ error: "FAILED" }, { status: 502 });
}

// 提案・提案の拒否のメールを送る。送り直さない（429 は送られていないので失敗、結果が分からなければ送信済みを Message-ID で確かめる）
async function sendCounter(token: string, raw: string, messageId: string, threadId: string | undefined): Promise<"ok" | "unauthorized" | "failed" | "unconfirmed"> {
  const upload = buildGmailUploadBody([raw], threadId);
  let res: Response | undefined;
  try {
    res = await fetch("https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart", {
      method: "POST", headers: { Authorization: `Bearer ${token}`, "Content-Type": upload.contentType }, body: upload.body, signal: AbortSignal.timeout(30_000),
    });
  } catch (e) {
    logWarn("calendar.counter.noResponse", {}, e);
  }
  if (res) {
    const reason = res.status === 403 ? gmailErrorReason(await res.clone().json().catch(() => null)) : undefined;
    const outcome = classifySendStatus(res.status, reason);
    if (outcome === "ok") return "ok";
    if (outcome === "unauthorized") return "unauthorized";
    if (outcome !== "unknown") { logWarn("calendar.counter.send", { status: res.status, reason }); return "failed"; }
    logWarn("calendar.counter.serverError", { status: res.status });
  }
  for (const delay of [1500, 4000]) {
    await new Promise(r => setTimeout(r, delay));
    const q = await fetchWithRetry(`${GMAIL}?maxResults=1&fields=messages(id)&q=${encodeURIComponent(`in:sent rfc822msgid:${messageId.slice(1, -1)}`)}`, { headers: { Authorization: `Bearer ${token}` } });
    if (q.ok && ((await q.json().catch(() => ({}))) as { messages?: unknown[] }).messages?.length) return "ok";
  }
  logError("calendar.counter.unconfirmed", {});
  return "unconfirmed";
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
  const action = body.action ?? "respond";
  const comment = body.comment === undefined ? undefined : typeof body.comment === "string" && body.comment.length <= ICS_LIMITS.comment ? body.comment.trim() : null;
  const scope = body.scope ?? "all";
  const proposal = action === "propose" ? parseProposal(body.proposal) : undefined;
  if (!isGmailMessageId(messageId) || (action !== "respond" && action !== "propose" && action !== "applyProposal" && action !== "declineProposal" && action !== "add" && action !== "invite")
    || (action === "respond" && !isInviteResponse(response)) || (response !== undefined && !isInviteResponse(response))
    || comment === null || (scope !== "all" && scope !== "instance") || proposal === null) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  const got = await sessionToken(typeof body.accountEmail === "string" ? body.accountEmail : null);
  if ("res" in got) return got.res;
  const headers = { Authorization: `Bearer ${got.token}`, "Content-Type": "application/json" };
  try {
    const parsed = await loadInvite(headers, messageId);
    const inv = parsed?.invite;
    if (!parsed || !inv) return NextResponse.json({ error: "NOT_ANSWERABLE" }, { status: 400 });

    // 自分が主催者の予定にゲストを足す。出席者は全員の項目が要る（patch は配列を丸ごと置き換える）ので、その予定を読み直す
    if (action === "invite") {
      const emails = Array.isArray(body.emails) && body.emails.every(e => typeof e === "string") ? parseInviteAddresses((body.emails as string[]).join(" ")) : null;
      if (!emails || inv.method !== "REQUEST" || inv.cancelled || !canLookUp(inv)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
      const found = await findEvent(headers, inv.uid, inv.recurrenceId);
      if (!found) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
      if (!found.organizer?.self) return NextResponse.json({ error: "NOT_ORGANIZER" }, { status: 409 });
      const cur = await fetchWithRetry(`${CAL}/${encodeURIComponent(found.id)}?fields=${encodeURIComponent("id,sequence,attendees,organizer(email,self)")}`, { headers });
      if (!cur.ok) throw await failure("calendar.events.get", cur);
      const event = parseCalendarEvent(await cur.json());
      const attendees = event ? attendeesWithGuests(event, emails) : null;
      if (!event || !attendees) return NextResponse.json({ error: "NOT_APPLICABLE" }, { status: 400 });
      const res = await fetch(`${CAL}/${encodeURIComponent(event.id)}?sendUpdates=all&fields=${encodeURIComponent(CALENDAR_EVENT_FIELDS)}`, { method: "PATCH", headers, body: JSON.stringify({ attendees }) });
      if (!res.ok) throw await failure("calendar.events.patch", res);
      return NextResponse.json({ state: eventState(parseCalendarEvent(await res.json()) || undefined, got.account) });
    }

    // ただの予定を自分のカレンダーに入れる（入っていればそのまま）。いくつもの予定をまとめた .ics は uid の予定
    if (action === "add") {
      const uid = typeof body.uid === "string" ? body.uid : inv.uid;
      const pick = parsed.items ? parsed.items.find(i => i.invite.uid === uid) : inv.uid === uid ? parsed : undefined;
      if (!pick || pick.invite.method !== "PUBLISH" || pick.invite.cancelled) return NextResponse.json({ error: "NOT_ANSWERABLE" }, { status: 400 });
      const ev = await ensureEvent(headers, pick, got.account);
      if (ev instanceof NextResponse) return ev;
      return NextResponse.json({ state: eventState(ev, got.account) });
    }

    // 提案の日時に、自分が主催者の予定を変える。繰り返し全体への提案（RECURRENCE-ID の無い繰り返しの予定）は、
    // 選んだ範囲（この予定のみ・すべての予定）だけ。選んでいなければ変えない（誤って全体を動かさない）
    if (action === "applyProposal") {
      if (inv.method !== "COUNTER" || !canLookUp(inv)) return NextResponse.json({ error: "NOT_ANSWERABLE" }, { status: 400 });
      const ev = await findEvent(headers, inv.uid, inv.recurrenceId);
      if (!ev) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
      if (!ev.organizer?.self) return NextResponse.json({ error: "NOT_ORGANIZER" }, { status: 409 });
      const series = !!ev.recurrence?.length;
      if (series && body.scope === undefined) return NextResponse.json({ error: "NOT_APPLICABLE" }, { status: 400 });
      const target = series && scope === "instance" ? await firstInstance(headers, ev) : ev;
      if (!target) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
      const patch = series && scope === "all" ? seriesProposalPatch(ev, inv.start, inv.end) : proposalPatch(target, inv.start, inv.end);
      if (!patch) return NextResponse.json({ error: "NOT_APPLICABLE" }, { status: 400 });
      const res = await fetch(`${CAL}/${encodeURIComponent(target.id)}?sendUpdates=all&fields=${encodeURIComponent(CALENDAR_EVENT_FIELDS)}`, { method: "PATCH", headers, body: JSON.stringify(patch) });
      if (!res.ok) throw await failure("calendar.events.patch", res);
      const written = parseCalendarEvent(await res.json()) || undefined;
      // この予定のみ：カードの状態は全体（元の予定）のまま、承諾済みの印を付ける
      if (target !== ev) return NextResponse.json({ state: { ...eventState(ev, got.account), applied: true } });
      return NextResponse.json({ state: eventState(written, got.account) });
    }

    // 提案を断る：提案した人へ DECLINECOUNTER を返信として送る（予定は変えない）
    if (action === "declineProposal") {
      if (inv.method !== "COUNTER" || !canLookUp(inv) || !inv.reply?.email) return NextResponse.json({ error: "NOT_ANSWERABLE" }, { status: 400 });
      const ev = await findEvent(headers, inv.uid, inv.recurrenceId);
      if (!ev) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
      if (!ev.organizer?.self) return NextResponse.json({ error: "NOT_ORGANIZER" }, { status: 409 });
      const state = eventState(ev, got.account);
      const ics = buildDeclineCounterIcs({
        uid: inv.uid, sequence: ev.sequence ?? inv.sequence, recurrenceId: inv.recurrenceId, summary: ev.summary ?? inv.summary,
        organizer: { name: typeof ev.organizer.displayName === "string" ? ev.organizer.displayName : "", email: got.account },
        attendee: { name: inv.reply.name, email: inv.reply.email }, start: state.start, end: state.end, now: Date.now(),
      });
      if (!ics) return NextResponse.json({ error: "NOT_ANSWERABLE" }, { status: 400 });
      const tz = typeof body.timeZone === "string" && body.timeZone.length <= 64 ? body.timeZone : undefined;
      let subject: string, text: string;
      try {
        subject = declineCounterSubject(inv.summary, inv.start, inv.end, tz);
        text = counterText(inv.summary, inv.start, inv.end, "", tz);
      } catch {
        return NextResponse.json({ error: "Invalid request" }, { status: 400 });
      }
      const outId = makeMessageId(crypto.getRandomValues(new Uint8Array(24)));
      const meta = parsed.meta;
      const inReplyTo = isValidMessageId(meta.messageIdHeader) ? meta.messageIdHeader : undefined;
      const to = inv.reply.name ? `"${inv.reply.name.replace(/["\\]/g, "")}" <${inv.reply.email}>` : inv.reply.email;
      const raw = buildCounterMime({ to, subject, messageId: outId, ics, text, method: "DECLINECOUNTER", ...(inReplyTo ? { inReplyTo, references: replyReferences(meta.references, inReplyTo) } : {}) });
      const sent = await sendCounter(got.token, raw, outId, meta.threadId);
      if (sent === "unauthorized") return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
      if (sent === "failed") return NextResponse.json({ error: "PROPOSAL_FAILED", state }, { status: 502 });
      if (sent === "unconfirmed") return NextResponse.json({ error: "SEND_UNCONFIRMED", state }, { status: 502 });
      return NextResponse.json({ state, declined: true });
    }

    if (!inv.answerable) return NextResponse.json({ error: "NOT_ANSWERABLE" }, { status: 400 });
    if (proposal && (proposal.start.kind !== inv.start.kind)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    let master: CalendarEvent | undefined;
    let state: InviteState | undefined;
    let instance: CalendarEvent | null = null;
    if (isInviteResponse(response)) {
      const ev = await ensureEvent(headers, parsed, got.account);
      if (ev instanceof NextResponse) return ev;
      master = ev;
      // この回だけ：繰り返しの予定のカードの回（例外の回になる）。カードの状態は全体の回答のまま
      if (scope === "instance") {
        instance = await firstInstance(headers, ev);
        if (!instance) return NextResponse.json({ error: "NOT_FOUND" }, { status: 404 });
      }
      const written = await writeResponse(headers, instance || ev, got.account, response, comment);
      if (written instanceof NextResponse) return written;
      state = eventState(instance ? ev : written, got.account);
    }
    if (!proposal) return NextResponse.json({ state });

    // 別日時の提案：主催者へ COUNTER を返信として送る
    if (!master) master = await findEvent(headers, inv.uid, inv.recurrenceId);
    if (scope === "instance" && master && !instance) instance = await firstInstance(headers, master);
    const me = master ? selfAttendee(master, got.account) : undefined;
    const meta = parsed.meta;
    const ics = buildCounterIcs({
      uid: inv.uid, sequence: master?.sequence ?? inv.sequence, summary: inv.summary, organizer: inv.organizer,
      recurrenceId: inv.recurrenceId || (instance ? icsTimeOf(instance.originalStartTime) || undefined : undefined),
      self: { name: typeof me?.displayName === "string" ? me.displayName : "", email: got.account }, status: isInviteResponse(response) ? response : (master ? eventState(master, got.account).response : undefined) ?? "needsAction",
      start: proposal.start, end: proposal.end, comment: comment || "", now: Date.now(),
    });
    if (!ics) return NextResponse.json({ error: "NOT_ANSWERABLE", ...(state ? { state } : {}) }, { status: 400 });
    const outId = makeMessageId(crypto.getRandomValues(new Uint8Array(24)));
    const inReplyTo = meta && isValidMessageId(meta.messageIdHeader) ? meta.messageIdHeader : undefined;
    const tz = typeof body.timeZone === "string" && body.timeZone.length <= 64 ? body.timeZone : undefined;
    let subject: string, text: string;
    try {
      subject = counterSubject(inv.summary, proposal.start, proposal.end, tz);
      text = counterText(inv.summary, proposal.start, proposal.end, comment || "", tz);
    } catch {
      return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    }
    // 返信として送る（純正 Gmail の返信と同じく、元の References のあとに元の Message-ID）
    const to = inv.organizer.name ? `"${inv.organizer.name.replace(/["\\]/g, "")}" <${inv.organizer.email}>` : inv.organizer.email;
    const raw = buildCounterMime({ to, subject, messageId: outId, ics, text, ...(inReplyTo ? { inReplyTo, references: replyReferences(meta.references, inReplyTo) } : {}) });
    const sent = await sendCounter(got.token, raw, outId, meta?.threadId);
    if (sent === "unauthorized") return NextResponse.json({ error: "Unauthorized", ...(state ? { state } : {}) }, { status: 401 });
    if (sent === "failed") return NextResponse.json({ error: "PROPOSAL_FAILED", ...(state ? { state } : {}) }, { status: 502 });
    if (sent === "unconfirmed") return NextResponse.json({ error: "SEND_UNCONFIRMED", ...(state ? { state } : {}) }, { status: 502 });
    return NextResponse.json({ ...(state ? { state } : {}), proposed: true });
  } catch (e) {
    if (e instanceof ApiFailure) return e.res;
    logError("calendar.respond", {}, e);
    return NextResponse.json({ error: "FAILED" }, { status: 502 });
  }
}
