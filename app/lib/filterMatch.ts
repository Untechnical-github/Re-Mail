// フィルターツール（作成/アーカイブ/ピン留め/移動/削除）と検索バーで共有する、
// メールが自分の送信したものかどうかの判定・保存場所判定・条件マッチングロジック。
import type { Email } from "../types/email";
import { splitAddressList, parseAddress } from "./mime";
import { receivedRole } from "./composeRecipients";
import { containsUrl } from "./messageParse";

// 判定に使うフィールドだけを持つメール（テストや送信直後の仮オブジェクトでは一部が欠けている）
type MatchableEmail = Partial<Email>;

// From ヘッダーから実アドレス部分だけを厳密に取り出す（"表示名 <addr>" 形式ならaddr、
// なければヘッダー全体をそのままアドレスとみなす）。大文字小文字を無視して比較できるよう
// 小文字化・trimまで行う
export function extractFromAddress(raw: string): string {
  const match = (raw || "").match(/<([^>]+)>/);
  return ((match ? match[1] : raw) || "").trim().toLowerCase();
}

// メールが自分の送信したものかどうかの判定。バックエンドが返す「生の」メールデータには
// isMe フィールドが元々存在せず、送信直後にローカルで作った表示用オブジェクトにだけ isMe:true を
// 付けている。そのオブジェクトが後から（60秒毎の自動更新や再取得で）生データに上書きされると
// isMe が失われるため、From が自分のアドレスと完全一致するかのフォールバックを必ず併用する。
// myEmailは単一アドレスでも、複数アドレス（メイン＋連携）の配列でも渡せる。
// 注意: 部分一致（.includes）で判定すると、例えば自分が a@gmail.com のとき
// ba@gmail.com からのメールを「自分の送信」と誤判定してしまうため、必ず完全一致で比較する
export function isMineEmail(e: MatchableEmail, myEmail: string | string[]): boolean {
  if (e.isMe) return true;
  const candidates = (Array.isArray(myEmail) ? myEmail : [myEmail]).filter(Boolean).map(a => a.trim().toLowerCase());
  if (candidates.length === 0) return false;
  const fromAddr = extractFromAddress(e.from || "");
  if (!fromAddr) return false;
  return candidates.includes(fromAddr);
}

export type FindBarBoxKey = "inbox" | "archive" | "sent" | "spam" | "trash";

// メッセージがどの場所（受信箱・アーカイブ等）に属するかを判定する。画面のすべて（チャット・検索・場所ごとの確認画面・フィルター）でこれを使う。
// ゴミ箱・迷惑メールは送信済みより優先する（純正 Gmail の送信済みにも、ゴミ箱・迷惑メールにある送ったメールは出ない）。送信済みは受信箱・アーカイブより優先する。
// 以前は送信済みを最優先にしていたため、送信済みの付いたメール（エイリアスから届いたメールなど）をゴミ箱へ移すと、検索の「ゴミ箱」に出ず、
// 送信済みとして移動もできず、受信箱へ戻せなかった（2026-12-11 本番）
function getBoxKey(e: MatchableEmail): FindBarBoxKey {
  const isTrash = e.labelIds?.includes("TRASH");
  const isSpam = e.labelIds?.includes("SPAM");
  const isInbox = e.labelIds?.includes("INBOX");
  const isSent = e.labelIds?.includes("SENT") || e.isMe;
  return isTrash ? "trash" : isSpam ? "spam" : isSent ? "sent" : isInbox ? "inbox" : "archive";
}
export { getBoxKey as getFindBarBoxKey };

// FindBarBoxKey（小文字）⇔ Gmailラベル（大文字）の対応。フィルターツールのアクション（アーカイブ/
// ピン留め/移動/削除）は実際のメール操作（ラベル書き換え等）がGmailラベル大文字キーを使うため必要
export const BOX_KEY_TO_LABEL: Record<FindBarBoxKey, string> = {
  inbox: "INBOX", archive: "ARCHIVE", sent: "SENT", spam: "SPAM", trash: "TRASH",
};

// "archive" はアーカイブする（受信箱・迷惑メール・ゴミ箱から外す。Gmail の「アーカイブ」と同じ）。
// 以前の Re:Mail 独自の「非表示」（hide）は廃止した（README §13.10）
// "star" はスターを付ける（以前の「ピン留め」pin は読み込み時に star として読み替える。starred.ts の normalizeFilterAction）
export type FilterAction = "archive" | "star" | "move" | "delete" | "read" | "unread";

