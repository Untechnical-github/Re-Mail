import { useState } from "react";
import type { ConditionSet, FindBarBoxKey, TextField, TextRule } from "../../lib/filterMatch";
import { TEXT_FIELD_LABELS, summarizeConditionSet } from "../../lib/filterSummary";
import { ADVANCED_BOX_LABELS, MAX_ADVANCED_SETS, MAX_TEXT_RULES, MAX_KEYWORD_CHARS, DATE_PRESETS, DATE_PRESET_LABELS, ATTACHMENT_KINDS, ATTACHMENT_KIND_LABELS, cleanConditionSet, MAIL_CATEGORIES, MAIL_CATEGORY_LABELS, type AdvancedCriteria } from "../../lib/advancedConditions";
import type { AttachmentKind, DatePreset, MailCategory } from "../../lib/filterMatch";

// 検索とタブで共通の「詳細条件」の画面（README §14.7・§14.3）。以前の Re:Mail 独自フィルターの条件画面を、絞り込み用の部品にしたもの。
// Gmail のフィルターの条件画面（FilterToolModal。Gmail で表せる条件だけ）とは別。条件セット（AND）を OR でいくつでも足せ、場所・受け取ったアドレスも選べる

type ThreeWay = "any" | "yes" | "no";
const pill = (on: boolean) => `px-2.5 py-1 rounded ${on ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#2f3136]"}`;
const toThree = (v: boolean | undefined): ThreeWay => (v === undefined ? "any" : v ? "yes" : "no");
const fromThree = (v: ThreeWay): boolean | undefined => (v === "any" ? undefined : v === "yes");

function ThreeWayToggle({ label, value, onChange, yesLabel, noLabel }: { label: string; value: ThreeWay; onChange: (v: ThreeWay) => void; yesLabel: string; noLabel: string }) {
  return (
    <div>
      <div className="text-xs font-bold text-gray-400 mb-1">{label}</div>
      <div className="flex gap-1 text-[11px] font-bold">
        <button type="button" onClick={() => onChange("any")} className={pill(value === "any")}>問わない</button>
        <button type="button" onClick={() => onChange("yes")} className={pill(value === "yes")}>{yesLabel}</button>
        <button type="button" onClick={() => onChange("no")} className={pill(value === "no")}>{noLabel}</button>
      </div>
    </div>
  );
}

