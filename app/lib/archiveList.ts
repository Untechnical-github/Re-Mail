// 設定のアーカイブ（README §14.6 の archive_list）の純粋関数。迷惑メール・ゴミ箱のメール一覧も同じ仕組み（boxList：場所ごとの検索式・戻し先）。
// - メール：Gmail の検索式（アーカイブの中だけ。検索語に演算子や引用符が入っても、アーカイブ以外が混ざらないように組み立てる）
//   と、取得したページを一覧に重ねる処理
// - チャット：チャットのアーカイブの Gmail のフィルター（と、まだ移していない以前の継続ルール）の行と、その絞り込み
// - 両方：複数選択・表示中の全選択
import type { Email } from "../types/email";
import type { ArchiveRef, ArchiveFilterInfo } from "./chatArchive";
import type { RoomKeyStr } from "./roomKey";
import { decodeRoomKey } from "./roomKey";
import { getFindBarBoxKey } from "./filterMatch";

// 「メール」タブを1回に読む数
export const ARCHIVE_MAIL_PAGE = 30;
// 検索語の上限（長さ・語の数）
export const MAX_ARCHIVE_SEARCH_LENGTH = 200;
export const MAX_ARCHIVE_SEARCH_WORDS = 10;

// 設定のメール一覧（アーカイブ・迷惑メール・ゴミ箱）の場所
export type BoxListKey = "archive" | "spam" | "trash";

// 場所が「アーカイブ」のメール：受信箱・送信済み・下書き・迷惑メール・ゴミ箱のどれでもない（§12.1 の getFindBarBoxKey と同じ軸）
export const ARCHIVE_BASE_QUERY = "-in:inbox -in:sent -in:drafts -in:spam -in:trash";

// 一覧のメールの移動（行き先）。RESTORE＝受信箱・送信済み：受け取ったメールは受信箱へ、送ったメールは送信済みへ戻る（moveGroupsFor）
export type BoxMoveKey = "TRASH" | "RESTORE" | "ARCHIVE";
export type BoxMove = { key: BoxMoveKey; label: string; restoredText: string; confirm: string };
const MOVE_TRASH: BoxMove = {
  key: "TRASH", label: "ゴミ箱へ", restoredText: "ゴミ箱に移しました",
  confirm: "Gmail のゴミ箱に移します。ゴミ箱のメールは Gmail が一定期間のあとに自動で削除します。",
};
const MOVE_ARCHIVE: BoxMove = {
  key: "ARCHIVE", label: "アーカイブへ", restoredText: "アーカイブに移しました",
  confirm: "受信箱・迷惑メール・ゴミ箱の印を外します（スター・重要・ラベル・送信済みの印は変えません）。",
};

export type BoxListInfo = {
  // 画面の題名・一覧の呼び名
  title: string;
  // その場所のメールの Gmail の検索式（迷惑メール・ゴミ箱は includeTrash=true で取る）
  baseQuery: string;
  includeTrash: boolean;
  // この場所のメールを移せる行き先（ここに無い行き先へは移せない。迷惑メールへの移動は無い）
  moves: readonly BoxMove[];
  empty: string;
};
export const BOX_LIST: Readonly<Record<BoxListKey, BoxListInfo>> = Object.freeze({
  archive: {
    title: "アーカイブ", baseQuery: ARCHIVE_BASE_QUERY, includeTrash: false,
    moves: [MOVE_TRASH, {
      key: "RESTORE", label: "受信箱・送信済みへ", restoredText: "受信箱・送信済みに戻しました",
      confirm: "受け取ったメールは受信箱へ、送ったメールは送信済みへ戻します。チャットのアーカイブ（Gmail のフィルター）は解除しないので、アーカイブしたチャットは一覧に出ないままで、これから届くメールも Gmail が自動でアーカイブします。",
    }],
    empty: "アーカイブしたメールはありません",
  },
  spam: {
    title: "迷惑メール", baseQuery: "in:spam", includeTrash: true,
    moves: [MOVE_TRASH, {
      key: "RESTORE", label: "受信箱・送信済みへ", restoredText: "迷惑メールでない形（受信箱・送信済み）に戻しました",
      confirm: "Gmail の「迷惑メールではない」と同じ操作で、受け取ったメールは受信箱へ、送ったメールは送信済みへ戻します。差出人のブロックなどのフィルターは変えません。",
    }, MOVE_ARCHIVE],
    empty: "迷惑メールはありません",
  },
  trash: {
    title: "ゴミ箱", baseQuery: "in:trash", includeTrash: true,
    moves: [{
      key: "RESTORE", label: "受信箱・送信済みへ", restoredText: "ゴミ箱から戻しました",
      confirm: "Gmail の「元に戻す」と同じく、受け取ったメールは受信箱へ、送ったメールは送信済みへ戻します。完全に削除することはしません。",
    }, MOVE_ARCHIVE],
    empty: "ゴミ箱のメールはありません",
  },
});

// 行き先ごとに、mailboxOps.labelChangeFor へ渡す移動先とメール ID に分ける。
// RESTORE は送ったメール（SENT）を「SENT」（ゴミ箱・迷惑メールの印を外すだけ）、それ以外を「INBOX」にする（送ったメールに受信箱の印を付けない）
export function moveGroupsFor(move: BoxMoveKey, mails: readonly Pick<Email, "id" | "labelIds">[]): { destination: "TRASH" | "ARCHIVE" | "INBOX" | "SENT"; ids: string[] }[] {
  if (move !== "RESTORE") return mails.length ? [{ destination: move, ids: mails.map(m => m.id) }] : [];
  const sent = mails.filter(m => m.labelIds?.includes("SENT")).map(m => m.id);
  const received = mails.filter(m => !m.labelIds?.includes("SENT")).map(m => m.id);
  const out: { destination: "INBOX" | "SENT"; ids: string[] }[] = [];
  if (received.length) out.push({ destination: "INBOX", ids: received });
  if (sent.length) out.push({ destination: "SENT", ids: sent });
  return out;
}

