// メールの移動・削除（ゴミ箱へ）で Gmail に付け外しするラベルと、送るメッセージ ID の整え方。
// サーバー（app/api/emails/route.ts）と画面（useMailApp.ts）の両方から使う

export type MoveDestination = "INBOX" | "ARCHIVE" | "SPAM" | "TRASH" | "SENT";

// 移動のまとまり。account を付けたら、そのアカウントのメールだけを動かす（連携アカウントどうしで同じ ID のメールがあるため。
// 付けないときは開いているチャットのアカウント〔useMailboxActions.ts の accountOfMessage〕）
export type MoveGroup = { ids: string[]; destination: string; account?: string };

export type LabelChange = { addLabelIds: string[]; removeLabelIds: string[] };

// 純正 Gmail の「移動」と同じ付け外しにする（迷惑メールへの移動は SPAM を付けるだけ。純正の「迷惑メールとして報告」の学習とは別で、名前も「移動」のまま。2026-12-17 に復活）。アーカイブは「受信箱から外す」だけで、付けるラベルは無い
// （Gmail にアーカイブというラベルは無い。以前は ARCHIVE を扱っておらず、何も変わらないまま画面だけ移って見えていた）
export function labelChangeFor(destination: unknown): LabelChange | null {
  switch (destination) {
    case "INBOX": return { addLabelIds: ["INBOX"], removeLabelIds: ["TRASH", "SPAM"] };
    case "ARCHIVE": return { addLabelIds: [], removeLabelIds: ["INBOX", "TRASH", "SPAM"] };
    case "SPAM": return { addLabelIds: ["SPAM"], removeLabelIds: ["INBOX", "TRASH"] };
    case "TRASH": return { addLabelIds: ["TRASH"], removeLabelIds: ["INBOX", "SPAM"] };
    // 送ったメールをゴミ箱・迷惑メールから送信済みへ戻す（SENT は付いたままなので外すだけ。受信箱の印は付けない）
    case "SENT": return { addLabelIds: [], removeLabelIds: ["TRASH", "SPAM"] };
    default: return null;
  }
}

// 既読・未読にする。Gmail の既読は「UNREAD ラベルが無い」こと（純正 Gmail の既読・未読と同じ）
export function readLabelChange(read: boolean): LabelChange {
  return read ? { addLabelIds: [], removeLabelIds: ["UNREAD"] } : { addLabelIds: ["UNREAD"], removeLabelIds: [] };
}

// スターを付ける・外す。Gmail のスターは STARRED ラベル（純正 Gmail のスターと同じ。Re:Mail 独自のメッセージのピン留めは 2026-12-13 に廃止してこれに一本化した）
export const STARRED_LABEL = "STARRED";
export function starLabelChange(starred: boolean): LabelChange {
  return starred ? { addLabelIds: [STARRED_LABEL], removeLabelIds: [] } : { addLabelIds: [], removeLabelIds: [STARRED_LABEL] };
}

// Gmail のメッセージ ID は英数字。送信直後の仮 ID（fake-）は Gmail に無いので外す。重複も外す
const GMAIL_ID = /^[A-Za-z0-9]{1,64}$/;
export function sanitizeMessageIds(ids: unknown): string[] {
  if (!Array.isArray(ids)) return [];
  const out = new Set<string>();
  for (const id of ids) {
    if (typeof id === "string" && GMAIL_ID.test(id)) out.add(id);
  }
  return Array.from(out);
}

// Gmail の batchModify は1回に1000件まで
export const BATCH_MODIFY_LIMIT = 1000;
export function chunkIds(ids: string[], size = BATCH_MODIFY_LIMIT): string[][] {
  const out: string[][] = [];
  for (let i = 0; i < ids.length; i += size) out.push(ids.slice(i, i + size));
  return out;
}

// どのアカウントのメールかで ID を分ける（連携アカウントのメールは、そのアカウントのトークンで動かす必要がある）。
// accountOf が空を返したものは fallbackAccount（ログイン中のメインアカウント）として扱う
// メール（の写し）をそのアカウントごとに分けた ID（重なりなし）。チャット単位の操作は、選んだチャットのメールの accountId のアカウントとして送る
// （ID だけで分けると、連携アカウントどうしで同じ ID のメールがあるとき、ほかのアカウントのメールとして送ってしまう）
export function emailIdsByAccount(list: { id: string; accountId?: string }[], fallbackAccount: string): Map<string, string[]> {
  const out = new Map<string, string[]>();
  for (const e of list) {
    const account = e.accountId || fallbackAccount;
    const ids = out.get(account);
    if (!ids) out.set(account, [e.id]);
    else if (!ids.includes(e.id)) ids.push(e.id);
  }
  return out;
}

export function groupIdsByAccount(ids: string[], accountOf: (id: string) => string | undefined, fallbackAccount: string): Map<string, string[]> {
  const groups = new Map<string, string[]>();
  for (const id of ids) {
    const account = accountOf(id) || fallbackAccount;
    const list = groups.get(account);
    if (list) list.push(id); else groups.set(account, [id]);
  }
  return groups;
}
