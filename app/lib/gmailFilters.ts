// Gmail のフィルター（users.settings.filters）と、Re:Mail の条件の画面のあいだの変換（README §13.11・§14.8）。2026-12-13 から
// フィルターの保存先は Gmail だけで、実行も Gmail だけが行う（Re:Mail 独自の保存・自動適用は廃止）。ここは純粋な処理だけ。
// - 条件（ConditionSet）→ Gmail の検索式（criteria.query）。表せない条件（unsupportedConditions）は変換しない
// - Gmail のフィルター → 条件（読めないもの＝Gmail で任意の式で作ったものは null。Gmail の形式で編集する）
// - 実行（アクション）↔ Gmail のラベルの付け外し
// - チャットのアーカイブのフィルター（その相手・参加者のいずれかからのメールをアーカイブ）の組み立てと見分け
// - 以前の Re:Mail のフィルター（D1 の行）を Gmail のフィルターに移す変換と、二重に作らないための見分け
// 入力の長さ・数には上限を置き、後戻りする正規表現は使わない（前から1回なめる）
import type { ChatConfig } from "../types/mail";
import { ATTACHMENT_KIND_EXTENSIONS, KEYWORD_TARGETS, keywordSearchesOf, normalizeDomain, type AttachmentKind, type ConditionSet, type KeywordSearch, type MailCategory, type TextField, type TextRule } from "./filterMatch";
import { ATTACHMENT_KINDS, MAIL_CATEGORIES } from "./advancedConditions";

export type GmailFilterCriteria = {
  from?: string; to?: string; subject?: string; query?: string; negatedQuery?: string;
  hasAttachment?: boolean; excludeChats?: boolean; size?: number; sizeComparison?: string;
};
export type GmailFilterAction = { addLabelIds?: string[]; removeLabelIds?: string[]; forward?: string };
export type GmailFilter = { id: string; criteria: GmailFilterCriteria; action: GmailFilterAction };
export type NewGmailFilter = { criteria: GmailFilterCriteria; action: GmailFilterAction };

// Re:Mail の画面で選べる実行。移動先は受信箱（＝迷惑メールにしない）・アーカイブ・ゴミ箱（Gmail のフィルターは迷惑メールへは移せない）
export type FilterRunAction = "archive" | "star" | "delete" | "read" | "unread" | "move";
export type FilterMoveDestination = "INBOX" | "ARCHIVE" | "TRASH";
export const FILTER_MOVE_DESTINATIONS: readonly FilterMoveDestination[] = ["INBOX", "ARCHIVE", "TRASH"];

const QUERY_MAX = 1500;
const KEYWORD_MAX = 200;
const SAFE_ADDRESS = /^[^\s"(){}]{1,320}@[^\s"(){}]{1,255}$/;
const safeAddress = (a: string): string | null => {
  const v = (a || "").trim().toLowerCase();
  return SAFE_ADDRESS.test(v) ? v : null;
};

// 検索式に入れる語：引用符・括弧・波括弧を除き、空白をまとめる（式を壊さない）。空になったら null
export function cleanKeyword(k: string): string | null {
  let out = "";
  for (const ch of String(k || "").slice(0, KEYWORD_MAX)) {
    if (ch === '"' || ch === "(" || ch === ")" || ch === "{" || ch === "}") continue;
    out += ch;
  }
  const v = out.replace(/\s+/g, " ").trim();
  return v ? v : null;
}

// ---- 条件 → Gmail ----

// その条件セットのうち Gmail のフィルターで表せないもの（日本語の名前）。空なら変換できる。2026-12-31 に Gmail の検索式の演算子
// （support.google.com/mail/answer/7190。フィルターの query は検索ボックスと同じ形式）で見直し、表せるものは変換する：
// 方向（from:me）・期間（after: / before: を秒で）・スター（is:starred）・重要（is:important）・カテゴリ（category:）・
// 添付の種類（filename: に拡張子）・添付ファイル名（filename:）・差出人のドメイン（from:）・検索のキーワード（対象ごとの語の OR）。
// 表せないのは、Gmail に演算子が無いもの（返信・転送・形式・リンク・グループ宛て・宛先の人数・メーリングリスト経由〔list: は宛先が要る〕）、
// 宛先の役割（to: は Cc・Bcc にも当たり、To だけを分けられない）、相対の期間（newer_than: は今からの日数で、今日・今週などの暦では区切れない）。
// これらはフィルターの画面に出さない（検索・タブでは選べる）。以前の「相手の名前・アドレス」は、届いたメールでは差出人なので from として扱う
export function unsupportedConditions(set: ConditionSet): string[] {
  const out: string[] = [];
  if (set.isReply !== undefined) out.push("返信メール");
  if (set.isForward !== undefined) out.push("転送メール");
  if (set.format !== undefined) out.push("形式");
  if (set.hasLink !== undefined) out.push("リンク");
  if (set.isGroup !== undefined) out.push("グループ宛て");
  if (set.recipientCount) out.push("宛先の人数");
  if (set.isMailingList !== undefined) out.push("メーリングリスト経由");
  if (set.recipientRole || set.recipientRoles?.length) out.push("宛先の役割");
  if (set.datePreset) out.push("相対の期間");
  const badDate = (d?: string) => d !== undefined && !DAY_RE.test(d);
  if (set.dateRange && (badDate(set.dateRange.from) || badDate(set.dateRange.to))) out.push("期間");
  if (keywordSearchesOf(set).some(k => !cleanKeyword(k.keyword))) out.push("使えない文字だけの語");
  for (const r of set.textRules || []) if (r && !cleanKeyword(r.keyword)) out.push("使えない文字だけの語");
  return out;
}