// フィルターツールの非グループアクションにおける場所ごとの対象外ルール。
// 既存の選択モード（CategorizedActionSelect）の isBoxRestricted と同じルールを、
// FindBarBoxKey（小文字）ベースで使えるようにしたもの
export function isActionBoxRestricted(action: FilterAction, box: FindBarBoxKey): boolean {
  // スターはどの場所のメールにも付けられる（純正 Gmail と同じ。ゴミ箱・迷惑メールのメールも）
  if (action === "star") return false;
  // アーカイブ済みのメールはアーカイブできない（迷惑メール・ゴミ箱のメールはアーカイブへ出せる）。
  // 送信済みのメールのアーカイブ・削除は 2026-12-14 に使えるようにした（純正 Gmail と同じ。アーカイブは受信箱から外すだけで、送信済みには残る）。
  // ゴミ箱にある送ったメールは場所がゴミ箱なので、削除はできないまま
  if (action === "archive") return box === "archive";
  if (action === "delete") return box === "trash";
  // 移動は送信済みのメールには使えない（ゴミ箱・迷惑メールにある送ったメールは場所がそちらなので戻せる）
  if (action === "move") return box === "sent";
  // 既読・未読にするは、どの場所のメールにも使える
  return false;
}

// from（差出人）・to（宛先：To と Cc）・subject（件名）・body（本文）が、条件の画面で選べる項目（2026-12-13）。attachmentName（添付ファイル名）は
// Gmail のフィルターの画面だけで選ぶ（Gmail の filename:。2026-12-31）。
// recipientName / recipientAddress（相手の名前・アドレス。方向で差出人か宛先かが決まる）は以前の条件で、画面では選べない。保存されている分は読めて判定もする
export type TextField = "from" | "to" | "subject" | "body" | "attachmentName" | "recipientName" | "recipientAddress";
// 条件の画面で選べる項目
export const SELECTABLE_TEXT_FIELDS: readonly TextField[] = ["from", "to", "subject", "body"];
export type DateDirection = "received" | "sent";
// 検索画面と同じキーワード（2026-12-18 タブの条件を検索と同じ画面にしたため）：語1つ・対象は複数（どれかに含む。含まないなら、どれにも含まない）。
// 対象は textRules の項目に添付ファイル名を足したもの。targets が空なら全部
export type KeywordTarget = Exclude<TextField, "from">; // 差出人は対象にしない（2026-12-20）。保存されていても読まない
export const KEYWORD_TARGETS: readonly KeywordTarget[] = ["recipientName", "recipientAddress", "to", "subject", "body", "attachmentName"];
export type KeywordSearch = { keyword: string; targets: KeywordTarget[]; mode: "contains" | "not_contains" };
export type TextRule = {
  field: TextField;
  mode: "contains" | "not_contains";
  keyword: string;
};