// 検索語を語に分ける。引用符・制御文字は空白にし（語は引用符で囲んで渡すため、引用符を閉じさせない）、空の語は捨てる
export function archiveSearchWords(term: string): string[] {
  const cleaned = String(term || "").slice(0, MAX_ARCHIVE_SEARCH_LENGTH).replace(/["\u0000-\u001f\u007f“”]/g, " ");
  const words = cleaned.split(/\s+/).filter(Boolean);
  return [...new Set(words)].slice(0, MAX_ARCHIVE_SEARCH_WORDS);
}

// その場所の中だけを探す Gmail の検索式。語はすべて引用符で囲んだ語句として AND でつなぐ。
// OR・in:inbox・括弧・- なども語句の中の文字になり、場所の条件を外したり広げたりできない
// （Gmail は差出人の名前・アドレス・件名・本文から探す）
export function boxSearchQuery(box: BoxListKey, term: string): string {
  return [BOX_LIST[box].baseQuery, ...archiveSearchWords(term).map(w => `"${w}"`)].join(" ");
}
export function archiveSearchQuery(term: string): string {
  return boxSearchQuery("archive", term);
}

// 取得したメールがその場所か（検索式で絞っているが、念のため画面の場所の判定でも確かめる）
export function isMailInBox(email: Email, box: BoxListKey): boolean {
  return !email.labelIds?.includes("DRAFT") && getFindBarBoxKey(email) === box;
}
export function isArchivedMail(email: Email): boolean {
  return isMailInBox(email, "archive");
}

// 読み込んだページを一覧の後ろに足す（同じ ID は足さない。その場所でないものは捨てる）
export function mergeBoxPage(current: Email[], page: Email[], box: BoxListKey): Email[] {
  const seen = new Set(current.map(e => e.id));
  const out = [...current];
  for (const e of page) {
    if (!e?.id || seen.has(e.id) || !isMailInBox(e, box)) continue;
    seen.add(e.id);
    out.push(e);
  }
  return out;
}
export function mergeArchivePage(current: Email[], page: Email[]): Email[] {
  return mergeBoxPage(current, page, "archive");
}

// メールを戻したあと：戻せたものを一覧と選択から外す（戻せなかったものは残す）
export function removeDone<T extends { id: string }>(list: T[], selected: string[], doneIds: string[]): { list: T[]; selected: string[] } {
  const done = new Set(doneIds);
  return { list: list.filter(e => !done.has(e.id)), selected: selected.filter(id => !done.has(id)) };
}

export type ArchivedChatRow = {
  // 行の見分け（選択に使う）。Gmail のフィルターは `gmail:<フィルターID>`、以前の継続ルールは `legacy:<チャット>`
  key: string;
  // 対応するチャット（分からないときは null。Gmail で作ったフィルターで、そのアドレスのチャットがまだ読み込まれていないなど）
  room: RoomKeyStr | null;
  ref: ArchiveRef;
  name: string;
  isGroup: boolean;
  // 相手（個人）／参加者（グループ）のアドレス
  addresses: string[];
  ownAddress: string;
};

// そのアカウントのアーカイブリストのチャットの行（README §14.6）：チャットのアーカイブの Gmail のフィルターごとに1行と、まだ移していない以前の継続ルールの行。
// Gmail のフィルターの行は、対応するチャットがあればその名前、無ければアドレスを出す。名前の順
export function archivedChatRowsFor(
  account: string,
  filters: readonly ArchiveFilterInfo[],
  archivedRooms: Map<RoomKeyStr, ArchiveRef>,
  describe: (room: RoomKeyStr) => { name: string; isGroup: boolean; addresses: string[] },
): ArchivedChatRow[] {
  const acc = account.toLowerCase();
  const rows: ArchivedChatRow[] = [];
  const roomOfFilter = new Map<string, RoomKeyStr>();
  archivedRooms.forEach((ref, room) => { if (ref.kind === "gmail" && !roomOfFilter.has(ref.filterId)) roomOfFilter.set(ref.filterId, room); });
  for (const f of filters) {
    if (f.account.toLowerCase() !== acc) continue;
    const room = roomOfFilter.get(f.filterId) || null;
    const d = room ? describe(room) : null;
    rows.push({
      key: `gmail:${f.filterId}`, room, ref: { kind: "gmail", ...f },
      name: d?.name || f.addresses.join("、"), isGroup: d ? d.isGroup : f.addresses.length > 1, addresses: d?.addresses.length ? d.addresses : f.addresses,
      ownAddress: (f.ownAddress || account).toLowerCase(),
    });
  }
  archivedRooms.forEach((ref, room) => {
    if (ref.kind !== "legacy") return;
    let decoded: ReturnType<typeof decodeRoomKey>;
    try { decoded = decodeRoomKey(room); } catch { return; }
    if (decoded.accountEmail.toLowerCase() !== acc) return;
    const d = describe(room);
    rows.push({ key: `legacy:${room}`, room, ref, name: d.name, isGroup: d.isGroup, addresses: d.addresses, ownAddress: (decoded.ownAddress || decoded.accountEmail).toLowerCase() });
  });
  return rows.sort((a, b) => a.name.localeCompare(b.name, "ja"));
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
