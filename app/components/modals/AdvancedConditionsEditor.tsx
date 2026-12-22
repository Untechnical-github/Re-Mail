import type { ReactNode, RefObject } from "react";
import { CheckList, CollapsibleSection, DatePicker, FIELD_INPUT, FIELD_SHAPE, IconButton, PickField, RadioGroup, SettingsGroup, SettingsRow } from "../kit";
import { ACTION_BAR_ICON, TrashIcon } from "../ui";
import type { TextField, TextRule } from "../../lib/filterMatch";
import { TEXT_FIELD_LABELS } from "../../lib/filterSummary";
import { ADVANCED_BOX_LABELS, placeChoices, MAX_KEYWORD_CHARS, MAX_SEARCH_RECIPIENTS, parseRangeInput, rangeInverted, type NumberRange, ATTACHMENT_KINDS, ATTACHMENT_KIND_LABELS, summarizeAdvancedSet, type AdvancedSet } from "../../lib/advancedConditions";
import { SEARCH_TARGET_LABELS, searchTargetChoices, SEARCH_MODE_LABELS, type SearchMode, type SearchTarget } from "../../lib/searchRun";
import { pickSummary, pickedOf, togglePick } from "../../lib/searchPick";

// 検索とタブで共通の「詳細条件」の部品（README §14.7・§14.3）。以前の Re:Mail 独自フィルターの条件画面を、絞り込み用の部品にしたもの。
// Gmail のフィルターの条件画面（FilterTool。Gmail で表せる条件だけ）とは別。条件セット（AND）に場所・受け取ったアドレスも入る（2026-12-15。OR のセットごとに違う指定ができる）。

// 条件セットの追加はタブのモーダルの中で下に展開し（2026-12-22 本人指示。フィルターの条件と同じ CollapsibleSection）、編集はタブのモーダルの上に別のモーダルを出す。検索は画面の中に展開する

type ThreeWay = "any" | "yes" | "no";
const toThree = (v: boolean | undefined): ThreeWay => (v === undefined ? "any" : v ? "yes" : "no");
const fromThree = (v: ThreeWay): boolean | undefined => (v === "any" ? undefined : v === "yes");
// キーワードの欄と、その下の対象・含む／含まないの選択（フィルター・タブのテキスト条件。README §14.7）。
// 欄の右には呼ぶ側のボタン（テキスト条件なら削除）を置く。欄は高さ48px・文字16px、選択も同じ高さ
export function KeywordFields<F extends string>({ keyword, onKeyword, field, onField, fieldOptions, mode, onMode, trailing, inputRef, onEnter, className }: {
  keyword: string; onKeyword: (v: string) => void;
  field: F; onField: (v: F) => void; fieldOptions: readonly { value: F; label: string }[];
  mode: "contains" | "not_contains"; onMode: (v: "contains" | "not_contains") => void;
  trailing?: ReactNode; inputRef?: RefObject<HTMLInputElement | null>; onEnter?: () => void; className?: string;
}) {
  return (
    <div className={className}>
      <div className="flex items-center gap-2">
        <input ref={inputRef} type="text" value={keyword} maxLength={MAX_KEYWORD_CHARS} onChange={(e) => onKeyword(e.target.value)}
          onKeyDown={onEnter ? (e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); onEnter(); } } : undefined}
          placeholder="キーワードを入力..." aria-label="キーワード" className={`${FIELD_INPUT} flex-1`} />
        {trailing}
      </div>
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <PickField heading={false} label="対象" className="flex-1 min-w-[8rem]" value={fieldOptions.find(o => o.value === field)?.label || field}>
          {(close) => <RadioGroup label="対象" value={field} options={fieldOptions} onChange={(v) => { onField(v); close(); }} />}
        </PickField>
        <PickField heading={false} label="含む／含まない" className="w-36 flex-shrink-0" value={mode === "contains" ? "含む" : "含まない"}>
          {(close) => <RadioGroup label="含む／含まない" value={mode} options={[{ value: "contains", label: "含む" }, { value: "not_contains", label: "含まない" }]} onChange={(v) => { onMode(v); close(); }} />}
        </PickField>
      </div>
    </div>
  );
}

