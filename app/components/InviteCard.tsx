// 招待メールの予定のカード（README §13.20。2026-12-31）。添付の下（吹き出しの中）に（メールのモーダルには出さない。2026-12-31 本人指示）、
// タイトル・日時・場所・主催者と「はい」「いいえ」「未定」「その他の返信」（メモ・この予定のみ・新しい時間を提案。InviteReplySheet.tsx）を出す。
// 中止（CANCEL）は「中止」、返事のメール（REPLY）は返事をした人とその返事・メモ、提案（COUNTER）は提案の日時と、主催者なら「承諾」「拒否」
// （繰り返し全体への提案の承諾は Google カレンダーと同じく「この予定」「すべての予定」を選ぶ）、
// ただの予定の .ics（PUBLISH）は「カレンダーに追加」（いくつもの予定をまとめた .ics は予定ごとのカード）。ゲスト（主催者を先に、各自の回答とメモ）と、その日の予定表（InviteAgenda.tsx）も出す。
// 出し方は設定の「予定カード」（uiPrefs.inviteCard）：表示＝カードそのもの、ボタンを押して表示＝添付のような入口だけを出し、押すとシートにカードを出す（InviteSlot）。
// 回答の状態・ゲスト・予定表はカードが画面に入ったときだけ Google カレンダーから読む（useCalendarInvites.ts）
import { useEffect, useRef, useState, type RefObject } from "react";
import type { MailAppHook } from "../hooks/useMailApp";
import type { Email } from "../types/email";
import { decodeEntities as dec } from "../lib/htmlTree";
import { CalendarIcon } from "./ui";
import { canLookUp, inviteWhenText, type CalendarInvite, type InviteGuest, type InviteResponse, type InviteStatus } from "../lib/calendarInvite";
import { fileInviteKey, inviteStateKey } from "../hooks/useCalendarInvites";
import { Button, IconButton, InputField, buttonClass, LoadFailed, RadioGroup, Sheet, SheetFooter, SheetPage, segmentClass } from "./kit";
import { InviteReplySheet } from "./InviteReplySheet";
import { InviteAgenda } from "./InviteAgenda";
import { agendaConflicts, parseInviteAddresses, proposalApplied, routeUrl } from "../lib/calendarEvents";
import { CALENDAR_UNAVAILABLE } from "../lib/noticeText";
import { DEFAULT_INVITE_CARD } from "../lib/uiPrefs";

const ANSWERS: { value: InviteResponse; label: string }[] = [
  { value: "accepted", label: "はい" },
  { value: "declined", label: "いいえ" },
  { value: "tentative", label: "未定" },
];
const REPLY_LABEL: Record<InviteStatus, string> = { accepted: "はい", declined: "いいえ", tentative: "未定", needsAction: "未回答" };
const STATUS_ORDER: InviteStatus[] = ["accepted", "declined", "tentative", "needsAction"];
// ゲストの回答の印（Gmail の ✓ ✕ ? と同じ。未回答は印なし）
const STATUS_MARK: Record<InviteStatus, { mark: string; className: string }> = {
  accepted: { mark: "✓", className: "text-primary" }, declined: { mark: "✕", className: "text-danger" }, tentative: { mark: "?", className: "text-muted" }, needsAction: { mark: "", className: "" },
};
// 参加者（主催者を先に。Gmail のカードのゲストの一覧と同じ並び）。「アドレス: 回答」
function GuestList({ guests, total }: { guests: InviteGuest[]; total: number }) {
  return (
    <div className="mt-1 text-sm">
      <div className="text-fg-3">参加者:</div>
      <ul className="space-y-0.5">
        {guests.map(g => (
          <li key={g.email} className="text-fg-2 break-all">{g.email}: {REPLY_LABEL[g.status]}{g.organizer ? "（主催者）" : ""}{g.optional ? "（任意）" : ""}</li>
        ))}
        {total > guests.length && <li className="text-xs text-faint">ほか {total - guests.length}人</li>}
      </ul>
    </div>
  );
}

