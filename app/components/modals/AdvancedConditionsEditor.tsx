import type { ReactNode, RefObject } from "react";
import { Button, Checkbox, DatePicker, FIELD_INPUT, MultiPickRow, Select } from "../kit";
import type { FindBarBoxKey, TextField, TextRule } from "../../lib/filterMatch";
import { TEXT_FIELD_LABELS } from "../../lib/filterSummary";
import { ADVANCED_BOX_LABELS, placeChoices, MAX_TEXT_RULES, MAX_KEYWORD_CHARS, MAX_SEARCH_RECIPIENTS, MAX_SEARCH_SIZE_MB, parseRangeInput, rangeInverted, type NumberRange, DATE_PRESETS, DATE_PRESET_LABELS, ATTACHMENT_KINDS, ATTACHMENT_KIND_LABELS, MAIL_CATEGORIES, MAIL_CATEGORY_LABELS, summarizeAdvancedSet, type AdvancedSet } from "../../lib/advancedConditions";
import type { AttachmentKind, DatePreset, MailCategory } from "../../lib/filterMatch";

// 検索とタブで共通の「詳細条件」の部品（README §14.7・§14.3）。以前の Re:Mail 独自フィルターの条件画面を、絞り込み用の部品にしたもの。
// Gmail のフィルターの条件画面（FilterTool。Gmail で表せる条件だけ）とは別。条件セット（AND）に場所・受け取ったアドレスも入る（2026-12-15。OR のセットごとに違う指定ができる）。
// 条件セットの一覧・編集の画面の移り変わりは使う側（タブは設定の中の画面、検索は画面の中に展開）が持つ

type ThreeWay = "any" | "yes" | "no";
const pill = (on: boolean) => `inline-flex items-center min-h-9 pointer-coarse:min-h-tap px-3 rounded-full ${on ? "bg-primary text-white" : "bg-surface-2 text-muted hover:bg-surface"}`;
const toThree = (v: boolean | undefined): ThreeWay => (v === undefined ? "any" : v ? "yes" : "no");
const fromThree = (v: ThreeWay): boolean | undefined => (v === "any" ? undefined : v === "yes");
const toggleIn = <T,>(list: T[] | undefined, x: T): T[] | undefined => {
  const cur = list || [];
  const next = cur.includes(x) ? cur.filter(y => y !== x) : [...cur, x];
  return next.length > 0 ? next : undefined;
};

function ThreeWayToggle({ label, value, onChange, yesLabel, noLabel }: { label: string; value: ThreeWay; onChange: (v: ThreeWay) => void; yesLabel: string; noLabel: string }) {
  return (
    <div>
      <div className="text-xs font-bold text-muted mb-1">{label}</div>
      <div className="flex flex-wrap gap-1.5 text-xs font-bold">
        <button type="button" onClick={() => onChange("any")} className={pill(value === "any")}>問わない</button>
        <button type="button" onClick={() => onChange("yes")} className={pill(value === "yes")}>{yesLabel}</button>
        <button type="button" onClick={() => onChange("no")} className={pill(value === "no")}>{noLabel}</button>
      </div>
    </div>
  );
}

// キーワードの欄と、その下の対象・含む／含まないの選択（検索・フィルター・タブで共通。README §14.7）。
// 欄の右には呼ぶ側のボタン（検索なら「検索」、テキスト条件なら削除）を置く。欄は高さ48px・文字16px、選択も同じ高さ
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
        <Select size="field" label="対象" className="flex-1 min-w-[8rem]" value={field} onChange={onField} options={fieldOptions} />
        <Select size="field" label="含む／含まない" className="w-32 flex-shrink-0" value={mode} onChange={onMode}
          options={[{ value: "contains", label: "含む" }, { value: "not_contains", label: "含まない" }]} />
      </div>
    </div>
  );
}

// 「詳細条件」の見出し・要約・消すボタンの枠（検索とタブの条件セットで共通）
export function DetailConditions({ on, summary, onClear, children }: { on: boolean; summary?: string; onClear?: () => void; children: ReactNode }) {
  return (
    <div className="px-3 py-2 border-b border-line">
      <div className="text-sm font-bold text-fg mb-1">詳細条件{on && "・指定あり"}</div>
      {summary && <div className="text-faint text-[11px] truncate">{summary}</div>}
      <div className="mt-3 space-y-3">
        {children}
        {on && onClear && <div className="flex justify-end"><Button variant="secondary" size="sm" onClick={onClear}>詳細条件を消す</Button></div>}
      </div>
    </div>
  );
}