// AND結合された1つの条件セット（方向・テキスト条件・期間・添付・返信・転送・形式）。
// FilterCriteria.conditionSets はこれの配列で、いずれか1つのセットに一致すればOK（OR結合）
export type ConditionSet = {
  // このセット全体を受信メールのみ/送信メールのみに絞り込む（未指定=問わない）。
  // テキスト条件のうち相手の名前/アドレスは、この値に応じてどちらのヘッダーを見るか決まる
  // （受信なら差出人、送信なら宛先。未指定＝問わないのときは相手＝自分でない方を見る）
  direction?: DateDirection;
  textRules?: TextRule[];
  // 検索画面と同じキーワード（textRules とは別。タブの条件で使う）
  keywordSearch?: KeywordSearch;
  // 2つ目からのキーワード（タブの条件の＋。2027-01-02。すべてに当てはまる AND。無い古い保存は1つだけ）
  extraKeywords?: KeywordSearch[];
  dateRange?: { from?: string; to?: string };
  hasAttachment?: boolean;
  isReply?: boolean;
  isForward?: boolean;
  format?: "html" | "text";
  // 未読（true）か既読（false）か。未指定は問わない（Gmail の UNREAD ラベルで判断する）
  isUnread?: boolean;
  // ---- 2026-12-13 に足した、検索・タブの詳細条件（Gmail で表せるものはフィルターでも使う〔2026-12-31〕。表せないものは gmailFilters.ts の unsupportedConditions） ----
  // 宛先の役割：受け取ったメールは自分（エイリアスを含む）が To / Cc のどちらにいたか（どちらにもいなければ bcc＝Bcc・メーリングリスト・自動転送など）。
  // 送ったメールは、その欄に相手がいるか（cc なら Cc を付けて送った）
  recipientRole?: "to" | "cc" | "bcc";
  // 相対の期間（今日・昨日・直近7日・直近30日・今週・今月・今年）。dateRange と両方あれば両方を満たすもの。方向と合わせて「受け取った期間」「送った期間」
  datePreset?: DatePreset;
  // 添付の種類・ファイル名の語（拡張子も含む。本文を取ったメールだけで判定）
  attachmentType?: AttachmentKind;
  attachmentName?: string;
  // スター付き・重要マーク（Gmail の STARRED / IMPORTANT）
  isStarred?: boolean;
  isImportant?: boolean;
  // グループ宛て（自分を除く参加者が2人以上）か、個人宛て（1人）か
  isGroup?: boolean;
  // メーリングリスト経由（List-Id ヘッダー）か。分からないメール（古いキャッシュ）は一致させない
  isMailingList?: boolean;
  // カレンダーの招待（text/calendar のパート・.ics の添付）か。本文を取ったメールだけで判定
  isCalendarInvite?: boolean;
  // Gmail のカテゴリ（CATEGORY_* ラベル）。メインは CATEGORY_PERSONAL か、どのカテゴリも付いていない受け取ったメール
  category?: MailCategory;
  // 本文にリンクがあるか。本文を取ったメールだけで判定
  hasLink?: boolean;
  // 差出人のアドレスのドメイン（サブドメインも含む）
  fromDomain?: string;
  // ---- 2026-12-16 に足した、検索の数字の範囲（検索画面だけで使う。タブの条件の画面には出さない） ----
  // 宛先の人数（自分を除く参加者の数。isGroup と同じ数え方）の下限・上限（両端を含む。無い端は問わない）
  recipientCount?: { min?: number; max?: number };
  // ---- 2026-12-16 に足した、検索の複数選択（検索画面だけで使う。どれか1つに合えば一致。全部選んだときは条件にしない＝無い） ----
  // 宛先の役割（recipientRole と同じ判定のどれか）
  recipientRoles?: ("to" | "cc" | "bcc")[];
  // 添付の種類（どれかの種類の添付がある。ファイル名〔attachmentName〕とは別の条件で、同じ添付でなくてよい）
  attachmentTypes?: AttachmentKind[];
};
export type MailCategory = "primary" | "promotions" | "social" | "updates" | "forums";
export type DatePreset = "today" | "yesterday" | "7d" | "30d" | "thisWeek" | "thisMonth" | "thisYear";
export type AttachmentKind = "image" | "pdf" | "document" | "spreadsheet" | "presentation" | "archive" | "audio" | "video" | "calendar";

export type FilterCriteria = {
  // OR結合される条件セットの配列。空/未指定は「内容条件なし＝保存場所条件だけで絞り込む」を意味する
  conditionSets?: ConditionSet[];
  boxes?: FindBarBoxKey[];
  // 対象アカウント（そのフィルターを持つアカウントのアドレス）。フィルターはアカウントごとで、そのアカウントのメールにだけ効く。
  // 無いフィルターは壊れた設定として、どのメールにも一致させない
  accountEmail?: string;
  // 受け取ったアドレス（そのアカウントの自分のアドレス・小文字）。指定なし（空・未指定）＝そのアカウントの全アドレス。
  // メールの自分のアドレス（ownAddresses.ts の resolveOwnAddress）がこのどれかのときだけ一致する。
  // Gmail 側で消えた・受信専用から外れたアドレスは、どのメールの自分のアドレスにもならないので効かない（エラーにはしない）
  ownAddresses?: string[];
};

// メールの「自分」の判定に使う情報。mine はそのアカウントの自分のアドレスすべて（主アドレス・sendAs・受信専用アドレス）、
// ownAddress はそのメールの自分のアドレス（小文字）。渡さないときは主アドレス（アカウントのアドレス）だけで判定する。
// isOwn はそのメールが自分の送ったメールか（groupEmails.ts の isOwnMail。チャットへの分け方と同じ判定）。方向（受信／送信）の条件に使い、
// 渡さないときは From が mine のどれかか（isMineEmail）で決める。mine には sendAs の別アカウント（相互に sendAs 登録した連携アカウント）も入るため、
// From だけで決めるとそのアカウントから届いたメールが送ったメールになり、「受信」の継続フィルターが効かなかった（2026-12-11 本番）
export type OwnMatchContext = { mine?: string[]; ownAddress?: string; isOwn?: boolean; now?: number };

// 受け取ったアドレスの条件に合うか（指定なしは常に合う）
export function matchesOwnAddressCondition(criteria: Pick<FilterCriteria, "ownAddresses">, ownAddress: string): boolean {
  const list = Array.isArray(criteria.ownAddresses) ? criteria.ownAddresses.filter((a): a is string => typeof a === "string") : [];
  if (list.length === 0) return true;
  const own = (ownAddress || "").trim().toLowerCase();
  return list.some(a => a.trim().toLowerCase() === own);
}

