// チャットのアーカイブ／解除（README §13.10）。Re:Mail 独自の非表示の代わりに Gmail のアーカイブに同期させる。
// - アーカイブ：そのチャットの受信箱のメールを、読み込み済みのものだけでなくすべて Gmail でアーカイブし（ID だけの一覧 idsOnly で
//   たどる）、これから届くメールは Gmail のフィルター（その相手〔グループなら参加者のいずれか〕からのメールをアーカイブ）でアーカイブさせる
//   （2026-12-13 から。Re:Mail が自分で当てる継続ルールは廃止した）
// - 解除：そのフィルター（または、まだ移していない以前の継続ルールの行）を消し、そのチャットのアーカイブ済みのメールをすべて受信箱に戻す
// 迷惑メール・ゴミ箱のメールは動かさない。判定と検索式は app/lib/chatArchive.ts
import { useEffect, useRef, type MutableRefObject } from "react";
import type { Session } from "next-auth";
import type { ChatConfig } from "../types/mail";
import type { Email } from "../types/email";
import { type RoomKeyStr, decodeRoomKey } from "../lib/roomKey";
import { getFindBarBoxKey } from "../lib/filterMatch";
import { mailIdentity } from "../lib/historySync";
import { chunkIds, type MoveDestination } from "../lib/mailboxOps";
import { logError, logWarn } from "../lib/safeLog";
import type { OwnAddressBook } from "../lib/ownAddresses";
import {
  ARCHIVE_LIST_PAGE, MAX_CHAT_ARCHIVE_IDS, EMPTY_CHAT_MOVE_RESULT, addChatMoveResult, belongsToArchivedChat, chatArchiveQuery, chatMoveResultToast,
  needsVerification, type ArchiveRef, type ChatArchiveSpec, type ChatMoveResult,
} from "../lib/chatArchive";
import { chatArchiveFilter, filtersToCreate } from "../lib/gmailFilters";
import type { ArchivedChatRow } from "../lib/archiveMove";
import type { AccountFilters, FilterWriteResult } from "./useGmailFilters";
import type { NewGmailFilter } from "../lib/gmailFilters";

// 詳細を取って確かめるときの1回の数（GET /api/emails?ids= の上限）
const DETAIL_CHUNK = 50;

