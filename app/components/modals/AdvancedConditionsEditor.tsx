import type { ReactNode, RefObject } from "react";
import { CheckList, DatePicker, FIELD_INPUT, PickField, RadioGroup } from "../kit";
import type { TextField, TextRule } from "../../lib/filterMatch";
import { TEXT_FIELD_LABELS } from "../../lib/filterSummary";
import { ADVANCED_BOX_LABELS, placeChoices, MAX_TEXT_RULES, MAX_KEYWORD_CHARS, MAX_SEARCH_RECIPIENTS, parseRangeInput, rangeInverted, type NumberRange, DATE_PRESETS, DATE_PRESET_LABELS, ATTACHMENT_KINDS, ATTACHMENT_KIND_LABELS, MAIL_CATEGORIES, MAIL_CATEGORY_LABELS, summarizeAdvancedSet, type AdvancedSet } from "../../lib/advancedConditions";
import type { AttachmentKind, DatePreset, MailCategory } from "../../lib/filterMatch";
import { pickSummary, pickedOf, togglePick } from "../../lib/searchPick";

// 検索とタブで共通の「詳細条件」の部品（README §14.7・§14.3）。以前の Re:Mail 独自フィルターの条件画面を、絞り込み用の部品にしたもの。
// Gmail のフィルターの条件画面（FilterTool。Gmail で表せる条件だけ）とは別。条件セット（AND）に場所・受け取ったアドレスも入る（2026-12-15。OR のセットごとに違う指定ができる）。

// 条件セットの追加・編集はタブのモーダルの上に別のモーダルを出し、検索は画面の中に展開する

type ThreeWay = "any" | "yes" | "no";
const toThree = (v: boolean | undefined): ThreeWay => (v === undefined ? "any" : v ? "yes" : "no");
const fromThree = (v: ThreeWay): boolean | undefined => (v === "any" ? undefined : v === "yes");
const toggleIn = <T,>(list: T[] | undefined, x: T): T[] | undefined => {
  const cur = list || [];
  const next = cur.includes(x) ? cur.filter(y => y !== x) : [...cur, x];
  return next.length > 0 ? next : undefined;
};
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
        <PickField heading={false} size="field" label="対象" className="flex-1 min-w-[8rem]" value={fieldOptions.find(o => o.value === field)?.label || field}>
          {(close) => <RadioGroup label="対象" value={field} options={fieldOptions} onChange={(v) => { onField(v); close(); }} />}
        </PickField>
        <PickField heading={false} size="field" label="含む／含まない" className="w-36 flex-shrink-0" value={mode === "contains" ? "含む" : "含まない"}>
          {(close) => <RadioGroup label="含む／含まない" value={mode} options={[{ value: "contains", label: "含む" }, { value: "not_contains", label: "含まない" }]} onChange={(v) => { onMode(v); close(); }} />}
        </PickField>
      </div>
    </div>
  );
}

// テキスト条件の行（キーワード・対象・含む／含まない・削除）。フィルター・タブで同じ部品（検索のキーワードの欄は 2026-12-16 から SearchModal で∨の複数選択）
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

// 数字だけの入力欄の下限・上限（検索の宛先の人数。2026-12-16）。空の欄は既定値（下限0・上限 limit）として扱い、placeholder に出す。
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


// ---- タブの条件（README §14.3。2026-12-18 本人指示で検索画面と同じUIに統一） ----
// 見出しの下に∨[値] を並べ、押すとモーダルの上のモーダルで選ぶ形は検索画面（SearchConditionForm）と同じ。
// タブでだけ使える条件（カテゴリ・スター・重要マーク・カレンダーの招待・相対の期間・グループ宛て・
// 差出人のドメイン・添付の種類とファイル名・宛先の役割の単一選択）も落とさず、保存形式・判定の意味は変えない。
// 検索だけの条件（宛先の人数の範囲・宛先の役割と添付の種類の複数選択）は持ち込まない（保存で消える形にしないため）
function SinglePick<T extends string>({ label, value, options, onChange, footnote }: {
  label: string; value: T | undefined; options: readonly { value: T; label: string }[]; onChange: (v: T | undefined) => void; footnote?: string;
}) {
  const cur = value ?? "any";
  return (
    <PickField label={label} value={options.find(o => o.value === value)?.label || "問わない"} footnote={footnote}>
      {(close) => <RadioGroup label={label} value={cur} options={[{ value: "any", label: "問わない" }, ...options]}
        onChange={(v) => { onChange(v === "any" ? undefined : v as T); close(); }} />}
    </PickField>
  );
}