// 受け取ったアドレスの条件のうち、今のアカウントの自分のアドレスに無いもの（選択肢に残して外せるようにする）
export function missingOwnAddresses(criteria: Pick<FilterCriteria, "ownAddresses">, known: string[]): string[] {
  const set = new Set(known.map(a => a.trim().toLowerCase()));
  return (Array.isArray(criteria.ownAddresses) ? criteria.ownAddresses : []).filter(a => typeof a === "string" && !set.has(a.trim().toLowerCase()));
}

// FilterCriteria から、OR評価する条件セットの配列を取り出す（壊れて配列でなければ空）
export function getConditionSets(criteria: FilterCriteria): ConditionSet[] {
  return Array.isArray(criteria.conditionSets) ? criteria.conditionSets : [];
}

// メッセージの「相手」（自分が送信したなら宛先、受信したなら差出人）の生ヘッダー文字列を返す。
// 条件セットの方向（direction）が「問わない」のときに使う
function getPartnerRaw(email: MatchableEmail, isSent: boolean): string {
  return isSent ? (email.to || "") : (email.from || "");
}

function extractName(raw: string): string {
  return raw.split("<")[0].replace(/"/g, "").trim() || raw.trim();
}

function extractAddress(raw: string): string {
  const match = raw.match(/<([^>]+)>/);
  return ((match ? match[1] : raw) || "").trim();
}

// <input type="date"> の "YYYY-MM-DD" 文字列を、閲覧者のローカルタイムゾーンでのその日の
// 開始/終了時刻として解釈する。new Date("YYYY-MM-DD") は日付のみの文字列をUTC 0時として
// パースする仕様のため、そのまま使うと日本時間などUTCより進んでいるタイムゾーンでは、
// 同じ「7月24日」のメールでも午前中に送受信されたものだけ前日UTC扱いになって
// 期間フィルターから漏れてしまう（同じ日の一部のメールだけ対象外になるバグの原因だった）
function parseLocalDayStart(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 0, 0, 0, 0);
}
function parseLocalDayEnd(dateStr: string): Date {
  const [y, m, d] = dateStr.split("-").map(Number);
  return new Date(y, (m || 1) - 1, d || 1, 23, 59, 59, 999);
}

function matchesTextRule(email: MatchableEmail, rule: TextRule, isSent: boolean, direction: DateDirection | undefined): boolean {
  let target = "";
  if (rule.field === "recipientName" || rule.field === "recipientAddress") {
    const raw = direction ? (direction === "sent" ? (email.to || "") : (email.from || "")) : getPartnerRaw(email, isSent);
    target = rule.field === "recipientName" ? extractName(raw) : extractAddress(raw);
  } else if (rule.field === "from") target = email.from || "";
  else if (rule.field === "to") target = `${email.to || ""}, ${email.cc || ""}`;
  else if (rule.field === "subject") target = email.subject || "";
  else if (rule.field === "attachmentName") target = (email.attachments || []).map(a => a.filename || "").join("\n");
  else target = email.body || "";

  // 保存データが壊れていて語が無い条件は、どのメールにも一致させない（画面全体を落とさないため）
  if (typeof rule?.keyword !== "string" || !rule.keyword) return false;
  const contains = target.toLowerCase().includes(rule.keyword.toLowerCase());
  return rule.mode === "not_contains" ? !contains : contains;
}

// 条件セットのキーワード（1つ目と2つ目から。語の無い欄は画面の入力から作るときに落とす）
export const keywordSearchesOf = (set: Pick<ConditionSet, "keywordSearch" | "extraKeywords">): KeywordSearch[] =>
  [...(set.keywordSearch ? [set.keywordSearch] : []), ...(Array.isArray(set.extraKeywords) ? set.extraKeywords : [])];

function matchesKeywordSearch(email: MatchableEmail, k: KeywordSearch, isSent: boolean, direction: DateDirection | undefined): boolean {
  if (typeof k?.keyword !== "string" || !k.keyword) return false;
  const picked = Array.isArray(k.targets) ? KEYWORD_TARGETS.filter(t => k.targets.includes(t)) : [];
  const targets = picked.length > 0 ? picked : KEYWORD_TARGETS;
  const low = k.keyword.toLowerCase();
  const hit = targets.some(t => t === "attachmentName"
    ? (email.attachments || []).some(a => (a.filename || "").toLowerCase().includes(low))
    : matchesTextRule(email, { field: t, mode: "contains", keyword: k.keyword }, isSent, direction));
  return k.mode === "not_contains" ? !hit : hit;
}