// 主催者の予定にゲストを足す（アドレスを入れる。足したゲストへ招待のメールが送られる）
function InviteGuestsSheet({ onClose, onAdd }: { onClose: () => void; onAdd: (emails: string[]) => Promise<boolean> }) {
  const [text, setText] = useState("");
  const [sending, setSending] = useState(false);
  const emails = parseInviteAddresses(text);
  const add = async () => {
    if (!emails || sending) return;
    setSending(true);
    const ok = await onAdd(emails);
    setSending(false);
    if (ok) onClose();
  };
  return (
    <Sheet open portal page onClose={onClose} label="他のユーザーを招待する" z="z-[70]">
      <SheetPage title="他のユーザーを招待する" onClose={onClose}
        footer={<SheetFooter><Button disabled={!emails || sending} onClick={() => { void add(); }}>追加</Button></SheetFooter>}>
        <div className="p-3">
          <InputField label="アドレス" value={text} onChange={setText} maxLength={4000} autoFocus disabled={sending} onEnter={() => { void add(); }} />
        </div>
      </SheetPage>
    </Sheet>
  );
}

// 繰り返しの予定の全体への提案を承諾する範囲（Google カレンダーの「繰り返しの予定の変更」と同じ。初めは「この予定」。
// カードの回は最初の回なので「これ以降のすべての予定」は「すべての予定」と同じになり、出さない）
function ApplyScopeSheet({ onClose, onOk }: { onClose: () => void; onOk: (scope: "all" | "instance") => void }) {
  const [scope, setScope] = useState<"all" | "instance">("instance");
  return (
    <Sheet open portal page onClose={onClose} label="繰り返しの予定の変更" z="z-[70]">
      <SheetPage title="繰り返しの予定の変更" onClose={onClose}
        footer={<SheetFooter><Button variant="secondary" onClick={onClose}>キャンセル</Button><Button onClick={() => onOk(scope)}>OK</Button></SheetFooter>}>
        <RadioGroup label="繰り返しの予定の変更" value={scope} onChange={setScope}
          options={[{ value: "instance", label: "この予定" }, { value: "all", label: "すべての予定" }]} />
      </SheetPage>
    </Sheet>
  );
}

// 画面に入ったときだけ読む（トークに招待が並んでいても、見ていないものは読まない）
function useLoadWhenVisible(ref: RefObject<HTMLDivElement | null>, enabled: boolean, load: () => void, key: string) {
  useEffect(() => {
    const el = ref.current;
    if (!el || !enabled) return;
    if (typeof IntersectionObserver === "undefined") { load(); return; }
    const io = new IntersectionObserver(entries => {
      if (entries.some(e => e.isIntersecting)) { io.disconnect(); load(); }
    }, { rootMargin: "200px" });
    io.observe(el);
    return () => io.disconnect();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 読む対象（key）が変わったときだけ
  }, [enabled, key]);
}

