// チャットのアーカイブ／解除（README §13.10）。Re:Mail 独自の非表示の代わりに Gmail のアーカイブに同期させる。
// - アーカイブ：場所の選択の画面で選んだ場所のメール（表示範囲のそのチャットのメール全体。読み込んでいないものも useChatCollect.ts で集めたもの）を
//   Gmail でアーカイブし、選べる場所をすべて選んで「新着メールもアーカイブする」をオンにしたときは、これから届くメールを Gmail のフィルター
//   （その相手〔グループなら参加者のいずれか〕からのメールをアーカイブ）でアーカイブさせる（2026-12-13 から。Re:Mail が自分で当てる継続ルールは廃止した）
// - 解除：そのフィルター（または、まだ移していない以前の継続ルールの行）を消し、集めたそのチャットのアーカイブ済みのメールを受信箱に戻す
// フィルターの条件は app/lib/gmailFilters.ts、集め方は app/lib/chatCollect.ts
import { useEffect, useRef, type MutableRefObject } from "react";
import type { Session } from "next-auth";
import type { ChatConfig } from "../types/mail";
import type { Email } from "../types/email";
import { type RoomKeyStr, decodeRoomKey } from "../lib/roomKey";
import { getFindBarBoxKey, isActionBoxRestricted } from "../lib/filterMatch";
import { chunkIds, type MoveDestination } from "../lib/mailboxOps";
import { logError, logWarn } from "../lib/safeLog";
import { EMPTY_CHAT_MOVE_RESULT, addChatMoveResult, chatMoveResultToast, type ArchiveRef, type ChatArchiveSpec, type ChatMoveResult } from "../lib/chatArchive";
import { chatArchiveFilter, filtersToCreate } from "../lib/gmailFilters";
import { APPLY_CHUNK, dedupeMail } from "../lib/chatCollect";
import type { AccountFilters, FilterWriteResult } from "./useGmailFilters";
import type { NewGmailFilter } from "../lib/gmailFilters";