export function TabConditionForm({ value, onChange, ownAddressOptions }: {
  value: AdvancedSet; onChange: (v: AdvancedSet) => void; ownAddressOptions?: string[];
}) {
  const set = <K extends keyof AdvancedSet>(k: K, v: AdvancedSet[K] | undefined) => {
    const next = { ...value };
    if (v === undefined) delete next[k]; else next[k] = v;
    onChange(next);
  };
  const places = placeChoices(value.boxes);
  const unread = value.isUnread === undefined ? undefined : value.isUnread ? "unread" as const : "read" as const;
  const ownShown = [...new Set([...(ownAddressOptions || []), ...(value.ownAddresses || [])])];
  // キーワードの欄は検索画面と同じく常に出す（空の語は決定時に落とすので、条件の意味は変わらない）
  const rules = value.textRules?.length ? value.textRules : [{ field: "subject" as const, mode: "contains" as const, keyword: "" }];
  return (
    <div className="space-y-4">
      <TextRulesEditor rules={rules} onChange={(r) => set("textRules", r.length > 0 ? r : undefined)} title="キーワード" addLabel="＋キーワードを追加" />
      {ownAddressOptions && (ownShown.length >= 2 || (value.ownAddresses?.length ?? 0) > 0) && (
        <PickField label="受け取ったアドレス" value={(value.ownAddresses?.length ?? 0) === 0 ? "問わない" : value.ownAddresses!.join("・")}
          footnote="選ばなければ問わない">
          <div className="space-y-1">
            <button type="button" onClick={() => set("ownAddresses", undefined)}
              className="w-full flex items-center gap-2 px-2 py-2 min-h-tap rounded-xl text-left text-sm text-fg-2 hover:bg-hover">
              <span aria-hidden="true" className={`inline-flex items-center justify-center w-5 h-5 rounded-full border-2 flex-shrink-0 ${(value.ownAddresses?.length ?? 0) === 0 ? "border-primary" : "border-line-strong"}`}>
                {(value.ownAddresses?.length ?? 0) === 0 && <span className="w-2.5 h-2.5 rounded-full bg-primary" />}
              </span>
              問わない
            </button>
            <CheckList label="受け取ったアドレス" options={ownShown.map(a => ({ value: a, label: a }))}
              picked={value.ownAddresses || []} onToggle={(a) => set("ownAddresses", toggleIn(value.ownAddresses, a))} />
          </div>
        </PickField>
      )}
      <div className="grid grid-cols-1 gap-3">
        <MultiPick label="場所" all={places} labels={ADVANCED_BOX_LABELS} current={value.boxes?.length ? value.boxes.filter(b => places.includes(b)) : null}
          onChange={(p) => set("boxes", p ?? undefined)} footnote="全部選ぶと、すべての場所。場所は、一覧に出している場所のメールの中で絞ります" />
        <MultiPick label="方向" all={DIRECTIONS} labels={{ received: "受信", sent: "送信" }} current={one(value.direction)} onChange={(p) => set("direction", fromOne(p))}
          footnote="受信／送信の片方だけにすると、ほかの条件もそのメールだけに当てます（「相手」は受信なら差出人、送信なら宛先）" />
        <div>
          <div className="text-xs font-bold text-muted mb-1">期間（方向が受信なら受け取った期間、送信なら送った期間。入れなければ指定なし）</div>
          <div className="flex flex-nowrap items-center gap-2">
            <DatePicker label="開始日" className="flex-1 min-w-0" value={value.dateRange?.from || ""}
              onChange={(v) => { const r = { ...value.dateRange, from: v || undefined }; set("dateRange", r.from || r.to ? r : undefined); }} />
            <span className="text-xs text-faint flex-shrink-0">〜</span>
            <DatePicker label="終了日" className="flex-1 min-w-0" value={value.dateRange?.to || ""}
              onChange={(v) => { const r = { ...value.dateRange, to: v || undefined }; set("dateRange", r.from || r.to ? r : undefined); }} />
          </div>
        </div>
        <SinglePick label="相対の期間" value={value.datePreset} options={DATE_PRESETS.map(p => ({ value: p, label: DATE_PRESET_LABELS[p] }))}
          onChange={(v) => set("datePreset", v as DatePreset | undefined)} footnote="日付の範囲と両方入れたら、両方を満たすものが対象です" />
        <SinglePick label="カテゴリ" value={value.category} options={MAIL_CATEGORIES.map(c => ({ value: c, label: MAIL_CATEGORY_LABELS[c] }))}
          onChange={(v) => set("category", v as MailCategory | undefined)} footnote="Gmail の受信トレイのタブ（メイン・プロモーションなど）" />
        <div>
          <div className="text-xs font-bold text-muted mb-1">差出人のドメイン</div>
          <input type="text" value={value.fromDomain || ""} maxLength={MAX_KEYWORD_CHARS} onChange={(e) => set("fromDomain", e.target.value || undefined)}
            placeholder="例 example.com（サブドメインも含む）" aria-label="差出人のドメイン"
            className="w-full min-w-0 bg-sunken text-sm text-fg-2 px-3 min-h-9 pointer-coarse:min-h-tap rounded-xl focus:outline-none focus:ring-2 focus:ring-primary" />
        </div>
        <MultiPick label="未読・既読" all={READ_STATES} labels={{ unread: "未読", read: "既読" }} current={one(unread)} onChange={(p) => { const v = fromOne(p); set("isUnread", v === undefined ? undefined : v === "unread"); }} />
        <MultiPick label="形式" all={FORMATS} labels={{ html: "HTML", text: "テキスト" }} current={one(value.format)} onChange={(p) => set("format", fromOne(p))} />
        <ThreeWayPick label="リンク" value={value.hasLink} onChange={(v) => set("hasLink", v)} yesLabel="含む" noLabel="含まない" />
        <ThreeWayPick label="添付ファイル" value={value.hasAttachment} onChange={(v) => set("hasAttachment", v)} yesLabel="あり" noLabel="なし" />
        <SinglePick label="添付の種類" value={value.attachmentType} options={ATTACHMENT_KINDS.map(k => ({ value: k, label: ATTACHMENT_KIND_LABELS[k] }))}
          onChange={(v) => set("attachmentType", v as AttachmentKind | undefined)} />
        <div>
          <div className="text-xs font-bold text-muted mb-1">添付ファイル名</div>
          <input type="text" value={value.attachmentName || ""} maxLength={MAX_KEYWORD_CHARS} onChange={(e) => set("attachmentName", e.target.value || undefined)}
            placeholder="名前の語・拡張子（例 .pdf）" aria-label="添付ファイル名"
            className="w-full min-w-0 bg-sunken text-sm text-fg-2 px-3 min-h-9 pointer-coarse:min-h-tap rounded-xl focus:outline-none focus:ring-2 focus:ring-primary" />
        </div>
        <ThreeWayPick label="転送メール" value={value.isForward} onChange={(v) => set("isForward", v)} yesLabel="はい" noLabel="いいえ" />
        <ThreeWayPick label="返信メール" value={value.isReply} onChange={(v) => set("isReply", v)} yesLabel="はい" noLabel="いいえ" />
        <ThreeWayPick label="メーリングリスト経由" value={value.isMailingList} onChange={(v) => set("isMailingList", v)} yesLabel="はい" noLabel="いいえ" />
        <SinglePick label="宛先の役割" value={value.recipientRole} options={ROLES.map(r => ({ value: r, label: r === "to" ? "To" : r === "cc" ? "Cc" : "Bcc" }))}
          onChange={(v) => set("recipientRole", v)} footnote="受信は自分がいた欄、送信は相手がいる欄。受信の Bcc は「To にも Cc にも自分がいない」もの（Bcc・メーリングリスト・自動転送など）" />
        <ThreeWayPick label="スター" value={value.isStarred} onChange={(v) => set("isStarred", v)} yesLabel="スター付き" noLabel="なし" />
        <ThreeWayPick label="重要マーク" value={value.isImportant} onChange={(v) => set("isImportant", v)} yesLabel="重要" noLabel="なし" />
        <ThreeWayPick label="宛先の人数" value={value.isGroup} onChange={(v) => set("isGroup", v)} yesLabel="グループ宛て" noLabel="個人宛て" />
        <ThreeWayPick label="カレンダーの招待" value={value.isCalendarInvite} onChange={(v) => set("isCalendarInvite", v)} yesLabel="はい" noLabel="いいえ" />
      </div>
      <div className="text-[11px] text-faint">中の条件はすべて満たすものが対象です。本文の語・添付・返信・転送・形式・招待・リンクは、本文を読み込んだメールだけで判定します（読み込んでいないメールは一致させません）。メーリングリストは、分からない古いメールには一致させません</div>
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
