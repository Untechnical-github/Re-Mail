// フィルターツール（作成/アーカイブ/ピン留め/移動/削除）と検索バーで共有する、
// メールが自分の送信したものかどうかの判定・保存場所判定・条件マッチングロジック。
import type { Email } from "../types/email";

// 判定に使うフィールドだけを持つメール（テストや送信直後の仮オブジェクトでは一部が欠けている）
type MatchableEmail = Partial<Email>;

// From ヘッダーから実アドレス部分だけを厳密に取り出す（"表示名 <addr>" 形式ならaddr、
// なければヘッダー全体をそのままアドレスとみなす）。大文字小文字を無視して比較できるよう
// 小文字化・trimまで行う
function extractFromAddress(raw: string): string {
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
  // アーカイブ済み・送信済みのメールはアーカイブできない（迷惑メール・ゴミ箱のメールはアーカイブへ出せる）
  if (action === "archive") return box === "archive" || box === "sent";
  if (action === "delete") return box === "trash" || box === "sent";
  if (action === "move") return box === "sent";
  // 既読・未読にするは、どの場所のメールにも使える
  return false;
}

// from（差出人）・to（宛先：To と Cc）・subject（件名）・body（本文）が、条件の画面で選べる項目（Gmail のフィルターで表せるものだけ。2026-12-13）。
// recipientName / recipientAddress（相手の名前・アドレス。方向で差出人か宛先かが決まる）は以前の条件で、画面では選べない。保存されている分は読めて判定もする
export type TextField = "from" | "to" | "subject" | "body" | "recipientName" | "recipientAddress";
// 条件の画面で選べる項目
export const SELECTABLE_TEXT_FIELDS: readonly TextField[] = ["from", "to", "subject", "body"];
export type DateDirection = "received" | "sent";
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
  dateRange?: { from?: string; to?: string };
  hasAttachment?: boolean;
  isReply?: boolean;
  isForward?: boolean;
  format?: "html" | "text";
  // 未読（true）か既読（false）か。未指定は問わない（Gmail の UNREAD ラベルで判断する）
  isUnread?: boolean;
};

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
export type OwnMatchContext = { mine?: string[]; ownAddress?: string; isOwn?: boolean };

// 受け取ったアドレスの条件に合うか（指定なしは常に合う）
export function matchesOwnAddressCondition(criteria: Pick<FilterCriteria, "ownAddresses">, ownAddress: string): boolean {
  const list = Array.isArray(criteria.ownAddresses) ? criteria.ownAddresses.filter((a): a is string => typeof a === "string") : [];
  if (list.length === 0) return true;
  const own = (ownAddress || "").trim().toLowerCase();
  return list.some(a => a.trim().toLowerCase() === own);
}

// 受け取ったアドレスの条件のうち、今のアカウントの自分のアドレスに無いもの（画面に「見つからないアドレス」と出す）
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
  else target = email.body || "";

  // 保存データが壊れていて語が無い条件は、どのメールにも一致させない（画面全体を落とさないため）
  if (typeof rule?.keyword !== "string" || !rule.keyword) return false;
  const contains = target.toLowerCase().includes(rule.keyword.toLowerCase());
  return rule.mode === "not_contains" ? !contains : contains;
}

function matchesConditionSet(email: MatchableEmail, set: ConditionSet, isSent: boolean): boolean {
  if (set.direction) {
    if (set.direction === "received" && isSent) return false;
    if (set.direction === "sent" && !isSent) return false;
  }

  if (set.textRules && set.textRules.length > 0) {
    if (!set.textRules.every(rule => matchesTextRule(email, rule, isSent, set.direction))) return false;
  }

  if (set.dateRange) {
    const { from, to } = set.dateRange;
    const emailDate = new Date(email.date ?? NaN);
    if (isNaN(emailDate.getTime())) return false; // 日時が壊れている/未解析のメールは期間条件付きでは対象外にする
    if (from && emailDate < parseLocalDayStart(from)) return false;
    if (to && emailDate > parseLocalDayEnd(to)) return false;
  }

  if (set.hasAttachment !== undefined) {
    const has = !!(email.attachments && email.attachments.length > 0);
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

  return true;
}

// 本文を取ってからでないと判断できない条件があるか（本文の語・転送・HTML かテキストか・添付・返信。
// 本文を取っていないメール〔Email.partial〕では仮の値しか無い。README §11.1）。壊れた条件も「要る」とみなす（誤って当てないため）
export function criteriaNeedsContent(criteria: FilterCriteria): boolean {
  try {
    return getConditionSets(criteria).some(set => !set || typeof set !== "object"
      || set.hasAttachment !== undefined || set.isReply !== undefined || set.isForward !== undefined || set.format !== undefined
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
    if (!sets.some(set => matchesConditionSet(email, set, isSent))) return false;
  }

  return true;
}

// チャット一覧のタブ種別（個人／グループ）。以前の「フィルター」タブ（条件で集めるフィルターチャット）は 2026-12-11 に廃止した
// "starred" はスター付きタブ、"important" は重要タブ、`custom:<id>` は「タブを編集」で足したタブ（app/lib/customTabs.ts）
export type ChatListTab = "individual" | "group" | "starred" | "important" | `custom:${string}`;
export function chatConfigTab(cfg: { isGroup?: boolean } | null | undefined): ChatListTab {
  return cfg?.isGroup ? "group" : "individual";
}

// 端末に保存されたタブの値を読む。旧 "filter"（廃止したフィルターのタブ）や壊れた値は個人タブとして読む
export function parseChatListTab(saved: string | null | undefined): ChatListTab {
  if (saved === "group" || saved === "starred" || saved === "important") return saved;
  // 追加したタブの値（custom:<id>）。そのタブがいまもあるかは resolveChatTab（customTabs.ts）で確かめる
  if (typeof saved === "string" && /^custom:[a-z0-9]{4,24}$/.test(saved)) return saved as ChatListTab;
  return "individual";
}

// 廃止したフィルターチャット（条件で集めるグループ。isGroup かつ filterCriteria のある設定行）か。
// 設定の読み込み時にこの行を消す。継続フィルター（filterAction のある行。チャットのアーカイブの継続ルールや
// 廃止済み「非表示」を含む）は isGroup を持たないので対象にならない。条件の無い手動・自動のグループも対象にならない
export function isLegacyFilterChat(cfg: { isGroup?: boolean; filterCriteria?: unknown } | null | undefined): boolean {
  return !!(cfg?.isGroup && cfg.filterCriteria);
}

// FilterCriteria が実質的に何も条件を持っていないか（誤って全件マッチするのを防ぐガード用）
export function isEmptyFilterCriteria(criteria: FilterCriteria): boolean {
  return getConditionSets(criteria).length === 0 && !(criteria.boxes && criteria.boxes.length > 0) && !criteria.accountEmail;
}