// 1回の操作で動かすメールは、場所の選択の画面で集めたもの（表示範囲のそのチャットのメール全体。useChatCollect.ts）。ここでは集め直さない
export function useChatArchive({
  session, archivedRooms, chatConfigsRef, getRoomAddress, getGroupMembers,
  deleteChatConfigByRoomKey, moveOnScreen, showErrorToast, filtersByAccount, createFilters, deleteFilter, requestRelogin,
}: {
  session: Session | null;
  // アーカイブしているチャット → その元（Gmail のフィルター・以前の継続ルールの行）。useMailApp.ts が作る
  archivedRooms: Map<RoomKeyStr, ArchiveRef>;
  // Gmail のフィルター（useGmailFilters.ts）
  filtersByAccount: Record<string, AccountFilters>;
  createFilters: (account: string, items: NewGmailFilter[]) => Promise<FilterWriteResult>;
  deleteFilter: (account: string, id: string) => Promise<{ ok: boolean; scope: boolean }>;
  chatConfigsRef: MutableRefObject<Record<RoomKeyStr, ChatConfig>>;
  getRoomAddress: (room: RoomKeyStr) => string;
  getGroupMembers: (room: RoomKeyStr) => { address: string; name: string }[];
  deleteChatConfigByRoomKey: (room: RoomKeyStr) => Promise<void>;
  moveOnScreen: (groups: { ids: string[]; destination: string }[], accountEmail?: string) => void;
  showErrorToast: (message: string, onRetry?: () => void) => void;
  // 権限なしと分かっているアカウントのフィルターを作ろうとしたとき（ログイン画面で案内する）
  requestRelogin: (account: string, reason: "scope") => void;
}) {
  const isArchivedRoom = (room: RoomKeyStr): boolean => archivedRooms.has(room);

  // どのメールがそのチャットのものか（個人＝その相手、グループ＝参加者の組み合わせ）。フィルターの条件に使う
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

  // メールを Gmail で動かし、受け付けられなかった ID を返す（1000件ずつ。再試行はこの分だけ）。アカウントはそのメールのものを明示して送る
  // （画面にないメールはアカウントを引けないため。画面にあるメールも、ID からアカウントを引き直すと、連携アカウントどうしで
  // 同じ ID のメールや開いているチャットのアカウントに引かれて別のアカウントに送ってしまうことがあるため）
  const postMove = async (account: string, ids: string[], destination: MoveDestination): Promise<string[]> => {
    const failed: string[] = [];
    for (const chunk of chunkIds(ids, APPLY_CHUNK)) {
      try {
        const res = await fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "move", accountEmail: account, ids: chunk, destination }) });
        if (!res.ok) { logWarn("chatArchive.move", { status: res.status, count: chunk.length }); failed.push(...chunk); }
      } catch (e) { logError("chatArchive.move", {}, e); failed.push(...chunk); }
    }
    return failed;
  };

  // 集めたメールを動かす：読み込み済みのものは画面も一緒に変え（moveOnScreen。読み込んでいないものは画面に無いので変わらない）、
  // Gmail へはそのメールのアカウントで送る。受け付けられなかったメールを返す（結果を伝えるのは呼び出し元で1回だけ）
  // 動かせなかったメールの件数（アカウントごとの重複を除く）
  const countMails = (mails: readonly Email[]) => dedupeMail(mails.filter(e => !e.id.startsWith("fake-")), sessionEmail).length;

  const moveMails = async (mails: readonly Email[], destination: MoveDestination): Promise<{ result: ChatMoveResult; failedMails: Email[] }> => {
    const byAccount = new Map<string, Email[]>();
    dedupeMail(mails.filter(e => !e.id.startsWith("fake-")), sessionEmail).forEach(e => {
      const a = e.accountId || sessionEmail;
      const l = byAccount.get(a);
      if (l) l.push(e); else byAccount.set(a, [e]);
    });
    let result: ChatMoveResult = { ...EMPTY_CHAT_MOVE_RESULT };
    const failedMails: Email[] = [];
    for (const [account, list] of byAccount) {
      const ids = list.map(e => e.id);
      moveOnScreen([{ ids, destination }], account);
      const failed = new Set(await postMove(account, ids, destination));
      failedMails.push(...list.filter(e => failed.has(e.id)));
      result = addChatMoveResult(result, { ...EMPTY_CHAT_MOVE_RESULT, moved: ids.length - failed.size, failed: failed.size });
    }
    return { result, failedMails };
  };

  // retry：トーストの「再試行」（受け付けられなかったメールだけをもう一度動かす。済んだ分は動かさない。作ったフィルターは作り直さない）
  const showResult = (mode: "archive" | "unarchive", r: ChatMoveResult, retry: () => void) => {
    const t = chatMoveResultToast(mode, r);
    if (t) showErrorToast(t.message, retry);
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

  // future=false のときは今あるメールだけをアーカイブし、これから届くメールのフィルターは作らない（既定は作る。2026-12-19）。
  // mails は場所の選択の画面で集めた、選んだ場所のメール（表示範囲のそのチャットのメール全体。アーカイブ済みのものは動かさない）
  const archiveChats = async (rooms: RoomKeyStr[], future: boolean, mails: readonly Email[]) => {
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
      } catch (e) { logError("chatArchive.archive", {}, e); filterFailed++; }
    }
    let failedMails: Email[] = [];
    try {
      const moved = await moveMails(mails.filter(e => !isActionBoxRestricted("archive", getFindBarBoxKey(e))), "ARCHIVE");
      result = addChatMoveResult(result, moved.result);
      failedMails = moved.failedMails;
    } catch (e) { logError("chatArchive.archive", {}, e); failedMails = [...mails]; result = { ...result, failed: result.failed + countMails(failedMails) }; }
    const retry = () => { void latestRef.current?.archiveChats(rooms, future, failedMails); };
    showResult("archive", result, retry);
    if (filterFailed > 0) {
      // 権限なしはログイン画面で案内する（useGmailFilters → requestRelogin）。ここでは結果（フィルターが無いこと）だけを伝える
      showErrorToast(`${filterFailed}件のチャットのアーカイブに失敗しました`, retry);
    }
  };

  // 元（Gmail のフィルター・以前の継続ルールの行）を消す。消せなければ ok: false（権限に同意していなければ scope: true）
  const removeRef = async (ref: ArchiveRef): Promise<{ ok: boolean; scope: boolean }> => {
    if (ref.kind === "legacy") { await deleteChatConfigByRoomKey(ref.ruleKey); return { ok: true, scope: false }; }
    return deleteFilter(ref.account, ref.filterId);
  };

  // チャットのアーカイブを解除する：フィルター（行）を消し（keepFilter のときは残す）、アーカイブ済みのメールを受信箱に戻す。
  // byRoom は解除の確認の画面で集めた、そのチャットのアーカイブ済みのメール全体（アーカイブの表示設定・タブ・検索の場所によらず。読み込んでいないものも。withArchive）。フィルターを消せなかったチャットのメールは動かさない。
  // アーカイブタブから選んだ、フィルターの無いチャット（2026-12-17）は、アーカイブ済みのメールだけを受信箱に戻す。結果はまとめて1回で伝える。
  // keepFilter は解除の確認の「新着メールをアーカイブする」をオンにしたとき（2026-12-25 本人指示）
  const unarchiveChats = async (rooms: RoomKeyStr[], keepFilter: boolean, byRoom: ReadonlyMap<RoomKeyStr, readonly Email[]>) => {
    let result: ChatMoveResult = { ...EMPTY_CHAT_MOVE_RESULT };
    let refFailed = 0;
    const retryRooms = new Map<RoomKeyStr, Email[]>();
    const toMove: Email[] = [];
    for (const room of rooms) {
      const mails = (byRoom.get(room) || []).filter(e => getFindBarBoxKey(e) === "archive");
      const ref = keepFilter ? undefined : archivedRooms.get(room);
      if (ref) {
        try {
          const removed = await removeRef(ref);
          if (!removed.ok) { refFailed++; retryRooms.set(room, [...mails]); continue; }
        } catch (e) { logError("chatArchive.unarchive", {}, e); result = { ...result, failed: result.failed + countMails(mails) }; retryRooms.set(room, [...mails]); continue; }
      }
      toMove.push(...mails);
    }
    try {
      const moved = await moveMails(toMove, "INBOX");
      result = addChatMoveResult(result, moved.result);
      const failedIds = new Set(moved.failedMails.map(e => `${e.accountId || sessionEmail}|${e.id}`));
      for (const room of rooms) {
        if (retryRooms.has(room)) continue;
        const failed = (byRoom.get(room) || []).filter(e => failedIds.has(`${e.accountId || sessionEmail}|${e.id}`));
        if (failed.length > 0) retryRooms.set(room, failed);
      }
    } catch (e) { logError("chatArchive.unarchive", {}, e); result = { ...result, failed: result.failed + countMails(toMove) }; }
    const retry = () => { void latestRef.current?.unarchiveChats([...retryRooms.keys()], keepFilter, retryRooms); };
    showResult("unarchive", result, retry);
    if (refFailed > 0) showErrorToast(`${refFailed}件のチャットのアーカイブ解除に失敗しました`, retry);
  };

  // 再試行は押したときのフィルター・アーカイブの状態で行う（作ったフィルターを作り直さない）
  const latestRef = useRef<{ archiveChats: typeof archiveChats; unarchiveChats: typeof unarchiveChats } | null>(null);
  useEffect(() => { latestRef.current = { archiveChats, unarchiveChats }; });

  return { isArchivedRoom, archiveChats, unarchiveChats };
}