function matchesConditionSet(email: MatchableEmail, set: ConditionSet, isSent: boolean, mine: string[] = [], now: number = Date.now()): boolean {
  if (set.direction) {
    if (set.direction === "received" && isSent) return false;
    if (set.direction === "sent" && !isSent) return false;
  }

  if (set.textRules && set.textRules.length > 0) {
    if (!set.textRules.every(rule => matchesTextRule(email, rule, isSent, set.direction))) return false;
  }

  if (!keywordSearchesOf(set).every(k => matchesKeywordSearch(email, k, isSent, set.direction))) return false;

  if (set.dateRange) {
    const { from, to } = set.dateRange;
    const emailDate = new Date(email.date ?? NaN);
    if (isNaN(emailDate.getTime())) return false; // 日時が壊れている/未解析のメールは期間条件付きでは対象外にする
    if (from && emailDate < parseLocalDayStart(from)) return false;
    if (to && emailDate > parseLocalDayEnd(to)) return false;
  }

  if (set.hasAttachment !== undefined) {
    const has = email.hasAttachment ?? !!(email.attachments && email.attachments.length > 0);
    if (has !== set.hasAttachment) return false;
  }

  if (set.isReply !== undefined) {
    const isReply = !!(email.replyToId || email.inReplyTo);
    if (isReply !== set.isReply) return false;
  }

  if (set.isForward !== undefined) {
    if (!!email.isForward !== set.isForward) return false;
  }

  if (set.format !== undefined) {
    const isHtml = !!email.hasHtml;
    if (set.format === "html" && !isHtml) return false;
    if (set.format === "text" && isHtml) return false;
  }

  if (set.isUnread !== undefined) {
    const unread = !!email.labelIds?.includes("UNREAD");
    if (unread !== set.isUnread) return false;
  }

  return matchesExtraConditions(email, set, isSent, mine, now);
}

// ---- 2026-12-13 に足した条件（検索・タブ） ----

// 相対の期間の始まりと終わり（閲覧している端末の時刻で。週は月曜から）
export function datePresetRange(preset: DatePreset, now: number): { start: number; end: number } {
  const d = new Date(now);
  const dayStart = (x: Date) => new Date(x.getFullYear(), x.getMonth(), x.getDate()).getTime();
  const today = dayStart(d);
  const DAY = 86_400_000;
  switch (preset) {
    case "today": return { start: today, end: today + DAY - 1 };
    case "yesterday": return { start: today - DAY, end: today - 1 };
    case "7d": return { start: today - 6 * DAY, end: today + DAY - 1 };
    case "30d": return { start: today - 29 * DAY, end: today + DAY - 1 };
    case "thisWeek": { const back = (d.getDay() + 6) % 7; return { start: dayStart(new Date(d.getFullYear(), d.getMonth(), d.getDate() - back)), end: today + DAY - 1 }; }
    case "thisMonth": return { start: new Date(d.getFullYear(), d.getMonth(), 1).getTime(), end: today + DAY - 1 };
    case "thisYear": return { start: new Date(d.getFullYear(), 0, 1).getTime(), end: today + DAY - 1 };
  }
}

// 添付の種類の拡張子（Gmail のフィルター・検索の filename: にもこの並びで使う。gmailFilters.ts）
export const ATTACHMENT_KIND_EXTENSIONS: Record<AttachmentKind, readonly string[]> = {
  image: ["jpg", "jpeg", "png", "gif", "webp", "heic", "heif", "bmp", "tif", "tiff", "svg"],
  pdf: ["pdf"],
  document: ["doc", "docx", "odt", "rtf", "txt", "pages", "md"],
  spreadsheet: ["xls", "xlsx", "ods", "csv", "tsv", "numbers"],
  presentation: ["ppt", "pptx", "odp", "key"],
  archive: ["zip", "rar", "7z", "tar", "gz", "tgz", "bz2", "xz", "lzh"],
  audio: ["mp3", "m4a", "wav", "aac", "flac", "ogg", "opus"],
  video: ["mp4", "mov", "m4v", "avi", "mkv", "webm", "wmv"],
  calendar: ["ics"],
};
const KIND_EXT = Object.fromEntries(Object.entries(ATTACHMENT_KIND_EXTENSIONS).map(([k, list]) => [k, new RegExp(`\\.(${list.join("|")})$`, "i")])) as Record<AttachmentKind, RegExp>;
const KIND_MIME: Record<AttachmentKind, (m: string) => boolean> = {
  image: m => m.startsWith("image/"),
  pdf: m => m === "application/pdf",
  document: m => m.includes("wordprocessingml") || m === "application/msword" || m === "application/rtf" || m === "text/plain" || m.includes("opendocument.text"),
  spreadsheet: m => m.includes("spreadsheetml") || m === "application/vnd.ms-excel" || m === "text/csv" || m.includes("opendocument.spreadsheet"),
  presentation: m => m.includes("presentationml") || m === "application/vnd.ms-powerpoint" || m.includes("opendocument.presentation"),
  archive: m => /zip|x-rar|x-7z|x-tar|gzip|x-bzip/.test(m),
  audio: m => m.startsWith("audio/"),
  video: m => m.startsWith("video/"),
  calendar: m => m === "text/calendar" || m === "application/ics",
};
export function attachmentKindOf(a: { filename?: string; mimeType?: string }): AttachmentKind | null {
  const name = (a.filename || "").slice(-300), mime = (a.mimeType || "").toLowerCase();
  for (const k of Object.keys(KIND_EXT) as AttachmentKind[]) if (KIND_EXT[k].test(name) || KIND_MIME[k](mime)) return k;
  return null;
}

