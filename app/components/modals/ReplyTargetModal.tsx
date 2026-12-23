import { useState, useMemo } from "react";
import { HighlightText } from "../ui";
import type { RoomKeyStr } from "../../lib/roomKey";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { Email } from "../../types/email";
import { type BoxKey, SEARCH_BOX_LABELS, getSearchBoxInfo } from "./shared";
import { Button, CHOICE_HIT, ChevronDown, choicePickedBg, useChoiceMarks, FIELD_PICK_SHAPE, ROW_TITLE, CheckList, FIELD_INPUT, PickField, RadioGroup, RadioMark, SheetFooter, SheetHeader } from "../kit";
import { MAX_KEYWORD_CHARS } from "../../lib/advancedConditions";
import { pickSummary, pickedOf, togglePick } from "../../lib/searchPick";
import { REPLY_SEARCH_TARGETS, REPLY_SEARCH_TARGET_LABELS, replySearchResults, type ReplySearch, type ReplySearchTarget } from "../../lib/replyTargetSearch";
import { FIND_BAR_DIRECTION_CHOICES } from "../../lib/findBarFilter";

// 入力欄の「返信元」。上に今のチャットのメール（3件と「さらに表示」）、境界線を挟んで下に検索画面と同じ形の検索
// （キーワードの欄と、見出し＋∨[値] の対象・場所・方向。2026-12-20）と検索結果を置く。
// 下の「検索」ボタンか Enter を押したときに、読み込み済みのメールを絞り、Gmail からも探す（対象は件名・本文だけ。宛先名・アドレスでは探さない）。
// 選べるのは差出人と同じアカウントのメールだけ（ほかのチャットのメールも選べる）。選んでも開いているチャットは変わらない
const REPLY_SEARCH_RESULT_LIMIT = 100;
// このチャットのメールは最初に3件、「さらに表示」を押すたびに10件ずつ増やす
const CHAT_INITIAL_COUNT = 3;
const CHAT_MORE_STEP = 10;
// 場所に送信済みは無く、送ったメールは方向で選ぶ（メッセージ画面の検索と同じ。findBarFilter.ts）
const BOX_KEYS = (Object.keys(SEARCH_BOX_LABELS) as BoxKey[]).filter(k => k !== "sent");

