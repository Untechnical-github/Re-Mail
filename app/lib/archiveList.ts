// 設定のアーカイブリスト（README §14.6 の archive_list）の純粋関数。
// - メール：Gmail の検索式（アーカイブの中だけ。検索語に演算子や引用符が入っても、アーカイブ以外が混ざらないように組み立てる）
//   と、取得したページを一覧に重ねる処理
// - チャット：チャットのアーカイブの継続ルールがあるチャットの行（アーカイブした日時の新しい順）と、その絞り込み
// - 両方：複数選択・表示中の全選択
import type { Email } from "../types/email";
import type { ChatConfig } from "../types/mail";
import type { RoomKeyStr } from "./roomKey";
import { decodeRoomKey } from "./roomKey";
import { getFindBarBoxKey } from "./filterMatch";

// 「メール」タブを1回に読む数
export const ARCHIVE_MAIL_PAGE = 30;
// 検索語の上限（長さ・語の数）
export const MAX_ARCHIVE_SEARCH_LENGTH = 200;
export const MAX_ARCHIVE_SEARCH_WORDS = 10;

// 場所が「アーカイブ」のメール：受信箱・送信済み・下書き・迷惑メール・ゴミ箱のどれでもない（§12.1 の getFindBarBoxKey と同じ軸）
export const ARCHIVE_BASE_QUERY = "-in:inbox -in:sent -in:drafts -in:spam -in:trash";

// 検索語を語に分ける。引用符・制御文字は空白にし（語は引用符で囲んで渡すため、引用符を閉じさせない）、空の語は捨てる
export function archiveSearchWords(term: string): string[] {
  const cleaned = String(term || "").slice(0, MAX_ARCHIVE_SEARCH_LENGTH).replace(/["\u0000-\u001f\u007f“”]/g, " ");
  const words = cleaned.split(/\s+/).filter(Boolean);
  return [...new Set(words)].slice(0, MAX_ARCHIVE_SEARCH_WORDS);
}

// アーカイブの中だけを探す Gmail の検索式。語はすべて引用符で囲んだ語句として AND でつなぐ。
// OR・in:inbox・括弧・- なども語句の中の文字になり、アーカイブの条件を外したり広げたりできない
// （Gmail は差出人の名前・アドレス・件名・本文から探す）
export function archiveSearchQuery(term: string): string {
  return [ARCHIVE_BASE_QUERY, ...archiveSearchWords(term).map(w => `"${w}"`)].join(" ");
}

// 取得したメールが場所「アーカイブ」か（検索式で絞っているが、念のため画面の場所の判定でも確かめる）
export function isArchivedMail(email: Email): boolean {
  return !email.labelIds?.includes("DRAFT") && getFindBarBoxKey(email) === "archive";
}

// 読み込んだページを一覧の後ろに足す（同じ ID は足さない。アーカイブでないものは捨てる）
export function mergeArchivePage(current: Email[], page: Email[]): Email[] {
  const seen = new Set(current.map(e => e.id));
  const out = [...current];
  for (const e of page) {
    if (!e?.id || seen.has(e.id) || !isArchivedMail(e)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return out;
}

// メールを受信箱に戻したあと：戻せたものを一覧と選択から外す（戻せなかったものは残す）
export function removeDone<T extends { id: string }>(list: T[], selected: string[], doneIds: string[]): { list: T[]; selected: string[] } {
  const done = new Set(doneIds);
  return { list: list.filter(e => !done.has(e.id)), selected: selected.filter(id => !done.has(id)) };
}

export type ArchivedChatRow = {
  room: RoomKeyStr;
  name: string;
  isGroup: boolean;
  // 相手（個人）／参加者（グループ）のアドレス
  addresses: string[];
  ownAddress: string;
  // アーカイブした日時（継続ルールの filterCreatedAt）。無ければ空
  archivedAt: string;
};

const timeOf = (iso: string): number => {
  const t = new Date(iso).getTime();
  return isNaN(t) ? -Infinity : t;
};

// そのアカウントの、チャットのアーカイブの継続ルールがあるチャットの行。アーカイブした日時の新しい順（日時が無いものは後ろ）
export function archivedChatRowsFor(
  account: string,
  archivedRooms: Map<RoomKeyStr, RoomKeyStr>,
  configs: Record<RoomKeyStr, ChatConfig>,
  describe: (room: RoomKeyStr) => { name: string; isGroup: boolean; addresses: string[] },
): ArchivedChatRow[] {
  const acc = account.toLowerCase();
  const rows: ArchivedChatRow[] = [];
  archivedRooms.forEach((ruleKey, room) => {
    let decoded: ReturnType<typeof decodeRoomKey>;
    try { decoded = decodeRoomKey(room); } catch { return; }
    if (decoded.accountEmail.toLowerCase() !== acc) return;
    const d = describe(room);
    rows.push({
      room, name: d.name, isGroup: d.isGroup, addresses: d.addresses,
      ownAddress: (decoded.ownAddress || decoded.accountEmail).toLowerCase(),
      archivedAt: configs[ruleKey]?.filterCreatedAt || "",
    });
  });
  return rows.sort((a, b) => timeOf(b.archivedAt) - timeOf(a.archivedAt));
}

// チャットの行の絞り込み：チャット名・相手／参加者のアドレス・自分のアドレスに、空白で区切ったすべての語が入っているもの（大文字小文字は区別しない）
export function filterArchivedChatRows(rows: ArchivedChatRow[], term: string): ArchivedChatRow[] {
  const words = String(term || "").slice(0, MAX_ARCHIVE_SEARCH_LENGTH).toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return rows;
  return rows.filter(r => {
    const hay = [r.name, ...r.addresses, r.ownAddress].join("\n").toLowerCase();
    return words.every(w => hay.includes(w));
  });
}

// 1つの選択を切り替える
export function toggleSelected(selected: string[], id: string): string[] {
  return selected.includes(id) ? selected.filter(x => x !== id) : [...selected, id];
}

// 表示中の分がすべて選ばれているか（表示が空なら false）
export function allVisibleSelected(selected: string[], visible: string[]): boolean {
  if (visible.length === 0) return false;
  const s = new Set(selected);
  return visible.every(id => s.has(id));
}

// 表示中の全選択：すべて選ばれていれば表示中の分を外し、そうでなければ表示中の分を足す（表示外の選択はそのまま）
export function toggleAllVisible(selected: string[], visible: string[]): string[] {
  if (allVisibleSelected(selected, visible)) {
    const v = new Set(visible);
    return selected.filter(id => !v.has(id));
  }
  const s = new Set(selected);
  return [...selected, ...visible.filter(id => !s.has(id))];
}