// 自分を除く参加者の数（送ったメールは To＋Cc、受け取ったメールは差出人＋To＋Cc。groupEmails.ts の participantsOf と同じ数え方。上限あり）
export function otherParticipantCount(email: MatchableEmail, mine: string[], isSent: boolean): number {
  const me = new Set(mine.map(a => a.trim().toLowerCase()));
  const listed = [email.to, email.cc].flatMap(h => splitAddressList((h || "").slice(0, 200_000))).slice(0, 500).map(parseAddress);
  const entries = isSent ? listed : [parseAddress(email.from || ""), ...listed];
  const set = new Set<string>();
  for (const { address } of entries) {
    const a = address.trim().toLowerCase();
    if (a && a.includes("@") && !me.has(a)) set.add(a);
  }
  return set.size;
}

// 宛先の役割。受け取ったメールは自分がいた欄（composeRecipients.ts の receivedRole。To にも Cc にもいなければ bcc）、
// 送ったメールはその欄に相手がいるか
export function matchesRecipientRole(email: MatchableEmail, role: "to" | "cc" | "bcc", isSent: boolean, mine: string[]): boolean {
  if (isSent) {
    const h = role === "to" ? email.to : role === "cc" ? email.cc : email.bcc;
    return splitAddressList((h || "").slice(0, 200_000)).some(e => parseAddress(e).address.includes("@"));
  }
  const r = receivedRole(email, mine);
  return role === "to" ? r === "To" : role === "cc" ? r === "Cc" : r === "宛先に自分なし";
}

function matchesExtraConditions(email: MatchableEmail, set: ConditionSet, isSent: boolean, mine: string[], now: number): boolean {
  if (set.recipientRole && !matchesRecipientRole(email, set.recipientRole, isSent, mine)) return false;
  if (set.recipientRoles?.length && !set.recipientRoles.some(r => matchesRecipientRole(email, r, isSent, mine))) return false;
  if (set.datePreset) {
    const t = new Date(email.date ?? NaN).getTime();
    if (isNaN(t)) return false;
    const { start, end } = datePresetRange(set.datePreset, now);
    if (t < start || t > end) return false;
  }
  if (set.attachmentType || set.attachmentName) {
    const list = email.attachments || [];
    const name = (set.attachmentName || "").trim().toLowerCase();
    const ok = list.some(a => (!set.attachmentType || attachmentKindOf(a) === set.attachmentType) && (!name || (a.filename || "").toLowerCase().includes(name)));
    // 招待は添付の一覧に出ない text/calendar のパートのこともある
    if (!ok && !(set.attachmentType === "calendar" && !name && email.hasCalendar)) return false;
  }
  if (set.attachmentTypes?.length) {
    const kinds = set.attachmentTypes;
    const ok = (email.attachments || []).some(a => { const k = attachmentKindOf(a); return !!k && kinds.includes(k); });
    if (!ok && !(kinds.includes("calendar") && email.hasCalendar)) return false;
  }
  if (set.isStarred !== undefined && !!email.labelIds?.includes("STARRED") !== set.isStarred) return false;
  if (set.isImportant !== undefined && !!email.labelIds?.includes("IMPORTANT") !== set.isImportant) return false;
  if (set.isGroup !== undefined && (otherParticipantCount(email, mine, isSent) >= 2) !== set.isGroup) return false;
  if (set.recipientCount) {
    const n = otherParticipantCount(email, mine, isSent);
    if ((set.recipientCount.min !== undefined && n < set.recipientCount.min) || (set.recipientCount.max !== undefined && n > set.recipientCount.max)) return false;
  }
  if (set.isMailingList !== undefined) {
    if (typeof email.listId !== "string") return false;
    if (!!email.listId !== set.isMailingList) return false;
  }
  if (set.isCalendarInvite !== undefined) {
    const has = !!email.hasCalendar || (email.attachments || []).some(a => attachmentKindOf(a) === "calendar");
    if (has !== set.isCalendarInvite) return false;
  }
  if (set.category && !matchesCategory(email, set.category, isSent)) return false;
  if (set.hasLink !== undefined) {
    const has = email.hasLink ?? ((email.htmlLinks?.length ?? 0) > 0 || containsUrl(email.body || ""));
    if (has !== set.hasLink) return false;
  }
  if (set.fromDomain !== undefined) {
    const want = normalizeDomain(set.fromDomain);
    const address = parseAddress(email.from || "").address.trim().toLowerCase();
    const domain = address.slice(address.lastIndexOf("@") + 1);
    if (!want || !address.includes("@") || (domain !== want && !domain.endsWith(`.${want}`))) return false;
  }
  return true;
}

