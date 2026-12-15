// チャットのアーカイブ／解除（README §13.10）。Re:Mail 独自の非表示の代わりに Gmail のアーカイブに同期させる。
// - アーカイブ：そのチャットの受信箱のメールを、読み込み済みのものだけでなくすべて Gmail でアーカイブし（ID だけの一覧 idsOnly で
//   たどる）、これから届くメールは Gmail のフィルター（その相手〔グループなら参加者のいずれか〕からのメールをアーカイブ）でアーカイブさせる
//   （2026-12-13 から。Re:Mail が自分で当てる継続ルールは廃止した）
// - 解除：そのフィルター（または、まだ移していない以前の継続ルールの行）を消し、そのチャットのアーカイブ済みのメールをすべて受信箱に戻す
// 迷惑メール・ゴミ箱のメールは動かさない。判定と検索式は app/lib/chatArchive.ts
import type { MutableRefObject } from "react";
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
import { planChatBlock } from "../lib/chatBlock";
import type { ArchivedChatRow } from "../lib/archiveList";
import type { AccountFilters, FilterWriteResult } from "./useGmailFilters";
import type { GmailFilter, GmailFilterAction, GmailFilterCriteria, NewGmailFilter } from "../lib/gmailFilters";
import { blockApplyAction, BLOCK_DESTINATION_LABELS, type BlockDestination } from "../lib/gmailSettings";

// 詳細を取って確かめるときの1回の数（GET /api/emails?ids= の上限）
const DETAIL_CHUNK = 50;

