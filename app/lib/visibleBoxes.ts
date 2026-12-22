// 表示中の場所（README §13.2・§14.3）。場所のチェックボックスは廃止し、通常の表示は受信箱＋送信済みで固定にした。
// 画面はこの「表示中の場所」を状態として持ち、チャット一覧・トーク・検索・一括操作の対象範囲をこれに合わせる。
// ほかの場所（アーカイブ・迷惑メール・ゴミ箱）のメールは、トークの「〜のメールが含まれています。読み込みますか？」で
// 1通ずつ読み込んだもの（revealedCrossPrompts）だけを、表示中の場所のメールと同じに扱う
import type { Email } from "../types/email";
import { getFindBarBoxKey, type FindBarBoxKey } from "./filterMatch";

export type VisibleBoxes = Record<FindBarBoxKey, boolean>;

// アーカイブ・迷惑メール・ゴミ箱の見せ方（アカウントごと・場所ごとの設定。README §13.2）
// - show：受信箱・送信済みと同じ扱い（一覧・トークに直接出す。読み込みボタンは出さない）
// - button：今の形（トークの読み込みボタンを押すと出す。既定）
// - hidden：一覧にもトークにも出さず、読み込みボタンも出さない（検索で場所を指定したときと場所タブでは扱える）
export type BoxDisplayMode = "show" | "button" | "hidden";
export const BOX_DISPLAY_MODES: readonly BoxDisplayMode[] = ["show", "button", "hidden"];
export const BOX_DISPLAY_LABELS: Readonly<Record<BoxDisplayMode, string>> = Object.freeze({ show: "表示", button: "ボタンを押して表示", hidden: "非表示" }); // 2026-12-22 本人指示で 普通に表示／ボタン読み込み／完全に非表示 から改名
export const DEFAULT_BOX_DISPLAY: BoxDisplayMode = "button";
export type DisplayBoxKey = "archive" | "spam" | "trash";
export const DISPLAY_BOX_KEYS: readonly DisplayBoxKey[] = ["archive", "spam", "trash"];
// アカウント設定に保存する名前
export const BOX_DISPLAY_SETTING_KEY: Readonly<Record<DisplayBoxKey, "archiveDisplay" | "spamDisplay" | "trashDisplay">> = Object.freeze({
  archive: "archiveDisplay", spam: "spamDisplay", trash: "trashDisplay",
});
export type BoxDisplaySettings = { archiveDisplay?: BoxDisplayMode; spamDisplay?: BoxDisplayMode; trashDisplay?: BoxDisplayMode };

export function isBoxDisplayMode(v: unknown): v is BoxDisplayMode {
  return v === "show" || v === "button" || v === "hidden";
}

export function boxDisplayMode(s: BoxDisplaySettings | undefined, box: DisplayBoxKey): BoxDisplayMode {
  const v = s?.[BOX_DISPLAY_SETTING_KEY[box]];
  return isBoxDisplayMode(v) ? v : DEFAULT_BOX_DISPLAY;
}

// 表示中の場所（hidden は「完全に非表示」の場所。表示中でも読み込み済みでも出さない）
export type ResolvedBoxes = VisibleBoxes & { hidden?: Partial<Record<FindBarBoxKey, boolean>> };
// 共通設定から表示中の場所を決める（受信箱・送信済みは常に表示）
export function resolveBoxes(s?: BoxDisplaySettings): ResolvedBoxes {
  const out: ResolvedBoxes = { ...DEFAULT_VISIBLE_BOXES };
  const hidden: Partial<Record<FindBarBoxKey, boolean>> = {};
  for (const box of DISPLAY_BOX_KEYS) {
    const mode = boxDisplayMode(s, box);
    out[box] = mode === "show";
    if (mode === "hidden") hidden[box] = true;
  }
  return Object.keys(hidden).length > 0 ? { ...out, hidden } : out;
}

// メールのアカウント（無ければ呼び出し側が決める）から表示中の場所を引く関数。アカウントごとに設定が違う画面で、メールごとに判定する
export type BoxesResolver = (accountId: string | undefined) => ResolvedBoxes;
export type BoxesInput = ResolvedBoxes | BoxesResolver;

export function boxesFor(input: BoxesInput, accountId: string | undefined): ResolvedBoxes {
  return typeof input === "function" ? input(accountId) : input;
}

// 設定のアカウントごとの一覧から BoxesResolver を作る（アカウントが無いメールは defaultAccount の設定）
export function makeBoxesResolver(byAccount: Record<string, BoxDisplaySettings | undefined>, defaultAccount: string): BoxesResolver {
  const cache = new Map<string, ResolvedBoxes>();
  return (accountId) => {
    const key = accountId || defaultAccount;
    let r = cache.get(key);
    if (!r) { r = resolveBoxes(byAccount[key]); cache.set(key, r); }
    return r;
  };
}

// 場所を1つでも「普通に表示」にしているアカウントがあるか（一覧の取得で、その場所も取るかの判定に使う）
export function anyAccountShows(byAccount: Record<string, BoxDisplaySettings | undefined>, accounts: readonly string[], box: DisplayBoxKey): boolean {
  return accounts.some(a => boxDisplayMode(byAccount[a], box) === "show");
}

export const DEFAULT_VISIBLE_BOXES: Readonly<VisibleBoxes> = Object.freeze({ inbox: true, sent: true, archive: false, spam: false, trash: false });

