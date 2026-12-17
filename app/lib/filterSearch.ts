// フィルター一覧の検索（フィルター自体を、作成・編集画面と同じ条件・アクションの当てはめで絞る。README §14.8。2026-12-17）。
// 指定した項目はすべて満たすもの（AND）、未指定の項目は問わない。
// Gmail の形式で作られたフィルターや、Re:Mail で表せない実行（転送など）を含むフィルターも対象にし、
// 条件式の文字列とラベルの付け外しそのものに対して判定する（gmailToActions で読めるものに限らない）。
import type { TextRule } from "./filterMatch";
import type { FilterActions, FilterSize, GmailFilter } from "./gmailFilters";

// 検索の指定（作成・編集画面の入力そのまま。空・undefined は未指定）
export type FilterSearchCriteria = {
  // キーワード（対象・含む／含まない）。複数はすべて満たす
  rules: TextRule[];
  // 受け取ったアドレス（deliveredto: に含まれるか。複数選んだら、どれか1つでも含めば当てはまる）
  ownAddresses: string[];
  hasAttachment?: boolean;
  isUnread?: boolean;
  size?: FilterSize;
  excludeChats?: boolean;
  actions: FilterActions;
  // Gmail の形式で指定したときの欄（それぞれ、その欄の文字列に含まれるか）
  raw?: { from?: string; to?: string; subject?: string; query?: string; negatedQuery?: string };
};

export function isEmptyFilterSearch(c: FilterSearchCriteria): boolean {
  return c.rules.length === 0 && c.ownAddresses.length === 0
    && c.hasAttachment === undefined && c.isUnread === undefined && !c.size && c.excludeChats === undefined
    && Object.keys(c.actions).length === 0
    && !(c.raw && Object.values(c.raw).some(v => v?.trim()));
}