export function useChatArchive({
  session, archivedRooms, chatConfigsRef, groupedEmails, allUniqueEmails, ownBookFor, getRoomAddress, getGroupMembers,
  deleteChatConfigByRoomKey, moveOnScreen, showErrorToast, showInfoToast, filtersByAccount, createFilters, deleteFilter, applyFilterToExisting,
}: {
  session: Session | null;
  // アーカイブしているチャット → その元（Gmail のフィルター・以前の継続ルールの行）。useMailApp.ts が作る
  archivedRooms: Map<RoomKeyStr, ArchiveRef>;
  // Gmail のフィルター（useGmailFilters.ts）
  filtersByAccount: Record<string, AccountFilters>;
  createFilters: (account: string, items: NewGmailFilter[]) => Promise<FilterWriteResult>;
  deleteFilter: (account: string, id: string) => Promise<{ ok: boolean; scope: boolean }>;
  applyFilterToExisting: (account: string, criteria: GmailFilterCriteria, action: GmailFilterAction) => Promise<{ ok: boolean; count: number; more: boolean }>;
  chatConfigsRef: MutableRefObject<Record<RoomKeyStr, ChatConfig>>;
  groupedEmails: Record<RoomKeyStr, Email[]>;
  allUniqueEmails: Email[];
  ownBookFor: (account: string) => OwnAddressBook;
  getRoomAddress: (room: RoomKeyStr) => string;
  getGroupMembers: (room: RoomKeyStr) => { address: string; name: string }[];
  deleteChatConfigByRoomKey: (room: RoomKeyStr) => Promise<void>;
  moveOnScreen: (groups: { ids: string[]; destination: string }[], accountEmail?: string) => void;
  showErrorToast: (message: string) => void;
  showInfoToast: (message: string | null, durationMs?: number) => void;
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

  const showResult = (mode: "archive" | "unarchive", r: ChatMoveResult) => {
    const t = chatMoveResultToast(mode, r);
    if (t.kind === "error") showErrorToast(t.message);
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

  const archiveChats = async (rooms: RoomKeyStr[]) => {
    let result: ChatMoveResult = { ...EMPTY_CHAT_MOVE_RESULT };
    let filterFailed = 0, scopeMissing = false;
    for (const room of rooms) {
      try {
        const { accountEmail } = decodeRoomKey(room);
        // フィルターを先に作る（このあと届いたメールも取りこぼさない）。もうアーカイブしていれば作り直さない
        if (!archivedRooms.has(room)) {
          const f = filterForRoom(room);
          const state = filtersByAccount[accountEmail];
          if (!f) filterFailed++;
          else if (state?.status !== "ok") { filterFailed++; if (state?.status === "scope") scopeMissing = true; }
          else {
            const toCreate = filtersToCreate([f], state.filters);
            if (toCreate.length > 0) {
              const r = await createFilters(accountEmail, toCreate);
              if (r.failed > 0) { filterFailed++; if (r.scope) scopeMissing = true; }
            }
          }
        }
        result = addChatMoveResult(result, await moveChatMail(room, "archive"));
      } catch (e) { logError("chatArchive.archive", {}, e); result = { ...result, errored: true }; }
    }
    showResult("archive", result);
    if (filterFailed > 0) {
      showErrorToast(scopeMissing
        ? "今あるメールはアーカイブしましたが、これから届くメールをアーカイブする Gmail のフィルターを作れませんでした（フィルターの権限に同意していません）。フィルターの画面の「再ログイン」から同意し直してから、もう一度アーカイブしてください。"
        : "今あるメールはアーカイブしましたが、これから届くメールをアーカイブする Gmail のフィルターを作れませんでした。時間をおいてもう一度アーカイブするか、純正 Gmail でフィルターを作ってください。");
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

  // アーカイブリストの行を解除する：フィルター（行）を消し、アーカイブ済みのメールを受信箱に戻す
  const unarchiveRows = async (rows: ArchivedChatRow[]) => {
    let result: ChatMoveResult = { ...EMPTY_CHAT_MOVE_RESULT };
    let refFailed = 0, scopeMissing = false;
    for (const row of rows) {
      try {
        const removed = await removeRef(row.ref);
        if (!removed.ok) { refFailed++; if (removed.scope) scopeMissing = true; continue; }
        const r = row.room ? await moveChatMail(row.room, "unarchive")
          : row.ref.kind === "gmail" ? await unarchiveByAddresses(row.ref.account, row.ref.addresses, row.ref.ownAddress) : { ...EMPTY_CHAT_MOVE_RESULT };
        result = addChatMoveResult(result, r);
      } catch (e) { logError("chatArchive.unarchive", {}, e); result = { ...result, errored: true }; }
    }
    showResult("unarchive", result);
    if (refFailed > 0) showErrorToast(scopeMissing
      ? `${refFailed}件のチャットのアーカイブを解除できませんでした（フィルターの権限に同意していないため、Gmail のフィルターを消せません）。アーカイブリストの「チャット」タブの上の「再ログイン」から同意し直してから、もう一度お試しください。`
      : `${refFailed}件のチャットのアーカイブを解除できませんでした（Gmail のフィルターを消せませんでした）。時間をおいてもう一度お試しいただくか、純正 Gmail の設定のフィルターから消してください。`);
  };

  const unarchiveChats = async (rooms: RoomKeyStr[]) => {
    const rows: ArchivedChatRow[] = [];
    for (const room of rooms) {
      const ref = archivedRooms.get(room);
      if (ref) rows.push({ key: room, room, ref, name: "", isGroup: false, addresses: [], ownAddress: "" });
    }
    await unarchiveRows(rows);
  };

  // チャットのブロック（設定のブロックと同じ Gmail のフィルター。今あるメールは動かさず、これから届くメールをゴミ箱へ送る。個人チャットだけ。app/lib/chatBlock.ts）。
  // フィルターを読めていないアカウントは作らない（二重に作らないため）。失敗は次の行動を添えて伝える
  // チャットのブロック。行き先（ゴミ箱・迷惑メール）はフィルターの実行になる。これまでのメールも対象にするときは、作れた・もうあるブロックの相手ごとに既存適用を一回だけ行う
  const blockChats = async (rooms: RoomKeyStr[], opts: { destination?: BlockDestination; applyExisting?: boolean } = {}) => {
    const destination = opts.destination ?? "trash";
    const existing: Record<string, readonly GmailFilter[] | undefined> = {};
    for (const [account, st] of Object.entries(filtersByAccount)) if (st.status === "ok") existing[account] = st.filters;
    const plan = planChatBlock(rooms, r => !!chatConfigsRef.current[r]?.isGroup, getRoomAddress, existing, destination);
    let done = 0, failed = 0, scopeMissing = false;
    const toApply: { account: string; address: string }[] = [...plan.alreadyItems];
    for (const it of plan.items) {
      if (filtersByAccount[it.account]?.status !== "ok") { failed++; if (filtersByAccount[it.account]?.status === "scope") scopeMissing = true; continue; }
      try {
        const r = await createFilters(it.account, [it.filter]);
        if (r.created === 1) { done++; toApply.push({ account: it.account, address: it.address }); } else { failed++; if (r.scope) scopeMissing = true; }
      } catch (e) { logError("chatBlock", {}, e); failed++; }
    }
    let moved = 0, applyFailed = 0;
    if (opts.applyExisting) {
      for (const t of toApply) {
        try {
          const a = await applyFilterToExisting(t.account, { from: t.address }, blockApplyAction(destination));
          if (a.ok) moved += a.count; else applyFailed++;
        } catch (e) { logError("chatBlock.apply", {}, e); applyFailed++; }
      }
    }
    const where = BLOCK_DESTINATION_LABELS[destination];
    if (failed > 0) {
      showErrorToast(scopeMissing
        ? `${failed}件のチャットをブロックできませんでした（Gmail のフィルターを変える権限がありません）。設定のアカウントで再ログインしてから、もう一度お試しください。`
        : `${failed}件のチャットをブロックできませんでした。通信を確かめて、もう一度ブロックしてください。`);
    }
    if (applyFailed > 0) showErrorToast(`${applyFailed}件は、これまでのメールを${where}へ移せませんでした。ブロックは設定済みです。時間をおいて、もう一度ブロックを押すと移し直せます。`);
    const parts = [done > 0 ? `${done}件をブロックしました（これから届くメールは${where}へ）` : "", opts.applyExisting && applyFailed === 0 && toApply.length > 0 ? `これまでのメール${moved}通を${where}へ移しました` : "", plan.already > 0 ? `${plan.already}件はすでにブロック済みです` : "", plan.unavailable > 0 ? `${plan.unavailable}件（グループなど）はブロックできません` : ""].filter(Boolean);
    if (parts.length > 0 && failed === 0 && applyFailed === 0) showInfoToast(`${parts.join("。")}。ブロックの解除は設定のアカウントの「ブロック」からできます`, 5000);
  };

  return { isArchivedRoom, archiveChats, unarchiveChats, unarchiveRows, blockChats };
}
