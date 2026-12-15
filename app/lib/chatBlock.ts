// チャットのブロック（アクションバーの「ブロック」。README §14.3）。意味は設定のブロック（gmailSettings.ts の blockFilterFor）と同じ：
// 相手のアドレスを From とする Gmail のフィルターを作り、これから届くメールをゴミ箱か迷惑メールへ送る（行き先は選ぶ。
// これまでのメールも対象にするかも選べ、選んだときはフィルターの既存適用〔applyFilterToExisting〕と同じ仕組みで動かす）。
// 個人チャットだけが対象（グループは参加者のうち誰を止めるか決められず、無関係の人まで止めてしまうため）。このファイルは純粋関数だけ
import { type RoomKeyStr, decodeRoomKey } from "./roomKey";
import { blockFilterFor, cleanBlockAddress, blockedList, type BlockDestination } from "./gmailSettings";
import type { GmailFilter, NewGmailFilter } from "./gmailFilters";

export type ChatBlockPlan = {
  // 作るフィルター（アカウントごと。同じ相手は1つ）
  items: { account: string; address: string; filter: NewGmailFilter }[];
  // もうブロックしている相手（フィルターは作らない。これまでのメールも対象にするときの適用だけ行う）
  alreadyItems: { account: string; address: string }[];
  // もうブロックしている件数、ブロックできない（グループ・アドレス不明・自分のアドレス）件数
  already: number;
  unavailable: number;
};

// そのチャットをブロックできるか（グループ・相手のアドレスが無いもの・自分のアドレスはできない）
export function blockableAddress(room: RoomKeyStr, isGroup: boolean, partner: string): string | null {
  if (isGroup) return null;
  const address = cleanBlockAddress(partner || "");
  if (!address) return null;
  const { accountEmail } = decodeRoomKey(room);
  return address === accountEmail.toLowerCase() ? null : address;
}

// 選んだチャットのうち1つでもブロックできれば true（できないものだけの選択ではボタンを押せなくする）
export function canBlockAny(rooms: readonly RoomKeyStr[], isGroup: (r: RoomKeyStr) => boolean, partnerOf: (r: RoomKeyStr) => string): boolean {
  return rooms.some(r => blockableAddress(r, isGroup(r), partnerOf(r)) !== null);
}

// 作るフィルターを決める。existing はアカウントごとの今ある Gmail のフィルター（読めたアカウントだけ）
export function planChatBlock(
  rooms: readonly RoomKeyStr[], isGroup: (r: RoomKeyStr) => boolean, partnerOf: (r: RoomKeyStr) => string,
  existing: Record<string, readonly GmailFilter[] | undefined>,
  destination: BlockDestination = "trash",
): ChatBlockPlan {
  const plan: ChatBlockPlan = { items: [], alreadyItems: [], already: 0, unavailable: 0 };
  const seen = new Set<string>();
  for (const room of rooms) {
    const address = blockableAddress(room, isGroup(room), partnerOf(room));
    const { accountEmail: account } = decodeRoomKey(room);
    if (!address) { plan.unavailable++; continue; }
    const key = `${account}\n${address}`;
    if (seen.has(key)) continue;
    seen.add(key);
    if (blockedList(existing[account] || []).some(b => b.address === address)) { plan.already++; plan.alreadyItems.push({ account, address }); continue; }
    const filter = blockFilterFor(address, destination);
    if (!filter) { plan.unavailable++; continue; }
    plan.items.push({ account, address, filter });
  }
  return plan;
}