// 検索式のゆるい字句分け（Gmail で作られた任意の式でも落とさない。読めない部分はそのまま1つの語として扱う）
type LooseToken = { neg: boolean; op: string | null; value: string };
function looseTokens(q: string): LooseToken[] {
  const out: LooseToken[] = [];
  let i = 0;
  while (i < q.length) {
    if (/\s/.test(q[i])) { i++; continue; }
    let neg = false;
    if (q[i] === "-") { neg = true; i++; }
    let op: string | null = null;
    let j = i;
    while (j < q.length && /[a-z]/i.test(q[j])) j++;
    if (j > i && q[j] === ":") { op = q.slice(i, j).toLowerCase(); i = j + 1; }
    let value: string;
    if (q[i] === "(") {
      const close = q.indexOf(")", i);
      if (close < 0) { value = q.slice(i + 1); i = q.length; }
      else { value = q.slice(i + 1, close); i = close + 1; }
    } else if (q[i] === '"') {
      const close = q.indexOf('"', i + 1);
      if (close < 0) { value = q.slice(i + 1); i = q.length; }
      else { value = q.slice(i + 1, close); i = close + 1; }
    } else {
      let k = i;
      while (k < q.length && !/\s/.test(q[k])) k++;
      value = q.slice(i, k);
      i = k;
    }
    out.push({ neg, op, value: value.replace(/"/g, " ").trim() });
  }
  return out;
}

// larger: / smaller: の値（バイト。K・M 付きも読む）
function parseSizeToken(v: string): number | null {
  const m = /^(\d+(?:\.\d+)?)([km]?)$/i.exec(v.trim());
  if (!m) return null;
  const n = Number(m[1]) * (m[2].toLowerCase() === "m" ? 1024 * 1024 : m[2].toLowerCase() === "k" ? 1024 : 1);
  return Number.isFinite(n) && n > 0 ? Math.round(n) : null;
}

// フィルターの条件を、対象ごとの文字列と項目に分けたもの
type FilterFields = {
  from: string; to: string; subject: string; body: string;
  ownAddresses: string[];
  hasAttachment?: boolean; isUnread?: boolean; size?: FilterSize;
};
function filterFields(f: GmailFilter): FilterFields {
  const c = f.criteria || {};
  const parts: Record<"from" | "to" | "subject" | "body", string[]> = {
    from: c.from ? [c.from] : [], to: c.to ? [c.to] : [], subject: c.subject ? [c.subject] : [],
    // 「含まない」欄の語も、本文の条件に現れる語として見る
    body: c.negatedQuery ? [c.negatedQuery] : [],
  };
  const own: string[] = [];
  let hasAttachment: boolean | undefined = c.hasAttachment;
  let isUnread: boolean | undefined;
  let size: FilterSize | undefined =
    Number.isInteger(c.size) && (c.size as number) > 0 && (c.sizeComparison === "larger" || c.sizeComparison === "smaller")
      ? { comparison: c.sizeComparison, bytes: c.size as number } : undefined;
  for (const t of looseTokens(c.query || "")) {
    if (t.op === "from" || t.op === "to" || t.op === "subject") parts[t.op].push(t.value);
    else if (t.op === null) parts.body.push(t.value);
    else if (t.op === "deliveredto" && !t.neg) {
      for (const a of t.value.split(/\s+OR\s+/i)) { const v = a.trim().toLowerCase(); if (v) own.push(v); }
    } else if (t.op === "has" && t.value.toLowerCase() === "attachment") hasAttachment = !t.neg;
    else if (t.op === "is" && t.value.toLowerCase() === "unread") isUnread = !t.neg;
    else if ((t.op === "larger" || t.op === "smaller") && !t.neg) {
      const bytes = parseSizeToken(t.value);
      if (bytes) size = { comparison: t.op, bytes };
    }
    // label:・in: などほかの演算子は、どの対象の語でもないので入れない
  }
  return {
    from: parts.from.join(" "), to: parts.to.join(" "), subject: parts.subject.join(" "), body: parts.body.join(" "),
    ownAddresses: own, hasAttachment, isUnread, size,
  };
}

const includesWord = (text: string, word: string) => text.toLowerCase().includes(word.trim().toLowerCase());

// アクションの当てはめ（ラベルの付け外しそのもので見る。転送などほかの実行が付いていてもよい）
function actionsMatch(f: GmailFilter, a: FilterActions): boolean {
  const add = new Set(f.action?.addLabelIds || []);
  const rem = new Set(f.action?.removeLabelIds || []);
  if (a.archive && !rem.has("INBOX")) return false;
  if (a.read && !rem.has("UNREAD")) return false;
  if (a.unread && !add.has("UNREAD")) return false;
  if (a.star && !add.has("STARRED")) return false;
  if (a.label !== undefined && !add.has(a.label)) return false;
  if (a.trash && !add.has("TRASH")) return false;
  if (a.neverSpam && !rem.has("SPAM")) return false;
  if (a.important === "always" && !add.has("IMPORTANT")) return false;
  if (a.important === "never" && !rem.has("IMPORTANT")) return false;
  if (a.category !== undefined && !add.has(a.category)) return false;
  return true;
}

// フィルター1つが検索の指定に当てはまるか
export function filterMatchesSearch(f: GmailFilter, c: FilterSearchCriteria): boolean {
  const fields = filterFields(f);
  for (const r of c.rules) {
    // 以前の「相手の名前・アドレス」は、届いたメールでは差出人なので from として見る（conditionSetToQuery と同じ）
    const field = r.field === "recipientName" || r.field === "recipientAddress" ? "from" : r.field;
    const has = includesWord(fields[field], r.keyword);
    if (r.mode === "contains" ? !has : has) return false;
  }
  if (c.ownAddresses.length > 0) {
    const wanted = c.ownAddresses.map(a => a.trim().toLowerCase());
    if (!wanted.some(a => fields.ownAddresses.includes(a))) return false;
  }
  if (c.hasAttachment !== undefined && fields.hasAttachment !== c.hasAttachment) return false;
  if (c.isUnread !== undefined && fields.isUnread !== c.isUnread) return false;
  if (c.size && (!fields.size || fields.size.comparison !== c.size.comparison || fields.size.bytes !== c.size.bytes)) return false;
  if (c.excludeChats !== undefined && (!!f.criteria?.excludeChats) !== c.excludeChats) return false;
  if (c.raw) {
    const crit = f.criteria || {};
    if (c.raw.from?.trim() && !includesWord(fields.from, c.raw.from)) return false;
    if (c.raw.to?.trim() && !includesWord(fields.to, c.raw.to)) return false;
    if (c.raw.subject?.trim() && !includesWord(fields.subject, c.raw.subject)) return false;
    if (c.raw.query?.trim() && !includesWord(crit.query || "", c.raw.query)) return false;
    if (c.raw.negatedQuery?.trim() && !includesWord(crit.negatedQuery || "", c.raw.negatedQuery)) return false;
  }
  return actionsMatch(f, c.actions);
}