// 条件セット1つの入力（方向・テキスト条件・期間・添付・返信・転送・未読・形式。どれも AND）
export function ConditionSetForm({ value, onChange }: { value: ConditionSet; onChange: (v: ConditionSet) => void }) {
  const set = <K extends keyof ConditionSet>(k: K, v: ConditionSet[K] | undefined) => {
    const next = { ...value };
    if (v === undefined) delete next[k]; else next[k] = v;
    onChange(next);
  };
  const rules = value.textRules || [];
  const setRules = (r: TextRule[]) => set("textRules", r.length > 0 ? r : undefined);
  const updateRule = (i: number, u: Partial<TextRule>) => setRules(rules.map((r, j) => (j === i ? { ...r, ...u } : r)));
  const dateOn = !!value.dateRange;
  return (
    <div className="space-y-4">
      <div>
        <div className="text-xs font-bold text-gray-400 mb-1.5">方向（受信／送信）</div>
        <div className="flex gap-1 text-[11px] font-bold">
          <button type="button" onClick={() => set("direction", undefined)} className={pill(!value.direction)}>問わない</button>
          <button type="button" onClick={() => set("direction", "received")} className={pill(value.direction === "received")}>受信</button>
          <button type="button" onClick={() => set("direction", "sent")} className={pill(value.direction === "sent")}>送信</button>
        </div>
        <div className="text-[11px] text-gray-500 mt-1">受信／送信を選ぶと、この条件セットのほかの条件もそのメールだけに当てます（「相手」は受信なら差出人、送信なら宛先）</div>
      </div>

      <div>
        <div className="text-xs font-bold text-gray-400 mb-1">カテゴリ（Gmail の受信トレイのタブ）</div>
        <div className="flex flex-wrap gap-1 text-[11px] font-bold">
          <button type="button" onClick={() => set("category", undefined)} className={pill(!value.category)}>問わない</button>
          {MAIL_CATEGORIES.map(c => <button key={c} type="button" onClick={() => set("category", c as MailCategory)} className={pill(value.category === c)}>{MAIL_CATEGORY_LABELS[c]}</button>)}
        </div>
      </div>

      <div>
        <div className="text-xs font-bold text-gray-400 mb-1">差出人のドメイン</div>
        <input type="text" value={value.fromDomain || ""} maxLength={MAX_KEYWORD_CHARS} onChange={(e) => set("fromDomain", e.target.value || undefined)} placeholder="例 example.com（サブドメインも含む）"
          className="w-full bg-[#1E1F22] text-xs text-gray-200 rounded px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-[#5865F2]" />
      </div>

      <div>
        <div className="flex items-center justify-between mb-1.5">
          <span className="text-xs font-bold text-gray-400">テキスト条件</span>
          <button type="button" disabled={rules.length >= MAX_TEXT_RULES}
            onClick={() => setRules([...rules, { field: "subject", mode: "contains", keyword: "" }])}
            className="text-xs font-bold text-[#5865F2] hover:text-white disabled:opacity-40">＋条件を追加</button>
        </div>
        <div className="space-y-1.5">
          {rules.map((rule, i) => (
            <div key={i} className="flex items-center gap-1.5 bg-[#232428] rounded p-2 flex-wrap">
              <select value={rule.field} onChange={(e) => updateRule(i, { field: e.target.value as TextField })} className="bg-[#1E1F22] text-xs text-gray-200 rounded px-1.5 py-1.5 flex-shrink-0">
                {(Object.keys(TEXT_FIELD_LABELS) as TextField[]).map(f => <option key={f} value={f}>{TEXT_FIELD_LABELS[f]}</option>)}
              </select>
              <select value={rule.mode} onChange={(e) => updateRule(i, { mode: e.target.value as TextRule["mode"] })} className="bg-[#1E1F22] text-xs text-gray-200 rounded px-1.5 py-1.5 flex-shrink-0">
                <option value="contains">含む</option>
                <option value="not_contains">含まない</option>
              </select>
              <input type="text" value={rule.keyword} maxLength={MAX_KEYWORD_CHARS} onChange={(e) => updateRule(i, { keyword: e.target.value })} placeholder="キーワード"
                className="flex-1 min-w-0 bg-[#1E1F22] text-xs text-gray-200 rounded px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-[#5865F2]" />
              <button type="button" onClick={() => setRules(rules.filter((_, j) => j !== i))} className="text-gray-500 hover:text-white font-bold px-1 flex-shrink-0">×</button>
            </div>
          ))}
          {rules.length === 0 && <div className="text-xs text-gray-500 px-1">条件はまだありません</div>}
        </div>
      </div>

      <div>
        <div className="text-xs font-bold text-gray-400 mb-1">期間（方向が受信なら受け取った期間、送信なら送った期間）</div>
        <div className="flex flex-wrap gap-1 text-[11px] font-bold mb-1.5">
          <button type="button" onClick={() => set("datePreset", undefined)} className={pill(!value.datePreset)}>指定しない</button>
          {DATE_PRESETS.map(p => <button key={p} type="button" onClick={() => set("datePreset", p as DatePreset)} className={pill(value.datePreset === p)}>{DATE_PRESET_LABELS[p]}</button>)}
        </div>
        <label className="flex items-center gap-2 cursor-pointer mb-1.5">
          <input type="checkbox" checked={dateOn} onChange={(e) => set("dateRange", e.target.checked ? {} : undefined)} className="accent-[#5865F2]" />
          <span className="text-xs font-bold text-gray-400">日付の範囲を指定する</span>
        </label>
        {dateOn && (
          <div className="flex flex-wrap items-center gap-2 pl-6">
            <input type="date" value={value.dateRange?.from || ""} onChange={(e) => set("dateRange", { ...value.dateRange, from: e.target.value || undefined })} className="bg-[#1E1F22] text-xs text-gray-200 rounded px-2 py-1.5" />
            <span className="text-xs text-gray-500">〜</span>
            <input type="date" value={value.dateRange?.to || ""} onChange={(e) => set("dateRange", { ...value.dateRange, to: e.target.value || undefined })} className="bg-[#1E1F22] text-xs text-gray-200 rounded px-2 py-1.5" />
          </div>
        )}
      </div>

      <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
        <ThreeWayToggle label="リンク" value={toThree(value.hasLink)} onChange={(v) => set("hasLink", fromThree(v))} yesLabel="含む" noLabel="含まない" />
        <ThreeWayToggle label="添付ファイル" value={toThree(value.hasAttachment)} onChange={(v) => set("hasAttachment", fromThree(v))} yesLabel="あり" noLabel="なし" />
        <ThreeWayToggle label="返信メール" value={toThree(value.isReply)} onChange={(v) => set("isReply", fromThree(v))} yesLabel="はい" noLabel="いいえ" />
        <ThreeWayToggle label="転送メール" value={toThree(value.isForward)} onChange={(v) => set("isForward", fromThree(v))} yesLabel="はい" noLabel="いいえ" />
        <ThreeWayToggle label="未読・既読" value={toThree(value.isUnread)} onChange={(v) => set("isUnread", fromThree(v))} yesLabel="未読" noLabel="既読" />
        <ThreeWayToggle label="スター" value={toThree(value.isStarred)} onChange={(v) => set("isStarred", fromThree(v))} yesLabel="スター付き" noLabel="なし" />
        <ThreeWayToggle label="重要マーク" value={toThree(value.isImportant)} onChange={(v) => set("isImportant", fromThree(v))} yesLabel="重要" noLabel="なし" />
        <ThreeWayToggle label="宛て先の人数" value={toThree(value.isGroup)} onChange={(v) => set("isGroup", fromThree(v))} yesLabel="グループ宛て" noLabel="個人宛て" />
        <ThreeWayToggle label="メーリングリスト経由" value={toThree(value.isMailingList)} onChange={(v) => set("isMailingList", fromThree(v))} yesLabel="はい" noLabel="いいえ" />
        <ThreeWayToggle label="カレンダーの招待" value={toThree(value.isCalendarInvite)} onChange={(v) => set("isCalendarInvite", fromThree(v))} yesLabel="はい" noLabel="いいえ" />
        <div>
          <div className="text-xs font-bold text-gray-400 mb-1">形式</div>
          <div className="flex gap-1 text-[11px] font-bold">
            <button type="button" onClick={() => set("format", undefined)} className={pill(!value.format)}>問わない</button>
            <button type="button" onClick={() => set("format", "html")} className={pill(value.format === "html")}>HTML</button>
            <button type="button" onClick={() => set("format", "text")} className={pill(value.format === "text")}>テキスト</button>
          </div>
        </div>
      </div>
      <div>
        <div className="text-xs font-bold text-gray-400 mb-1">宛先の役割（受信は自分がいた欄。送信は相手がいる欄）</div>
        <div className="flex gap-1 text-[11px] font-bold">
          <button type="button" onClick={() => set("recipientRole", undefined)} className={pill(!value.recipientRole)}>問わない</button>
          <button type="button" onClick={() => set("recipientRole", "to")} className={pill(value.recipientRole === "to")}>To</button>
          <button type="button" onClick={() => set("recipientRole", "cc")} className={pill(value.recipientRole === "cc")}>Cc</button>
          <button type="button" onClick={() => set("recipientRole", "bcc")} className={pill(value.recipientRole === "bcc")}>Bcc</button>
        </div>
        <div className="text-[11px] text-gray-500 mt-1">受信の Bcc は「To にも Cc にも自分がいない」もの（Bcc・メーリングリスト・自動転送など）。送信の Bcc は自分が Bcc を付けて送ったもの</div>
      </div>

      <div>
        <div className="text-xs font-bold text-gray-400 mb-1">添付の種類・ファイル名</div>
        <div className="flex flex-wrap items-center gap-1.5">
          <select value={value.attachmentType || ""} onChange={(e) => set("attachmentType", (e.target.value || undefined) as AttachmentKind | undefined)} className="bg-[#1E1F22] text-xs text-gray-200 rounded px-1.5 py-1.5">
            <option value="">種類を問わない</option>
            {ATTACHMENT_KINDS.map(k => <option key={k} value={k}>{ATTACHMENT_KIND_LABELS[k]}</option>)}
          </select>
          <input type="text" value={value.attachmentName || ""} maxLength={MAX_KEYWORD_CHARS} onChange={(e) => set("attachmentName", e.target.value || undefined)} placeholder="名前の語・拡張子（例 .pdf）"
            className="flex-1 min-w-[140px] bg-[#1E1F22] text-xs text-gray-200 rounded px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-[#5865F2]" />
        </div>
      </div>

      <div>
        <div className="text-xs font-bold text-gray-400 mb-1">サイズ</div>
        <div className="flex flex-wrap items-center gap-1.5">
          <select value={value.size?.comparison || ""} onChange={(e) => set("size", e.target.value ? { comparison: e.target.value as "larger" | "smaller", bytes: value.size?.bytes || 1024 * 1024 } : undefined)} className="bg-[#1E1F22] text-xs text-gray-200 rounded px-1.5 py-1.5">
            <option value="">問わない</option>
            <option value="larger">より大きい</option>
            <option value="smaller">より小さい</option>
          </select>
          {value.size && (
            <>
              <input type="number" min={0.1} step={0.1} value={Math.round((value.size.bytes / (1024 * 1024)) * 10) / 10}
                onChange={(e) => { const mb = Number(e.target.value); if (Number.isFinite(mb) && mb > 0 && mb < 2048) set("size", { comparison: value.size!.comparison, bytes: Math.round(mb * 1024 * 1024) }); }}
                className="w-24 bg-[#1E1F22] text-xs text-gray-200 rounded px-2 py-1.5" />
              <span className="text-xs text-gray-400">MB</span>
            </>
          )}
        </div>
      </div>
      <div className="text-[11px] text-gray-500">本文の語・添付・返信・転送・形式・招待・リンクは、本文を読み込んだメールだけで判定します（読み込んでいないメールは一致させません。検索では「検索」を押したときに必要な分を読み込みます）。サイズ・メーリングリストは、分からない古いメールには一致させません</div>
    </div>
  );
}

