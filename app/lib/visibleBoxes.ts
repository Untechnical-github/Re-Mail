// 表示中の場所（README §13.2・§14.3）。場所のチェックボックスは廃止し、通常の表示は受信箱＋送信済みで固定にした。
// 画面はこの「表示中の場所」を状態として持ち、チャット一覧・トーク・検索・一括操作の対象範囲をこれに合わせる。
// ほかの場所（アーカイブ・迷惑メール・ゴミ箱）のメールは、トークの「〜のメールが含まれています。読み込みますか？」で
// 1通ずつ読み込んだもの（revealedCrossPrompts）だけを、表示中の場所のメールと同じに扱う
import type { Email } from "../types/email";
import { getFindBarBoxKey, type FindBarBoxKey } from "./filterMatch";

export type VisibleBoxes = Record<FindBarBoxKey, boolean>;

export const DEFAULT_VISIBLE_BOXES: Readonly<VisibleBoxes> = Object.freeze({ inbox: true, sent: true, archive: false, spam: false, trash: false });

// 場所の名前（色分けは廃止したので、場所を伝えるときは文字で出す）
export const BOX_LABELS: Readonly<Record<FindBarBoxKey, string>> = Object.freeze({
  inbox: "受信箱", archive: "アーカイブ", sent: "送信済み", spam: "迷惑メール", trash: "ゴミ箱",
});

type BoxEmail = Pick<Email, "labelIds" | "isMe">;

// メールが表示中の場所のものか（getFindBarBoxKey と同じ。ゴミ箱・迷惑メールは送信済みより、送信済みは受信箱・アーカイブより優先する）
export function isInVisibleBoxes(email: BoxEmail, boxes: VisibleBoxes): boolean {
  return !!boxes[getFindBarBoxKey(email)];
}

// 画面に出すメールか：表示中の場所のもの、または読み込みボタンで読み込んだもの
export function isShownEmail(email: BoxEmail & Pick<Email, "id">, boxes: VisibleBoxes, revealed: ReadonlySet<string> | readonly string[]): boolean {
  if (isInVisibleBoxes(email, boxes)) return true;
  return Array.isArray(revealed) ? revealed.includes(email.id) : (revealed as ReadonlySet<string>).has(email.id);
}

// チャットを一覧に出すか。表示中の場所のメール（読み込んだものを含む）が1通以上あるときだけ出す。例外：
// - ピン留めしたチャットは、表示中の場所のメールが無くても出す
// - 手動で作ったばかりでメールが1通も無いグループ（どの場所にも無い）は出し続ける
// - まだ送っていない下書きチャットは出す
export function shouldListChat(opts: {
  emails: readonly (BoxEmail & Pick<Email, "id">)[];
  boxes: VisibleBoxes;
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

// 検索モーダルの場所の絞り込みの初期値（検索条件）。表示中の場所（受信箱＋送信済み）にアーカイブを足す。
// アーカイブしたチャットは通常の一覧に出ず検索から開くため（README §13.10）。迷惑メール・ゴミ箱は表示中の場所のとおり（チェックで足せる）。
// 以前は表示中の場所をそのまま使っていたため、場所のチェックが出ない「すべて」タブでもアーカイブが外れ、アーカイブしたメールは
// ローカルでもサーバー検索で取り込んだ後でも結果から落ちていた（2026-12-11）
export function searchBoxDefaults(boxes: VisibleBoxes): VisibleBoxes {
  return { ...boxes, archive: true };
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