const CATEGORY_LABEL_IDS: Record<MailCategory, string> = {
  primary: "CATEGORY_PERSONAL", promotions: "CATEGORY_PROMOTIONS", social: "CATEGORY_SOCIAL", updates: "CATEGORY_UPDATES", forums: "CATEGORY_FORUMS",
};
export function matchesCategory(email: MatchableEmail, category: MailCategory, isSent: boolean): boolean {
  if (email.labelIds?.includes(CATEGORY_LABEL_IDS[category])) return true;
  if (category !== "primary" || isSent) return false;
  return !Object.values(CATEGORY_LABEL_IDS).some(l => email.labelIds?.includes(l));
}

// 入力されたドメインを比べる形にする（前後の空白・先頭の @ や . を落として小文字。アドレスを入れたら @ の後ろ）。ドメインにならなければ ""
export function normalizeDomain(input: string): string {
  const s = String(input || "").trim().toLowerCase().slice(0, 320);
  let d = s.slice(s.lastIndexOf("@") + 1);
  while (d.startsWith(".")) d = d.slice(1);
  return d.length > 0 && d.length <= 255 && !/[\s<>"(),;:]/.test(d) ? d : "";
}

// ヘッダーが分からない（古いキャッシュの）メールでは判定できない条件か。分からないメールは一致させず、取り直す対象にする
export function setNeedsHeaderInfo(set: ConditionSet, email: MatchableEmail): boolean {
  return set.isMailingList !== undefined && typeof email.listId !== "string";
}

// 本文を取ってからでないと判断できない条件があるか（本文の語・転送・HTML かテキストか・添付・返信。
// 本文を取っていないメール〔Email.partial〕では仮の値しか無い。README §11.1）。壊れた条件も「要る」とみなす（誤って当てないため）
export function criteriaNeedsContent(criteria: FilterCriteria): boolean {
  try {
    return getConditionSets(criteria).some(set => !set || typeof set !== "object"
      || set.hasAttachment !== undefined || set.isReply !== undefined || set.isForward !== undefined || set.format !== undefined
      || set.attachmentType !== undefined || !!set.attachmentTypes?.length || !!set.attachmentName || set.isCalendarInvite !== undefined || set.hasLink !== undefined
      || keywordSearchesOf(set).some(k => !k || !Array.isArray(k.targets) || k.targets.length === 0 || k.targets.some(t => t === "body" || t === "attachmentName"))
      || (Array.isArray(set.textRules) && set.textRules.some(r => !r || (r.field !== "from" && r.field !== "to" && r.field !== "recipientName" && r.field !== "recipientAddress" && r.field !== "subject"))));
  } catch {
    return true;
  }
}

export function messageMatchesFilter(email: MatchableEmail, criteria: FilterCriteria, myEmail: string, own?: OwnMatchContext): boolean {
  // 保存データが壊れたフィルターが1つあっても、ほかのメールやチャット一覧の表示は止めない（絶対ルール3）
  try {
    // 本文を取っていないメールは、本文が要る条件では当てない（仮の値で誤って動かさない。本文を取ってから判断する）
    if (email.partial && criteriaNeedsContent(criteria)) return false;
    return messageMatchesFilterUnsafe(email, criteria, myEmail, own);
  } catch {
    return false;
  }
}

function messageMatchesFilterUnsafe(email: MatchableEmail, criteria: FilterCriteria, myEmail: string, own?: OwnMatchContext): boolean {
  // アカウントの決まっていないフィルターは壊れた設定なので、どのメールにも一致させない（ほかのアカウントのメールに効かせない）
  if (!criteria.accountEmail) return false;
  // email.accountId が無い（送信直後のローカルfake等）場合は myEmail 名義として扱う。
  // このメール自身が実際に属するアカウントを、以降の受信/送信（isMineEmail）判定にも使う
  const emailAccount = email.accountId || myEmail;
  if (emailAccount !== criteria.accountEmail) return false;
  // 条件セットが配列でない（壊れた設定）なら一致させない（「条件なし」として全件に効かせない）
  if (criteria.conditionSets !== undefined && !Array.isArray(criteria.conditionSets)) return false;

  if (criteria.boxes && criteria.boxes.length > 0) {
    if (!criteria.boxes.includes(getBoxKey(email))) return false;
  }

  if (!matchesOwnAddressCondition(criteria, own?.ownAddress || emailAccount)) return false;

  // 自分（送ったメールか）の判定は、そのアカウントの自分のアドレスすべてで行う
  const mine = own?.mine && own.mine.length > 0 ? [emailAccount, ...own.mine] : emailAccount;
  const isSent = typeof own?.isOwn === "boolean" ? own.isOwn : isMineEmail(email, mine);
  const sets = getConditionSets(criteria);
  if (sets.length > 0) {
    const mineList = Array.isArray(mine) ? mine : [mine];
    if (!sets.some(set => matchesConditionSet(email, set, isSent, mineList, own?.now))) return false;
  }

  return true;
}

// チャット一覧のタブ種別（"individual" は画面では「メイン」）。以前の「フィルター」タブ（条件で集めるフィルターチャット）は 2026-12-11、
// 「グループチャット」のタブは 2026-12-20 に廃止した
// "promotions"・"social"・"forums"・"updates" はプロモーション・ソーシャル・フォーラム・新着（Gmail のカテゴリ）、"otp" は OTP（確認コード・確認リンク。otpDetect.ts）、"starred" はスタータブ、"important" は重要タブ、`custom:<id>` は「タブを編集」で足したタブ（app/lib/customTabs.ts）
export type ChatListTab = "individual" | "archive" | "spam" | "trash" | "promotions" | "social" | "forums" | "updates" | "otp" | "starred" | "important" | "unread" | "unreplied" | "draft" | `custom:${string}` | `label:${string}` | `contact:${string}`;

// 端末に保存されたタブの値を読む。旧 "filter"（廃止したフィルターのタブ）・旧 "group"（廃止したグループのタブ）や壊れた値はメインのタブとして読む
export function parseChatListTab(saved: string | null | undefined): ChatListTab {
  if (saved === "archive" || saved === "spam" || saved === "trash" || saved === "promotions" || saved === "social" || saved === "forums" || saved === "updates" || saved === "otp" || saved === "starred" || saved === "important" || saved === "unread" || saved === "unreplied" || saved === "draft") return saved;
  // 追加したタブの値（custom:<id>）。そのタブがいまもあるかは resolveChatTab（customTabs.ts）で確かめる
  if (typeof saved === "string" && /^custom:[a-z0-9]{4,24}$/.test(saved)) return saved as ChatListTab;
  // ラベルごとのタブ（label:<アカウント>:<ラベルID>。lib/labelTabs.ts）
  if (typeof saved === "string" && /^label:[^:]+:Label_[0-9]{1,20}$/.test(saved)) return saved as ChatListTab;
  // コンタクトのラベルごとのタブ（contact:<アカウント>:<ラベルID>。lib/contactTabs.ts。2026-12-21）
  if (typeof saved === "string" && /^contact:[^:]+:[A-Za-z0-9_-]{1,64}$/.test(saved)) return saved as ChatListTab;
  return "individual";
}

// 廃止したグループチャットの設定行（isGroup のある行。手動・自動のグループと、2026-12-11 に廃止したフィルターチャット〔条件で集めるグループ〕）か。
// グループチャットは 2026-12-20 に廃止した。設定の読み込み時にこの行を消す（中身のメールは個人チャットに残る）。
// 継続フィルター（filterAction のある行。チャットのアーカイブの継続ルールや廃止済み「非表示」を含む）は isGroup を持たないので対象にならない
export function isAbolishedGroupChat(cfg: { isGroup?: boolean } | null | undefined): boolean {
  return !!cfg?.isGroup;
}

// FilterCriteria が実質的に何も条件を持っていないか（誤って全件マッチするのを防ぐガード用）
export function isEmptyFilterCriteria(criteria: FilterCriteria): boolean {
  return getConditionSets(criteria).length === 0 && !(criteria.boxes && criteria.boxes.length > 0) && !criteria.accountEmail;
}
