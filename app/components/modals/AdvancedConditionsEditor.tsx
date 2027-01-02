import type { RefObject } from "react";
import { AddPillButton, CheckList, DatePicker, FIELD_INPUT, FIELD_SHAPE, PickField, RadioGroup } from "../kit";
import { ADVANCED_BOX_LABELS, placeChoices, MAX_KEYWORD_CHARS, MAX_TEXT_RULES, MAX_SEARCH_RECIPIENTS, parseRangeInput, dropInvertedEnd, type NumberRange, ATTACHMENT_KINDS, ATTACHMENT_KIND_LABELS, type AdvancedSet } from "../../lib/advancedConditions";
import { SEARCH_TARGET_LABELS, searchTargetChoices, SEARCH_MODE_LABELS, type SearchMode, type SearchTarget } from "../../lib/searchRun";
import { pickSummary, pickedOf, togglePick } from "../../lib/searchPick";
import type { KeywordSearch } from "../../lib/filterMatch";

// 検索とタブで共通の「詳細条件」の部品（README §14.7・§14.3）。以前の Re:Mail 独自フィルターの条件画面を、絞り込み用の部品にしたもの。
// Gmail のフィルターの条件画面（FilterTool。Gmail で表せる条件だけ）とは別。条件セット（AND）に場所・受け取ったアドレスも入る（2026-12-15。OR のセットごとに違う指定ができる）。

// タブの条件（OR）は、タブのモーダルの中で条件ごとに開閉する（2027-01-02 本人指示。kit の ConditionList）。検索は画面の中に展開する

type ThreeWay = "any" | "yes" | "no";
const toThree = (v: boolean | undefined): ThreeWay => (v === undefined ? "any" : v ? "yes" : "no");
const fromThree = (v: ThreeWay): boolean | undefined => (v === "any" ? undefined : v === "yes");
// 数字だけの入力欄の下限・上限（検索の宛先の人数。2026-12-16）。空の欄は既定値（下限0・上限 limit）として扱い、placeholder に出す。
// 数字以外は受け付けず、limit を超えた入力は limit に丸める（lib/advancedConditions.ts の parseRangeInput）。欄を離れたとき下限が上限を超えていたら、直前まで入力していた方を捨てる（知らせは出さない。2026-12-27 本人指示）
function NumberRangeField({ label, limit, value, onChange }: { label: string; limit: number; value: NumberRange | undefined; onChange: (v: NumberRange | undefined) => void }) {
  const put = (k: "min" | "max", text: string) => {
    const next: NumberRange = { ...value, [k]: parseRangeInput(text, limit) };
    if (next[k] === undefined) delete next[k];
    onChange(next.min === undefined && next.max === undefined ? undefined : next);
  };
  const leave = (k: "min" | "max") => { const fixed = dropInvertedEnd(value, k, limit); if (fixed !== value) onChange(fixed); };
  const field = `${FIELD_SHAPE} min-w-0 flex-1`;
  return (
    <div>
      <div className="text-xs font-bold text-muted mb-1">{label}</div>
      <div className="flex items-center gap-1.5 text-xs text-muted">
        <input type="text" inputMode="numeric" pattern="[0-9]*" aria-label={`${label}の下限`} placeholder="0" value={value?.min ?? ""} onChange={(e) => put("min", e.target.value)} onBlur={() => leave("min")} className={field} />
        <span>〜</span>
        <input type="text" inputMode="numeric" pattern="[0-9]*" aria-label={`${label}の上限`} placeholder={String(limit)} value={value?.max ?? ""} onChange={(e) => put("max", e.target.value)} onBlur={() => leave("max")} className={field} />
      </div>
    </div>
  );
}

// ---- 検索画面の条件（README §14.7。2026-12-16 の本人の指示で作り替え）。どの項目も見出しの下に∨[値] を置き、押すとモーダルの上のモーダルで選ぶ ----
// 問わない・はい・いいえの項目（リンク・添付ファイル・転送・返信・メーリングリスト経由）は選択肢の左にラジオボタン（選ぶと閉じる）。
// 場所・方向・未読／既読・形式・宛先の役割・添付の種類は選択肢の左にチェックボックスで複数選び、全部選んだら [すべて]（条件にしない。既定）。
// 添付ファイルを「あり」にしたときだけ、その下に添付の種類を出す。添付ファイル名はキーワードの対象（添付ファイル名）で探す。差出人のドメインは出さない。
// カテゴリ・スター・重要マーク・カレンダーの招待は出さない（タブの条件で選ぶ）