// テキスト条件の行（キーワード・対象・含む／含まない・削除）。フィルター・タブで同じ部品（検索のキーワードの欄は 2026-12-16 から SearchModal で∨の複数選択）
export function TextRulesEditor({ rules, onChange, fieldOptions, title = "テキスト条件" }: {
  rules: TextRule[]; onChange: (r: TextRule[]) => void;
  // その行で選べる対象（以前の項目のまま開いた語は、その項目も選べるようにする）
  fieldOptions?: (current: TextField) => TextField[];
  title?: string;
}) {
  const fields = fieldOptions ?? (() => Object.keys(TEXT_FIELD_LABELS) as TextField[]);
  const update = (i: number, u: Partial<TextRule>) => onChange(rules.map((r, j) => (j === i ? { ...r, ...u } : r)));
  return (
    <div>
      <div className="mb-1.5">
        <span className="text-xs font-bold text-muted">{title}</span>
      </div>
      <div className="space-y-3">
        {rules.map((rule, i) => (
          <KeywordFields key={i} keyword={rule.keyword} onKeyword={(keyword) => update(i, { keyword })}
            field={rule.field} onField={(field) => update(i, { field })} fieldOptions={fields(rule.field).map(f => ({ value: f, label: TEXT_FIELD_LABELS[f] }))}
            mode={rule.mode} onMode={(mode) => update(i, { mode })}
            trailing={
              <button type="button" aria-label="この条件を削除" title="この条件を削除" onClick={() => onChange(rules.filter((_, j) => j !== i))}
                className="w-11 h-11 inline-flex items-center justify-center rounded-full text-faint hover:text-fg hover:bg-hover flex-shrink-0">
                <svg aria-hidden="true" viewBox="0 0 20 20" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 5l10 10M15 5L5 15" /></svg>
              </button>} />
        ))}
      </div>
    </div>
  );
}