// テキスト条件の行（キーワード・対象・含む／含まない・削除）。フィルター・タブで同じ部品。検索のキーワードの欄（KeywordFields）と同じ並び
export function TextRulesEditor({ rules, onChange, fieldOptions, max = MAX_TEXT_RULES, addLabel = "＋条件を追加", title = "テキスト条件" }: {
  rules: TextRule[]; onChange: (r: TextRule[]) => void;
  // その行で選べる対象（以前の項目のまま開いた語は、その項目も選べるようにする）
  fieldOptions?: (current: TextField) => TextField[];
  max?: number; addLabel?: string; title?: string;
}) {
  const fields = fieldOptions ?? (() => Object.keys(TEXT_FIELD_LABELS) as TextField[]);
  const update = (i: number, u: Partial<TextRule>) => onChange(rules.map((r, j) => (j === i ? { ...r, ...u } : r)));
  return (
    <div>
      <div className="flex items-center justify-between mb-1.5">
        <span className="text-xs font-bold text-muted">{title}</span>
        <button type="button" disabled={rules.length >= max}
          onClick={() => onChange([...rules, { field: "subject", mode: "contains", keyword: "" }])}
          className="text-xs font-bold text-primary hover:text-fg disabled:opacity-40 px-2 min-h-9 pointer-coarse:min-h-tap">{addLabel}</button>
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

// 場所の選択（選ばなければすべての場所）
export function PlacesPicker({ value, onChange, note = "選ばなければすべての場所" }: { value: FindBarBoxKey[] | undefined; onChange: (v: FindBarBoxKey[] | undefined) => void; note?: string }) {
  return (
    <div>
      <div className="text-xs font-bold text-muted mb-1">場所（{note}）</div>
      <div className="flex flex-wrap gap-1.5 text-xs font-bold">
        {placeChoices(value).map(b => (
          <button key={b} type="button" aria-pressed={!!value?.includes(b)} onClick={() => onChange(toggleIn(value, b))} className={pill(!!value?.includes(b))}>{ADVANCED_BOX_LABELS[b]}</button>
        ))}
      </div>
    </div>
  );
}

// 数字だけの入力欄の下限・上限（検索の宛先の人数・添付のサイズ。2026-12-16）。空の欄は既定値（下限0・上限 limit）として扱い、placeholder に出す。
// 数字以外は受け付けず、limit を超えた入力は limit に丸める（lib/advancedConditions.ts の parseRangeInput）。下限が上限を超えたら欄の下で伝える（「検索」は押せない）
function NumberRangeField({ label, unit, limit, value, onChange }: { label: string; unit: string; limit: number; value: NumberRange | undefined; onChange: (v: NumberRange | undefined) => void }) {
  const put = (k: "min" | "max", text: string) => {
    const next: NumberRange = { ...value, [k]: parseRangeInput(text, limit) };
    if (next[k] === undefined) delete next[k];
    onChange(next.min === undefined && next.max === undefined ? undefined : next);
  };
  const field = "w-24 bg-sunken text-sm text-fg-2 rounded-xl px-3 min-h-9 pointer-coarse:min-h-tap focus:outline-none focus:ring-2 focus:ring-primary";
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

// 条件セット1つの入力（場所・受け取ったアドレス・方向・テキスト条件・期間・添付・返信・転送・未読・形式。どれも AND）。
// showText が false なら、テキスト条件を出さない（検索はキーワードの欄の下に出すので、ここでは重ねない）。
// ownAddressOptions は受け取ったアドレスの選択肢（2つ以上あるか、もう選んであるときだけ出す。検索はアドレスの選択が別にあるので渡さない）。
// search のとき（検索画面。2026-12-16）：カテゴリ・スター・重要マーク・カレンダーの招待は出さず（検索はタブの条件で選ぶ）、期間は開始・終了の日付だけを常に出し、
// 宛先の人数・添付のサイズは数字の下限・上限にする。タブの条件の画面（search でない）は今のまま
export function ConditionSetForm({ value, onChange, showText = true, ownAddressOptions, placesNote, search = false }: {
  value: AdvancedSet; onChange: (v: AdvancedSet) => void; showText?: boolean; ownAddressOptions?: string[]; placesNote?: string; search?: boolean;
}) {
  const set = <K extends keyof AdvancedSet>(k: K, v: AdvancedSet[K] | undefined) => {
    const next = { ...value };
    if (v === undefined) delete next[k]; else next[k] = v;
    onChange(next);
  };
  const rules = value.textRules || [];
  const dateOn = !!value.dateRange;
  const ownShown = [...new Set([...(ownAddressOptions || []), ...(value.ownAddresses || [])])];
  return (
    <div className="space-y-4">
      <PlacesPicker value={value.boxes} onChange={(b) => set("boxes", b)} note={placesNote} />
      {ownAddressOptions && (ownShown.length >= 2 || (value.ownAddresses?.length ?? 0) > 0) && (
        <MultiPickRow label="受け取ったアドレス" value={(value.ownAddresses?.length ?? 0) === 0 ? "問わない" : value.ownAddresses!.join("・")} footnote="選ばなければ問わない">
          <div className="flex flex-wrap gap-1.5 text-xs font-bold">
            {ownShown.map(a => (
              <button key={a} type="button" title={a} aria-pressed={!!value.ownAddresses?.includes(a)} onClick={() => set("ownAddresses", toggleIn(value.ownAddresses, a))} className={`${pill(!!value.ownAddresses?.includes(a))} max-w-full break-all text-left py-1.5`}>{a}</button>
            ))}
          </div>
        </MultiPickRow>
      )}
      <div>
        <div className="text-xs font-bold text-muted mb-1.5">方向（受信／送信）</div>
        <div className="flex flex-wrap gap-1.5 text-xs font-bold">
          <button type="button" onClick={() => set("direction", undefined)} className={pill(!value.direction)}>問わない</button>
          <button type="button" onClick={() => set("direction", "received")} className={pill(value.direction === "received")}>受信</button>
          <button type="button" onClick={() => set("direction", "sent")} className={pill(value.direction === "sent")}>送信</button>
        </div>
        <div className="text-[11px] text-faint mt-1">受信／送信を選ぶと、この条件セットのほかの条件もそのメールだけに当てます（「相手」は受信なら差出人、送信なら宛先）</div>
      </div>

      {!search && <div>
        <div className="text-xs font-bold text-muted mb-1">カテゴリ（Gmail の受信トレイのタブ）</div>
        <div className="flex flex-wrap gap-1.5 text-xs font-bold">
          <button type="button" onClick={() => set("category", undefined)} className={pill(!value.category)}>問わない</button>
          {MAIL_CATEGORIES.map(c => <button key={c} type="button" onClick={() => set("category", c as MailCategory)} className={pill(value.category === c)}>{MAIL_CATEGORY_LABELS[c]}</button>)}
        </div>
      </div>}

      <div>
        <div className="text-xs font-bold text-muted mb-1">差出人のドメイン</div>
        <input type="text" value={value.fromDomain || ""} maxLength={MAX_KEYWORD_CHARS} onChange={(e) => set("fromDomain", e.target.value || undefined)} placeholder="例 example.com（サブドメインも含む）"
          className="w-full bg-sunken text-sm text-fg-2 rounded-xl px-3 min-h-9 pointer-coarse:min-h-tap focus:outline-none focus:ring-2 focus:ring-primary" />
      </div>

      {showText && <TextRulesEditor rules={rules} onChange={(r) => set("textRules", r.length > 0 ? r : undefined)} />}

      {search ? (
        <div>
          <div className="text-xs font-bold text-muted mb-1">期間（方向が受信なら受け取った期間、送信なら送った期間。入れなければ指定なし）</div>
          <div className="flex flex-wrap items-center gap-2">
            <DatePicker label="開始日" className="w-40" value={value.dateRange?.from || ""} onChange={(v) => set("dateRange", { ...value.dateRange, from: v || undefined })} />
            <span className="text-xs text-faint">〜</span>
            <DatePicker label="終了日" className="w-40" value={value.dateRange?.to || ""} onChange={(v) => set("dateRange", { ...value.dateRange, to: v || undefined })} />
          </div>
        </div>
      ) : <div>
        <div className="text-xs font-bold text-muted mb-1">期間（方向が受信なら受け取った期間、送信なら送った期間）</div>
        <div className="flex flex-wrap gap-1.5 text-xs font-bold mb-1.5">
          <button type="button" onClick={() => set("datePreset", undefined)} className={pill(!value.datePreset)}>指定しない</button>
          {DATE_PRESETS.map(p => <button key={p} type="button" onClick={() => set("datePreset", p as DatePreset)} className={pill(value.datePreset === p)}>{DATE_PRESET_LABELS[p]}</button>)}
        </div>
        <Checkbox checked={dateOn} onChange={(on) => set("dateRange", on ? {} : undefined)} label={<span className="text-xs font-bold text-muted">日付の範囲を指定する</span>} className="mb-1.5" />
        {dateOn && (
          <div className="flex flex-wrap items-center gap-2 pl-8">
            <DatePicker label="開始日" className="w-40" value={value.dateRange?.from || ""} onChange={(v) => set("dateRange", { ...value.dateRange, from: v || undefined })} />
            <span className="text-xs text-faint">〜</span>
            <DatePicker label="終了日" className="w-40" value={value.dateRange?.to || ""} onChange={(v) => set("dateRange", { ...value.dateRange, to: v || undefined })} />
          </div>
        )}
      </div>}

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <ThreeWayToggle label="リンク" value={toThree(value.hasLink)} onChange={(v) => set("hasLink", fromThree(v))} yesLabel="含む" noLabel="含まない" />
        <ThreeWayToggle label="添付ファイル" value={toThree(value.hasAttachment)} onChange={(v) => set("hasAttachment", fromThree(v))} yesLabel="あり" noLabel="なし" />
        <ThreeWayToggle label="返信メール" value={toThree(value.isReply)} onChange={(v) => set("isReply", fromThree(v))} yesLabel="はい" noLabel="いいえ" />
        <ThreeWayToggle label="転送メール" value={toThree(value.isForward)} onChange={(v) => set("isForward", fromThree(v))} yesLabel="はい" noLabel="いいえ" />
        <ThreeWayToggle label="未読・既読" value={toThree(value.isUnread)} onChange={(v) => set("isUnread", fromThree(v))} yesLabel="未読" noLabel="既読" />
        {!search && <>
          <ThreeWayToggle label="スター" value={toThree(value.isStarred)} onChange={(v) => set("isStarred", fromThree(v))} yesLabel="スター付き" noLabel="なし" />
          <ThreeWayToggle label="重要マーク" value={toThree(value.isImportant)} onChange={(v) => set("isImportant", fromThree(v))} yesLabel="重要" noLabel="なし" />
          <ThreeWayToggle label="宛先の人数" value={toThree(value.isGroup)} onChange={(v) => set("isGroup", fromThree(v))} yesLabel="グループ宛て" noLabel="個人宛て" />
        </>}
        <ThreeWayToggle label="メーリングリスト経由" value={toThree(value.isMailingList)} onChange={(v) => set("isMailingList", fromThree(v))} yesLabel="はい" noLabel="いいえ" />
        {!search && <ThreeWayToggle label="カレンダーの招待" value={toThree(value.isCalendarInvite)} onChange={(v) => set("isCalendarInvite", fromThree(v))} yesLabel="はい" noLabel="いいえ" />}
        <div>
          <div className="text-xs font-bold text-muted mb-1">形式</div>
          <div className="flex flex-wrap gap-1.5 text-xs font-bold">
            <button type="button" onClick={() => set("format", undefined)} className={pill(!value.format)}>問わない</button>
            <button type="button" onClick={() => set("format", "html")} className={pill(value.format === "html")}>HTML</button>
            <button type="button" onClick={() => set("format", "text")} className={pill(value.format === "text")}>テキスト</button>
          </div>
        </div>
      </div>
      {search && <NumberRangeField label="宛先の人数" unit="人" limit={MAX_SEARCH_RECIPIENTS} value={value.recipientCount} onChange={(r) => set("recipientCount", r)} />}
      <div>
        <div className="text-xs font-bold text-muted mb-1">宛先の役割（受信は自分がいた欄。送信は相手がいる欄）</div>
        <div className="flex flex-wrap gap-1.5 text-xs font-bold">
          <button type="button" onClick={() => set("recipientRole", undefined)} className={pill(!value.recipientRole)}>問わない</button>
          <button type="button" onClick={() => set("recipientRole", "to")} className={pill(value.recipientRole === "to")}>To</button>
          <button type="button" onClick={() => set("recipientRole", "cc")} className={pill(value.recipientRole === "cc")}>Cc</button>
          <button type="button" onClick={() => set("recipientRole", "bcc")} className={pill(value.recipientRole === "bcc")}>Bcc</button>
        </div>
        <div className="text-[11px] text-faint mt-1">受信の Bcc は「To にも Cc にも自分がいない」もの（Bcc・メーリングリスト・自動転送など）。送信の Bcc は自分が Bcc を付けて送ったもの</div>
      </div>

      <div>
        <div className="text-xs font-bold text-muted mb-1">添付の種類・ファイル名</div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Select label="添付の種類" className="w-44" value={(value.attachmentType || "") as AttachmentKind | ""} onChange={(v) => set("attachmentType", v || undefined)}
            options={[{ value: "", label: "種類を問わない" }, ...ATTACHMENT_KINDS.map(k => ({ value: k, label: ATTACHMENT_KIND_LABELS[k] }))]} />
          <input type="text" value={value.attachmentName || ""} maxLength={MAX_KEYWORD_CHARS} onChange={(e) => set("attachmentName", e.target.value || undefined)} placeholder="名前の語・拡張子（例 .pdf）"
            className="flex-1 min-w-[140px] bg-sunken text-sm text-fg-2 rounded-xl px-3 min-h-9 pointer-coarse:min-h-tap focus:outline-none focus:ring-2 focus:ring-primary" />
        </div>
      </div>

      {search ? (
        <NumberRangeField label="添付のサイズ" unit="MB" limit={MAX_SEARCH_SIZE_MB} value={value.sizeRangeMb} onChange={(r) => set("sizeRangeMb", r)} />
      ) : <div>
        <div className="text-xs font-bold text-muted mb-1">サイズ</div>
        <div className="flex flex-wrap items-center gap-1.5">
          <Select label="サイズの条件" className="w-40" value={(value.size?.comparison || "") as "" | "larger" | "smaller"}
            onChange={(v) => set("size", v ? { comparison: v, bytes: value.size?.bytes || 1024 * 1024 } : undefined)}
            options={[{ value: "", label: "問わない" }, { value: "larger", label: "より大きい" }, { value: "smaller", label: "より小さい" }]} />
          {value.size && (
            <>
              <input type="number" min={0.1} step={0.1} value={Math.round((value.size.bytes / (1024 * 1024)) * 10) / 10}
                onChange={(e) => { const mb = Number(e.target.value); if (Number.isFinite(mb) && mb > 0 && mb < 2048) set("size", { comparison: value.size!.comparison, bytes: Math.round(mb * 1024 * 1024) }); }}
                className="w-24 bg-sunken text-sm text-fg-2 rounded-xl px-3 min-h-9 pointer-coarse:min-h-tap" />
              <span className="text-xs text-muted">MB</span>
            </>
          )}
        </div>
      </div>}
      <div className="text-[11px] text-faint">本文の語・添付・返信・転送・形式{search ? "" : "・招待"}・リンクは、本文を読み込んだメールだけで判定します（読み込んでいないメールは一致させません。検索では「検索」を押したときに必要な分を読み込みます）。サイズ・メーリングリストは、分からない古いメールには一致させません</div>
    </div>
  );
}

// 条件セットの一覧（OR。タブの条件の画面）。セットごとの要約（場所・受け取ったアドレスも）と、編集・削除・追加
export function ConditionSetList({ sets, onEdit, onDelete, onAdd, max }: { sets: AdvancedSet[]; onEdit: (i: number) => void; onDelete: (i: number) => void; onAdd: () => void; max: number }) {
  return (
    <div className="space-y-1.5">
      <div className="text-xs font-bold text-muted">条件セット（いずれか1つに一致すれば対象＝OR。場所・受け取ったアドレスもセットごと）</div>
      {sets.length === 0 && <div className="text-xs text-faint px-1">条件セットはありません</div>}
      {sets.map((s, i) => (
        <div key={i} className="flex items-start justify-between gap-2 bg-surface-2 rounded p-2">
          <div className="text-xs text-fg-3 flex-1 min-w-0 break-all">{i > 0 && <span className="text-primary font-bold mr-1">または</span>}{summarizeAdvancedSet(s)}</div>
          <button type="button" onClick={() => onEdit(i)} className="text-xs font-bold text-primary hover:text-fg px-2 flex-shrink-0 min-h-9 pointer-coarse:min-h-tap">編集</button>
          <button type="button" onClick={() => onDelete(i)} className="text-xs font-bold text-danger-fg px-2 flex-shrink-0 min-h-9 pointer-coarse:min-h-tap">削除</button>
        </div>
      ))}
      <button type="button" disabled={sets.length >= max} onClick={onAdd}
        className="w-full text-left px-3 rounded-xl bg-surface text-sm text-primary hover:bg-hover font-bold disabled:opacity-40 min-h-9 pointer-coarse:min-h-tap">＋ 条件セットを追加（OR）</button>
    </div>
  );
}