// ラジオで選ぶ3択（問わない／はい／いいえ）の∨
function ThreeWayPick({ label, value, onChange, yesLabel, noLabel }: { label: string; value: boolean | undefined; onChange: (v: boolean | undefined) => void; yesLabel: string; noLabel: string }) {
  const options = [{ value: "any" as const, label: "問わない" }, { value: "yes" as const, label: yesLabel }, { value: "no" as const, label: noLabel }];
  const cur = toThree(value);
  return (
    <PickField label={label} value={options.find(o => o.value === cur)!.label}>
      {(close) => <RadioGroup label={label} value={cur} options={options} onChange={(v) => { onChange(fromThree(v)); close(); }} />}
    </PickField>
  );
}

// チェックボックスで複数選ぶ∨（current は null なら全部。選び終わりの値は呼ぶ側で条件の形に直す）
export function MultiPick<T extends string>({ label, all, labels, current, onChange }: { label: string; all: readonly T[]; labels: Record<T, string>; current: T[] | null; onChange: (v: T[] | null) => void }) {
  return (
    <PickField label={label} value={pickSummary(current, all, x => labels[x])}>
      <CheckList label={label} options={all.map(v => ({ value: v, label: labels[v] }))} picked={pickedOf(current, all)} onToggle={(v) => onChange(togglePick(current, all, v))} />
    </PickField>
  );
}

// 2つのうちの選択（方向・未読／既読・形式）：両方なら undefined、片方ならその値
const one = <T,>(v: T | undefined): T[] | null => (v === undefined ? null : [v]);
const fromOne = <T,>(p: T[] | null): T | undefined => (p && p.length === 1 ? p[0] : undefined);
const DIRECTIONS = ["received", "sent"] as const;
const READ_STATES = ["unread", "read"] as const;
const FORMATS = ["html", "text"] as const;
const ROLES = ["to", "cc", "bcc"] as const;

// 検索画面とタブの条件で同じ、キーワードの欄と、その下の∨[対象]・∨[含む／含まない]（2026-12-18 に部品にした。検索画面の元のまま）。
// enterKeyHint="search" が無いと、Android のキーボードは Enter を「次へ」として扱い、次の入力欄（宛先の人数）へフォーカスを移してしまう（2026-12-17）。
// 対象は null なら全部（pickedOf / togglePick）
// onDelete があるときは欄の右に削除（検索でキーワードを2つ以上にしたとき。フィルターのキーワードと同じ見た目。2027-01-02）
export function SearchKeywordBlock({ keyword, onKeyword, targetPick, onTargetPick, mode, onMode, inputRef, onEnter, onDelete }: {
  keyword: string; onKeyword: (v: string) => void; targetPick: SearchTarget[] | null; onTargetPick: (v: SearchTarget[] | null) => void;
  mode: SearchMode; onMode: (v: SearchMode) => void; inputRef?: RefObject<HTMLInputElement | null>; onEnter?: () => void; onDelete?: () => void;
}) {
  const targetChoices = searchTargetChoices();
  const targets = pickedOf(targetPick, targetChoices);
  return (
    <div>
      <div className="flex items-center gap-2">
        <input ref={inputRef} type="text" enterKeyHint="search" value={keyword} maxLength={MAX_KEYWORD_CHARS} onChange={(e) => onKeyword(e.target.value)}
          onKeyDown={onEnter ? (e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); onEnter(); } } : undefined}
          placeholder="キーワード" aria-label="キーワード" className={`${FIELD_INPUT} flex-1`} />
        {onDelete && (
          <button type="button" aria-label="このキーワードを削除" title="このキーワードを削除" onClick={onDelete}
            className="w-12 h-12 inline-flex items-center justify-center rounded-full flex-shrink-0 transition hover:bg-hover text-fg-2 hover:text-fg">
            <svg aria-hidden="true" viewBox="0 0 20 20" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 5l10 10M15 5L5 15" /></svg>
          </button>
        )}
      </div>
      <div className="mt-4 space-y-4">
        <PickField label="対象" value={pickSummary(targetPick, targetChoices, t => SEARCH_TARGET_LABELS[t])} >
          <CheckList label="対象" options={targetChoices.map(t => ({ value: t, label: SEARCH_TARGET_LABELS[t] }))} picked={targets} onToggle={(t) => onTargetPick(togglePick(targetPick, targetChoices, t))} />
        </PickField>
        <PickField label="含む／含まない" value={SEARCH_MODE_LABELS[mode]}>
          {(close) => <RadioGroup label="含む／含まない" value={mode} options={(["contains", "not_contains"] as const).map(m => ({ value: m, label: SEARCH_MODE_LABELS[m] }))} onChange={(m) => { onMode(m); close(); }} />}
        </PickField>
      </div>
    </div>
  );
}