// 数字だけの入力欄の下限・上限（検索の宛先の人数。2026-12-16）。空の欄は既定値（下限0・上限 limit）として扱い、placeholder に出す。
// 数字以外は受け付けず、limit を超えた入力は limit に丸める（lib/advancedConditions.ts の parseRangeInput）。下限が上限を超えたら欄の下で伝える（「検索」は押せない）
function NumberRangeField({ label, unit, limit, value, onChange }: { label: string; unit: string; limit: number; value: NumberRange | undefined; onChange: (v: NumberRange | undefined) => void }) {
  const put = (k: "min" | "max", text: string) => {
    const next: NumberRange = { ...value, [k]: parseRangeInput(text, limit) };
    if (next[k] === undefined) delete next[k];
    onChange(next.min === undefined && next.max === undefined ? undefined : next);
  };
  const field = `${FIELD_SHAPE} w-24`;
  return (
    <div>
      <div className="text-xs font-bold text-muted mb-1">{label}（{unit}。0〜{limit}）</div>
      <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted">
        <input type="text" inputMode="numeric" pattern="[0-9]*" aria-label={`${label}の下限`} placeholder="0" value={value?.min ?? ""} onChange={(e) => put("min", e.target.value)} className={field} />
        <span>〜</span>
        <input type="text" inputMode="numeric" pattern="[0-9]*" aria-label={`${label}の上限`} placeholder={String(limit)} value={value?.max ?? ""} onChange={(e) => put("max", e.target.value)} className={field} />
        <span>{unit}</span>
      </div>
      {rangeInverted(value, limit) && <div role="alert" className="text-[11px] text-danger-fg mt-1">下限が上限を超えています。下限を上限以下にすると「検索」を押せます</div>}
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
function MultiPick<T extends string>({ label, all, labels, current, onChange, footnote }: { label: string; all: readonly T[]; labels: Record<T, string>; current: T[] | null; onChange: (v: T[] | null) => void; footnote?: string }) {
  return (
    <PickField label={label} value={pickSummary(current, all, x => labels[x])} footnote={footnote}>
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
export function SearchKeywordBlock({ keyword, onKeyword, targetPick, onTargetPick, mode, onMode, inputRef, onEnter }: {
  keyword: string; onKeyword: (v: string) => void; targetPick: SearchTarget[] | null; onTargetPick: (v: SearchTarget[] | null) => void;
  mode: SearchMode; onMode: (v: SearchMode) => void; inputRef?: RefObject<HTMLInputElement | null>; onEnter?: () => void;
}) {
  const targetChoices = searchTargetChoices();
  const targets = pickedOf(targetPick, targetChoices);
  return (
    <div>
      <div className="text-xs font-bold text-muted mb-1">キーワード</div>
      <input ref={inputRef} type="text" enterKeyHint="search" value={keyword} maxLength={MAX_KEYWORD_CHARS} onChange={(e) => onKeyword(e.target.value)}
        onKeyDown={onEnter ? (e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); onEnter(); } } : undefined}
        placeholder="キーワードを入力..." aria-label="キーワード" className={FIELD_INPUT} />
      <div className="mt-2 flex flex-wrap items-center gap-1.5">
        <PickField heading={false} label="対象" className="flex-1 min-w-[8rem]" value={pickSummary(targetPick, targetChoices, t => SEARCH_TARGET_LABELS[t])}
          footnote="選んだ対象のどれかに含む（含まないなら、どれにも含まない）ものを出します">
          <CheckList label="対象" options={targetChoices.map(t => ({ value: t, label: SEARCH_TARGET_LABELS[t] }))} picked={targets} onToggle={(t) => onTargetPick(togglePick(targetPick, targetChoices, t))} />
        </PickField>
        <PickField heading={false} label="含む／含まない" className="w-36 flex-shrink-0" value={SEARCH_MODE_LABELS[mode]}>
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
          onChange={(p) => set("boxes", p ?? [])} footnote="初めは一覧に出している場所とアーカイブ。全部選ぶと、すべての場所（送信済みも）" />
        <MultiPick label="方向" all={DIRECTIONS} labels={{ received: "受信", sent: "送信" }} current={one(value.direction)} onChange={(p) => set("direction", fromOne(p))}
          footnote="受信／送信の片方だけにすると、ほかの条件もそのメールだけに当てます（「相手」は受信なら差出人、送信なら宛先）" />
      <div>
        <div className="text-xs font-bold text-muted mb-1">期間（方向が受信なら受け取った期間、送信なら送った期間。入れなければ指定なし）</div>
        <div className="flex flex-nowrap items-center gap-2">
          <DatePicker label="開始日" className="flex-1 min-w-0" value={value.dateRange?.from || ""} onChange={(v) => set("dateRange", { ...value.dateRange, from: v || undefined })} />
          <span className="text-xs text-faint flex-shrink-0">〜</span>
          <DatePicker label="終了日" className="flex-1 min-w-0" value={value.dateRange?.to || ""} onChange={(v) => set("dateRange", { ...value.dateRange, to: v || undefined })} />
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
            <MultiPick label="添付の種類" all={ATTACHMENT_KINDS} labels={ATTACHMENT_KIND_LABELS} current={value.attachmentTypes?.length ? value.attachmentTypes : null} onChange={(p) => set("attachmentTypes", p ?? undefined)}
              footnote="選んだ種類のどれかの添付があるメール。全部選ぶと種類を問わない" />
          </>
        )}
        <ThreeWayPick label="転送メール" value={value.isForward} onChange={(v) => set("isForward", v)} yesLabel="はい" noLabel="いいえ" />
        <ThreeWayPick label="返信メール" value={value.isReply} onChange={(v) => set("isReply", v)} yesLabel="はい" noLabel="いいえ" />
        <ThreeWayPick label="メーリングリスト経由" value={value.isMailingList} onChange={(v) => set("isMailingList", v)} yesLabel="はい" noLabel="いいえ" />
        <MultiPick label="宛先の役割" all={ROLES} labels={{ to: "To", cc: "Cc", bcc: "Bcc" }} current={value.recipientRoles?.length ? value.recipientRoles : null} onChange={(p) => set("recipientRoles", p ?? undefined)}
          footnote="受信は自分がいた欄、送信は相手がいる欄。受信の Bcc は「To にも Cc にも自分がいない」もの（Bcc・メーリングリスト・自動転送など）。送信の Bcc は自分が Bcc を付けて送ったもの" />
      </div>
      <NumberRangeField label="宛先の人数" unit="人" limit={MAX_SEARCH_RECIPIENTS} value={value.recipientCount} onChange={(r) => set("recipientCount", r)} />
      <div className="text-[11px] text-faint">添付・返信・転送・形式・リンクは、本文を読み込んだメールだけで判定します（「検索」を押したときに必要な分を読み込みます）。メーリングリストは、分からない古いメールには一致させません</div>
    </div>
  );
}


