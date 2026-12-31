// 招待メールの予定のカード（README §13.20。2026-12-31）。自分の回答（はい・いいえ・未定）・ゲスト・その日の予定表を Google カレンダーから読み、押したら書く
// （メモ・この予定のみ・新しい時間の提案・提案の承諾と拒否・ただの予定の追加も）。
// 読むのはカードが画面に入ったときだけ（InviteCard.tsx）で、同じ予定（アカウント・UID・回）はページを読み直すまで読み直さない。
// 値はメモリにだけ持つ（Google カレンダーが正。端末にも D1 にも置かない）。権限（calendar.events）に同意する前のアカウントは
// "scope" にして再ログインを促し、ほかの機能・ほかのアカウントは止めない。予定表のほかのカレンダー（calendar.readonly）に同意する前のアカウントは
// 主カレンダーだけの予定表を出し、再ログインを促す（1度だけ）。回答の書き込みは送り直さない（失敗はトーストの「再試行」で）
import { useRef, useState } from "react";
import type { Email } from "../types/email";
import { gatedFetch } from "../lib/requestGate";
import { fetchUntilLoaded } from "../lib/loadRetry";
import { logWarn } from "../lib/safeLog";
import { CALENDAR_UNAVAILABLE, PROPOSAL_FAILED } from "../lib/noticeText";
import { canLookUp, checksConflicts, originalStartOf, readInvite, type CalendarInvite, type InviteResponse } from "../lib/calendarInvite";
import { readInviteState, type InviteState } from "../lib/calendarEvents";

export type InviteLoadStatus = "loading" | "ok" | "scope" | "reauth" | "apiDisabled" | "error";
export type InviteBusy = InviteResponse | "propose" | "add" | "apply" | "decline" | "invite";
// declined：提案を断った（このタブのメモリだけ。Google カレンダーには断った記録が無いため）
export type InviteCardState = { status: InviteLoadStatus; state?: InviteState; busy?: InviteBusy; declined?: boolean };
// 返信のシートの中身。proposal は別日時の提案（終日は "YYYY-MM-DD"、時刻は UTC の ISO）。scope "instance" は繰り返しのカードの回だけ
export type InviteReplyOptions = { response?: InviteResponse; comment: string; scope: "all" | "instance"; proposal?: { start: string; end: string } };
// 招待が添付にしか無いメール（Email.invite が "file"）の、サーバーが読んだ招待（カードを出さない形なら null）
export type FileInvite = { status: InviteLoadStatus; invite?: CalendarInvite | null };

type ApiResult = { ok: boolean; status: number; data: Record<string, unknown> | null };
const statusOf = (r: ApiResult): InviteLoadStatus =>
  r.status === 401 ? "reauth" : r.status === 403 && r.data?.error === "SCOPE_MISSING" ? "scope" : r.data?.error === "API_DISABLED" ? "apiDisabled" : "error";
// もう一度押しても同じ結果になる失敗（API が無効・回答できない招待・作れない招待・自分がいない）
const retryable = (r: ApiResult): boolean => !["API_DISABLED", "NOT_ANSWERABLE", "NOT_IMPORTABLE", "NOT_INVITED", "NOT_ORGANIZER", "NOT_APPLICABLE", "NOT_FOUND", "Invalid request"].includes(String(r.data?.error ?? ""));

export const inviteStateKey = (account: string, invite: CalendarInvite) => `${account.toLowerCase()} ${invite.uid} ${originalStartOf(invite.recurrenceId) || ""}`;
export const fileInviteKey = (account: string, messageId: string) => `${account.toLowerCase()} ${messageId}`;

