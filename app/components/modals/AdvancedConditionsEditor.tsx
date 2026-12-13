import { useState } from "react";
import type { ConditionSet, FindBarBoxKey, TextField, TextRule } from "../../lib/filterMatch";
import { TEXT_FIELD_LABELS, summarizeConditionSet } from "../../lib/filterSummary";
import { ADVANCED_BOX_LABELS, MAX_ADVANCED_SETS, MAX_TEXT_RULES, MAX_KEYWORD_CHARS, type AdvancedCriteria } from "../../lib/advancedConditions";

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
        <div className="text-xs font-bold text-gray-400 mb-1.5">方向</div>
        <div className="flex gap-1 text-[11px] font-bold">
          <button type="button" onClick={() => set("direction", undefined)} className={pill(!value.direction)}>問わない</button>
          <button type="button" onClick={() => set("direction", "received")} className={pill(value.direction === "received")}>受信</button>
          <button type="button" onClick={() => set("direction", "sent")} className={pill(value.direction === "sent")}>送信</button>
        </div>
        <div className="text-[11px] text-gray-500 mt-1">受信／送信を選ぶと、この条件セットのほかの条件もそのメールだけに当てます（「相手」は受信なら差出人、送信なら宛先）</div>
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
        <label className="flex items-center gap-2 cursor-pointer mb-1.5">
          <input type="checkbox" checked={dateOn} onChange={(e) => set("dateRange", e.target.checked ? {} : undefined)} className="accent-[#5865F2]" />
          <span className="text-xs font-bold text-gray-400">期間</span>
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
        <ThreeWayToggle label="添付ファイル" value={toThree(value.hasAttachment)} onChange={(v) => set("hasAttachment", fromThree(v))} yesLabel="あり" noLabel="なし" />
        <ThreeWayToggle label="返信メール" value={toThree(value.isReply)} onChange={(v) => set("isReply", fromThree(v))} yesLabel="はい" noLabel="いいえ" />
        <ThreeWayToggle label="転送メール" value={toThree(value.isForward)} onChange={(v) => set("isForward", fromThree(v))} yesLabel="はい" noLabel="いいえ" />
        <ThreeWayToggle label="未読・既読" value={toThree(value.isUnread)} onChange={(v) => set("isUnread", fromThree(v))} yesLabel="未読" noLabel="既読" />
        <div>
          <div className="text-xs font-bold text-gray-400 mb-1">形式</div>
          <div className="flex gap-1 text-[11px] font-bold">
            <button type="button" onClick={() => set("format", undefined)} className={pill(!value.format)}>問わない</button>
            <button type="button" onClick={() => set("format", "html")} className={pill(value.format === "html")}>HTML</button>
            <button type="button" onClick={() => set("format", "text")} className={pill(value.format === "text")}>テキスト</button>
          </div>
        </div>
      </div>
      <div className="text-[11px] text-gray-500">本文の語・添付・返信・転送・形式は、本文を読み込んだメールだけで判定します（読み込んでいないメールは一致させず、必要な分を読み込みます）</div>
    </div>
  );
}

// 空の語の条件を落とした条件セット（何も無ければ null）
function cleanSet(s: ConditionSet): ConditionSet | null {
  const rules = (s.textRules || []).filter(r => r.keyword.trim());
  const next: ConditionSet = { ...s };
  if (rules.length > 0) next.textRules = rules; else delete next.textRules;
  if (next.dateRange && !next.dateRange.from && !next.dateRange.to) delete next.dateRange;
  return Object.keys(next).length > 0 ? next : null;
}

// 詳細条件の全体（条件セットの OR の一覧・場所・受け取ったアドレス）。条件セットはその場で開いて編集する
export function AdvancedConditionsEditor({ value, onChange, showBoxes, ownAddressOptions }: {
  value: AdvancedCriteria; onChange: (v: AdvancedCriteria) => void;
  // 場所を出すか（検索は自分の場所の絞り込みがあるので出さない）
  showBoxes: boolean;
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
  const ownShown = [...new Set([...ownAddressOptions, ...(value.ownAddresses || [])])];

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
      {showBoxes && (
        <div>
          <div className="text-xs font-bold text-gray-400 mb-1">場所（選ばなければ問わない）</div>
          <div className="flex flex-wrap gap-1 text-[11px] font-bold">
            {(Object.keys(ADVANCED_BOX_LABELS) as FindBarBoxKey[]).map(b => (
              <button key={b} type="button" onClick={() => onChange({ ...value, boxes: toggleIn(value.boxes, b) })} className={pill(!!value.boxes?.includes(b))}>{ADVANCED_BOX_LABELS[b]}</button>
            ))}
          </div>
        </div>
      )}
      {ownShown.length >= 2 || (value.ownAddresses?.length ?? 0) > 0 ? (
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
