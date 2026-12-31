// 招待メールの予定のカード（README §13.20。2026-12-31）。Gmail と同じく本文の上（吹き出しの中・メールのモーダルの中）に、
// タイトル・日時・場所・主催者と「はい」「いいえ」「未定」を出す。中止（CANCEL）は「中止」、返事のメール（REPLY）は返事をした人とその返事。
// 回答の状態はカードが画面に入ったときだけ Google カレンダーから読む（useCalendarInvites.ts）
import { useEffect, useRef } from "react";
import type { MailAppHook } from "../hooks/useMailApp";
import type { Email } from "../types/email";
import { inviteWhenText, type CalendarInvite, type InviteResponse, type InviteStatus } from "../lib/calendarInvite";
import { fileInviteKey, inviteStateKey } from "../hooks/useCalendarInvites";
import { LoadFailed, segmentClass } from "./kit";
import { CALENDAR_UNAVAILABLE } from "../lib/noticeText";

const ANSWERS: { value: InviteResponse; label: string }[] = [
  { value: "accepted", label: "はい" },
  { value: "declined", label: "いいえ" },
  { value: "tentative", label: "未定" },
];
const REPLY_LABEL: Record<InviteStatus, string> = { accepted: "はい", declined: "いいえ", tentative: "未定", needsAction: "未回答" };

export function InviteCard({ app, email, account, mine = false, className = "" }: { app: MailAppHook; email: Email; account: string; mine?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const file = email.invite === "file" ? app.state.fileInvites[fileInviteKey(account, email.id)] : undefined;
  const invite: CalendarInvite | null | undefined = email.invite === "file" ? file?.invite : email.invite;
  const st = invite ? app.state.inviteStates[inviteStateKey(account, invite)] : undefined;
  const needsLoad = email.invite === "file" || (!!invite && invite.answerable && !mine);
  const { loadInviteState } = app.actions;

  // 画面に入ったときだけ読む（トークに招待が並んでいても、見ていないものは読まない）
  useEffect(() => {
    const el = ref.current;
    if (!el || !needsLoad) return;
    if (typeof IntersectionObserver === "undefined") { void loadInviteState(account, email); return; }
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { io.disconnect(); void loadInviteState(account, email); }
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- メール・アカウントが変わったときだけ
  }, [needsLoad, account, email.id, email.invite]);

  if (!invite) {
    // 添付の招待を読めなかったときだけ知らせる（読み込み中・カードを出さない形のときは何も出さない）
    if (file && (file.status === "error" || file.status === "apiDisabled")) {
      return <div ref={ref} className={className}>{file.status === "apiDisabled" ? <span className="text-xs text-faint">{CALENDAR_UNAVAILABLE}</span> : <LoadFailed target="予定" onRetry={() => { void loadInviteState(account, email, true); }} />}</div>;
    }
    return <div ref={ref} />;
  }

  const showAnswers = invite.method === "REQUEST" && !invite.cancelled && !mine;
  const state = st?.state;
  // 回答できるのは、カレンダーの予定に自分がいる（無ければ招待から作れる）とき
  const canAnswer = showAnswers && invite.answerable && st?.status === "ok" && !!state && (state.found ? state.invited : invite.importable);
  const current = st?.busy || (state?.found ? state.response : undefined);
  const outdated = !!state?.found && typeof state.sequence === "number" && state.sequence > invite.sequence;

  return (
    <div ref={ref} data-invite-card className={`w-full rounded-xl border border-line bg-surface text-fg p-3 text-left whitespace-normal font-normal ${className}`}
      onClick={(e) => e.stopPropagation()}>
      <div className="flex items-start gap-2">
        <div className={`flex-1 min-w-0 font-bold break-words ${invite.cancelled ? "line-through text-muted" : ""}`}>{invite.summary || "(タイトルなし)"}</div>
        {invite.cancelled && <span className="flex-shrink-0 text-xs font-bold px-2 py-0.5 rounded-full bg-danger text-white">中止</span>}
        {!invite.cancelled && outdated && <span className="flex-shrink-0 text-xs font-bold px-2 py-0.5 rounded-full bg-sunken text-muted">更新済み</span>}
      </div>
      <div className="text-sm text-fg-2 mt-1">{inviteWhenText(invite.start, invite.end)}{invite.repeat ? `・${invite.repeat}` : ""}</div>
      {invite.location && <div className="text-sm text-fg-3 mt-0.5 break-words">場所: {invite.location}</div>}
      {(invite.organizer.name || invite.organizer.email) && <div className="text-sm text-fg-3 mt-0.5 break-all">主催者: {invite.organizer.name || invite.organizer.email}</div>}
      {invite.reply && <div className="text-sm text-fg-2 mt-1 break-all">{invite.reply.name || invite.reply.email}: {REPLY_LABEL[invite.reply.status]}</div>}
      {showAnswers && (
        <div className="flex gap-2 mt-2" role="group" aria-label="出欠">
          {ANSWERS.map(a => (
            <button key={a.value} type="button" aria-pressed={current === a.value} disabled={!canAnswer || !!st?.busy}
              className={`${segmentClass(current === a.value)} disabled:opacity-40`}
              onClick={(e) => { e.stopPropagation(); if (canAnswer && current !== a.value) void app.actions.respondInvite(account, email, invite, a.value); }}>
              {a.label}
            </button>
          ))}
        </div>
      )}
      {showAnswers && st?.status === "error" && !state && <LoadFailed target="出欠" className="mt-1" onRetry={() => { void loadInviteState(account, email, true); }} />}
      {showAnswers && st?.status === "apiDisabled" && <div className="text-xs text-faint mt-1">{CALENDAR_UNAVAILABLE}</div>}
    </div>
  );
}