export function SearchConditionForm({ value, onChange }: { value: AdvancedSet; onChange: (v: AdvancedSet) => void }) {
  const set = <K extends keyof AdvancedSet>(k: K, v: AdvancedSet[K] | undefined) => {
    const next = { ...value };
    if (v === undefined) delete next[k]; else next[k] = v;
    onChange(next);
  };
  const places = placeChoices(value.boxes);
  const unread = value.isUnread === undefined ? undefined : value.isUnread ? "unread" as const : "read" as const;
  return (
    <div className="space-y-4">
      <div className="grid grid-cols-1 gap-3">
        {/* 場所：選ばない（[]）と全部は同じ（すべての場所） */}
        <MultiPick label="場所" all={places} labels={ADVANCED_BOX_LABELS} current={value.boxes?.length ? value.boxes.filter(b => places.includes(b)) : null}
          onChange={(p) => set("boxes", p ?? [])} />
        <MultiPick label="方向" all={DIRECTIONS} labels={{ received: "受信", sent: "送信" }} current={one(value.direction)} onChange={(p) => set("direction", fromOne(p))} />
      <div>
        {/* 開始日・終了日の∨の行（項目名は行の左）。狭い幅でも横2列のまま、日付は…で省略して1行にする（2026-12-23 本人指示） */}
        <div className="grid grid-cols-2 gap-2">
          <DatePicker label="開始日" value={value.dateRange?.from || ""} onChange={(v) => set("dateRange", { ...value.dateRange, from: v || undefined })} />
          <DatePicker label="終了日" value={value.dateRange?.to || ""} onChange={(v) => set("dateRange", { ...value.dateRange, to: v || undefined })} />
        </div>
      </div>
        <MultiPick label="未読・既読" all={READ_STATES} labels={{ unread: "未読", read: "既読" }} current={one(unread)} onChange={(p) => { const v = fromOne(p); set("isUnread", v === undefined ? undefined : v === "unread"); }} />
        <MultiPick label="形式" all={FORMATS} labels={{ html: "HTML", text: "テキスト" }} current={one(value.format)} onChange={(p) => set("format", fromOne(p))} />
        <ThreeWayPick label="リンク" value={value.hasLink} onChange={(v) => set("hasLink", v)} yesLabel="含む" noLabel="含まない" />
        <ThreeWayPick label="添付ファイル" value={value.hasAttachment} yesLabel="あり" noLabel="なし"
          onChange={(v) => {
            // 「あり」でなくなったら、その下の種類も外す（見えない条件を残さない）
            const next = { ...value };
            if (v === undefined) delete next.hasAttachment; else next.hasAttachment = v;
            if (v !== true) { delete next.attachmentTypes; }
            onChange(next);
          }} />
        {value.hasAttachment === true && (
          <>
            <MultiPick label="添付の種類" all={ATTACHMENT_KINDS} labels={ATTACHMENT_KIND_LABELS} current={value.attachmentTypes?.length ? value.attachmentTypes : null} onChange={(p) => set("attachmentTypes", p ?? undefined)} />
          </>
        )}
        <ThreeWayPick label="転送メール" value={value.isForward} onChange={(v) => set("isForward", v)} yesLabel="はい" noLabel="いいえ" />
        <ThreeWayPick label="返信メール" value={value.isReply} onChange={(v) => set("isReply", v)} yesLabel="はい" noLabel="いいえ" />
        <ThreeWayPick label="メーリングリスト経由" value={value.isMailingList} onChange={(v) => set("isMailingList", v)} yesLabel="はい" noLabel="いいえ" />
        <MultiPick label="宛先の役割" all={ROLES} labels={{ to: "To", cc: "Cc", bcc: "Bcc" }} current={value.recipientRoles?.length ? value.recipientRoles : null} onChange={(p) => set("recipientRoles", p ?? undefined)} />
      </div>
      <NumberRangeField label="宛先の人数" limit={MAX_SEARCH_RECIPIENTS} value={value.recipientCount} onChange={(r) => set("recipientCount", r)} />
    </div>
  );
}