// ---- タブの条件（README §14.3。2026-12-18 本人指示で検索画面と全く同じにした） ----
// 検索画面と同じ部品（SearchKeywordBlock・SearchConditionForm）で、条件の顔ぶれ・並び・見た目が同じ。
// 違うのは、検索の「アドレス」（送受信したアドレス）に当たる「受け取ったアドレス」を同じ位置・同じ見た目で出すことだけ（タブは受け取ったメールのアドレスで絞る）。
// 検索の「タブ」の欄は出さない（タブの条件の中にタブを選ぶ意味が無い）。タブの名前・条件セットの追加（OR）はタブの画面（TabEdit）にある
export function TabConditionForm({ value, onChange, ownAddressOptions }: {
  value: AdvancedSet; onChange: (v: AdvancedSet) => void; ownAddressOptions?: string[];
}) {
  const k = value.keywordSearch;
  const putKeyword = (next: { keyword: string; targets: SearchTarget[] | null; mode: SearchMode }) => {
    const { keywordSearch: _old, ...rest } = value; // eslint-disable-line @typescript-eslint/no-unused-vars -- 置き換える
    onChange(next.keyword === "" && next.targets === null && next.mode === "contains" ? rest
      : { ...rest, keywordSearch: { keyword: next.keyword, targets: next.targets ?? [], mode: next.mode } });
  };
  const targetPick = k?.targets.length ? k.targets : null;
  const own = [...new Set([...(ownAddressOptions || []), ...(value.ownAddresses || [])])];
  const ownPick = value.ownAddresses?.length ? value.ownAddresses : null;
  return (
    <div className="space-y-4">
      <SearchKeywordBlock keyword={k?.keyword || ""} targetPick={targetPick} mode={k?.mode || "contains"}
        onKeyword={(keyword) => putKeyword({ keyword, targets: targetPick, mode: k?.mode || "contains" })}
        onTargetPick={(targets) => putKeyword({ keyword: k?.keyword || "", targets, mode: k?.mode || "contains" })}
        onMode={(mode) => putKeyword({ keyword: k?.keyword || "", targets: targetPick, mode })} />
      {own.length > 1 && (
        <PickField label="アドレス" value={pickSummary(ownPick, own, a => a)} footnote="選んだアドレスで受け取ったメールだけを出します">
          <CheckList label="アドレス" picked={pickedOf(ownPick, own)} onToggle={(a) => { const p = togglePick(ownPick, own, a); const { ownAddresses: _o, ...rest } = value; onChange(p ? { ...rest, ownAddresses: p } : rest); // eslint-disable-line @typescript-eslint/no-unused-vars -- 置き換える
           }}
            options={own.map(a => ({ value: a, label: a }))} />
        </PickField>
      )}
      <SearchConditionForm value={value} onChange={onChange} />
    </div>
  );
}

// 条件セットの一覧（OR。タブの条件の画面）。セットごとの要約（場所・受け取ったアドレスも）と、編集・削除・追加。
// 追加はフィルターの条件と同じ開閉の見出し（CollapsibleSection）で下に展開し、中に addForm（入力中のセットの条件）を出す（2026-12-22 本人指示でモーダルから変更）
export function ConditionSetList({ sets, onEdit, onDelete, max, adding, onToggleAdd, addForm }: {
  sets: AdvancedSet[]; onEdit: (i: number) => void; onDelete: (i: number) => void; max: number;
  adding: boolean; onToggleAdd: () => void; addForm: ReactNode;
}) {
  const full = sets.length >= max;
  return (
    <div className="mt-6">
      {/* 設定画面と同じグループ化リスト。行を押すと条件のモーダル（∨）、右の削除は別のボタン */}
      {sets.length > 0 && (
        <SettingsGroup title="条件セット" className="mb-3">
          {sets.map((s, i) => (
            <div key={i} className="flex items-center">
              <SettingsRow className="flex-1 min-w-0" indicator="modal" onClick={() => onEdit(i)}
                title={summarizeAdvancedSet(s)} desc={i > 0 ? "または" : undefined} />
              <IconButton label="この条件セットを削除" onClick={() => onDelete(i)} className="mr-2 flex-shrink-0 text-danger-fg hover:text-danger-fg">
                <TrashIcon className={ACTION_BAR_ICON} />
              </IconButton>
            </div>
          ))}
        </SettingsGroup>
      )}
      <CollapsibleSection title="条件セットを追加" icon="plus" color="purple" open={adding && !full} onToggle={onToggleAdd} disabled={full}
        desc={full ? `条件セットは${max}個までです` : sets.length === 0 ? "条件セットはありません" : "もう1つ条件セットを足します（または）"}>
        {addForm}
      </CollapsibleSection>
      <p className="px-4 mt-1.5 text-xs text-faint leading-relaxed">いずれか1つに一致すれば対象になります（OR）。場所・受け取ったアドレスもセットごとに指定します</p>
    </div>
  );
}
