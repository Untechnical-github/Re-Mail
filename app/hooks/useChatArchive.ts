// チャットのアーカイブ／解除（README §13.10）。Re:Mail 独自の非表示の代わりに Gmail のアーカイブに同期させる。
// - アーカイブ：そのチャットの受信箱のメールを、読み込み済みのものだけでなくすべて Gmail でアーカイブし（ID だけの一覧 idsOnly で
//   たどる）、これから届くメールも自動でアーカイブする継続ルールを登録する（継続フィルターの行。自動で当てるのは useMailboxActions.ts）
// - 解除：継続ルールを消し、そのチャットのアーカイブ済みのメールをすべて受信箱に戻す
// 迷惑メール・ゴミ箱のメールは動かさない。判定と検索式は app/lib/chatArchive.ts
import { useMemo, type MutableRefObject } from "react";
import type { Session } from "next-auth";
import type { ChatConfig } from "../types/mail";
import type { Email } from "../types/email";
import { type LocalKey, type RoomKeyStr, asLocalKey, decodeRoomKey } from "../lib/roomKey";
import { getFindBarBoxKey } from "../lib/filterMatch";
import { mailIdentity } from "../lib/historySync";
import { chunkIds, type MoveDestination } from "../lib/mailboxOps";
import { logError, logWarn } from "../lib/safeLog";
import type { OwnAddressBook } from "../lib/ownAddresses";
import {
  ARCHIVE_LIST_PAGE, MAX_CHAT_ARCHIVE_IDS, EMPTY_CHAT_MOVE_RESULT, addChatMoveResult, archivedRoomsOf, belongsToArchivedChat, chatArchiveQuery, chatMoveResultToast,
  needsVerification, type ChatArchiveSpec, type ChatMoveResult,
} from "../lib/chatArchive";

// 詳細を取って確かめるときの1回の数（GET /api/emails?ids= の上限）
const DETAIL_CHUNK = 50;