export function useCalendarInvites({ onRelogin, showErrorToast }: {
  // auto：裏の読み込みで分かった（同じアカウント・理由につき1度だけ出す）。押した回答で断られたときは毎回出す（README §7.8）
  onRelogin: (account: string, reason: "expired" | "scope", auto: boolean) => void;
  showErrorToast: (message: string, onRetry?: () => void) => void;
}) {
  const [inviteStates, setInviteStates] = useState<Record<string, InviteCardState>>({});
  const [fileInvites, setFileInvites] = useState<Record<string, FileInvite>>({});
  const requestedRef = useRef(new Set<string>());

  const call = async (url: string, init?: RequestInit): Promise<ApiResult> => {
    try {
      const res = init ? await fetch(url, init) : await fetchUntilLoaded(() => gatedFetch(url, { cache: "no-store" }, "low"));
      if (!res) throw new Error("offline");
      return { ok: res.ok, status: res.status, data: (await res.json().catch(() => null)) as Record<string, unknown> | null };
    } catch (e) {
      logWarn("calendar.fetch", {}, e);
      return { ok: false, status: 0, data: null };
    }
  };
  const noteAuth = (account: string, r: ApiResult, auto: boolean) => {
    const st = statusOf(r);
    if (st === "scope" || st === "reauth") onRelogin(account, st === "scope" ? "scope" : "expired", auto);
  };
  // 予定表のほかのカレンダーを読む権限が無かった（主カレンダーだけで出す）
  const noteListScope = (account: string, r: ApiResult) => { if (r.data?.calendarListScope === false) onRelogin(account, "scope", true); };
  const tz = () => { try { return Intl.DateTimeFormat().resolvedOptions().timeZone || ""; } catch { return ""; } };
  const setState = (key: string, f: (prev: InviteCardState | undefined) => InviteCardState) => setInviteStates(prev => ({ ...prev, [key]: f(prev[key]) }));
  const readState = readInviteState;

  // カードが画面に入ったとき。force は読み込みの失敗の「再試行」、item はそのカードの予定（いくつもの予定をまとめた .ics の1つ。無ければメールの招待）
  const loadInviteState = async (account: string, email: Email, force = false, item?: CalendarInvite) => {
    const inv = item ?? email.invite;
    if (!account || !inv) return;
    if (inv === "file") {
      const fk = fileInviteKey(account, email.id);
      if (requestedRef.current.has(fk) && !force) return;
      requestedRef.current.add(fk);
      setFileInvites(prev => ({ ...prev, [fk]: { status: "loading", invite: prev[fk]?.invite } }));
      const r = await call(`/api/calendar?messageId=${encodeURIComponent(email.id)}&tz=${encodeURIComponent(tz())}&accountEmail=${encodeURIComponent(account)}`);
      if (!r.ok) {
        logWarn("calendar.invite.load", { status: r.status });
        noteAuth(account, r, true);
        setFileInvites(prev => ({ ...prev, [fk]: { status: statusOf(r), invite: prev[fk]?.invite } }));
        return;
      }
      noteListScope(account, r);
      const invite = r.data?.invite === null ? null : readInvite(r.data?.invite);
      setFileInvites(prev => ({ ...prev, [fk]: { status: "ok", invite } }));
      const state = readState(r.data?.state);
      if (invite && state) {
        const k = inviteStateKey(account, invite);
        requestedRef.current.add(k);
        setState(k, () => ({ status: "ok", state }));
      }
      return;
    }
    if (!canLookUp(inv)) return;
    const key = inviteStateKey(account, inv);
    if (requestedRef.current.has(key) && !force) return;
    requestedRef.current.add(key);
    setState(key, prev => ({ ...prev, status: "loading" }));
    const rid = originalStartOf(inv.recurrenceId);
    // その日の予定表（招待・提案・ただの予定。時刻帯の分からない時刻は除く）
    const start = checksConflicts(inv) ? originalStartOf(inv.start) : null;
    const cs = start ? `&cs=${encodeURIComponent(start)}&tz=${encodeURIComponent(tz())}${inv.method === "COUNTER" ? "&counter=1" : ""}` : "";
    const r = await call(`/api/calendar?messageId=${encodeURIComponent(email.id)}&uid=${encodeURIComponent(inv.uid)}${rid ? `&rid=${encodeURIComponent(rid)}` : ""}${cs}&accountEmail=${encodeURIComponent(account)}`);
    const state = r.ok ? readState(r.data?.state) : undefined;
    if (state) { noteListScope(account, r); setState(key, () => ({ status: "ok", state })); return; }
    logWarn("calendar.state.load", { status: r.status });
    noteAuth(account, r, true);
    setState(key, prev => ({ state: prev?.state, status: statusOf(r) }));
  };

  // カレンダーに書く操作（POST /api/calendar）。確認の画面は出さない（Gmail と同じ）。書き込みは送り直さない（失敗はトーストの「再試行」で）
  const post = async (account: string, email: Email, invite: CalendarInvite, busy: InviteBusy, body: Record<string, unknown>, failText: string): Promise<boolean> => {
    const key = inviteStateKey(account, invite);
    if (inviteStates[key]?.busy) return false;
    setState(key, prev => ({ ...prev, status: prev?.status || "ok", state: prev?.state, busy }));
    const r = await call("/api/calendar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, messageId: email.id, accountEmail: account }) });
    const state = readState(r.data?.state);
    // 予定表は書き込みの応答に無いので、読んであったものを残す
    const keep = (prev: InviteCardState | undefined, next: InviteState) => ({ ...next, ...(prev?.state?.agenda ? { agenda: prev.state.agenda, agendaDay: prev.state.agendaDay } : {}) });
    if (r.ok) {
      setState(key, prev => ({ status: "ok", state: state ? keep(prev, state) : prev?.state, ...(prev?.declined || r.data?.declined === true ? { declined: true } : {}) }));
      return true;
    }
    logWarn("calendar.write", { status: r.status });
    noteAuth(account, r, false);
    const st = statusOf(r);
    const error = String(r.data?.error ?? "");
    setState(key, prev => ({
      ...(prev?.declined ? { declined: true } : {}),
      status: st === "error" ? prev?.status || "ok" : st,
      // 回答は書けて提案だけ送れなかったときは、書けた回答を出す。自分のいない招待と分かったら、回答を押せなくする
      state: state ? keep(prev, state) : error === "NOT_INVITED" ? { found: prev?.state?.found ?? false, invited: false } : prev?.state,
    }));
    // ログイン切れ・権限なしは文を出さない（ログイン画面で案内する。README §7.8）
    if (st === "scope" || st === "reauth") return false;
    // 提案のメールの結果が分からず送信済みにも無い（SEND_UNCONFIRMED）ときも送れていないものとし、送り直すかは本人が「再試行」で決める（送信と同じ）
    const proposalFailed = busy !== "decline" && (error === "PROPOSAL_FAILED" || error === "SEND_UNCONFIRMED");
    const text = st === "apiDisabled" ? CALENDAR_UNAVAILABLE : proposalFailed ? PROPOSAL_FAILED : failText;
    // 回答が書けて提案だけ失敗したときの再試行は、提案だけを送り直す
    const retryBody = proposalFailed && state ? { ...body, response: undefined } : body;
    showErrorToast(text, retryable(r) ? () => { void post(account, email, invite, busy, retryBody, failText); } : undefined);
    return false;
  };

  // はい・いいえ・未定（全体への回答。Gmail の既定）
  const respondInvite = (account: string, email: Email, invite: CalendarInvite, response: InviteResponse) =>
    post(account, email, invite, response, { action: "respond", response }, "予定の回答に失敗しました");
  // 返信のシート（メモ・この予定のみ・新しい時間を提案）から送る
  const replyInvite = (account: string, email: Email, invite: CalendarInvite, opts: InviteReplyOptions) => {
    const body: Record<string, unknown> = { action: opts.proposal ? "propose" : "respond", comment: opts.comment, scope: opts.scope };
    if (opts.response) body.response = opts.response;
    if (opts.proposal) { body.proposal = opts.proposal; body.timeZone = Intl.DateTimeFormat().resolvedOptions().timeZone; }
    return post(account, email, invite, opts.response || "propose", body, "予定の回答に失敗しました");
  };
  // ただの予定の .ics を自分のカレンダーに入れる（uid でどの予定かを選ぶ。いくつもの予定をまとめた .ics のため）
  const addInviteToCalendar = (account: string, email: Email, invite: CalendarInvite) =>
    post(account, email, invite, "add", { action: "add", uid: invite.uid }, "カレンダーへの追加に失敗しました");
  // 提案の日時に、自分が主催者の予定を変える。scope は繰り返し全体への提案で選んだ範囲（この予定のみ・すべての予定）
  const applyProposal = (account: string, email: Email, invite: CalendarInvite, scope?: "all" | "instance") =>
    post(account, email, invite, "apply", { action: "applyProposal", ...(scope ? { scope } : {}) }, "提案の承諾に失敗しました");
  // 主催者の予定にゲストを足す（Google カレンダーの予定に書き、足したゲストへ招待のメールが送られる）
  const inviteGuests = (account: string, email: Email, invite: CalendarInvite, emails: string[]) =>
    post(account, email, invite, "invite", { action: "invite", emails }, "ゲストの追加に失敗しました");
  // 提案を断る（提案した人へ DECLINECOUNTER のメール）
  const declineProposal = (account: string, email: Email, invite: CalendarInvite) =>
    post(account, email, invite, "decline", { action: "declineProposal", timeZone: Intl.DateTimeFormat().resolvedOptions().timeZone }, "提案の拒否に失敗しました");

  return { inviteStates, fileInvites, loadInviteState, respondInvite, replyInvite, addInviteToCalendar, applyProposal, declineProposal, inviteGuests };
}