export function ReplyTargetModal({ app }: { app: MailAppHook }) {
  const { selectedSender, replyToMessage, chatConfigs, checkInbox, checkArchive, checkSpam, checkTrash, checkSent } = app.state;
  const { safeBack, openEmailModal, chooseReplyTarget, clearReplyTarget, roomAccountEmail, roomDisplayName } = app.actions;
  const { allUniqueEmails, groupedEmails, contactDirectory, roomOfEmail, groupReplyPools } = app.computed;
  const account = selectedSender ? roomAccountEmail(selectedSender) : "";

  // 欄と∨で選んでいる条件（draft）と、「検索」で当てた条件（applied。結果はこれで出す）
  const [draft, setDraft] = useState<ReplySearch<BoxKey>>(() => ({
    // 送信済みは場所では選べないので常に通し、一覧に送信済みを出していないときは方向＝受信（今までの既定と同じ結果）
    keyword: "", targets: null, direction: checkSent ? "all" : "received",
    boxes: { inbox: checkInbox, archive: checkArchive, sent: true, spam: checkSpam, trash: checkTrash },
  }));
  const [applied, setApplied] = useState<ReplySearch<BoxKey> | null>(null);
  const [isServerSearching, setIsServerSearching] = useState(false);
  const [chatShown, setChatShown] = useState(CHAT_INITIAL_COUNT);
  const marks = useChoiceMarks();
  const canRun = !!draft.keyword.trim() && !!account && !isServerSearching;

  // 差出人と同じアカウントのメールだけ
  const accountEmails = useMemo(
    () => (allUniqueEmails as Email[]).filter(e => (e.accountId || app.auth.session?.user?.email || "").toLowerCase() === account.toLowerCase()),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- セッションのアドレスは開いている間は変わらない
    [allUniqueEmails, account],
  );
  const contactOf = useMemo(() => new Map(contactDirectory.map(c => [c.room, c])), [contactDirectory]);
  const roomLabel = (room: RoomKeyStr | undefined) => (room ? (contactOf.get(room)?.label || roomDisplayName(room)) : "");
  // Gmail から取り込んだメールも一覧に入るので、当てた条件のまま結果に出る
  const results = useMemo(() => (applied ? replySearchResults(accountEmails, applied, e => getSearchBoxInfo(e).key) : []), [applied, accountEmails]);

  // 「検索」ボタンか Enter で条件を当て、Gmail 本体も探す（差出人のアカウントの、選んだ対象。見つかったメールは一覧に入り、結果に出る）
  const runSearch = async () => {
    if (!canRun) return;
    const next = { ...draft, boxes: { ...draft.boxes } };
    setApplied(next);
    setIsServerSearching(true);
    try {
      await Promise.all(pickedOf(next.targets, REPLY_SEARCH_TARGETS).map(field => app.actions.searchServerSide(next.keyword, field, account)));
    } finally {
      setIsServerSearching(false);
    }
  };
  const kw = applied?.keyword.trim() || "";
  const pickedBoxes = BOX_KEYS.filter(k => draft.boxes[k]);

  if (!selectedSender) return null;
  const isGroup = chatConfigs[selectedSender]?.isGroup;
  const source = isGroup ? (groupReplyPools[selectedSender] || []) : (groupedEmails[selectedSender] || []);
  const currentMsgs = (source as Email[]).slice().sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());

  // 選択中の返信元が、下の一覧（このチャットの表示中のメール・検索結果）に無いときだけ、上に別に出す
  const shownResults = results.slice(0, REPLY_SEARCH_RESULT_LIMIT);
  const selectedOutside = replyToMessage && !currentMsgs.slice(0, chatShown).some(m => m.id === replyToMessage.id) && !(kw && shownResults.some(m => m.id === replyToMessage.id)) ? replyToMessage : null;

  const renderRow = (m: Email, showRoom: boolean) => {
    // 送信直後でまだ Gmail の ID が無いメール・読み込めていないメールは返信元にできない（スレッドと引用が作れないため）
    const selectable = !m.id.startsWith("fake-") || replyToMessage?.id === m.id;
    const room = roomOfEmail(m);
    const isCurrent = replyToMessage?.id === m.id;
    // 選択中の行を押すと解除する（入力欄の×と同じ後始末：引用・自動の件名を消す。宛先はそのまま）。解除では閉じない
    const pick = () => { if (isCurrent) { clearReplyTarget(); return; } chooseReplyTarget(m); safeBack(); };
    const text = (
      <>
        <div className="text-muted text-[11px] truncate">
          {new Date(m.date).toLocaleString("ja-JP")}{showRoom && room && room !== selectedSender ? `・${roomLabel(room)}` : ""}・{getSearchBoxInfo(m).name}
        </div>
        <div className="text-fg-2 truncate">{kw ? <HighlightText text={m.subject || m.snippet || "(件名なし)"} highlight={kw} /> : (m.subject || m.snippet || "(件名なし)")}</div>
        {!selectable && <div className="text-[11px] text-faint">送信直後・読み込めていないメールは選べません</div>}
      </>
    );
    // 選択の行の印を出さない設定：ラジオを出さず、今の返信元の行の背景を変える。行（「詳細」以外）を押すと選んで閉じる（2026-12-23 本人指示）
    if (!marks) return (
      <div key={m.id} className={`flex items-center gap-2 p-2 rounded-xl ${isCurrent ? choicePickedBg(true) : "hover:bg-hover"}`}>
        <button type="button" role="radio" aria-checked={isCurrent} disabled={!selectable} onClick={pick}
          className="flex-1 min-w-0 min-h-tap text-sm text-left rounded-xl focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40">
          {text}
        </button>
        <button onClick={() => openEmailModal(m)} className={`${FIELD_PICK_SHAPE} flex-shrink-0`}><span className={ROW_TITLE}>詳細</span><ChevronDown /></button>
      </div>
    );
    return (
      <div key={m.id} className="flex items-center gap-2 p-2 hover:bg-surface rounded">
        <div className="flex-1 min-w-0 text-sm">
          {text}
        </div>
        <button
          type="button" role="radio" aria-checked={isCurrent} aria-label="返信元にする"
          disabled={!selectable}
          onClick={pick}
          className={`${CHOICE_HIT} order-first`}
        >
          <RadioMark on={isCurrent} />
        </button>
        <button onClick={() => openEmailModal(m)} className={`${FIELD_PICK_SHAPE} flex-shrink-0`}><span className={ROW_TITLE}>詳細</span><ChevronDown /></button>
      </div>
    );
  };

  return (
    <div className="flex flex-col max-h-[80vh]">
      <SheetHeader title="返信元" onClose={safeBack} />
      {/* 上にこのチャットのメール（新しい順に3件と「さらに表示」）、境界線を挟んで下に検索と検索結果（2026-12-20 本人指示）。全体を一緒にスクロールする */}
      <div className="overflow-y-auto flex-1">
        <div className="px-2 pb-3 space-y-1">
          <p className="text-[11px] text-muted mt-1 mb-2 px-2 truncate">{account} のメールから選べます。選んでも開いているチャットは変わりません</p>
          {selectedOutside && (
            <>
              <div className="text-xs font-bold text-muted px-2 mb-1">選択中の返信元（押すと解除）</div>
              {renderRow(selectedOutside, true)}
            </>
          )}
          <div className="text-xs font-bold text-muted px-2 mb-1">このチャットのメール</div>
          {currentMsgs.slice(0, chatShown).map(m => renderRow(m, false))}
          {currentMsgs.length > chatShown && (
            <button onClick={() => setChatShown(n => n + CHAT_MORE_STEP)}
              className="w-full min-h-9 pointer-coarse:min-h-tap text-xs font-bold text-primary hover:bg-surface rounded">
              さらに表示（残り{currentMsgs.length - chatShown}件）
            </button>
          )}
          {currentMsgs.length === 0 && <div className="text-faint text-sm p-4 text-center">このチャットにはまだメッセージがありません</div>}
        </div>
        <div className="px-4 pt-3 pb-3 border-t border-line">
          <div className="text-xs font-bold text-muted mb-1">キーワード</div>
          <input
            type="text"
            enterKeyHint="search"
            aria-label="キーワード"
            value={draft.keyword}
            maxLength={MAX_KEYWORD_CHARS}
            onChange={(e) => setDraft({ ...draft, keyword: e.target.value })}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void runSearch(); } }}
            placeholder="ほかのチャットのメールを検索..."
            className={FIELD_INPUT}
          />
          {/* ∨の行（項目名が左・値が右）。狭い幅でも横3列のまま、値は…で省略して1行にする（2026-12-23 本人指示） */}
          <div className="mt-2 grid grid-cols-3 gap-2">
            <PickField hideValue label="対象" value={pickSummary(draft.targets, REPLY_SEARCH_TARGETS, t => REPLY_SEARCH_TARGET_LABELS[t])}
              footnote="選んだ対象のどれかに含むメールを探します">
              <CheckList<ReplySearchTarget> label="対象" options={REPLY_SEARCH_TARGETS.map(t => ({ value: t, label: REPLY_SEARCH_TARGET_LABELS[t] }))}
                picked={pickedOf(draft.targets, REPLY_SEARCH_TARGETS)} onToggle={(t) => setDraft({ ...draft, targets: togglePick(draft.targets, REPLY_SEARCH_TARGETS, t) })} />
            </PickField>
            <PickField hideValue label="場所" value={pickedBoxes.length === 0 ? "なし" : pickedBoxes.length === BOX_KEYS.length ? "すべて" : pickedBoxes.map(k => SEARCH_BOX_LABELS[k]).join("・")}
              footnote="送ったメールは方向で選びます">
              <CheckList<BoxKey> label="場所" options={BOX_KEYS.map(k => ({ value: k, label: SEARCH_BOX_LABELS[k] }))} picked={pickedBoxes}
                onToggle={(k) => setDraft({ ...draft, boxes: { ...draft.boxes, [k]: !draft.boxes[k] } })} />
            </PickField>
            <PickField hideValue label="方向" value={FIND_BAR_DIRECTION_CHOICES.find(([k]) => k === draft.direction)?.[1] ?? ""}>
              {(close) => <RadioGroup label="方向" value={draft.direction} options={FIND_BAR_DIRECTION_CHOICES.map(([value, label]) => ({ value, label }))}
                onChange={(v) => { setDraft({ ...draft, direction: v }); close(); }} />}
            </PickField>
          </div>
        </div>
        {kw && (
          <div className="px-2 pb-3 space-y-1">
            <div className="text-xs font-bold text-muted px-2 mb-1">検索結果 ({results.length}件)</div>
            {isServerSearching && <div className="text-center text-xs text-primary font-bold py-1 animate-pulse">Gmail から検索中...</div>}
            {shownResults.map(m => renderRow(m, true))}
            {results.length > REPLY_SEARCH_RESULT_LIMIT && <div className="text-[11px] text-faint px-2">ほか{results.length - REPLY_SEARCH_RESULT_LIMIT}件。語を足して絞り込んでください</div>}
            {results.length === 0 && !isServerSearching && <div className="text-faint text-xs p-2">見つかりませんでした</div>}
          </div>
        )}
      </div>
      {/* 検索ボタンは検索画面と同じく固定表示のまま中央。絞り込みも Gmail への検索も、このボタン（か Enter）を押したときだけ */}
      <SheetFooter>
        <Button onClick={() => { void runSearch(); }} disabled={!canRun}>{isServerSearching ? "検索中…" : "検索"}</Button>
      </SheetFooter>
    </div>
  );
}
