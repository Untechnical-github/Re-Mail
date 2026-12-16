// 検索モーダルの「検索」ボタン（README §14.7）：押せるかと、Gmail で何を探すかを同じ入力から決める（食い違わないように）。
// 詳細条件と場所は、Gmail の検索式にできるものだけを足す。取り込んだメールには手元の判定（messageMatchesFilter）をもう一度当てるので、
// 検索式は「当てはまるメールを落とさない」ことを優先し、落とすおそれのある条件（「含まない」・受信・返信・転送・形式・リンク・グループ宛て・
// メーリングリスト・宛先の役割など）は式にしない
import { datePresetRange, normalizeDomain, type ConditionSet, type FindBarBoxKey, type MailCategory } from "./filterMatch";
import { matchesBoxes, sameBoxes } from "./advancedConditions";
import { hasSearchMarks, type SearchMarks } from "./searchMarks";

const ALL_BOXES: readonly FindBarBoxKey[] = ["inbox", "archive", "sent", "spam", "trash"];
const BOX_TERMS: Record<FindBarBoxKey, string> = {
  inbox: "in:inbox", sent: "in:sent", spam: "in:spam", trash: "in:trash", archive: "(-in:inbox -in:sent -in:spam -in:trash)",
};
const CATEGORY_TERMS: Record<MailCategory, string> = {
  primary: "category:primary", promotions: "category:promotions", social: "category:social", updates: "category:updates", forums: "category:forums",
};

// 検索式に入れる語：引用符・括弧は空白にする（式の形を壊さない）
const clean = (s: string) => s.replace(/["(){}]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);

// 場所の選択 → 検索式。すべて（何も選ばない・5つ全部）なら ""
export function boxQueryTerm(boxes: readonly FindBarBoxKey[]): string {
  const on = ALL_BOXES.filter(b => matchesBoxes(b, boxes));
  if (on.length === ALL_BOXES.length) return "";
  if (sameBoxes(on, ["inbox", "archive", "sent"])) return "-in:spam -in:trash";
  return on.length === 1 ? BOX_TERMS[on[0]] : `(${on.map(b => BOX_TERMS[b]).join(" OR ")})`;
}

// 'YYYY-MM-DD'（閲覧している端末の時刻でのその日）の始まり
const dayStart = (s: string, plusDays = 0): number => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, (m || 1) - 1, (d || 1) + plusDays).getTime();
};

export function conditionQueryTerms(set: ConditionSet | undefined, now: number): string[] {
  if (!set) return [];
  const out: string[] = [];
  const domain = set.fromDomain ? clean(normalizeDomain(set.fromDomain)) : "";
  if (domain) out.push(`from:${domain}`);
  if (set.category) out.push(CATEGORY_TERMS[set.category]);
  if (set.direction === "sent") out.push("from:me");
  for (const r of set.textRules || []) {
    const k = r.mode === "contains" ? clean(r.keyword || "") : "";
    if (!k) continue;
    if (r.field === "from" || r.field === "to" || r.field === "subject") out.push(`${r.field}:("${k}")`);
    else if (r.field === "body") out.push(`"${k}"`);
  }
  // 期間（秒で指定する。after / before はその時刻を含まないので1秒広げる）
  const starts: number[] = [], ends: number[] = [];
  if (set.datePreset) { const r = datePresetRange(set.datePreset, now); starts.push(r.start); ends.push(r.end); }
  if (set.dateRange?.from) starts.push(dayStart(set.dateRange.from));
  if (set.dateRange?.to) ends.push(dayStart(set.dateRange.to, 1) - 1);
  if (starts.length) out.push(`after:${Math.floor(Math.max(...starts) / 1000) - 1}`);
  if (ends.length) out.push(`before:${Math.floor(Math.min(...ends) / 1000) + 1}`);
  if (set.hasAttachment === true) out.push("has:attachment");
  const name = clean(set.attachmentName || "");
  if (name) out.push(`filename:"${name}"`);
  if (set.isCalendarInvite === true || set.attachmentType === "calendar" || (set.attachmentTypes?.length === 1 && set.attachmentTypes[0] === "calendar")) out.push("filename:ics");
  if (set.size) out.push(`${set.size.comparison}:${set.size.bytes}`);
  // 添付のサイズの範囲（larger / smaller は境目を含まないので1バイト広げる）
  if (set.sizeRangeMb?.min) out.push(`larger:${set.sizeRangeMb.min * 1024 * 1024 - 1}`);
  if (set.sizeRangeMb?.max !== undefined) out.push(`smaller:${set.sizeRangeMb.max * 1024 * 1024 + 1}`);
  if (set.isUnread !== undefined) out.push(set.isUnread ? "is:unread" : "is:read");
  if (set.isStarred === false) out.push("-is:starred");
  if (set.isImportant === false) out.push("-is:important");
  return out;
}

// 対象から Gmail に送る語（2026-12-16 に対象を複数選べるようにした）。「含む」のときだけ：
// 件名か本文を選んでいれば語のまま（Gmail の語の検索。差出人・宛先も見るので広めに取り込み、手元で絞る）、
// 差出人・宛先・添付ファイル名だけなら from:(語) / to:(語) / filename:(語)（複数なら OR）。相手の名前・アドレスだけと「含まない」は語を Gmail に送らない（手元の判定だけ）
export function targetQuery(targets: readonly string[], mode: string, keyword: string): { keyword: string; term: string } {
  const k = clean(keyword);
  if (!k || mode !== "contains") return { keyword: "", term: "" };
  if (targets.includes("subject") || targets.includes("body")) return { keyword: keyword.trim(), term: "" };
  const heads = (["from", "to"] as const).filter(t => targets.includes(t)).map(t => `${t}:("${k}")`);
  if (targets.includes("attachmentName")) heads.push(`filename:("${k}")`);
  return { keyword: "", term: heads.length >= 2 ? `(${heads.join(" OR ")})` : heads[0] || "" };
}

export type ServerSearchPlan = {
  // 「検索」を押せるか（語・印・詳細条件があるか、場所を初期値から変えた）
  enabled: boolean;
  // 語に足す検索式
  terms: string;
  // Gmail 側で絞れているか。false なら条件を式にできないので、新しいメールを取り込んで手元で当てるだけ
  narrowed: boolean;
};
export function planServerSearch(input: {
  keyword: string; marks: SearchMarks; set: ConditionSet | undefined; boxes: readonly FindBarBoxKey[]; defaultBoxes: readonly FindBarBoxKey[]; now?: number;
}): ServerSearchPlan {
  const { keyword, marks, set, boxes, defaultBoxes } = input;
  const boxesChanged = !sameBoxes(boxes, defaultBoxes);
  const enabled = !!keyword.trim() || hasSearchMarks(marks) || !!set || boxesChanged;
  const conditionTerms = conditionQueryTerms(set, input.now ?? Date.now());
  const boxTerm = boxQueryTerm(boxes);
  const terms = [...conditionTerms, boxTerm].filter(Boolean).join(" ");
  // 初期値の場所（迷惑メール・ゴミ箱を除く）だけでは、条件を絞ったことにしない
  const narrowed = !!keyword.trim() || hasSearchMarks(marks) || conditionTerms.length > 0 || (boxesChanged && !!boxTerm);
  return { enabled, terms, narrowed };
}