const cleanSet = cleanConditionSet;

// 詳細条件の全体（条件セットの OR の一覧・場所・受け取ったアドレス）。条件セットはその場で開いて編集する
export function AdvancedConditionsEditor({ value, onChange, ownAddressOptions, allowOr = true, showOwnAddresses = true }: {
  value: AdvancedCriteria; onChange: (v: AdvancedCriteria) => void;
  // 条件セットの OR を使うか（タブは使う。検索は条件セット1つだけで、OR の画面を出さない）
  allowOr?: boolean;
  // 受け取ったアドレスを出すか（検索は自分のアドレスの選択が別にあるので出さない）
  showOwnAddresses?: boolean;
  // 受け取ったアドレスの選択肢（2つ以上あるときだけ出す）
  ownAddressOptions: string[];
}) {
  const [editing, setEditing] = useState<number | "new" | null>(null);
  const [draft, setDraft] = useState<ConditionSet>({});
  const open = (i: number | "new") => { setDraft(i === "new" ? {} : { ...value.conditionSets[i] }); setEditing(i); };
  const commit = () => {
    const s = cleanSet(draft);
    const sets = [...value.conditionSets];
    if (editing === "new") { if (s) sets.push(s); }
    else if (editing !== null) { if (s) sets[editing] = s; else sets.splice(editing, 1); }
    onChange({ ...value, conditionSets: sets });
    setEditing(null);
  };
  const toggleIn = <T,>(list: T[] | undefined, x: T): T[] | undefined => {
    const cur = list || [];
    const next = cur.includes(x) ? cur.filter(y => y !== x) : [...cur, x];
    return next.length > 0 ? next : undefined;
  };
  // 場所（検索・タブで同じ部品。いちばん上に出して、方向とまとめて見つけやすくする）
  const places = (
    <div>
      <div className="text-xs font-bold text-gray-400 mb-1">場所（選ばなければすべての場所）</div>
      <div className="flex flex-wrap gap-1 text-[11px] font-bold">
        {(Object.keys(ADVANCED_BOX_LABELS) as FindBarBoxKey[]).map(b => (
          <button key={b} type="button" aria-pressed={!!value.boxes?.includes(b)} onClick={() => onChange({ ...value, boxes: toggleIn(value.boxes, b) })} className={pill(!!value.boxes?.includes(b))}>{ADVANCED_BOX_LABELS[b]}</button>
        ))}
      </div>
    </div>
  );

  const ownShown = [...new Set([...ownAddressOptions, ...(value.ownAddresses || [])])];

  // OR を使わないとき（検索）：条件セット1つをその場で直接編集する
  if (!allowOr) {
    const only = value.conditionSets[0] || {};
    return (
      <div className="space-y-4">
        {places}
        {/* 入力中の空の語も残す（使う側で cleanConditionSet してから当てる） */}
        <ConditionSetForm value={only} onChange={(v) => onChange({ ...value, conditionSets: Object.keys(v).length > 0 ? [v] : [] })} />
      </div>
    );
  }

  if (editing !== null) {
    return (
      <div className="space-y-3">
        <div className="text-xs font-bold text-white">{editing === "new" ? "条件セットを追加" : "条件セットを編集"}（中の条件はすべて満たすもの）</div>
        <ConditionSetForm value={draft} onChange={setDraft} />
        <div className="flex justify-end gap-2">
          <button type="button" onClick={() => setEditing(null)} className="px-3 py-1.5 text-xs text-gray-300 hover:underline">キャンセル</button>
          <button type="button" onClick={commit} className="px-3 py-1.5 bg-[#5865F2] text-white rounded text-xs font-bold hover:bg-[#4752C4]">決定</button>
        </div>
      </div>
    );
  }
  return (
    <div className="space-y-3">
      {places}
      <div className="space-y-1.5">
        <div className="text-xs font-bold text-gray-400">条件セット（いずれか1つに一致すれば対象＝OR）</div>
        {value.conditionSets.length === 0 && <div className="text-xs text-gray-500 px-1">条件セットはありません</div>}
        {value.conditionSets.map((s, i) => (
          <div key={i} className="flex items-start justify-between gap-2 bg-[#232428] rounded p-2">
            <div className="text-xs text-gray-300 flex-1 min-w-0 break-all">{i > 0 && <span className="text-[#5865F2] font-bold mr-1">または</span>}{summarizeConditionSet(s)}</div>
            <button type="button" onClick={() => open(i)} className="text-xs font-bold text-[#5865F2] hover:text-white px-1 flex-shrink-0">編集</button>
            <button type="button" onClick={() => onChange({ ...value, conditionSets: value.conditionSets.filter((_, j) => j !== i) })} className="text-xs font-bold text-red-400 hover:text-red-300 px-1 flex-shrink-0">削除</button>
          </div>
        ))}
        <button type="button" disabled={value.conditionSets.length >= MAX_ADVANCED_SETS} onClick={() => open("new")}
          className="w-full text-left px-3 py-2 rounded bg-[#2B2D31] text-xs text-[#5865F2] hover:bg-[#35373C] font-bold disabled:opacity-40">＋ 条件セットを追加（OR）</button>
      </div>
      {showOwnAddresses && (ownShown.length >= 2 || (value.ownAddresses?.length ?? 0) > 0) ? (
        <div>
          <div className="text-xs font-bold text-gray-400 mb-1">受け取ったアドレス（選ばなければ問わない）</div>
          <div className="flex flex-wrap gap-1 text-[11px] font-bold">
            {ownShown.map(a => (
              <button key={a} type="button" title={a} onClick={() => onChange({ ...value, ownAddresses: toggleIn(value.ownAddresses, a) })} className={`${pill(!!value.ownAddresses?.includes(a))} truncate max-w-[220px]`}>{a}</button>
            ))}
          </div>
        </div>
      ) : null}
    </div>
  );
}
