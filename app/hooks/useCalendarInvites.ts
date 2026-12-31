// 招待メールの予定のカード（README §13.20。2026-12-31）。自分の回答（はい・いいえ・未定）を Google カレンダーから読み、押したら書く。
// 読むのはカードが画面に入ったときだけ（InviteCard.tsx）で、同じ予定（アカウント・UID・回）はページを読み直すまで読み直さない。
// 値はメモリにだけ持つ（Google カレンダーが正。端末にも D1 にも置かない）。権限（calendar.events）に同意する前のアカウントは
// "scope" にして再ログインを促し、ほかの機能・ほかのアカウントは止めない。回答の書き込みは送り直さない（失敗はトーストの「再試行」で）
import { useRef, useState } from "react";
import type { Email } from "../types/email";
import { gatedFetch } from "../lib/requestGate";
import { fetchUntilLoaded } from "../lib/loadRetry";
import { logWarn } from "../lib/safeLog";
import { CALENDAR_UNAVAILABLE } from "../lib/noticeText";
import { originalStartOf, readInvite, type CalendarInvite, type InviteResponse } from "../lib/calendarInvite";
import type { InviteState } from "../lib/calendarEvents";

export type InviteLoadStatus = "loading" | "ok" | "scope" | "reauth" | "apiDisabled" | "error";
export type InviteCardState = { status: InviteLoadStatus; state?: InviteState; busy?: InviteResponse };
// 招待が添付にしか無いメール（Email.invite が "file"）の、サーバーが読んだ招待（カードを出さない形なら null）
export type FileInvite = { status: InviteLoadStatus; invite?: CalendarInvite | null };

type ApiResult = { ok: boolean; status: number; data: Record<string, unknown> | null };
const statusOf = (r: ApiResult): InviteLoadStatus =>
  r.status === 401 ? "reauth" : r.status === 403 && r.data?.error === "SCOPE_MISSING" ? "scope" : r.data?.error === "API_DISABLED" ? "apiDisabled" : "error";
// もう一度押しても同じ結果になる失敗（API が無効・回答できない招待・作れない招待・自分がいない）
const retryable = (r: ApiResult): boolean => !["API_DISABLED", "NOT_ANSWERABLE", "NOT_IMPORTABLE", "NOT_INVITED"].includes(String(r.data?.error ?? ""));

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
  const setState = (key: string, f: (prev: InviteCardState | undefined) => InviteCardState) => setInviteStates(prev => ({ ...prev, [key]: f(prev[key]) }));
  const readState = (v: unknown): InviteState | undefined => {
    const o = v as Partial<InviteState> | null;
    return o && typeof o.found === "boolean" ? { found: o.found, invited: !!o.invited, ...(o.response ? { response: o.response } : {}), ...(typeof o.sequence === "number" ? { sequence: o.sequence } : {}) } : undefined;
  };

  // カードが画面に入ったとき。force は読み込みの失敗の「再試行」
  const loadInviteState = async (account: string, email: Email, force = false) => {
    const inv = email.invite;
    if (!account || !inv) return;
    if (inv === "file") {
      const fk = fileInviteKey(account, email.id);
      if (requestedRef.current.has(fk) && !force) return;
      requestedRef.current.add(fk);
      setFileInvites(prev => ({ ...prev, [fk]: { status: "loading", invite: prev[fk]?.invite } }));
      const r = await call(`/api/calendar?messageId=${encodeURIComponent(email.id)}&accountEmail=${encodeURIComponent(account)}`);
      if (!r.ok) {
        logWarn("calendar.invite.load", { status: r.status });
        noteAuth(account, r, true);
        setFileInvites(prev => ({ ...prev, [fk]: { status: statusOf(r), invite: prev[fk]?.invite } }));
        return;
      }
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
    if (!inv.answerable) return;
    const key = inviteStateKey(account, inv);
    if (requestedRef.current.has(key) && !force) return;
    requestedRef.current.add(key);
    setState(key, prev => ({ ...prev, status: "loading" }));
    const rid = originalStartOf(inv.recurrenceId);
    const r = await call(`/api/calendar?messageId=${encodeURIComponent(email.id)}&uid=${encodeURIComponent(inv.uid)}${rid ? `&rid=${encodeURIComponent(rid)}` : ""}&accountEmail=${encodeURIComponent(account)}`);
    const state = r.ok ? readState(r.data?.state) : undefined;
    if (state) { setState(key, () => ({ status: "ok", state })); return; }
    logWarn("calendar.state.load", { status: r.status });
    noteAuth(account, r, true);
    setState(key, prev => ({ state: prev?.state, status: statusOf(r) }));
  };

  // はい・いいえ・未定を押したとき。確認の画面は出さない（Gmail と同じ）
  const respondInvite = async (account: string, email: Email, invite: CalendarInvite, response: InviteResponse): Promise<void> => {
    const key = inviteStateKey(account, invite);
    if (inviteStates[key]?.busy) return;
    setState(key, prev => ({ status: prev?.status || "ok", state: prev?.state, busy: response }));
    const r = await call("/api/calendar", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ messageId: email.id, response, accountEmail: account }) });
    const state = r.ok ? readState(r.data?.state) : undefined;
    if (state) { setState(key, () => ({ status: "ok", state })); return; }
    logWarn("calendar.respond", { status: r.status });
    noteAuth(account, r, false);
    const st = statusOf(r);
    setState(key, prev => ({
      status: st === "error" ? prev?.status || "ok" : st,
      // 自分のいない招待と分かったら、回答を押せなくする
      state: r.data?.error === "NOT_INVITED" ? { found: prev?.state?.found ?? false, invited: false } : prev?.state,
    }));
    // ログイン切れ・権限なしは文を出さない（ログイン画面で案内する。README §7.8）
    if (st === "scope" || st === "reauth") return;
    showErrorToast(st === "apiDisabled" ? CALENDAR_UNAVAILABLE : "予定の回答に失敗しました", retryable(r) ? () => { void respondInvite(account, email, invite, response); } : undefined);
  };

  return { inviteStates, fileInvites, loadInviteState, respondInvite };
}
