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

// メールが表示中の場所のものか（送信済みはほかのラベルより優先する。getFindBarBoxKey と同じ）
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