export function InviteCard({ app, email, account, mine = false, className = "" }: { app: MailAppHook; email: Email; account: string; mine?: boolean; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const file = email.invite === "file" ? app.state.fileInvites[fileInviteKey(account, email.id)] : undefined;
  const invite: CalendarInvite | null | undefined = email.invite === "file" ? file?.invite : email.invite;
  const { loadInviteState } = app.actions;
  // 招待が添付にしか無いメールは、まずサーバーに招待を読ませる（カードの状態は InviteBody が読む）
  useLoadWhenVisible(ref, email.invite === "file", () => { void loadInviteState(account, email); }, `${account} ${email.id}`);

  if (!invite) {
    // 添付の招待を読めなかったときだけ知らせる（読み込み中・カードを出さない形のときは何も出さない）。
    // ログイン切れ・権限なしは「再試行」を押したらログイン画面（読んだだけでは出さない。README §13.20）
    if (file && file.status !== "loading" && file.status !== "ok") {
      const login = file.status === "scope" || file.status === "reauth";
      return <div ref={ref} className={className}>{file.status === "apiDisabled" ? <span className="text-xs text-faint">{CALENDAR_UNAVAILABLE}</span> : <LoadFailed target="予定" onRetry={() => { if (login) app.actions.requestRelogin(account, file.status === "scope" ? "scope" : "expired"); else void loadInviteState(account, email, true); }} />}</div>;
    }
    return <div ref={ref} />;
  }
  // いくつもの予定をまとめた .ics：予定ごとのカード（それぞれ「カレンダーに追加」）
  if (invite.items && invite.items.length > 1) {
    return (
      <div className={`w-full min-w-0 max-w-full space-y-2 ${className}`}>
        {invite.items.map(item => <InviteBody key={inviteStateKey(account, item)} app={app} email={email} account={account} mine={mine} invite={item} />)}
      </div>
    );
  }
  return <InviteBody app={app} email={email} account={account} mine={mine} invite={invite} className={className} />;
}

type SlotProps = { app: MailAppHook; email: Email; account: string; mine?: boolean; className?: string };

// 本文の下に置く予定のカード。設定の「予定カード」で、カードそのもの・押すとシートに出す入口、を切り替える
export function InviteSlot(props: SlotProps) {
  const mode = props.app.state.uiPrefs.inviteCard || DEFAULT_INVITE_CARD;
  return mode === "tap" ? <InviteEntry {...props} /> : <InviteCard {...props} />;
}

// 入口（添付のファイルと同じ形）。カードの回答・返信・予定表はシートの中でできる
function InviteEntry({ app, email, account, mine = false, className = "" }: SlotProps) {
  const ref = useRef<HTMLDivElement>(null);
  const [open, setOpen] = useState(false);
  const file = email.invite === "file" ? app.state.fileInvites[fileInviteKey(account, email.id)] : undefined;
  const invite: CalendarInvite | null | undefined = email.invite === "file" ? file?.invite : email.invite;
  const { loadInviteState } = app.actions;
  useLoadWhenVisible(ref, email.invite === "file", () => { void loadInviteState(account, email); }, `${account} ${email.id}`);
  // 招待がまだ無い・読めなかったときの出し方（読み込み中は何も出さない、失敗は知らせる）はカードと同じ
  if (!invite) return <InviteCard app={app} email={email} account={account} mine={mine} className={className} />;
  const count = invite.items && invite.items.length > 1 ? invite.items.length : 0;
  return (
    <div ref={ref} className={`min-w-0 max-w-full ${className}`}>
      <button type="button" onClick={(e) => { e.stopPropagation(); setOpen(true); }}
        className="flex items-center gap-3 min-h-tap px-3 py-2 rounded-card bg-surface text-fg border border-line hover:bg-hover transition text-left w-60 max-w-full active:scale-[0.98] font-normal whitespace-normal">
        <span className="flex-shrink-0 w-9 h-9 rounded-xl bg-sunken flex items-center justify-center text-fg-2">
          <svg aria-hidden="true" viewBox="0 0 20 20" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="1.6"><rect x="3" y="4.5" width="14" height="12" rx="2" /><path d="M3 8.5h14M7 3v3M13 3v3" strokeLinecap="round" /></svg>
        </span>
        <span className="min-w-0">
          <span className={`block text-sm font-bold truncate text-fg-2 ${invite.cancelled ? "line-through" : ""}`}>{count ? `${count}件の予定` : dec(invite.summary) || "(タイトルなし)"}</span>
          {!count && <span className="block text-xs text-muted truncate">{inviteWhenText(invite.start, invite.end)}</span>}
        </span>
      </button>
      <Sheet open={open} portal page onClose={() => setOpen(false)} label="予定" z="z-[60]">
        <SheetPage title="予定" onClose={() => setOpen(false)}>
          <div className="p-3"><InviteCard app={app} email={email} account={account} mine={mine} /></div>
        </SheetPage>
      </Sheet>
    </div>
  );
}

function InviteBody({ app, email, account, mine, invite, className = "" }: { app: MailAppHook; email: Email; account: string; mine: boolean; invite: CalendarInvite; className?: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const st = app.state.inviteStates[inviteStateKey(account, invite)];
  // 自分が送った招待もゲストの回答を出すために読む。ただの予定は自分が送ったものも「カレンダーに追加」できる。自分が送った提案は読まない
  const needsLoad = canLookUp(invite) && (!mine || invite.method !== "COUNTER");
  const { loadInviteState } = app.actions;
  const [replyOpen, setReplyOpen] = useState(false);
  const [scopeOpen, setScopeOpen] = useState(false);
  const [guestsOpen, setGuestsOpen] = useState(false);
  useLoadWhenVisible(ref, needsLoad, () => { void loadInviteState(account, email, false, invite); }, `${email.id} ${inviteStateKey(account, invite)}`);

  const showAnswers = invite.method === "REQUEST" && !invite.cancelled && !mine;
  const state = st?.state;
  // 回答できるのは、カレンダーの予定に自分がいる（無ければ招待から作れる）とき
  const canAnswer = showAnswers && invite.answerable && st?.status === "ok" && !!state && (state.found ? state.invited : invite.importable);
  // ログイン切れ・権限なし：ボタンは押せるままにし、押したらログイン画面（カードが画面に入っただけでは出さない。2026-12-31 本人報告）
  const loginNeeded = st?.status === "scope" || st?.status === "reauth";
  const relogin = () => app.actions.requestRelogin(account, st?.status === "scope" ? "scope" : "expired");
  const answerOpen = canAnswer || (loginNeeded && invite.answerable);
  const busyAnswer = ANSWERS.find(a => a.value === st?.busy)?.value;
  const current = busyAnswer || (state?.found ? state.response : undefined);
  const loaded = st?.status === "ok" && !!state;
  // ただの予定（PUBLISH）：「カレンダーに追加」。入っていれば「追加済み」
  const showAdd = invite.method === "PUBLISH" && !invite.cancelled && invite.importable;
  // 提案（COUNTER）：自分が主催者の予定なら「承諾」で提案の日時に変え、「拒否」で提案した人へ断りのメールを送る。済んでいれば「承諾済み」「拒否済み」。
  // 繰り返し全体への提案の承諾は、範囲（この予定・すべての予定）を選んでから
  const showApply = invite.method === "COUNTER" && !mine && loaded && !!state?.found && !!state.organizer;
  const applied = showApply && proposalApplied(state, invite.start, invite.end);
  const seriesProposal = showApply && !!state?.recurring && !invite.recurrenceId;
  const showActions = showAnswers || showAdd || (invite.method === "COUNTER" && !mine);
  const outdated = !!state?.found && typeof state.sequence === "number" && state.sequence > invite.sequence;
  // ゲストはカレンダーの今の回答（読めるまでは招待のメールに書かれたもの）
  const guests = state?.guests ? { guests: state.guests, total: state.guestTotal ?? state.guests.length } : invite.guests ? { guests: invite.guests, total: invite.guestTotal ?? invite.guests.length } : null;
  // その日の予定表。この招待の枠はカレンダーの今の日時（提案は提案の日時）
  const slotTimes = invite.method !== "COUNTER" && state?.found && state.start && state.end ? { start: state.start, end: state.end } : { start: invite.start, end: invite.end };
  const agenda = state?.agenda && state.agendaDay && !invite.cancelled ? { day: state.agendaDay, items: state.agenda, slot: { summary: invite.summary, ...slotTimes } } : null;

  // ルート：場所があるときだけ。招待：自分が主催者の予定（カレンダーに予定があるとき）だけ
  const route = invite.cancelled ? null : routeUrl(dec(invite.location));
  const canInviteGuests = invite.method === "REQUEST" && !invite.cancelled && canLookUp(invite) && loaded && !!state?.found && !!state.organizer;
  const conflictCount = agenda ? agendaConflicts(agenda.items, slotTimes.start, slotTimes.end).length : 0;

  return (
    <div ref={ref} data-invite-card className={`w-full min-w-0 max-w-full overflow-hidden [overflow-wrap:anywhere] rounded-xl border border-line bg-surface text-fg p-3 text-left whitespace-normal font-normal ${className}`}
      onClick={(e) => e.stopPropagation()}>
      <div className="text-xs text-fg-3">{inviteWhenText(invite.start, invite.end)}{invite.repeat ? `・${invite.repeat}` : ""}</div>
      <div className="flex items-start gap-2 mt-0.5">
        <div className={`flex-1 min-w-0 text-lg leading-snug font-bold break-words ${invite.cancelled ? "line-through text-muted" : ""}`}>{dec(invite.summary) || "(タイトルなし)"}</div>
        {invite.cancelled && <span className="flex-shrink-0 text-xs font-bold px-2 py-0.5 rounded-full bg-danger text-white">中止</span>}
        {!invite.cancelled && outdated && <span className="flex-shrink-0 text-xs font-bold px-2 py-0.5 rounded-full bg-sunken text-muted">更新済み</span>}
      </div>
      {invite.location && <div className="mt-2 text-sm text-fg-2 break-words">場所: {dec(invite.location)}</div>}
      {(invite.organizer.name || invite.organizer.email) && <div className="text-sm text-fg-3 mt-1">主催者: {dec(invite.organizer.name || invite.organizer.email)}</div>}
      {invite.reply && <div className="text-sm text-fg-2 mt-1 break-all">{dec(invite.reply.name || invite.reply.email)}: {invite.method === "COUNTER" ? "新しい時間を提案" : REPLY_LABEL[invite.reply.status]}</div>}
      {guests && <GuestList guests={guests.guests} total={guests.total} />}
      {conflictCount > 0 && <div className="flex items-center gap-2 mt-1 min-h-9 text-sm font-bold text-danger"><CalendarIcon className="w-5 h-5 flex-shrink-0" />重複する予定</div>}
      {agenda && <InviteAgenda day={agenda.day} agenda={agenda.items} slot={agenda.slot} />}
      {showAnswers && (
        <div className="flex gap-2 mt-3" role="group" aria-label="出欠">
          {ANSWERS.map(a => (
            <button key={a.value} type="button" aria-pressed={current === a.value} disabled={!answerOpen || !!st?.busy}
              className={`${segmentClass(current === a.value)} disabled:opacity-40`}
              onClick={(e) => { e.stopPropagation(); if (loginNeeded) relogin(); else if (canAnswer && current !== a.value) void app.actions.respondInvite(account, email, invite, a.value); }}>
              {a.label}
            </button>
          ))}
          <IconButton label="その他の返信" disabled={!answerOpen || !!st?.busy} className="disabled:opacity-40"
            onClick={(e) => { e.stopPropagation(); if (loginNeeded) relogin(); else setReplyOpen(true); }}>
            <svg aria-hidden="true" viewBox="0 0 20 20" className="w-5 h-5" fill="currentColor"><circle cx="4" cy="10" r="1.6" /><circle cx="10" cy="10" r="1.6" /><circle cx="16" cy="10" r="1.6" /></svg>
          </IconButton>
        </div>
      )}
      {(route || canInviteGuests) && (
        <div className="flex flex-wrap gap-2 mt-2">
          {route && <a href={route} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className={buttonClass("secondary", "sm")}>ルート</a>}
          {canInviteGuests && <Button size="sm" variant="secondary" disabled={!!st?.busy} onClick={(e) => { e.stopPropagation(); setGuestsOpen(true); }}>他のユーザーを招待する</Button>}
        </div>
      )}
      {guestsOpen && <InviteGuestsSheet onClose={() => setGuestsOpen(false)} onAdd={(emails) => app.actions.inviteGuests(account, email, invite, emails)} />}
      {showAdd && (
        <div className="mt-2">
          <Button size="sm" variant="secondary" disabled={(!loaded && !loginNeeded) || !!state?.found || !!st?.busy}
            onClick={(e) => { e.stopPropagation(); if (loginNeeded) relogin(); else void app.actions.addInviteToCalendar(account, email, invite); }}>
            {state?.found ? "追加済み" : "カレンダーに追加"}
          </Button>
        </div>
      )}
      {showApply && (
        <div className="flex gap-2 mt-2">
          <Button size="sm" variant="secondary" disabled={applied || !!st?.busy}
            onClick={(e) => { e.stopPropagation(); if (seriesProposal) setScopeOpen(true); else void app.actions.applyProposal(account, email, invite); }}>
            {applied ? "承諾済み" : "承諾"}
          </Button>
          <Button size="sm" variant="secondary" disabled={applied || !!st?.declined || !!st?.busy}
            onClick={(e) => { e.stopPropagation(); void app.actions.declineProposal(account, email, invite); }}>
            {st?.declined ? "拒否済み" : "拒否"}
          </Button>
        </div>
      )}
      {scopeOpen && <ApplyScopeSheet onClose={() => setScopeOpen(false)} onOk={(scope) => { setScopeOpen(false); void app.actions.applyProposal(account, email, invite, scope); }} />}
      {showActions && st?.status === "error" && !state && <LoadFailed target={showAnswers ? "出欠" : "予定"} className="mt-1" onRetry={() => { void loadInviteState(account, email, true, invite); }} />}
      {showActions && st?.status === "apiDisabled" && <div className="text-xs text-faint mt-1">{CALENDAR_UNAVAILABLE}</div>}
      {replyOpen && (
        <InviteReplySheet invite={invite} state={state} onClose={() => setReplyOpen(false)}
          onSend={(opts) => app.actions.replyInvite(account, email, invite, opts)} />
      )}
    </div>
  );
}