// ---- タブの条件（README §14.3。2026-12-18 本人指示で検索画面と全く同じにした） ----
// 検索画面と同じ部品（SearchKeywordBlock・SearchConditionForm）で、条件の顔ぶれ・並び・見た目が同じ。
// 違うのは、検索の「アドレス」（送受信したアドレス）に当たる「受け取ったアドレス」を同じ位置・同じ見た目で出すことだけ（タブは受け取ったメールのアドレスで絞る）。
// 検索の「タブ」の欄は出さない（タブの条件の中にタブを選ぶ意味が無い）。タブの名前・条件の追加（OR）はタブの画面（TabEdit）にある
export function TabConditionForm({ value, onChange, ownAddressOptions }: {
  value: AdvancedSet; onChange: (v: AdvancedSet) => void; ownAddressOptions?: string[];
}) {
  // キーワードの欄（1つ目は keywordSearch、2つ目からは extraKeywords。2027-01-02 本人指示で＋を付けた）。
  // 入力中は空の欄も残し、保存では落として詰める（TabEdit の cleanConditionSet）。対象は空なら全部
  const keywords: KeywordSearch[] = [value.keywordSearch ?? { keyword: "", targets: [], mode: "contains" }, ...(value.extraKeywords || [])];
  const putKeywords = (list: KeywordSearch[]) => {
    const { keywordSearch: _old, extraKeywords: _extra, ...rest } = value; // eslint-disable-line @typescript-eslint/no-unused-vars -- 置き換える
    const [first, ...more] = list;
    const blank = !first || (first.keyword === "" && first.targets.length === 0 && first.mode === "contains");
    onChange({ ...rest, ...(blank && more.length === 0 ? {} : { keywordSearch: first }), ...(more.length > 0 ? { extraKeywords: more } : {}) });
  };
  const patch = (i: number, p: { keyword?: string; targets?: SearchTarget[] | null; mode?: SearchMode }) =>
    putKeywords(keywords.map((k, j) => j !== i ? k : { keyword: p.keyword ?? k.keyword, targets: p.targets !== undefined ? (p.targets ?? []) : k.targets, mode: p.mode ?? k.mode }));
  // ＋は前の欄に入力があり、上限（1つ目を含め MAX_TEXT_RULES）に達していないときだけ
  const canAdd = keywords.length < MAX_TEXT_RULES && keywords[keywords.length - 1].keyword.trim().length > 0;
  const own = [...new Set([...(ownAddressOptions || []), ...(value.ownAddresses || [])])];
  const ownPick = value.ownAddresses?.length ? value.ownAddresses : null;
  return (
    <div className="space-y-4">
      {keywords.map((k, i) => (
        <SearchKeywordBlock key={i} keyword={k.keyword} targetPick={k.targets.length ? k.targets : null} mode={k.mode}
          onKeyword={(keyword) => patch(i, { keyword })} onTargetPick={(targets) => patch(i, { targets })} onMode={(mode) => patch(i, { mode })}
          onDelete={keywords.length > 1 ? () => putKeywords(keywords.filter((_, j) => j !== i)) : undefined} />
      ))}
      <AddPillButton label="キーワードを追加" disabled={!canAdd} onClick={() => putKeywords([...keywords, { keyword: "", targets: [], mode: "contains" }])} />
      <div className="border-t border-line" />
      {own.length > 1 && (
        <PickField label="アドレス" value={pickSummary(ownPick, own, a => a)}>
          <CheckList label="アドレス" picked={pickedOf(ownPick, own)} onToggle={(a) => { const p = togglePick(ownPick, own, a); const { ownAddresses: _o, ...rest } = value; onChange(p ? { ...rest, ownAddresses: p } : rest); // eslint-disable-line @typescript-eslint/no-unused-vars -- 置き換える
           }}
            options={own.map(a => ({ value: a, label: a }))} />
        </PickField>
      )}
      <SearchConditionForm value={value} onChange={onChange} />
    </div>
  );
}