const FIELD_OP: Partial<Record<TextField, string>> = { from: "from", to: "to", subject: "subject", attachmentName: "filename", recipientName: "from", recipientAddress: "from" };
const CATEGORY_OPS: Record<MailCategory, string> = { primary: "primary", promotions: "promotions", social: "social", updates: "updates", forums: "forums" };
const DAY_RE = /^\d{4}-\d{2}-\d{2}$/;

function fieldToken(field: TextField, k: string, neg: boolean): string {
  const op = FIELD_OP[field];
  return op ? `${neg ? "-" : ""}${op}:("${k}")` : `${neg ? "-" : ""}"${k}"`;
}
function ruleToken(r: TextRule): string | null {
  const k = cleanKeyword(r.keyword);
  return k ? fieldToken(r.field, k, r.mode === "not_contains") : null;
}
// 検索のキーワード（対象のどれかに含む／どれにも含まない）。対象が空なら全部
function keywordSearchToken(ks: KeywordSearch): string | null {
  const k = cleanKeyword(ks.keyword);
  if (!k) return null;
  const targets = ks.targets?.length ? ks.targets : KEYWORD_TARGETS;
  const heads = [...new Set(targets.map(t => fieldToken(t, k, false)))];
  if (ks.mode === "not_contains") return heads.map(h => `-${h}`).join(" ");
  return heads.length === 1 ? heads[0] : `(${heads.join(" OR ")})`;
}
// 'YYYY-MM-DD'（その端末の時刻でのその日）の始まりの秒
const daySec = (s: string, plusDays = 0): number => {
  const [y, m, d] = s.split("-").map(Number);
  return Math.floor(new Date(y, m - 1, d + plusDays).getTime() / 1000);
};
const pad = (n: number) => String(n).padStart(2, "0");
const secToDay = (sec: number, plusDays = 0): string | null => {
  const t = new Date(sec * 1000);
  if (t.getHours() !== 0 || t.getMinutes() !== 0 || t.getSeconds() !== 0) return null;
  const d = new Date(t.getFullYear(), t.getMonth(), t.getDate() + plusDays);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())}`;
};
// 添付の種類 → filename: の拡張子（種類の並びで）
function kindsToken(kinds: readonly AttachmentKind[]): string {
  const exts = ATTACHMENT_KINDS.filter(k => kinds.includes(k)).flatMap(k => ATTACHMENT_KIND_EXTENSIONS[k]);
  return `filename:(${exts.join(" OR ")})`;
}
// filename: の拡張子の並びが、添付の種類のまとまりにちょうど当たるなら、その種類
function extsToKinds(values: string[]): AttachmentKind[] | null {
  const have = new Set(values.map(v => v.toLowerCase()));
  const kinds = ATTACHMENT_KINDS.filter(k => ATTACHMENT_KIND_EXTENSIONS[k].every(e => have.has(e)));
  const covered = kinds.reduce((n, k) => n + ATTACHMENT_KIND_EXTENSIONS[k].length, 0);
  return kinds.length > 0 && covered === have.size && have.size === values.length ? kinds : null;
}

// 条件セット1つ（＋受け取ったアドレス）を Gmail の検索式にする。表せない・条件が空・長すぎるときは null
export function conditionSetToQuery(set: ConditionSet, ownAddresses: string[] = []): string | null {
  if (unsupportedConditions(set).length > 0) return null;
  const tokens: string[] = [];
  if (set.direction === "sent") tokens.push("from:me");
  if (set.direction === "received") tokens.push("-from:me");
  for (const r of set.textRules || []) {
    const t = ruleToken(r);
    if (t) tokens.push(t);
  }
  for (const k of keywordSearchesOf(set)) { const t = keywordSearchToken(k); if (t) tokens.push(t); }
  const domain = set.fromDomain ? cleanKeyword(normalizeDomain(set.fromDomain)) : null;
  if (domain) tokens.push(`from:(${domain})`);
  // 期間（秒で指定する。after: / before: はその時刻を含まないので、開始は1秒前から、終了は翌日の始まりまで）
  if (set.dateRange?.from) tokens.push(`after:${daySec(set.dateRange.from) - 1}`);
  if (set.dateRange?.to) tokens.push(`before:${daySec(set.dateRange.to, 1)}`);
  if (set.hasAttachment !== undefined) tokens.push(set.hasAttachment ? "has:attachment" : "-has:attachment");
  const kinds = [...new Set([...(set.attachmentTypes || []), ...(set.attachmentType ? [set.attachmentType] : [])])];
  if (kinds.length > 0) tokens.push(kindsToken(kinds));
  const name = set.attachmentName ? cleanKeyword(set.attachmentName) : null;
  if (name) tokens.push(`filename:("${name}")`);
  if (set.isCalendarInvite !== undefined) tokens.push(set.isCalendarInvite ? "filename:ics" : "-filename:ics");
  if (set.isUnread !== undefined) tokens.push(set.isUnread ? "is:unread" : "-is:unread");
  if (set.isStarred !== undefined) tokens.push(set.isStarred ? "is:starred" : "-is:starred");
  if (set.isImportant !== undefined) tokens.push(set.isImportant ? "is:important" : "-is:important");
  if (set.category && CATEGORY_OPS[set.category]) tokens.push(`category:${CATEGORY_OPS[set.category]}`);
  const own = [...new Set(ownAddresses.map(a => (a || "").trim().toLowerCase()).filter(Boolean))];
  if (own.length > 0) {
    const safe = own.map(safeAddress);
    if (safe.some(a => !a)) return null;
    tokens.push(`deliveredto:(${(safe as string[]).join(" OR ")})`);
  }
  if (tokens.length === 0) return null;
  const q = tokens.join(" ");
  return q.length <= QUERY_MAX ? q : null;
}

// フィルターの条件1つ（条件セット＋受け取ったアドレス）。複数の条件は OR（どれか1つに当てはまれば実行する。2027-01-02 本人指示）
export type FilterConditionPart = { set: ConditionSet; ownAddresses: string[] };
export const MAX_FILTER_CONDITIONS = 10;
const isEmptyPart = (p: FilterConditionPart) => Object.keys(p.set).length === 0 && p.ownAddresses.length === 0;
// 条件ごとの検索式を括弧でくくり OR でつないだ1つの検索式にする（空の条件は含めない。条件が1つなら括弧を付けず今までと同じ形）。
// 表せない条件がある・条件が無い・長すぎる・多すぎるときは null
export function conditionPartsToQuery(parts: readonly FilterConditionPart[]): string | null {
  const filled = parts.filter(p => !isEmptyPart(p));
  if (filled.length === 0 || filled.length > MAX_FILTER_CONDITIONS) return null;
  const qs = filled.map(p => conditionSetToQuery(p.set, p.ownAddresses));
  if (qs.some(q => !q)) return null;
  if (qs.length === 1) return qs[0];
  const q = qs.map(x => `(${x})`).join(" OR ");
  return q.length <= QUERY_MAX ? q : null;
}
// 「(式1) OR (式2) …」の形の検索式を、括弧の中の式に分ける（引用符の中の括弧は数えない）。その形でなければ null
export function splitOrGroups(q: string): string[] | null {
  if (q.length > QUERY_MAX) return null;
  const groups: string[] = [];
  let i = 0;
  for (;;) {
    if (q[i] !== "(") return null;
    let depth = 0;
    let quoted = false;
    let j = i;
    for (; j < q.length; j++) {
      const ch = q[j];
      if (quoted) { if (ch === '"') quoted = false; continue; }
      if (ch === '"') quoted = true;
      else if (ch === "(") depth++;
      else if (ch === ")" && --depth === 0) break;
    }
    if (j >= q.length) return null;
    groups.push(q.slice(i + 1, j));
    i = j + 1;
    if (i === q.length) break;
    if (q.slice(i, i + 4) !== " OR ") return null;
    i += 4;
  }
  return groups.length >= 2 && groups.length <= MAX_FILTER_CONDITIONS ? groups : null;
}

// 実行 → Gmail のラベルの付け外し。移動先が使えないときは null
export function actionToGmail(action: FilterRunAction, destination?: string): GmailFilterAction | null {
  switch (action) {
    case "archive": return { removeLabelIds: ["INBOX"] };
    case "star": return { addLabelIds: ["STARRED"] };
    case "delete": return { addLabelIds: ["TRASH"] };
    case "read": return { removeLabelIds: ["UNREAD"] };
    case "unread": return { addLabelIds: ["UNREAD"] };
    case "move":
      if (destination === "INBOX") return { removeLabelIds: ["SPAM"] };
      if (destination === "ARCHIVE") return { removeLabelIds: ["INBOX"] };
      if (destination === "TRASH") return { addLabelIds: ["TRASH"] };
      return null;
  }
}

// ---- 実行（複数をまとめて1つのフィルターに。純正 Gmail のフィルターの作成画面と同じ項目） ----
// Gmail のフィルターの実行は、ラベルの付け外しと転送だけで表す。純正の画面の項目との対応：
// 受信トレイをスキップ（アーカイブ）＝INBOX を外す、既読にする＝UNREAD を外す、スターを付ける＝STARRED、ラベルを付ける＝ユーザーのラベル（1つまで。Gmail の決まり）、
// 削除する＝TRASH、迷惑メールにしない＝SPAM を外す、常に重要マークを付ける＝IMPORTANT、
// 転送（forward）は Re:Mail のフィルターでは廃止した（2026-12-17。転送先を Re:Mail で追加できないため）。転送を含むフィルターは編集できない
// 重要マークをつけない＝IMPORTANT を外す、カテゴリを設定＝CATEGORY_*。未読にする（UNREAD を付ける）は Re:Mail の以前の実行で、純正の画面には無いが API では作れる
export const FILTER_CATEGORIES = ["CATEGORY_PERSONAL", "CATEGORY_SOCIAL", "CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_FORUMS"] as const;
export type FilterCategory = typeof FILTER_CATEGORIES[number];
export const CATEGORY_NAMES: Record<FilterCategory, string> = {
  CATEGORY_PERSONAL: "メイン", CATEGORY_SOCIAL: "ソーシャル", CATEGORY_PROMOTIONS: "プロモーション", CATEGORY_UPDATES: "新着", CATEGORY_FORUMS: "フォーラム",
};
export type FilterActions = {
  archive?: boolean; read?: boolean; unread?: boolean; star?: boolean; label?: string;
  trash?: boolean; neverSpam?: boolean; important?: "always" | "never"; category?: FilterCategory;
};
const USER_LABEL = /^Label_[0-9]{1,20}$/;
const sorted = (a?: string[]) => [...new Set(a || [])].sort();

// 選んだ実行を Gmail の付け外しにする。何も選んでいない・矛盾する（既読と未読）・使えない値（ラベル・転送先の形）なら null
// 「未読にする」を選べるか。Gmail のフィルターの実行に無い（純正の作成画面にも、Gmail API の説明の実行の表にも無い）ので、新しくは選ばせない。
// 以前の Re:Mail が API で作ったフィルターに付いているときだけ、外せるように出す（2026-12-14 の監査。README §13.11）
export function canChooseUnread(original: FilterActions | null | undefined): boolean {
  return !!original?.unread;
}

// 既存のメールにも実行できるか。迷惑メールにしないだけは、既存のメールに当てても
// 何も起きないので実行できない（トグルをグレーアウトする）。それ以外が1つでもあればできる（2026-12-18）
export function canApplyToExistingMail(a: FilterActions): boolean {
  return !!(a.archive || a.read || a.unread || a.star || a.label !== undefined || a.trash || a.important || a.category);
}

export function actionsToGmail(a: FilterActions): GmailFilterAction | null {
  const add: string[] = [], rem: string[] = [];
  if ((a.read && a.unread) || (a.archive && a.trash)) return null;
  if (a.archive) rem.push("INBOX");
  if (a.read) rem.push("UNREAD");
  if (a.unread) add.push("UNREAD");
  if (a.star) add.push("STARRED");
  if (a.label !== undefined) { if (!USER_LABEL.test(a.label)) return null; add.push(a.label); }
  if (a.trash) add.push("TRASH");
  if (a.neverSpam) rem.push("SPAM");
  if (a.important === "always") add.push("IMPORTANT");
  if (a.important === "never") rem.push("IMPORTANT");
  if (a.category !== undefined) { if (!(FILTER_CATEGORIES as readonly string[]).includes(a.category)) return null; add.push(a.category); }
  if (add.length === 0 && rem.length === 0) return null;
  return { ...(add.length ? { addLabelIds: add } : {}), ...(rem.length ? { removeLabelIds: rem } : {}) };
}

// Gmail の付け外しを、選べる実行に読む。読めない付け外し（ほかのシステムラベル・ユーザーのラベルが2つ以上など）があれば null
export function gmailToActions(g: GmailFilterAction): FilterActions | null {
  const out: FilterActions = {};
  for (const id of new Set(g.addLabelIds || [])) {
    if (id === "UNREAD") out.unread = true;
    else if (id === "STARRED") out.star = true;
    else if (id === "TRASH") out.trash = true;
    else if (id === "IMPORTANT") out.important = "always";
    else if ((FILTER_CATEGORIES as readonly string[]).includes(id)) { if (out.category) return null; out.category = id as FilterCategory; }
    else if (USER_LABEL.test(id)) { if (out.label) return null; out.label = id; }
    else return null;
  }
  for (const id of new Set(g.removeLabelIds || [])) {
    if (id === "INBOX") out.archive = true;
    else if (id === "UNREAD") { if (out.unread) return null; out.read = true; }
    else if (id === "SPAM") out.neverSpam = true;
    else if (id === "IMPORTANT") { if (out.important) return null; out.important = "never"; }
    else return null;
  }
  // 転送・テンプレート送信など、Re:Mail で設定できない実行は表せない（編集ボタンを出さない。削除だけできる）
  if (g.forward) return null;
  // アーカイブと削除が両方入っていたら、削除を残してアーカイブを外す（両方は選べない。2026-12-17）
  if (out.archive && out.trash) delete out.archive;
  return Object.keys(out).length > 0 ? out : null;
}

// 実行がアーカイブだけか（チャットのアーカイブのフィルターの見分け）
const isArchiveOnly = (g: GmailFilterAction) => { const a = gmailToActions(g); return !!a && a.archive === true && Object.keys(a).length === 1; };

const SYSTEM_LABEL_NAMES: Record<string, string> = {
  INBOX: "受信箱", STARRED: "スター", TRASH: "ゴミ箱", UNREAD: "未読", SPAM: "迷惑メール", IMPORTANT: "重要", SENT: "送信済み", ...CATEGORY_NAMES,
};
// 実行の説明（labelName でユーザーのラベルの名前を引く。読めない実行も、そのまま文字で出す）
export function describeGmailAction(g: GmailFilterAction, labelName: (id: string) => string | undefined = () => undefined): string {
  const name = (l: string) => SYSTEM_LABEL_NAMES[l] || labelName(l) || `ラベル ${l}`;
  const a = gmailToActions(g);
  if (!a) {
    const parts: string[] = [];
    if (g.addLabelIds?.length) parts.push(`付ける: ${g.addLabelIds.map(name).join("・")}`);
    if (g.removeLabelIds?.length) parts.push(`外す: ${g.removeLabelIds.map(name).join("・")}`);
    if (g.forward) parts.push(`転送: ${g.forward}`);
    return parts.join(" ／ ") || "動作なし";
  }
  const parts: string[] = [];
  if (a.archive) parts.push("アーカイブ");
  if (a.read) parts.push("既読にする");
  if (a.unread) parts.push("未読にする");
  if (a.star) parts.push("スターを付ける");
  if (a.label) parts.push(`ラベル「${name(a.label)}」を付ける`);
  if (a.trash) parts.push("削除");
  if (a.neverSpam) parts.push("迷惑メールにしない");
  if (a.important === "always") parts.push("常に重要マークを付ける");
  if (a.important === "never") parts.push("重要マークをつけない");
  if (a.category) parts.push(`カテゴリ「${CATEGORY_NAMES[a.category]}」`);
  return parts.join("・");
}

// ---- サイズ・チャットを除外（純正の作成画面の「サイズ」「チャットを除外」。条件セットとは別に、フィルター全体にかかる） ----
export type SizeUnit = "MB" | "KB" | "B";
export type FilterSize = { comparison: "larger" | "smaller"; bytes: number };
export type FilterExtras = { size?: FilterSize; excludeChats?: boolean };
const UNIT_BYTES: Record<SizeUnit, number> = { MB: 1024 * 1024, KB: 1024, B: 1 };
// Gmail の size は32ビットの整数（2GB 未満）
export const SIZE_MAX_BYTES = 2_147_483_647;
export function sizeToBytes(value: number, unit: SizeUnit): number | null {
  if (!Number.isFinite(value) || value <= 0) return null;
  const b = Math.round(value * UNIT_BYTES[unit]);
  return b > 0 && b <= SIZE_MAX_BYTES ? b : null;
}
// 画面に出す単位（割り切れる大きい単位）
export function bytesToSize(bytes: number): { value: number; unit: SizeUnit } {
  if (bytes % UNIT_BYTES.MB === 0) return { value: bytes / UNIT_BYTES.MB, unit: "MB" };
  if (bytes % UNIT_BYTES.KB === 0) return { value: bytes / UNIT_BYTES.KB, unit: "KB" };
  return { value: bytes, unit: "B" };
}
export function extrasToCriteria(x: FilterExtras): GmailFilterCriteria {
  const c: GmailFilterCriteria = {};
  if (x.size && Number.isInteger(x.size.bytes) && x.size.bytes > 0 && x.size.bytes <= SIZE_MAX_BYTES) { c.size = x.size.bytes; c.sizeComparison = x.size.comparison; }
  if (x.excludeChats) c.excludeChats = true;
  return c;
}
// Gmail のフィルターのサイズ・チャットを除外を読む。読めない値なら null
export function criteriaExtras(c: GmailFilterCriteria): FilterExtras | null {
  const x: FilterExtras = {};
  if (c.size !== undefined || (c.sizeComparison !== undefined && c.sizeComparison !== "unspecified")) {
    if (!Number.isInteger(c.size) || (c.size as number) <= 0 || (c.sizeComparison !== "larger" && c.sizeComparison !== "smaller")) return null;
    x.size = { comparison: c.sizeComparison, bytes: c.size as number };
  }
  if (c.excludeChats) x.excludeChats = true;
  return x;
}

// ---- Gmail の形式（純正の作成画面と同じ欄）で入れた条件 ----
// Re:Mail の条件セットで表せない Gmail のフィルター（任意の検索式・OR・label: など）は、この形で編集する（そのまま Gmail に送る）
export const RAW_FIELD_MAX = 1500;
export function sanitizeRawCriteria(c: GmailFilterCriteria): GmailFilterCriteria | null {
  const out: GmailFilterCriteria = {};
  for (const k of ["from", "to", "subject", "query", "negatedQuery"] as const) {
    // 改行・制御文字は検索式に入れない
    const v = typeof c[k] === "string" ? (c[k] as string).replace(/[\u0000-\u001f\u007f]/g, " ").trim() : "";
    if (v.length > RAW_FIELD_MAX) return null;
    if (v) out[k] = v;
  }
  if (c.hasAttachment) out.hasAttachment = true;
  const extras = criteriaExtras(c);
  if (!extras) return null;
  Object.assign(out, extrasToCriteria(extras));
  const hasCondition = !!(out.from || out.to || out.subject || out.query || out.negatedQuery || out.hasAttachment || out.size);
  return hasCondition ? out : null;
}

// 検索式の字句（Re:Mail が作る形と、Gmail の画面で作る単純な形だけを読む）。読めない字句があれば null
type Token = { neg: boolean; op: string | null; value: string; group: boolean; quoted: boolean };
function tokenize(q: string): Token[] | null {
  if (q.length > QUERY_MAX) return null;
  const out: Token[] = [];
  let i = 0;
  while (i < q.length) {
    if (q[i] === " ") { i++; continue; }
    let neg = false;
    if (q[i] === "-") { neg = true; i++; }
    // op:
    let op: string | null = null;
    let j = i;
    while (j < q.length && /[a-z]/.test(q[j])) j++;
    if (j > i && q[j] === ":") { op = q.slice(i, j); i = j + 1; }
    if (q[i] === "(") {
      const close = q.indexOf(")", i);
      if (close < 0) return null;
      const inner = q.slice(i + 1, close).trim();
      if (inner.includes("(")) return null;
      out.push({ neg, op, value: inner, group: true, quoted: inner.length >= 2 && inner.startsWith('"') && inner.endsWith('"') });
      i = close + 1;
    } else if (q[i] === '"') {
      const close = q.indexOf('"', i + 1);
      if (close < 0) return null;
      out.push({ neg, op, value: q.slice(i + 1, close), group: false, quoted: true });
      i = close + 1;
    } else {
      let k = i;
      while (k < q.length && q[k] !== " ") k++;
      const v = q.slice(i, k);
      if (!v || /["(){}]/.test(v)) return null;
      out.push({ neg, op, value: v, group: false, quoted: false });
      i = k;
    }
    if (i < q.length && q[i] !== " ") return null;
  }
  return out;
}

const unquote = (v: string) => (v.startsWith('"') && v.endsWith('"') && v.length >= 2 ? v.slice(1, -1) : v);
const isPlain = (v: string) => !!v && !/["(){}]/.test(v) && !/(^|\s)(OR|AND)(\s|$)/.test(v) && !/[a-z]+:/i.test(v);
// 引用符でくくった語は、中に「Re:」などがあっても1つの語（演算子として読まない）
const isPlainToken = (v: string, quoted: boolean) => (quoted ? !!v && !/["(){}]/.test(v) : isPlain(v));

export type ParsedGmailFilter = { set: ConditionSet; ownAddresses: string[]; extras: FilterExtras };

// Gmail のフィルターを、Re:Mail の条件セット1つと受け取ったアドレスに読む。読めないもの（OR・label: など任意の式）は null（Gmail の形式で編集する）
export function parseGmailFilter(f: Pick<GmailFilter, "criteria">): ParsedGmailFilter | null {
  const c = f.criteria || {};
  const extras = criteriaExtras(c);
  if (!extras) return null;
  const rules: TextRule[] = [];
  const set: ConditionSet = {};
  const own: string[] = [];
  const plainRule = (field: TextField, v: string | undefined, neg = false): boolean => {
    if (v === undefined || v === "") return true;
    const x = unquote(v.trim());
    if (!isPlain(x)) return false;
    rules.push({ field, mode: neg ? "not_contains" : "contains", keyword: x });
    return true;
  };
  if (!plainRule("from", c.from) || !plainRule("to", c.to) || !plainRule("subject", c.subject) || !plainRule("body", c.negatedQuery, true)) return null;
  if (c.hasAttachment) set.hasAttachment = true;
  if (c.query) {
    const tokens = tokenize(c.query);
    if (!tokens) return null;
    for (const t of tokens) {
      const v = unquote(t.value.trim());
      const bare = !t.group && !t.quoted;
      if (t.op === null) {
        if ((t.group && !t.quoted) || !isPlainToken(v, t.quoted)) return null;
        rules.push({ field: "body", mode: t.neg ? "not_contains" : "contains", keyword: v });
      } else if (t.op === "from" && bare && v === "me") {
        if (set.direction !== undefined) return null;
        set.direction = t.neg ? "received" : "sent";
      } else if ((t.op === "after" || t.op === "before") && bare && !t.neg && /^[0-9]{1,12}$/.test(v)) {
        // Re:Mail が作る形（その端末の日の始まりの秒）だけ読む。日付の形（2026/01/01）は Gmail が太平洋時間で読むので Gmail の形式で編集する
        const range = set.dateRange || {};
        const day = t.op === "after" ? secToDay(Number(v) + 1) : secToDay(Number(v), -1);
        if (!day || (t.op === "after" ? range.from : range.to)) return null;
        set.dateRange = t.op === "after" ? { ...range, from: day } : { ...range, to: day };
      } else if (t.op === "is" && bare && (v === "starred" || v === "important")) {
        const k = v === "starred" ? "isStarred" : "isImportant";
        if (set[k] !== undefined) return null;
        set[k] = !t.neg;
      } else if (t.op === "category" && bare && !t.neg && (MAIL_CATEGORIES as readonly string[]).includes(v)) {
        if (set.category) return null;
        set.category = v as MailCategory;
      } else if (t.op === "filename" && !t.quoted && !t.neg && extsToKinds(v.split(" OR "))) {
        if (set.attachmentTypes) return null;
        set.attachmentTypes = extsToKinds(v.split(" OR ")) as AttachmentKind[];
      } else if (t.op === "filename") {
        if ((t.group && !t.quoted) || !isPlainToken(v, t.quoted)) return null;
        rules.push({ field: "attachmentName", mode: t.neg ? "not_contains" : "contains", keyword: v });
      } else if (t.op === "from" || t.op === "to" || t.op === "subject") {
        if (!isPlainToken(v, t.quoted)) return null;
        rules.push({ field: t.op, mode: t.neg ? "not_contains" : "contains", keyword: v });
      } else if (t.op === "has" && v === "attachment" && !t.group) {
        if (set.hasAttachment !== undefined) return null;
        set.hasAttachment = !t.neg;
      } else if (t.op === "is" && v === "unread" && !t.group) {
        if (set.isUnread !== undefined) return null;
        set.isUnread = !t.neg;
      } else if (t.op === "deliveredto" && !t.neg) {
        for (const part of v.split(" OR ")) {
          const a = safeAddress(part);
          if (!a) return null;
          own.push(a);
        }
      } else return null;
    }
  }
  if (rules.length > 0) set.textRules = rules;
  // 条件がサイズだけのものは、条件セットに入らないので Gmail の形式で編集する
  if (Object.keys(set).length === 0 && own.length === 0) return null;
  return { set, ownAddresses: own, extras };
}

// 条件が複数（OR）のものも含めて、条件ごとに読む（Re:Mail が作る「(式1) OR (式2)」の形。条件が1つなら parseGmailFilter と同じ）。
// 読めないものは null（Gmail の形式で編集する）
export type ParsedGmailFilterParts = { parts: FilterConditionPart[]; extras: FilterExtras };
export function parseGmailFilterParts(f: Pick<GmailFilter, "criteria">): ParsedGmailFilterParts | null {
  const one = parseGmailFilter(f);
  if (one) return { parts: [{ set: one.set, ownAddresses: one.ownAddresses }], extras: one.extras };
  const c = f.criteria || {};
  const extras = criteriaExtras(c);
  if (!extras || c.from || c.to || c.subject || c.negatedQuery || c.hasAttachment || !c.query) return null;
  const groups = splitOrGroups(c.query);
  if (!groups) return null;
  const parts: FilterConditionPart[] = [];
  for (const g of groups) {
    const p = parseGmailFilter({ criteria: { query: g } });
    if (!p) return null;
    parts.push({ set: p.set, ownAddresses: p.ownAddresses });
  }
  return { parts, extras };
}

function describeSize(c: GmailFilterCriteria): string {
  if (typeof c.size !== "number") return "";
  const { value, unit } = bytesToSize(c.size);
  return `${c.sizeComparison === "smaller" ? "より小さい" : c.sizeComparison === "larger" ? "より大きい" : ""} ${value}${unit === "B" ? "バイト" : unit}`.trim();
}
export function describeFilterSize(c: GmailFilterCriteria): string { return describeSize(c); }

// 条件をそのまま文字で出す（条件の画面で読めないフィルター用）
export function describeGmailCriteria(c: GmailFilterCriteria): string {
  const parts: string[] = [];
  if (c.from) parts.push(`From: ${c.from}`);
  if (c.to) parts.push(`To: ${c.to}`);
  if (c.subject) parts.push(`件名: ${c.subject}`);
  if (c.query) parts.push(`含む: ${c.query}`);
  if (c.negatedQuery) parts.push(`含まない: ${c.negatedQuery}`);
  if (c.hasAttachment) parts.push("添付あり");
  if (c.size !== undefined) parts.push(`サイズ ${describeSize(c)}`);
  if (c.excludeChats) parts.push("チャットを除外");
  return parts.join(" ／ ") || "条件なし";
}

// 既存のメールに一回だけ当てるときの Gmail の検索式（フィルターの条件をできる限りそのまま表す。迷惑メール・ゴミ箱・下書きは
// 探す側で除く）。受け取ったアドレスは条件の query の deliveredto: に入っている。サイズ・チャットを除外も含める。
// 表せない値（サイズの向きが無い等）は、漏れ・混ざりを避けるため null（検索しない）
export function criteriaSearchQuery(c: GmailFilterCriteria): string | null {
  const parts: string[] = [];
  const wrap = (op: string, v?: string) => { const k = v?.trim(); if (k) parts.push(`${op}:(${k})`); };
  wrap("from", c.from); wrap("to", c.to); wrap("subject", c.subject);
  // 条件が複数（OR）の式は括弧でくくってほかの条件と AND にする
  if (c.query?.trim()) parts.push(splitOrGroups(c.query.trim()) ? `(${c.query.trim()})` : c.query.trim());
  if (c.negatedQuery?.trim()) parts.push(`-(${c.negatedQuery.trim()})`);
  if (c.hasAttachment === true) parts.push("has:attachment");
  else if (c.hasAttachment === false) parts.push("-has:attachment");
  if (c.excludeChats) parts.push("-in:chats");
  // サイズは検索式の larger: / smaller:（バイト）
  if (c.size !== undefined || (c.sizeComparison !== undefined && c.sizeComparison !== "unspecified")) {
    if (!Number.isInteger(c.size) || (c.size as number) <= 0 || (c.sizeComparison !== "larger" && c.sizeComparison !== "smaller")) return null;
    parts.push(`${c.sizeComparison}:${c.size}`);
  }
  const q = parts.join(" ").trim();
  return q && q.length <= QUERY_MAX * 3 ? q : null;
}

// ---- チャットのアーカイブ ----

// その相手（グループなら参加者のいずれか）からのメールをアーカイブする Gmail のフィルター。自分のアドレスが主アドレス以外なら、そのアドレスに届いたものだけ
export function chatArchiveFilter(addresses: string[], ownAddress?: string | null): NewGmailFilter | null {
  const list = [...new Set(addresses.map(safeAddress))];
  if (list.length === 0 || list.some(a => !a)) return null;
  let query = `from:(${(list as string[]).join(" OR ")})`;
  if (ownAddress) {
    const own = safeAddress(ownAddress);
    if (!own) return null;
    query += ` deliveredto:(${own})`;
  }
  return query.length <= QUERY_MAX ? { criteria: { query }, action: { removeLabelIds: ["INBOX"] } } : null;
}

// チャットのアーカイブのフィルター（from:(アドレス OR …) ［deliveredto:(自分)］ → アーカイブ）か。そうなら相手のアドレスと自分のアドレス
export function chatArchiveOf(f: Pick<GmailFilter, "criteria" | "action">): { addresses: string[]; ownAddress: string | null } | null {
  const c = f.criteria || {};
  if (c.from || c.to || c.subject || c.negatedQuery || c.hasAttachment || c.size !== undefined || !c.query) return null;
  if (!isArchiveOnly(f.action || {})) return null;
  const tokens = tokenize(c.query);
  if (!tokens || tokens.length < 1 || tokens.length > 2) return null;
  const [fromT, ownT] = tokens;
  if (fromT.op !== "from" || fromT.neg) return null;
  const addresses: string[] = [];
  for (const part of fromT.value.split(" OR ")) { const s = safeAddress(part); if (!s) return null; addresses.push(s); }
  let ownAddress: string | null = null;
  if (ownT) {
    if (ownT.op !== "deliveredto" || ownT.neg) return null;
    ownAddress = safeAddress(ownT.value);
    if (!ownAddress) return null;
  }
  return { addresses, ownAddress };
}

// ---- 二重に作らないための見分け ----

export function filterKey(f: NewGmailFilter): string {
  const c = f.criteria || {};
  const crit = ["from", "to", "subject", "query", "negatedQuery"].map(k => String((c as Record<string, unknown>)[k] ?? "").trim().toLowerCase()).join("\u0001");
  return `${crit}\u0001${c.hasAttachment ? 1 : 0}\u0001${c.size ?? ""}${c.sizeComparison ?? ""}\u0001${c.excludeChats ? 1 : 0}\u0001${sorted(f.action?.addLabelIds).join(",")}\u0001${sorted(f.action?.removeLabelIds).join(",")}\u0001${f.action?.forward || ""}`;
}
// まだ Gmail に無いものだけ（同じ条件・同じ実行のものがあれば作らない）
export function filtersToCreate(wanted: NewGmailFilter[], existing: NewGmailFilter[]): NewGmailFilter[] {
  const have = new Set(existing.map(filterKey));
  const out: NewGmailFilter[] = [];
  for (const w of wanted) {
    const k = filterKey(w);
    if (have.has(k)) continue;
    have.add(k);
    out.push(w);
  }
  return out;
}

// ---- 以前の Re:Mail のフィルター（D1 の行）の移行 ----

export type LegacyConversion = { ok: true; filters: NewGmailFilter[] } | { ok: false; reasons: string[] };

// 以前の継続フィルターの行（チャットのアーカイブの継続ルールを除く）を Gmail のフィルターにする。条件セットごとに1つ。
// 表せない条件（unsupportedConditions・受信箱を含まない場所）・使えない実行（迷惑メールへの移動・廃止した非表示）があれば変換しない
export function legacyFilterToGmail(cfg: ChatConfig): LegacyConversion {
  const reasons: string[] = [];
  const crit = cfg.filterCriteria || {};
  const raw = cfg.filterAction as string | undefined;
  const runAction: FilterRunAction | null = raw === "pin" ? "star" : raw === "archive" || raw === "star" || raw === "delete" || raw === "read" || raw === "unread" || raw === "move" ? raw : null;
  if (!runAction) reasons.push(raw === "hide" ? "非表示" : "動作が分からない");
  // 「未読にする」は Gmail のフィルターの実行に無い（純正の画面にも、Gmail API のフィルターの説明にも無い。2026-12-14 の監査）
  if (runAction === "unread") reasons.push("未読にする");
  const action = runAction ? actionToGmail(runAction, cfg.filterDestination) : null;
  if (runAction && !action) reasons.push("迷惑メールへの移動");
  if (Array.isArray(crit.boxes) && crit.boxes.length > 0 && !crit.boxes.includes("inbox")) reasons.push("受信箱以外の場所");
  const sets = Array.isArray(crit.conditionSets) ? crit.conditionSets : [];
  const own = Array.isArray(crit.ownAddresses) ? crit.ownAddresses.filter((a): a is string => typeof a === "string") : [];
  if (sets.length === 0 && own.length === 0) reasons.push("条件が無い");
  const queries: string[] = [];
  for (const s of sets.length > 0 ? sets : [{}]) {
    const u = unsupportedConditions(s);
    if (u.length > 0) { reasons.push(...u); continue; }
    const q = conditionSetToQuery(s, own);
    if (!q) reasons.push("条件が無い・長すぎる");
    else queries.push(q);
  }
  if (reasons.length > 0 || !action) return { ok: false, reasons: [...new Set(reasons)] };
  return { ok: true, filters: queries.map(query => ({ criteria: { query }, action })) };
}

// ---- アカウントごとのフィルターの状態（useGmailFilters.ts） ----
// 一覧の取得（filters.list）は以前からの権限（gmail.modify）でも通るので、権限（gmail.settings.basic）に同意していないことは、
// 作成・削除が SCOPE_MISSING で断られて初めて分かる（2026-12-13 本番。一覧が読めたため再ログインの入口が出ず、同意し直せなかった）。
// 断られたアカウントは "scope" にし、そのあと一覧を読み直しても（ページを読み直して同意し直すまで）"scope" のまま保つ。一覧は読めるので中身は持つ
export type FilterLoadStatus = "loading" | "ok" | "scope" | "reauth" | "error";
export type AccountFilters = { status: FilterLoadStatus; filters: GmailFilter[] };

// 一覧の中身を見せて・使ってよいか（"scope" でも一覧は読めている）
export function filtersReadable(st: AccountFilters | undefined): st is AccountFilters {
  return !!st && (st.status === "ok" || st.status === "scope");
}
// 書き込みが SCOPE_MISSING で断られたあとの状態（読めている一覧はそのまま）
export function markScopeMissing(st: AccountFilters | undefined): AccountFilters {
  return { status: "scope", filters: st?.filters || [] };
}
// 一覧を読み終えたときの状態。書き込みを断られたアカウントは、一覧が読めても "scope" のまま
export function afterFilterLoad(loaded: AccountFilters, scopeMissing: boolean): AccountFilters {
  return scopeMissing && loaded.status === "ok" ? { status: "scope", filters: loaded.filters } : loaded;
}
