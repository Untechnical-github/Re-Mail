// アーカイブ解除の補助（README §13.10）。設定のアーカイブ・迷惑メール・ゴミ箱リストは 2026-12-17 に廃止し、
// 場所タブと検索が代わりになった。残るのは、アーカイブタブのアクションバー等から使う2つだけ。
import type { Email } from "../types/email";
import type { ArchiveRef } from "./chatArchive";
import type { RoomKeyStr } from "./roomKey";

// メールを「受信箱・送信済みへ」戻すときの行き先分け：受け取ったメールは受信箱（INBOX）、
// 送ったメール（SENT ラベル付き）は送信済み（SENT。ゴミ箱・迷惑メールの印を外すだけで受信箱は付けない）
export function moveGroupsFor(move: "RESTORE", mails: readonly Pick<Email, "id" | "labelIds">[]): { destination: "INBOX" | "SENT"; ids: string[] }[] {
  const sent = mails.filter(m => m.labelIds?.includes("SENT")).map(m => m.id);
  const received = mails.filter(m => !m.labelIds?.includes("SENT")).map(m => m.id);
  const out: { destination: "INBOX" | "SENT"; ids: string[] }[] = [];
  if (received.length) out.push({ destination: "INBOX", ids: received });
  if (sent.length) out.push({ destination: "SENT", ids: sent });
  return out;
}

// チャットのアーカイブ解除の対象1件（useChatArchive の unarchiveChats が組み立てる）
export type ArchivedChatRow = {
  key: string;
  room: RoomKeyStr | null;
  ref: ArchiveRef;
  name: string;
  isGroup: boolean;
  addresses: string[];
  ownAddress: string;
};