export function useChatArchive({
  session, archivedRooms, chatConfigsRef, groupedEmails, allUniqueEmails, ownBookFor, getRoomAddress, getGroupMembers,
  deleteChatConfigByRoomKey, moveOnScreen, showErrorToast, showInfoToast, filtersByAccount, createFilters, deleteFilter, requestRelogin,
}: {
  session: Session | null;
  // アーカイブしているチャット → その元（Gmail のフィルター・以前の継続ルールの行）。useMailApp.ts が作る
  archivedRooms: Map<RoomKeyStr, ArchiveRef>;
  // Gmail のフィルター（useGmailFilters.ts）
  filtersByAccount: Record<string, AccountFilters>;
  createFilters: (account: string, items: NewGmailFilter[]) => Promise<FilterWriteResult>;
  deleteFilter: (account: string, id: string) => Promise<{ ok: boolean; scope: boolean }>;
  chatConfigsRef: MutableRefObject<Record<RoomKeyStr, ChatConfig>>;
  groupedEmails: Record<RoomKeyStr, Email[]>;
  allUniqueEmails: Email[];
  ownBookFor: (account: string) => OwnAddressBook;
  getRoomAddress: (room: RoomKeyStr) => string;
  getGroupMembers: (room: RoomKeyStr) => { address: string; name: string }[];
  deleteChatConfigByRoomKey: (room: RoomKeyStr) => Promise<void>;
  moveOnScreen: (groups: { ids: string[]; destination: string }[], accountEmail?: string) => void;
  showErrorToast: (message: string, onRetry?: () => void) => void;
  showInfoToast: (message: string | null, durationMs?: number) => void;
  // 権限なしと分かっているアカウントのフィルターを作ろうとしたとき（ログイン画面で案内する）
  requestRelogin: (account: string, reason: "scope") => void;
}) {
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

  // retry：トーストの「再試行」（同じチャットにもう一度同じ操作を行う。済んだ分は移すメールもフィルターも無いので何もしない）
  const showResult = (mode: "archive" | "unarchive", r: ChatMoveResult, retry: () => void) => {
    const t = chatMoveResultToast(mode, r);
    if (!t) return;
    if (t.kind === "error") showErrorToast(t.message, retry);
    else showInfoToast(t.message, r.truncated ? 6000 : 4000);
  };

  // チャットのアーカイブの Gmail のフィルター（その相手〔グループなら参加者のいずれか〕からのメールをアーカイブ）。
  // 自分のアドレスが主アドレス以外のチャットは、そのアドレスに届いたものだけ。同じものがもう Gmail にあれば作らない
  const filterForRoom = (room: RoomKeyStr): NewGmailFilter | null => {
    const spec = specOf(room);
    if (!spec) return null;
    const { accountEmail, ownAddress } = decodeRoomKey(room);
    const own = ownAddress && ownAddress.toLowerCase() !== accountEmail.toLowerCase() ? ownAddress : null;
    return chatArchiveFilter(spec.kind === "personal" ? [spec.partner] : spec.members, own);
  };

  // future=false のときは今あるメールだけをアーカイブし、これから届くメールのフィルターは作らない（既定は作る。2026-12-19）
  const archiveChats = async (rooms: RoomKeyStr[], future = true) => {
    const retry = () => { void latestRef.current?.archiveChats(rooms, future); };
    let result: ChatMoveResult = { ...EMPTY_CHAT_MOVE_RESULT };
    let filterFailed = 0;
    for (const room of rooms) {
      try {
        const { accountEmail } = decodeRoomKey(room);
        // フィルターを先に作る（このあと届いたメールも取りこぼさない）。もうアーカイブしていれば作り直さない
        if (future && !archivedRooms.has(room)) {
          const f = filterForRoom(room);
          const state = filtersByAccount[accountEmail];
          if (!f) filterFailed++;
          else if (state?.status !== "ok") { filterFailed++; if (state?.status === "scope") requestRelogin(accountEmail, "scope"); }
          else {
            const toCreate = filtersToCreate([f], state.filters);
            if (toCreate.length > 0) {
              const r = await createFilters(accountEmail, toCreate);
              if (r.failed > 0) filterFailed++;
            }
          }
        }
        result = addChatMoveResult(result, await moveChatMail(room, "archive"));
      } catch (e) { logError("chatArchive.archive", {}, e); result = { ...result, errored: true }; }
    }
    showResult("archive", result, retry);
    if (filterFailed > 0) {
      // 権限なしはログイン画面で案内する（useGmailFilters → requestRelogin）。ここでは結果（フィルターが無いこと）だけを伝える
      showErrorToast("これから届くメールをアーカイブするフィルターの作成に失敗しました", retry);
    }
  };

  // 元（Gmail のフィルター・以前の継続ルールの行）を消す。消せなければ ok: false（権限に同意していなければ scope: true）
  const removeRef = async (ref: ArchiveRef): Promise<{ ok: boolean; scope: boolean }> => {
    if (ref.kind === "legacy") { await deleteChatConfigByRoomKey(ref.ruleKey); return { ok: true, scope: false }; }
    return deleteFilter(ref.account, ref.filterId);
  };

  // チャットが分からない（Gmail で作ったフィルターで、そのチャットが読み込まれていない）行は、フィルターのアドレスから届いたアーカイブ済みのメールを受信箱に戻す
  const unarchiveByAddresses = async (account: string, addresses: string[], ownAddress: string | null): Promise<ChatMoveResult> => {
    const f = chatArchiveFilter(addresses, ownAddress);
    if (!f?.criteria.query) return { ...EMPTY_CHAT_MOVE_RESULT };
    const listed = await listIds(account, `-in:inbox -in:sent ${f.criteria.query}`);
    if (!listed) return { ...EMPTY_CHAT_MOVE_RESULT, listFailed: true };
    const failed = listed.ids.length === 0 ? 0 : await postMove(account, listed.ids, "INBOX");
    return { ...EMPTY_CHAT_MOVE_RESULT, moved: listed.ids.length - failed, failed, truncated: listed.truncated };
  };

  // チャットのアーカイブを解除する：フィルター（行）を消し、アーカイブ済みのメールを受信箱に戻す
  const unarchiveRows = async (rows: ArchivedChatRow[], retry: () => void) => {
    let result: ChatMoveResult = { ...EMPTY_CHAT_MOVE_RESULT };
    let refFailed = 0;
    for (const row of rows) {
      try {
        const removed = await removeRef(row.ref);
        if (!removed.ok) { refFailed++; continue; }
        const r = row.room ? await moveChatMail(row.room, "unarchive")
          : row.ref.kind === "gmail" ? await unarchiveByAddresses(row.ref.account, row.ref.addresses, row.ref.ownAddress) : { ...EMPTY_CHAT_MOVE_RESULT };
        result = addChatMoveResult(result, r);
      } catch (e) { logError("chatArchive.unarchive", {}, e); result = { ...result, errored: true }; }
    }
    showResult("unarchive", result, retry);
    if (refFailed > 0) showErrorToast(`${refFailed}件のチャットのアーカイブの解除に失敗しました`, retry);
  };

  // keepFilter のときは、新着メールをアーカイブするフィルター（行）は残し、アーカイブ済みのメールだけを受信箱に戻す
  // （解除の確認の「新着メールをアーカイブする」をオンにしたとき。2026-12-25 本人指示）
  const unarchiveChats = async (rooms: RoomKeyStr[], keepFilter = false) => {
    const retry = () => { void latestRef.current?.unarchiveChats(rooms, keepFilter); };
    const rows: ArchivedChatRow[] = [];
    const plain: RoomKeyStr[] = [];
    for (const room of rooms) {
      const ref = keepFilter ? undefined : archivedRooms.get(room);
      if (ref) rows.push({ key: room, room, ref, name: "", isGroup: false, addresses: [], ownAddress: "" });
      else plain.push(room);
    }
    if (plain.length === 0) { await unarchiveRows(rows, retry); return; }
    // アーカイブタブから選んだ、チャットのアーカイブ（フィルター）が無いチャット（2026-12-17）：
    // 消すフィルターは無いので、そのチャットのアーカイブ済みのメールだけを受信箱に戻す。
    // フィルターのあるチャットと混ざっていたら、結果はまとめて1回で伝える
    let result: ChatMoveResult = { ...EMPTY_CHAT_MOVE_RESULT };
    for (const room of plain) {
      try { result = addChatMoveResult(result, await moveChatMail(room, "unarchive")); }
      catch (e) { logError("chatArchive.unarchive", {}, e); result = { ...result, errored: true }; }
    }
    if (rows.length === 0) { showResult("unarchive", result, retry); return; }
    await unarchiveRows(rows, retry);
    showResult("unarchive", result, retry);
  };

  // 再試行は押したときのフィルター・アーカイブの状態で行う（作ったフィルターを作り直さない）
  const latestRef = useRef<{ archiveChats: typeof archiveChats; unarchiveChats: typeof unarchiveChats } | null>(null);
  useEffect(() => { latestRef.current = { archiveChats, unarchiveChats }; });

  return { isArchivedRoom, archiveChats, unarchiveChats };
}
