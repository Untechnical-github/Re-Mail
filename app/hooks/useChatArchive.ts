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
  ARCHIVE_LIST_PAGE, MAX_CHAT_ARCHIVE_IDS, archivedRoomsOf, belongsToArchivedChat, chatArchiveQuery, needsVerification, type ChatArchiveSpec,
} from "../lib/chatArchive";

// 詳細を取って確かめるときの1回の数（GET /api/emails?ids= の上限）
const DETAIL_CHUNK = 50;

export function useChatArchive({
  session, chatConfigs, chatConfigsRef, groupedEmails, allUniqueEmails, ownBookFor, getRoomAddress, getGroupMembers, roomDisplayName,
  updateChatConfig, deleteChatConfigByRoomKey, applyMoveToIds, showErrorToast, showInfoToast,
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
  applyMoveToIds: (groups: { ids: string[]; destination: string }[]) => void;
  showErrorToast: (message: string) => void;
  showInfoToast: (message: string | null, durationMs?: number) => void;
}) {
  // アーカイブしているチャット → 継続ルールの行
  const archivedRooms = useMemo(() => archivedRoomsOf(chatConfigs), [chatConfigs]);
  const isArchivedRoom = (room: RoomKeyStr): boolean => archivedRooms.has(room);

  // どのメールがそのチャットのものか（フィルターのチャットは条件で集めるので、読み込み済みのメールだけを対象にする）
  const specOf = (room: RoomKeyStr): ChatArchiveSpec | null => {
    const cfg = chatConfigsRef.current[room];
    const { ownAddress } = decodeRoomKey(room);
    if (cfg?.isGroup) {
      if (cfg.filterCriteria) return null;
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

  // 読み込んでいないメールを Gmail で動かす（アカウントを明示して送る。画面にないメールはアカウントを引けないため）
  const postMove = async (account: string, ids: string[], destination: MoveDestination): Promise<boolean> => {
    let ok = true;
    for (const chunk of chunkIds(ids)) {
      try {
        const res = await fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "move", accountEmail: account, ids: chunk, destination }) });
        if (!res.ok) { logWarn("chatArchive.move", { status: res.status, count: chunk.length }); ok = false; }
      } catch (e) { logError("chatArchive.move", {}, e); ok = false; }
    }
    return ok;
  };

  // チャットのメールを動かす：読み込み済みのものは画面も一緒に変え（applyMoveToIds）、ほかは Gmail の検索でたどって動かす
  const moveChatMail = async (room: RoomKeyStr, mode: "archive" | "unarchive"): Promise<{ count: number; ok: boolean; truncated: boolean }> => {
    const { accountEmail } = decodeRoomKey(room);
    const destination: MoveDestination = mode === "archive" ? "ARCHIVE" : "INBOX";
    // 読み込み済み：アーカイブは受信箱のメール、解除はアーカイブ済みのメール（迷惑メール・ゴミ箱・送信済みは動かさない）
    const local = (groupedEmails[room] || [])
      .filter(e => !e.id.startsWith("fake-") && !e.isMissing && getFindBarBoxKey(e) === (mode === "archive" ? "inbox" : "archive"))
      .map(e => e.id);
    if (local.length > 0) applyMoveToIds([{ ids: [...new Set(local)], destination }]);
    const spec = specOf(room);
    if (!spec) return { count: local.length, ok: true, truncated: false };
    const q = chatArchiveQuery(spec, mode);
    if (!q) return { count: local.length, ok: true, truncated: false };
    const listed = await listIds(accountEmail, q);
    if (!listed) return { count: local.length, ok: false, truncated: false };
    // 画面にあるメール（このアカウントの分）は、チャットへの分け方で決まっている。このチャットに無いものはほかのチャットのものなので動かさない
    const known = new Set(allUniqueEmails.filter(e => (e.accountId || sessionEmail) === accountEmail).map(e => mailIdentity(e, sessionEmail)));
    const localSet = new Set(local);
    const unknown = listed.ids.filter(id => !localSet.has(id) && !known.has(mailIdentity({ id, accountId: accountEmail }, sessionEmail)));
    const targets = needsVerification(spec, ownBookFor(accountEmail)) ? await verifyIds(accountEmail, unknown, spec) : unknown;
    const ok = targets.length === 0 || await postMove(accountEmail, targets, destination);
    return { count: local.length + targets.length, ok, truncated: listed.truncated };
  };

  const archiveChats = async (rooms: RoomKeyStr[]) => {
    let total = 0;
    let failed = false;
    let truncated = false;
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
        const r = await moveChatMail(room, "archive");
        total += r.count;
        failed = failed || !r.ok;
        truncated = truncated || r.truncated;
      } catch (e) { logError("chatArchive.archive", {}, e); failed = true; }
    }
    if (failed) showErrorToast("一部のメールを Gmail でアーカイブできませんでした。時間をおいてもう一度アーカイブするか、純正 Gmail で操作してください。");
    else if (truncated) showInfoToast(`メールが多いため、${MAX_CHAT_ARCHIVE_IDS}件ずつアーカイブしています。もう一度アーカイブすると続きをアーカイブします。`, 6000);
    else showInfoToast(`${total}件のメールをアーカイブしました。これから届くメールも自動でアーカイブします（フィルターの一覧から解除できます）`, 4000);
  };

  const unarchiveChats = async (rooms: RoomKeyStr[]) => {
    let total = 0;
    let failed = false;
    let truncated = false;
    for (const room of rooms) {
      try {
        const rule = archivedRooms.get(room);
        if (rule) await deleteChatConfigByRoomKey(rule);
        const r = await moveChatMail(room, "unarchive");
        total += r.count;
        failed = failed || !r.ok;
        truncated = truncated || r.truncated;
      } catch (e) { logError("chatArchive.unarchive", {}, e); failed = true; }
    }
    if (failed) showErrorToast("一部のメールを受信箱に戻せませんでした。時間をおいてもう一度お試しいただくか、純正 Gmail で操作してください。");
    else if (truncated) showInfoToast(`メールが多いため、${MAX_CHAT_ARCHIVE_IDS}件だけ受信箱に戻しました。残りは純正 Gmail で受信箱に移してください。`, 6000);
    else showInfoToast(`アーカイブを解除し、${total}件のメールを受信箱に戻しました`, 4000);
  };

  return { archivedRooms, isArchivedRoom, archiveChats, unarchiveChats };
}