export function useChatArchive({
  session, chatConfigs, chatConfigsRef, groupedEmails, allUniqueEmails, ownBookFor, getRoomAddress, getGroupMembers, roomDisplayName,
  updateChatConfig, deleteChatConfigByRoomKey, moveOnScreen, showErrorToast, showInfoToast,
}: {
  session: Session | null;
  chatConfigs: Record<RoomKeyStr, ChatConfig>;
  chatConfigsRef: MutableRefObject<Record<RoomKeyStr, ChatConfig>>;
  groupedEmails: Record<RoomKeyStr, Email[]>;
  allUniqueEmails: Email[];
  ownBookFor: (account: string) => OwnAddressBook;
  getRoomAddress: (room: RoomKeyStr) => string;
  getGroupMembers: (room: RoomKeyStr) => { address: string; name: string }[];
  roomDisplayName: (room: string) => string;
  updateChatConfig: (targetId: LocalKey, updates: Partial<ChatConfig>, accountEmail: string) => Promise<void>;
  deleteChatConfigByRoomKey: (room: RoomKeyStr) => Promise<void>;
  moveOnScreen: (groups: { ids: string[]; destination: string }[], accountEmail?: string) => void;
  showErrorToast: (message: string) => void;
  showInfoToast: (message: string | null, durationMs?: number) => void;
}) {
  // アーカイブしているチャット → 継続ルールの行
  const archivedRooms = useMemo(() => archivedRoomsOf(chatConfigs), [chatConfigs]);
  const isArchivedRoom = (room: RoomKeyStr): boolean => archivedRooms.has(room);

  // どのメールがそのチャットのものか（個人＝その相手、グループ＝参加者の組み合わせ）
  const specOf = (room: RoomKeyStr): ChatArchiveSpec | null => {
    const cfg = chatConfigsRef.current[room];
    const { ownAddress } = decodeRoomKey(room);
    if (cfg?.isGroup) {
      const members = getGroupMembers(room).map(m => m.address);
      return members.length > 0 ? { kind: "group", members, ownAddress } : null;
    }
    const partner = getRoomAddress(room);
    return partner ? { kind: "personal", partner, ownAddress } : null;
  };

  const sessionEmail = session?.user?.email || "";
  const accountParam = (account: string) => (account && account !== sessionEmail ? `&accountEmail=${encodeURIComponent(account)}` : "");

  // Gmail の検索で、そのチャットのメールの候補の ID を上限までたどる。読めなければ null
  const listIds = async (account: string, q: string): Promise<{ ids: string[]; truncated: boolean } | null> => {
    const ids: string[] = [];
    let pageToken = "";
    for (;;) {
      const res = await fetch(`/api/emails?idsOnly=1&maxResults=${ARCHIVE_LIST_PAGE}&q=${encodeURIComponent(q)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}${accountParam(account)}`);
      if (!res.ok) { logWarn("chatArchive.list", { status: res.status }); return null; }
      const data = await res.json() as { ids?: string[]; nextPageToken?: string | null };
      ids.push(...(data.ids || []));
      if (ids.length >= MAX_CHAT_ARCHIVE_IDS) return { ids: ids.slice(0, MAX_CHAT_ARCHIVE_IDS), truncated: true };
      if (!data.nextPageToken) return { ids, truncated: false };
      pageToken = data.nextPageToken;
    }
  };

  // 詳細を取って、そのチャットのメールだけを残す（取れなかったものは動かさない）
  const verifyIds = async (account: string, ids: string[], spec: ChatArchiveSpec): Promise<string[]> => {
    const book = ownBookFor(account);
    const out: string[] = [];
    for (const chunk of chunkIds(ids, DETAIL_CHUNK)) {
      const res = await fetch(`/api/emails?ids=${chunk.join(",")}${accountParam(account)}`);
      if (!res.ok) { logWarn("chatArchive.verify", { status: res.status, count: chunk.length }); continue; }
      const data = await res.json() as { messages?: Email[] };
      (data.messages || []).forEach(m => { if (belongsToArchivedChat({ ...m, accountId: account }, spec, account, book)) out.push(m.id); });
    }
    return out;
  };

  // メールを Gmail で動かし、受け付けられなかった数を返す。アカウントはそのチャットのものを明示して送る
  // （画面にないメールはアカウントを引けないため。画面にあるメールも、ID からアカウントを引き直すと、連携アカウントどうしで
  // 同じ ID のメールや開いているチャットのアカウントに引かれて別のアカウントに送ってしまうことがあるため）
  const postMove = async (account: string, ids: string[], destination: MoveDestination): Promise<number> => {
    let failed = 0;
    for (const chunk of chunkIds(ids)) {
      try {
        const res = await fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "move", accountEmail: account, ids: chunk, destination }) });
        if (!res.ok) { logWarn("chatArchive.move", { status: res.status, count: chunk.length }); failed += chunk.length; }
      } catch (e) { logError("chatArchive.move", {}, e); failed += chunk.length; }
    }
    return failed;
  };

  // チャットのメールを動かす：読み込み済みのものは画面も一緒に変え（moveOnScreen）、ほかは Gmail の検索でたどって動かす。
  // Gmail へはどちらもこのチャットのアカウントで送り、結果はまとめて返す（伝えるのは呼び出し元で1回だけ）
  const moveChatMail = async (room: RoomKeyStr, mode: "archive" | "unarchive"): Promise<ChatMoveResult> => {
    const { accountEmail } = decodeRoomKey(room);
    const destination: MoveDestination = mode === "archive" ? "ARCHIVE" : "INBOX";
    // 読み込み済み：アーカイブは受信箱のメール、解除はアーカイブ済みのメール（迷惑メール・ゴミ箱・送信済みは動かさない）
    const local = (groupedEmails[room] || [])
      .filter(e => !e.id.startsWith("fake-") && getFindBarBoxKey(e) === (mode === "archive" ? "inbox" : "archive"))
      .map(e => e.id);
    const localIds = [...new Set(local)];
    let result: ChatMoveResult = { ...EMPTY_CHAT_MOVE_RESULT };
    if (localIds.length > 0) {
      moveOnScreen([{ ids: localIds, destination }], accountEmail);
      const failed = await postMove(accountEmail, localIds, destination);
      result = { ...result, moved: localIds.length - failed, failed };
    }
    const spec = specOf(room);
    if (!spec) return result;
    const q = chatArchiveQuery(spec, mode);
    if (!q) return result;
    const listed = await listIds(accountEmail, q);
    if (!listed) return { ...result, listFailed: true };
    // 画面にあるメール（このアカウントの分）は、チャットへの分け方で決まっている。このチャットに無いものはほかのチャットのものなので動かさない
    const known = new Set(allUniqueEmails.filter(e => (e.accountId || sessionEmail) === accountEmail).map(e => mailIdentity(e, sessionEmail)));
    const localSet = new Set(local);
    const unknown = listed.ids.filter(id => !localSet.has(id) && !known.has(mailIdentity({ id, accountId: accountEmail }, sessionEmail)));
    const targets = needsVerification(spec, ownBookFor(accountEmail)) ? await verifyIds(accountEmail, unknown, spec) : unknown;
    const failed = targets.length === 0 ? 0 : await postMove(accountEmail, targets, destination);
    return addChatMoveResult(result, { ...EMPTY_CHAT_MOVE_RESULT, moved: targets.length - failed, failed, truncated: listed.truncated });
  };

  const showResult = (mode: "archive" | "unarchive", r: ChatMoveResult) => {
    const t = chatMoveResultToast(mode, r);
    if (t.kind === "error") showErrorToast(t.message);
    else showInfoToast(t.message, r.truncated ? 6000 : 4000);
  };

  const archiveChats = async (rooms: RoomKeyStr[]) => {
    let result: ChatMoveResult = { ...EMPTY_CHAT_MOVE_RESULT };
    for (const room of rooms) {
      try {
        const { accountEmail, localKey } = decodeRoomKey(room);
        // 継続ルールを先に登録する（このあと届いたメールも取りこぼさない）。もうあれば作り直さない
        if (!archivedRooms.has(room)) {
          const now = new Date().toISOString();
          const ruleId = asLocalKey(`filter:archive-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`);
          await updateChatConfig(ruleId, {
            customName: roomDisplayName(room), filterAction: "archive", filterContinuous: true, filterArchiveRoom: localKey,
            filterCreatedAt: now, filterLastAppliedAt: now,
          }, accountEmail);
        }
        result = addChatMoveResult(result, await moveChatMail(room, "archive"));
      } catch (e) { logError("chatArchive.archive", {}, e); result = { ...result, errored: true }; }
    }
    showResult("archive", result);
  };

  const unarchiveChats = async (rooms: RoomKeyStr[]) => {
    let result: ChatMoveResult = { ...EMPTY_CHAT_MOVE_RESULT };
    for (const room of rooms) {
      try {
        const rule = archivedRooms.get(room);
        if (rule) await deleteChatConfigByRoomKey(rule);
        result = addChatMoveResult(result, await moveChatMail(room, "unarchive"));
      } catch (e) { logError("chatArchive.unarchive", {}, e); result = { ...result, errored: true }; }
    }
    showResult("unarchive", result);
  };

  return { archivedRooms, isArchivedRoom, archiveChats, unarchiveChats };
}
