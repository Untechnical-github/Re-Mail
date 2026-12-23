"use client";

import { useState } from "react";
import type { MailAppHook } from "../hooks/useMailApp";
import { Button, CheckList, ChoiceMarksContext, FIELD_INPUT, IconButton, PickField, RadioGroup } from "./kit";
import { MAX_KEYWORD_CHARS } from "../lib/advancedConditions";
import {
  FIND_BAR_BOX_CHOICES, FIND_BAR_DIRECTION_CHOICES, FIND_BAR_TARGETS, FIND_BAR_TARGET_LABELS,
  canRunFindBar, findBarBoxesOf, findBarPickLabel, findBarTargetsOf, sameFindBarConditions, type FindBarConditions,
} from "../lib/findBarFilter";

const BOX_KEYS = FIND_BAR_BOX_CHOICES.map(([k]) => k);

// メッセージ画面の検索（README §14.4）。検索画面と同じ部品（大きな丸い欄・見出し＋∨[値]・中央の「検索」ボタン）で、
// 欄と∨で選んだ条件は「検索」ボタンか Enter で当てる（2026-12-20）。対象は件名・本文だけ（宛先名・アドレスでは探さない）。
// 当てた条件のまま Enter を押すと次の一致へ（Shift+Enter で前へ。今までどおり）
export function FindBar({ app, sticky }: { app: MailAppHook; sticky: boolean }) {
  const { state, actions, computed } = app;
  const applied: FindBarConditions = {
    keyword: state.findBarKeyword, subject: state.findBarSearchSubject, body: state.findBarSearchBody,
    boxes: state.findBarBoxFilter, direction: state.findBarDirection,
  };
  const [draft, setDraft] = useState<FindBarConditions>(applied);
  // 当てた条件が外から変わったら（検索結果から開いたときなど）入力もそれに合わせる
  const [seen, setSeen] = useState<FindBarConditions>(applied);
  if (!sameFindBarConditions(seen, applied)) { setSeen(applied); setDraft(applied); }

  const dirty = !sameFindBarConditions(draft, applied);
  const canRun = canRunFindBar(draft);
  const run = () => { if (canRun) actions.applyFindBar(draft); };
  const matches = computed.findBarMatches;
  const targets = findBarTargetsOf(draft);
  const boxes = findBarBoxesOf(draft);

  // 本文を取る状況を正直に出す（取れていない分・上限で対象外の古いメールがあるとき）
  const st = computed.findBarBodyStatus;
  const skip = st.skipped > 0 ? `新しい${st.limit}通までの本文を探しています（古い${st.skipped}通は探していません）` : "";
  const note = st.loading ? `本文を読み込んでいます（残り${st.pending}通）。読み込めた分から件数に入ります${skip ? `。${skip}` : ""}`
    : st.pending > 0 ? `${st.pending}通の本文を読み込めていません。少し待つと自動で読み込み直します（その分は件数に入っていません）${skip ? `。${skip}` : ""}`
    : skip;

  // メッセージ画面の一部なので、選択の行の印を出さない設定でも今のまま（印を出す。2026-12-23 本人指示）
  return (
    <ChoiceMarksContext.Provider value={true}>
    <div className={`px-3 py-2 bg-surface border-b border-line flex-shrink-0 cursor-default ${sticky ? "sticky rm-below-header z-20" : ""}`} onClick={(e) => e.stopPropagation()}>
      <div className="flex items-center gap-1">
        <input
          autoFocus
          type="text"
          enterKeyHint="search"
          aria-label="トークの中を検索"
          value={draft.keyword}
          maxLength={MAX_KEYWORD_CHARS}
          onChange={(e) => setDraft({ ...draft, keyword: e.target.value })}
          onKeyDown={(e) => {
            if (e.key !== "Enter" || e.nativeEvent.isComposing) return;
            e.preventDefault();
            if (dirty) run();
            else if (e.shiftKey) actions.goToPrevFindMatch(); else actions.goToNextFindMatch();
          }}
          placeholder="キーワードを入力..."
          className={`${FIELD_INPUT} flex-1`}
        />
        <span className="text-xs text-faint flex-shrink-0 min-w-[36px] text-center select-none tabular-nums">
          {matches.length > 0 ? `${state.findBarMatchIndex >= 0 ? state.findBarMatchIndex + 1 : "-"}/${matches.length}` : "0/0"}
        </span>
        <IconButton label="前の一致" onClick={() => actions.goToPrevFindMatch()} disabled={matches.length === 0}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><path d="M6 15l6-6 6 6" /></svg>
        </IconButton>
        <IconButton label="次の一致" onClick={() => actions.goToNextFindMatch()} disabled={matches.length === 0}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><path d="M6 9l6 6 6-6" /></svg>
        </IconButton>
        <IconButton label="検索を閉じる" onClick={() => actions.closeFindBar()}>
          <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="w-5 h-5"><path d="M6 6l12 12M18 6L6 18" /></svg>
        </IconButton>
      </div>
      {note && <div role="status" className="mt-1 px-1 text-[11px] text-muted">{note}</div>}
      {/* 条件は項目名が左・値が右の∨の行（検索画面と同じ PickField）。狭い幅でも横3列のまま、値は…で省略して1行にする（2026-12-23 本人指示）。場所に送信済みは無く、送ったメールは方向で選ぶ（検索・タブの条件と同じ） */}
      <div className="mt-2 grid grid-cols-3 gap-2">
        <PickField hideValue label="対象" value={findBarPickLabel(targets, FIND_BAR_TARGETS, t => FIND_BAR_TARGET_LABELS[t])}
          footnote="選んだ対象のどれかに含むものを探します">
          <CheckList label="対象" options={FIND_BAR_TARGETS.map(t => ({ value: t, label: FIND_BAR_TARGET_LABELS[t] }))} picked={targets}
            onToggle={(t) => setDraft({ ...draft, [t]: !draft[t] })} />
        </PickField>
        <PickField hideValue label="場所" value={boxes.length === 0 ? "送信済みだけ" : findBarPickLabel(boxes, BOX_KEYS, k => FIND_BAR_BOX_CHOICES.find(([b]) => b === k)?.[1] ?? k)}
          footnote="アーカイブ・迷惑・ゴミ箱を選ぶと、一覧の設定にかかわらずその場所のメールも探して出します。送ったメールは方向で選びます">
          <CheckList label="場所" options={FIND_BAR_BOX_CHOICES.map(([k, label]) => ({ value: k, label }))} picked={boxes}
            onToggle={(k) => setDraft({ ...draft, boxes: { ...draft.boxes, [k]: !draft.boxes[k] } })} />
        </PickField>
        <PickField hideValue label="方向" value={FIND_BAR_DIRECTION_CHOICES.find(([k]) => k === draft.direction)?.[1] ?? ""}>
          {(close) => <RadioGroup label="方向" value={draft.direction} options={FIND_BAR_DIRECTION_CHOICES.map(([value, label]) => ({ value, label }))}
            onChange={(d) => { setDraft({ ...draft, direction: d }); close(); }} />}
        </PickField>
      </div>
      <div className="mt-2 flex justify-center">
        <Button onClick={run} disabled={!canRun}>検索</Button>
      </div>
    </div>
    </ChoiceMarksContext.Provider>
  );
}