// 場所の名前（色分けは廃止したので、場所を伝えるときは文字で出す）
export const BOX_LABELS: Readonly<Record<FindBarBoxKey, string>> = Object.freeze({
  inbox: "受信箱", archive: "アーカイブ", sent: "送信済み", spam: "迷惑メール", trash: "ゴミ箱",
});

type BoxEmail = Pick<Email, "labelIds" | "isMe"> & { accountId?: string };

// メールが表示中の場所のものか（getFindBarBoxKey と同じ。ゴミ箱・迷惑メールは送信済みより、送信済みは受信箱・アーカイブより優先する）
export function isInVisibleBoxes(email: BoxEmail, boxes: BoxesInput): boolean {
  return !!boxesFor(boxes, email.accountId)[getFindBarBoxKey(email)];
}

// 「完全に非表示」の場所のメールか（読み込みボタンも出さず、一覧にもトークにも出さない）
export function isHiddenEmail(email: BoxEmail, boxes: BoxesInput): boolean {
  return !!boxesFor(boxes, email.accountId).hidden?.[getFindBarBoxKey(email)];
}

// 画面に出すメールか：表示中の場所のもの、または読み込みボタンで読み込んだもの
export function isShownEmail(email: BoxEmail & Pick<Email, "id">, boxes: BoxesInput, revealed: ReadonlySet<string> | readonly string[]): boolean {
  if (isHiddenEmail(email, boxes)) return false;
  if (isInVisibleBoxes(email, boxes)) return true;
  return Array.isArray(revealed) ? revealed.includes(email.id) : (revealed as ReadonlySet<string>).has(email.id);
}

// チャットを一覧に出すか。表示中の場所のメール（読み込んだものを含む）が1通以上あるときだけ出す。例外：
// - ピン留めしたチャットは、表示中の場所のメールが無くても出す
// - 手動で作ったばかりでメールが1通も無いグループ（どの場所にも無い）は出し続ける
// - まだ送っていない下書きチャットは出す
export function shouldListChat(opts: {
  emails: readonly (BoxEmail & Pick<Email, "id">)[];
  boxes: BoxesInput;
  revealed: ReadonlySet<string> | readonly string[];
  isPinned?: boolean;
  isManualGroup?: boolean;
  isDraft?: boolean;
  isArchivedChat?: boolean;
}): boolean {
  const { emails, boxes, revealed } = opts;
  if (opts.isPinned) return true;
  if (emails.length === 0) return !!opts.isManualGroup || !!opts.isDraft;
  // アーカイブしたチャットは、あとから送ったメールがあっても通常の一覧には戻さない（検索から開く）
  if (opts.isArchivedChat) return false;
  return emails.some(e => isShownEmail(e, boxes, revealed));
}

// トーク画面（メッセージ・入力欄）を出せるか。読み込んだメールがあるチャット、まだ送っていない下書きチャット、
// 手動で作ったメール0通のグループ（一覧に出し続けるもの。shouldListChat の isManualGroup）は出す。どれでもなければ読み込み中の表示にする
// （以前は下書きチャットだけを例外にしていたため、メール0通のグループは開くと「読み込み中...」のまま入力欄が出なかった。2026-12-11）
export function isChatViewReady(opts: { emails: readonly unknown[] | undefined; isDraft?: boolean; isManualGroup?: boolean }): boolean {
  return (!!opts.emails && opts.emails.length > 0) || !!opts.isDraft || !!opts.isManualGroup;
}

// 検索モーダルの場所の絞り込みの初期値（検索条件）。表示中の場所（受信箱＋送信済み）のとおり。アーカイブは足さない（2026-12-18 本人指示。
// 以前〔2026-12-11〕は、アーカイブしたチャットは通常の一覧に出ず検索から開くため足していた。場所のチェックでアーカイブを足せる）。迷惑メール・ゴミ箱は表示中の場所のとおり（チェックで足せる）。
// 以前は表示中の場所をそのまま使っていたため、場所のチェックが出ない「すべて」タブでもアーカイブが外れ、アーカイブしたメールは
// ローカルでもサーバー検索で取り込んだ後でも結果から落ちていた（2026-12-11）
export function searchBoxDefaults(boxes: VisibleBoxes): VisibleBoxes {
  return { ...boxes };
}

// 一覧の取得で場所を絞る検索語（呼ぶ側で OR でつなぐ）。送信済みは from:me（アーカイブ・ゴミ箱に移した分も含む、全場所の送ったメール）と in:sent。
// in:sent は送信済みラベルの付いたメールを確実に含めるため（2026-12-11 に、プラスエイリアスから送ったメールが再読み込み後に消える不具合で足したが、
// 原因は検索式ではなく groupEmails.ts の isOwnMail〔宛先が sendAs の別アカウントのアドレスのときや、送ったメールに INBOX も付いているときに受け取ったメールと判定していた〕だった。README §13.2）
export function boxSearchTerms(flags: { inbox?: boolean; sent?: boolean; spam?: boolean; trash?: boolean }): string[] {
  const terms: string[] = [];
  if (flags.inbox) terms.push("in:inbox");
  if (flags.sent) terms.push("from:me", "in:sent");
  if (flags.spam) terms.push("in:spam");
  if (flags.trash) terms.push("in:trash");
  return terms;
}
