// 選択したチャット・メールへの操作（アーカイブ・ピン留め・移動・削除・既読／未読）と、開いたら既読にする。
// useMailApp.ts から分けた（動きは変えない）。Gmail への反映はアカウントごとに1回だけ送る（postMailboxChange）
import { useState, useEffect, useRef, type MutableRefObject } from "react";
import type { Session } from "next-auth";
import type { ChatConfig, ModalState, SelectionMode, ModalTargetMode } from "../types/mail";
import type { Email } from "../types/email";
import { isActionBoxRestricted, getFindBarBoxKey } from "../lib/filterMatch";
import { type RoomKeyStr, decodeRoomKey } from "../lib/roomKey";
import { nameAfterReset } from "../lib/configName";
import { isShownEmail, type BoxesInput } from "../lib/visibleBoxes";
import { logError, logWarn } from "../lib/safeLog";
import { recordLabelOverrides, clearLabelOverrides, saveLabelOverrides, type LabelOverrides } from "../lib/labelOverrides";
import { STARRED_LABEL_ID, IMPORTANT_LABEL_ID, labelChangeFromSelection, labelChangeAffects, applyLabelChange, restoreLabels } from "../lib/gmailLabels";
import type { LabelChange } from "../lib/mailboxOps";
import { chunkIds, emailIdsByAccount, groupIdsByAccount, labelChangeFor, readLabelChange, type MoveDestination, type MoveGroup } from "../lib/mailboxOps";
import { inSelectedBoxes } from "../lib/boxSummary";
import { moveGroupsFor } from "../lib/archiveMove";
import type { CommonMailSettings } from "../lib/syncedSettings";
import type { SetState, ConfigsApi, EmailModalState } from "./mailAppTypes";
import type { useMailSync } from "./useMailSync";
import { gmailSyncFailed } from "../lib/noticeText";
import { archiveFailMessage, mailFailMessage, labelFailMessage } from "../lib/chatArchive";
import { verifyLabelChange } from "../lib/writeVerify";
import { APPLY_CHUNK, dedupeMail, unloadedOf, type CollectResult } from "../lib/chatCollect";
import type { FindBarBoxKey } from "../lib/filterMatch";


export function useMailboxActions({
  session, selectedSender, setSelectedSender, groupedEmails, emailRoomMap, allUniqueEmails, setEmails, labelOverridesRef,
  chatConfigsRef, updateChatConfigByRoomKey,
  resolveMessageAccountEmail, modal, exitAfterAction, visibleBoxes, revealedCrossPrompts, setRevealedCrossPrompts,
  showErrorToast, commonMailSettings, emailModal,
  selectionMode, setSelectionMode, selectedIds, setSelectedIds, setModal, hasPushedSelectRef, emailsRef, fetchChatCrossbox, safeBack, requestRelogin,
  chatScopeExtra, collectRooms, resetCollection,
}: {
  session: Session | null;
  // ログイン切れの案内（useMailApp.ts）
  requestRelogin: (account: string, reason: "expired", opts?: { background?: boolean }) => void;
  selectedSender: RoomKeyStr | null;
  setSelectedSender: SetState<RoomKeyStr | null>;
  groupedEmails: Record<RoomKeyStr, Email[]>;
  emailRoomMap: Map<string, RoomKeyStr>;
  // メール（アカウント＋ID）のルーム（useRooms.ts）
  allUniqueEmails: Email[];
  setEmails: SetState<Email[]>;
  // 自分で付け外ししたスターの記録（lib/labelOverrides.ts）
  labelOverridesRef: MutableRefObject<LabelOverrides>;
  chatConfigsRef: MutableRefObject<Record<RoomKeyStr, ChatConfig>>;
  updateChatConfigByRoomKey: ConfigsApi["updateChatConfigByRoomKey"];
  resolveMessageAccountEmail: (messageId: string, accountHint?: string) => string;
  modal: ModalState;
  exitAfterAction: () => void;
  // 表示中の場所（受信箱＋送信済みで固定）。一括操作の対象はこの場所のメールと読み込んだメールだけ
  visibleBoxes: BoxesInput;
  revealedCrossPrompts: string[];
  setRevealedCrossPrompts: SetState<string[]>;
  showErrorToast: (message: string, onRetry?: () => void) => void;
  commonMailSettings: CommonMailSettings;
  emailModal: EmailModalState;
  selectionMode: SelectionMode;
  setSelectionMode: SetState<SelectionMode>;
  selectedIds: string[];
  setSelectedIds: SetState<string[]>;
  setModal: SetState<ModalState>;
  hasPushedSelectRef: MutableRefObject<boolean>;
  emailsRef: MutableRefObject<Email[]>;
  fetchChatCrossbox: ReturnType<typeof useMailSync>["fetchChatCrossbox"];
  safeBack: () => void;
  // 一覧・トークで操作を始めたときの表示範囲に足す場所（アーカイブ・迷惑メール・ゴミ箱のタブ。lib/chatCollect.ts）
  chatScopeExtra: FindBarBoxKey[];
  // チャット単位の操作の対象を集める（useChatCollect.ts）
  collectRooms: (rooms: readonly RoomKeyStr[], extra: readonly FindBarBoxKey[]) => Promise<CollectResult>;
  resetCollection: () => void;
}) {
  // メッセージのルーム。開いているチャットに入っていればそのチャット（複数のチャットに出るメールで、操作した場所を優先する）
  const roomOfMessage = (id: string): RoomKeyStr | undefined =>
    selectedSender && (groupedEmails[selectedSender] || []).some(e => e.id === id) ? selectedSender : emailRoomMap.get(id);
  // メッセージのアカウント。開いているチャットに入っていればそのチャットのアカウント（連携アカウントどうしのメールは
  // 両方のアカウントに同じ ID で入ることがあるため、ID だけで引くと別のアカウントのメールを操作してしまう）
  const accountOfMessage = (id: string): string => {
    const room = roomOfMessage(id);
    if (room) { try { return decodeRoomKey(room).accountEmail; } catch { /* 複合キーでない古いデータは下で引く */ } }
    return resolveMessageAccountEmail(id);
  };
  // 1通単位の操作（ピン留め・移動・削除・既読／未読・アーカイブ）の対象のアカウント。呼ぶ側が分かっているアカウント（account）を渡したらそれを使う。
  // 渡さないときだけ ID から引く（開いているチャット→ emailRoomMap）。連携アカウントどうしで同じ ID のメールがあると、開いていないチャットのメールは
  // emailRoomMap が最後に見つけたルーム（ほかのアカウントのもの）を返すため、継続フィルター・フィルターツール・チャット単位の操作は必ず account を渡す
  // （継続フィルターのピン留めがほかのアカウントの同じ ID のメールに保存され、効いていないように見えた。2026-12-11 本番。c564f80 のチャットのアーカイブと同じ形）
  const targetAccount = (id: string, account?: string): string => account || accountOfMessage(id);
  // そのメールが、操作しようとしているアカウントのものか（同じ ID のほかのアカウントのメールは変えない）
  // 読み直しの宛先のアカウント（メインアカウントなら付けない）
  const accountQuery = (account: string) => (account && account.toLowerCase() !== (session?.user?.email || "").toLowerCase() ? `&accountEmail=${encodeURIComponent(account)}` : "");
  const isTargetCopy = (e: Email, account?: string): boolean => (e.accountId || session?.user?.email || "") === targetAccount(e.id, account);
  // 画面の判定（ボタンを押せるか・場所ごとの件数）に使う、操作の対象になるメールの写し。ID だけで引くとほかのアカウントの写しを見てしまう
  const messageCopy = (id: string, account?: string): Email | undefined => allUniqueEmails.find(e => e.id === id && isTargetCopy(e, account));
  // メールをアカウントごとに分ける（チャット単位の操作は、選んだチャットのメールの accountId で送る）
  const idsByAccount = (list: Email[]) => emailIdsByAccount(list, session?.user?.email || "");
  // メールをアカウントごとに（重なりなし。読み込んでいないメールも Gmail に送れるよう、メールのまま渡す）
  const mailsByAccount = (list: Email[]) => {
    const myEmail = session?.user?.email || "";
    const out = new Map<string, Email[]>();
    dedupeMail(list, myEmail).forEach(e => { const a = e.accountId || myEmail; const l = out.get(a); if (l) l.push(e); else out.set(a, [e]); });
    return out;
  };

  // メッセージのラベル（スター・重要マーク・ユーザーのラベル）を付け外しする（Gmail の batchModify。README §13.10）。
  // selection はラベル ID → 付けるなら true。選んだメールすべてを、その状態に揃える（一部だけ付いていたものも揃う）。
  // 画面はすぐに変え、Gmail にはアカウントごとに1回だけ送る（keepalive：送った直後に再読み込み・タブを閉じても止めない）。失敗したら、
  // 触ったラベルだけを元に戻して知らせる。送信直後の仮 ID は Gmail に無いので対象にしない。すでにその状態のメールは送らない。
  // ゴミ箱・迷惑メールのメールにも付け外しできる（純正 Gmail と同じ）。確認は出さない。
  // 付け外しの記録（labelOverrides）を先に入れ、古い取得の結果で戻さない。modal状態に依存しないため、モーダルからもほかのフックからも呼べる
  // extra は読み込んでいないメール（チャット単位の操作で集めたもの。account のもの）。画面には無いので Gmail にだけ送り、失敗の戻し・再試行にも入れる。
  // 1回に送るのは1000件まで（APPLY_CHUNK）。送れなかった分だけを戻し、再試行で送り直す
  const applyLabelsToIds = (ids: string[], selection: Record<string, boolean>, account?: string, extra: Email[] = []) => {
    const change = labelChangeFromSelection(selection);
    if (change.addLabelIds.length === 0 && change.removeLabelIds.length === 0) return;
    const wanted = new Set(ids);
    const loadedTargets = allUniqueEmails.filter(e => wanted.has(e.id) && isTargetCopy(e, account) && !e.id.startsWith("fake-") && labelChangeAffects(e, change));
    const loadedIds = new Set(loadedTargets.map(e => e.id));
    const targets = [...loadedTargets, ...extra.filter(e => wanted.has(e.id) && !loadedIds.has(e.id) && !e.id.startsWith("fake-") && labelChangeAffects(e, change))];
    if (targets.length === 0) return;
    const myEmail = session?.user?.email || "";
    const touched = [...change.addLabelIds, ...change.removeLabelIds];
    const appliedSelection: Record<string, boolean> = Object.fromEntries([...change.addLabelIds.map(id => [id, true]), ...change.removeLabelIds.map(id => [id, false])]);
    const storage = typeof window === "undefined" ? null : window.sessionStorage;
    const groups = groupIdsByAccount([...new Set(targets.map(e => e.id))], id => targetAccount(id, account), myEmail);
    groups.forEach((allIds, accountEmail) => chunkIds(allIds, APPLY_CHUNK).forEach(accountIds => {
      const idSet = new Set(accountIds);
      const isMine = (e: Email) => idSet.has(e.id) && (e.accountId || myEmail) === accountEmail;
      const extraOfChunk = extra.filter(e => idSet.has(e.id) && !loadedIds.has(e.id));
      // 元のラベル（失敗したとき、触ったラベルだけここへ戻す）
      const originals = new Map(targets.filter(isMine).map(e => [e.id, e.labelIds || []] as const));
      // 記録は画面にあるメールの分だけ（読み込んでいないメールは画面に無いので、古い取得の結果で戻ることもない）
      const refs = accountIds.filter(id => loadedIds.has(id)).map(id => ({ id, accountId: accountEmail }));
      // 先に操作を記録する（これ以降の画面の一覧への書き込みは、この間のラベルの有無を重ねる。古い取得の結果で戻さないため）
      recordLabelOverrides(labelOverridesRef.current, refs, appliedSelection, myEmail, Date.now());
      saveLabelOverrides(storage, labelOverridesRef.current, Date.now());
      setEmails(prev => prev.map(e => (isMine(e) ? applyLabelChange(e, change) : e)));
      // 失敗したら、記録を消してから画面を戻す（記録が残っていると戻せない）
      // 「再試行」は戻したラベルの付け外しをもう一度行う（画面もまた変える）
      const revert = (message: string) => {
        clearLabelOverrides(labelOverridesRef.current, refs, myEmail, touched);
        saveLabelOverrides(storage, labelOverridesRef.current, Date.now());
        setEmails(prev => prev.map(e => (isMine(e) && originals.has(e.id) ? restoreLabels(e, originals.get(e.id), change) : e)));
        showErrorToast(message, () => applyLabelsToIds(accountIds, appliedSelection, accountEmail, extraOfChunk));
      };
      fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true, body: JSON.stringify({ action: "modifyLabels", accountEmail, ids: accountIds, ...change }) })
        .then(res => {
          if (res.ok) return;
          logWarn("labels.modify", { status: res.status, count: accountIds.length });
          // ログイン切れはログイン画面で案内する（反映されなかったことと元に戻したことは伝える）
          if (res.status === 401) requestRelogin(accountEmail, "expired");
          revert(labelFailMessage(change, accountIds.length));
        })
        .catch(async e => {
          logError("labels.modify", {}, e);
          // 反映できたか分からない：メールを読み直して確かめる（済んでいればそのまま。済んでいない・読み直せなければ戻す）
          if (!(await verifyLabelChange(fetch, accountIds, change, accountQuery(accountEmail)))) revert(labelFailMessage(change, accountIds.length));
        });
    }));
  };
  // スターだけを付け外しする（以前の呼び方）
  const applyStarToIds = (ids: string[], starred: boolean, account?: string) => applyLabelsToIds(ids, { [STARRED_LABEL_ID]: starred }, account);
  // チャットのピン留め：一覧の上に固定するだけ（上限なし。メールを読み込み足すことはしない）
  const applyPinToRooms = (rooms: RoomKeyStr[]) => {
    rooms.forEach(room => updateChatConfigByRoomKey(room, { isPinned: true }));
  };

  // リセットの画面（ResetSelect.tsx）で選択された項目（"カテゴリ:chat|msg:id" の複合キー）を、
  // カテゴリごとに正しい解除処理へ振り分けて実行する。idの部分にはグループのローカルキー
  // （group:xxxx）自身がコロンを含むため、先頭2つのコロンだけで区切る（split(":")は使わない）
  // account はリセットするアカウント（設定のアカウントのタブ）。同じ ID のメールをほかのアカウントでもピン留めしていても、そちらは外さない
  const executeResetSelection = (compoundKeys: string[]) => {
    compoundKeys.forEach(key => {
      const firstColon = key.indexOf(":");
      const secondColon = key.indexOf(":", firstColon + 1);
      if (firstColon === -1 || secondColon === -1) return;
      const category = key.slice(0, firstColon);
      const level = key.slice(firstColon + 1, secondColon);
      const id = key.slice(secondColon + 1);
      // チャットのピン留めだけが対象（メッセージのスターは Gmail のものなので、リセットの対象にしない）
      if (category === "pin") {
        if (level === "chat") updateChatConfigByRoomKey(id as RoomKeyStr, { isPinned: false });
      } else if (category === "name") {
        updateChatConfigByRoomKey(id as RoomKeyStr, { customName: nameAfterReset(chatConfigsRef.current[id as RoomKeyStr]) });
      }
    });
  };

  // 名前の変更。空にしたときは名前変更を外す（手動のグループは作成時の名前に戻す。名前を失わない）
  const renameChat = (room: RoomKeyStr, input: string) => {
    updateChatConfigByRoomKey(room, { customName: input.trim() || nameAfterReset(chatConfigsRef.current[room]) });
  };

  // extra は表示範囲に足す場所（場所のタブ・検索の場所の指定。チャット単位の操作の向きを決めるときだけ渡す）
  const getActionableEmails = (targets: string[], targetMode: string, extra: readonly FindBarBoxKey[] = []) => {
    let result: Email[] = [];
    if (targetMode === "chat") {
      targets.forEach((chat: string) => {
        const chatEmails = groupedEmails[chat as RoomKeyStr] || [];
        // 表示中の場所（受信箱＋送信済み）のメールと、読み込みボタンで読み込んだメールだけ（app/lib/visibleBoxes.ts）
        result.push(...chatEmails.filter((e) => isShownEmail(e, visibleBoxes, revealedCrossPrompts) || (!e.id.startsWith("fake-") && extra.includes(getFindBarBoxKey(e)))));
      });
    } else {
      result = allUniqueEmails.filter((e) => targets.includes(e.id));
    }
    return result;
  };

  // メールの移動・削除（ゴミ箱へ）を Gmail に反映する。連携アカウントのメールは、そのアカウントとして送る
  // （accountEmail を付けないとメインアカウントのトークンが使われ、連携アカウントのメールには効かないため）。
  // 画面はもう移した表示になっているので、失敗したら再読み込みで元に戻ることと次の行動を伝える（絶対ルール3）
  const postMailboxChange = (kind: "move" | "delete" | "read" | "unread", ids: string[], destination?: MoveDestination, account?: string, onFail?: (accountEmail: string, accountIds: string[]) => void, archiveMode?: "archive" | "unarchive", background = false) => {
    const myEmail = session?.user?.email || "";
    // 送信直後の仮 ID は Gmail に無いので送らない。アカウントは呼ぶ側が渡したもの、無ければ操作した場所（開いているチャット）のもの
    const groups = groupIdsByAccount(ids.filter(id => !id.startsWith("fake-")), id => targetAccount(id, account), myEmail);
    const label = kind === "delete" ? "削除" : kind === "move" ? "移動" : kind === "read" ? "既読" : "未読";
    // 失敗は、動かせなかった（この回の再試行の対象の）メールの件数入りで伝える（アーカイブ・解除・移動・削除・既読・未読とも。2026-12-30 本人指示）
    const failText = (n: number) => archiveMode ? archiveFailMessage(archiveMode, n) : mailFailMessage(label, n);
    // Gmail での付け外し（サーバーと同じ。結果が分からないときに読み直して確かめる）
    const change = kind === "delete" ? labelChangeFor("TRASH") : kind === "move" ? labelChangeFor(destination) : readLabelChange(kind === "read");
    // 1回に送るのは1000件まで（APPLY_CHUNK）。送れなかった分だけを再試行で送り直す（済んだ分は送り直さない）
    groups.forEach((allIds, accountEmail) => chunkIds(allIds, APPLY_CHUNK).forEach(accountIds => {
      // 「再試行」は同じメールに同じ操作をもう一度送る（画面は移した表示のまま）
      const retry = () => postMailboxChange(kind, accountIds, destination, accountEmail, onFail, archiveMode);
      const payload = kind === "delete"
        ? { action: "delete", accountEmail, trashIds: accountIds }
        : kind === "move"
          ? { action: "move", accountEmail, ids: accountIds, destination }
          : { action: "markRead", accountEmail, ids: accountIds, read: kind === "read" };
      fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
        .then(res => {
          if (res.ok) return;
          logWarn(`${kind}.request`, { status: res.status, count: accountIds.length });
          onFail?.(accountEmail, accountIds);
          // ログイン切れはログイン画面で案内する（反映されなかったことは伝える）
          if (res.status === 401) requestRelogin(accountEmail, "expired", { background });
          showErrorToast(failText(accountIds.length), retry);
        })
        .catch(async e => {
          logError(`${kind}.request`, {}, e);
          // 反映できたか分からない：メールを読み直して確かめる（済んでいれば何も出さない）
          if (change && await verifyLabelChange(fetch, accountIds, change, accountQuery(accountEmail))) return;
          onFail?.(accountEmail, accountIds);
          showErrorToast(failText(accountIds.length), retry);
        });
    }));
  };

  // 既読・未読にする（Gmail の UNREAD ラベルの付け外し）。画面はすぐに変え、Gmail にはアカウントごとに1回だけ送る。
  // すでにその状態のメール・送信直後の仮 ID は送らない（Gmail の呼び出しを増やさないため）
  const readInFlightRef = useRef<Set<string>>(new Set());
  // 自分で「未読にする」を押したメール。開いているチャットの自動の既読で、すぐに既読へ戻さないために覚えておく
  // （チャットを開き直したら忘れる）
  const manualUnreadRef = useRef<Set<string>>(new Set());
  // extra は読み込んでいないメール（チャット単位の操作で集めたもの。account のもの。画面には無いので Gmail にだけ送る）
  const applyReadToIds = (ids: string[], read: boolean, account?: string, extra: Email[] = [], background = false) => {
    const wanted = new Set(ids);
    const loadedChanged = allUniqueEmails
      .filter(e => wanted.has(e.id) && isTargetCopy(e, account) && !e.id.startsWith("fake-") && !!e.labelIds?.includes("UNREAD") === read)
      .map(e => e.id);
    const loadedSet = new Set(loadedChanged);
    const changed = [...loadedChanged, ...extra.filter(e => wanted.has(e.id) && !loadedSet.has(e.id) && !e.id.startsWith("fake-") && !!e.labelIds?.includes("UNREAD") === read).map(e => e.id)];
    if (changed.length === 0) return;
    const changedSet = new Set(changed);
    const update = (e: Email): Email => {
      if (!changedSet.has(e.id) || !isTargetCopy(e, account)) return e;
      const labels = (e.labelIds || []).filter(l => l !== "UNREAD");
      return { ...e, labelIds: read ? labels : [...labels, "UNREAD"] };
    };
    // 既読・未読もスターと同じく操作を記録する（labelOverrides）。記録が無かったため、操作より前の状態を持った差分同期などの結果が
    // 届くと、未読に戻したメールがすぐ既読に戻って見えていた（2026-12-15 本番）。失敗したら記録だけ消す（画面は再読み込みで戻る）
    const myEmail = session?.user?.email || "";
    const storage = typeof window === "undefined" ? null : window.sessionStorage;
    const refs = allUniqueEmails.filter(e => changedSet.has(e.id) && isTargetCopy(e, account)).map(e => ({ id: e.id, accountId: e.accountId || myEmail }));
    recordLabelOverrides(labelOverridesRef.current, refs, { UNREAD: !read }, myEmail, Date.now());
    saveLabelOverrides(storage, labelOverridesRef.current, Date.now());
    setEmails(prev => prev.map(update));
    loadedChanged.forEach(id => readInFlightRef.current.add(id));
    if (!read) loadedChanged.forEach(id => manualUnreadRef.current.add(id));
    postMailboxChange(read ? "read" : "unread", changed, undefined, account, (accountEmail, accountIds) => {
      clearLabelOverrides(labelOverridesRef.current, accountIds.map(id => ({ id, accountId: accountEmail })), myEmail, ["UNREAD"]);
      saveLabelOverrides(storage, labelOverridesRef.current, Date.now());
    }, undefined, background);
    // 送り終わったら、自動の既読でもう一度送れるようにする
    setTimeout(() => loadedChanged.forEach(id => readInFlightRef.current.delete(id)), 5000);
  };

  // チャット単位の既読／未読・スター・重要・ラベル（README §13.10。2026-12-29 本人指示）：向きは呼ぶ側が表示中の読み込み済みのメールで決める。
  // 読み込み済みのメールはすぐに画面も変えて Gmail へ送り、そのあとチャットのメール全体（表示範囲の場所のもの。useChatCollect.ts）を集めて、
  // 読み込んでいない分を Gmail にだけ送る（失敗の戻し・再試行にも入れる）。集められなければ同じ失敗の文と「再試行」（押したら集め直して残りを送る）
  type ChatLabelOp = { kind: "read"; read: boolean } | { kind: "labels"; selection: Record<string, boolean> };
  const applyChatLabelOp = (rooms: RoomKeyStr[], op: ChatLabelOp, extra: readonly FindBarBoxKey[]) => {
    const myEmail = session?.user?.email || "";
    const loaded = getActionableEmails(rooms, "chat", extra);
    const applyTo = (ids: string[], account: string, rest: Email[] = []) => {
      if (op.kind === "read") applyReadToIds(ids, op.read, account, rest);
      else applyLabelsToIds(ids, op.selection, account, rest);
    };
    idsByAccount(loaded).forEach((ids, account) => applyTo(ids, account));
    const label = op.kind === "read" ? (op.read ? "既読" : "未読") : "";
    const rest = async () => {
      const r = await collectRooms(rooms, extra);
      // 集められなかった分は件数が分からないので件数なし（「メールの既読に失敗しました」「メールのラベルの編集に失敗しました」）
      if (!r.ok) { showErrorToast(op.kind === "read" ? gmailSyncFailed(`メールの${label}`) : labelFailMessage(labelChangeFromSelection(op.selection)), () => { void rest(); }); return; }
      const unloaded = unloadedOf(r.emails, loaded, myEmail);
      const byAccount = new Map<string, Email[]>();
      unloaded.forEach(e => { const a = e.accountId || myEmail; const l = byAccount.get(a); if (l) l.push(e); else byAccount.set(a, [e]); });
      byAccount.forEach((mails, account) => applyTo(mails.map(e => e.id), account, mails));
    };
    void rest();
  };

  // 削除のコア処理（TRASH・SENT以外の「移動可能なメール」のみをゴミ箱へ移動）。modal状態に依存しないため、
  // 確認モーダル経由の実行とほかのフックの両方から呼べる
  // extra は読み込んでいないメール（チャット単位の操作で集めたもの。account のもの。画面には無いので Gmail にだけ送る）
  const applyDeleteToIds = (ids: string[], account?: string, extra: Email[] = []) => {
    const wanted = new Set(ids);
    const loaded = allUniqueEmails.filter((e) => wanted.has(e.id) && isTargetCopy(e, account));
    const loadedIds = new Set(loaded.map(e => e.id));
    const deleteEmails = [...loaded, ...extra.filter(e => wanted.has(e.id) && !loadedIds.has(e.id) && !e.id.startsWith("fake-"))];
    // ゴミ箱にないメール（送ったメールも 2026-12-14 から削除できる。isActionBoxRestricted と同じ）
    const trashIds = [...new Set(deleteEmails.filter(e => !isActionBoxRestricted("delete", getFindBarBoxKey(e))).map(e => e.id))];
    if (trashIds.length === 0) return;
    const trashSet = new Set(trashIds);
    try {
      const applyTrashLabels = (e: Email): Email => {
        if (trashSet.has(e.id) && isTargetCopy(e, account)) {
          const newLabels = (e.labelIds || []).filter((l: string) => l !== "INBOX" && l !== "SPAM");
          if (!newLabels.includes("TRASH")) newLabels.push("TRASH");
          return { ...e, labelIds: newLabels };
        }
        return e;
      };

      // 最新の一覧に当てる（moveOnScreen と同じ）
      setEmails(prev => prev.map(applyTrashLabels));
      setRevealedCrossPrompts(prev => prev.filter(id => !trashSet.has(id)));

      postMailboxChange("delete", trashIds, undefined, account);
    } catch (e) { logError("delete", {}, e); }
  };

  // 確認した操作を行う（モーダルの状態に依存しない。検索の画面も同じ確認の流れから呼ぶ：components/modals/actionFlow.ts）。
  // msgEmails を渡したときは、メール単位の操作をそのメールのアカウントごとに送る（検索の結果は開いているチャットのメールとは限らないため）。
  // chatEmails は集めた表示範囲のそのチャットのメール全体（useChatCollect.ts。読み込んでいないものは画面に無いので Gmail にだけ送る）
  const runConfirmedAction = (m: NonNullable<ModalState>, msgEmails?: Email[], chatEmails?: Email[]) => {
    const { type, targets, targetMode } = m;
    const myEmail = session?.user?.email || "";
    const perMsg = (fn: (ids: string[], account?: string) => void) => {
      if (msgEmails) idsByAccount(msgEmails).forEach((ids, account) => fn(ids, account));
      else fn(targets);
    };

    if (type === "confirm_delete") {
      // チャット単位はそのチャットのアカウントごとに送る。メール単位は開いているチャットのメール（accountOfMessage）
      // チャットは選択画面で選んだ場所のメールだけ（modal.boxes。lib/boxSummary.ts）
      if (targetMode === "chat") mailsByAccount(inSelectedBoxes(chatEmails ?? getActionableEmails(targets, targetMode), m.boxes, myEmail)).forEach((mails, account) => applyDeleteToIds(mails.map(e => e.id), account, mails));
      else perMsg(applyDeleteToIds);
      if (targetMode === "chat" && selectedSender !== null && targets.includes(selectedSender)) setSelectedSender(null);
    }
    else if (type === "confirm_archive" && targetMode === "msg") {
      perMsg(applyArchiveToIds);
    }
    else if (type === "confirm_archive" && targetMode === "chat") {
      // チャットの一部の場所だけを選んだとき：選んだ場所の集めたメールだけをアーカイブする（フィルターは作らない。すべての場所なら useChatArchive の archiveChats）
      mailsByAccount(inSelectedBoxes(chatEmails ?? getActionableEmails(targets, targetMode), m.boxes, myEmail)).forEach((mails, account) => applyArchiveToIds(mails.map(e => e.id), account, mails));
    }
    else if (type === "confirm_unarchive" && targetMode === "msg") {
      perMsg(applyUnarchiveToIds);
    }
  };

  const executeConfirmedAction = async (chatEmails?: Email[]) => {
    if (!modal) return;
    runConfirmedAction(modal, undefined, chatEmails);
    exitAfterAction();
  };

  // 場所ごとに異なる移動先へバッチ移動
  // 移動のコア処理。modal状態に依存せず exitAfterAction() も呼ばないため、
  // モーダルもhistoryも関与しない呼び出しからも安全に呼べる
  // 画面のメールの場所だけを変える（Gmail には送らない）。accountEmail を渡したときは、そのアカウントのメールだけを変える
  // （チャットのアーカイブは、そのチャットのアカウントで自分で Gmail に送り、結果をまとめて伝える。useChatArchive.ts）
  const moveOnScreen = (groups: MoveGroup[], accountEmail?: string) => {
    const allIds = groups.flatMap(g => g.ids);
    if (allIds.length === 0) return;

    // 移動先は、そのメールのアカウントのグループから決める（同じ ID がほかのアカウントにもあるとき、そちらは動かさない）
    // ID は Set で引く（チャット単位の操作では何千件にもなるため）
    const idSets = groups.map(g => new Set(g.ids));
    const groupOf = (e: Email) => groups.find((g, i) => idSets[i].has(e.id) && isTargetCopy(e, g.account || accountEmail));

    const applyNewLabels = (e: Email): Email => {
      const dest = groupOf(e)?.destination;
      if (!dest) return e;
      const newLabels = (e.labelIds || []).filter((l: string) => l !== "INBOX" && l !== "TRASH" && l !== "SPAM");
      if (dest !== "ARCHIVE" && !newLabels.includes(dest)) newLabels.push(dest);
      return { ...e, labelIds: newLabels };
    };

    // 呼んだ時点の描画の emails ではなく最新の一覧に当てる（検索で足したメールや差分取得の結果を、古い一覧で上書きして消さない）
    setEmails(prev => prev.map(applyNewLabels));
    const allSet = new Set(allIds);
    setRevealedCrossPrompts((prev: string[]) => prev.filter(id => !allSet.has(id)));
  };

  // archiveMode は、アーカイブ・アーカイブ解除の入口のとき失敗の文を件数入りの形にする（「移動」の画面からは渡さない）
  const applyMoveToIds = (groups: MoveGroup[], archiveMode?: "archive" | "unarchive") => {
    if (groups.every(g => g.ids.length === 0)) return;
    moveOnScreen(groups);
    groups.forEach(({ ids, destination, account }) => {
      if (ids.length > 0) postMailboxChange("move", ids, destination as MoveDestination, account, undefined, archiveMode);
    });
  };

  // メールのアーカイブ（Gmail の「アーカイブ」と同じ。受信箱・迷惑メール・ゴミ箱から外す）。その1通だけを動かし、チャットは一覧に残る。
  // アーカイブ済みのメールは対象にしない（isActionBoxRestricted と同じ決まり。送ったメールは純正と同じく受信箱から外すだけで送信済みに残る）。
  // extra は読み込んでいないメール（チャット単位の操作で集めたもの。account のもの。画面には無いので Gmail にだけ送る）
  const applyArchiveToIds = (ids: string[], account?: string, extra: Email[] = []) => {
    const wanted = new Set(ids);
    const loaded = allUniqueEmails.filter(e => wanted.has(e.id) && isTargetCopy(e, account));
    const loadedIds = new Set(loaded.map(e => e.id));
    const targets = [...loaded, ...extra.filter(e => wanted.has(e.id) && !loadedIds.has(e.id) && !e.id.startsWith("fake-"))]
      .filter(e => !isActionBoxRestricted("archive", getFindBarBoxKey(e)))
      .map(e => e.id);
    if (targets.length > 0) applyMoveToIds([{ ids: [...new Set(targets)], destination: "ARCHIVE", account }], "archive");
  };

  // メールのアーカイブ解除（アーカイブタブのアクションバー。2026-12-17）。アーカイブの場所にあるメールだけを、
  // 「受信箱・送信済みへ」の行き先（受け取ったメールは受信箱、送ったメールは送信済み。moveGroupsFor）へ戻す。
  // チャットのアーカイブ（Gmail のフィルター）は解除しない（それはチャット単位の解除の仕事）
  const applyUnarchiveToIds = (ids: string[], account?: string) => {
    const wanted = new Set(ids);
    const targets = allUniqueEmails.filter(e => wanted.has(e.id) && isTargetCopy(e, account) && !e.id.startsWith("fake-") && getFindBarBoxKey(e) === "archive");
    if (targets.length === 0) return;
    const byAccount = new Map<string, Email[]>();
    targets.forEach(e => {
      const a = targetAccount(e.id, account);
      const list = byAccount.get(a);
      if (list) list.push(e); else byAccount.set(a, [e]);
    });
    const groups: MoveGroup[] = [...byAccount.entries()].flatMap(([a, mails]) =>
      moveGroupsFor("RESTORE", mails).map(g => ({ ids: [...new Set(g.ids)], destination: g.destination, account: a })));
    applyMoveToIds(groups, "unarchive");
  };

  const executeBatchMove = async (groups: MoveGroup[]) => {
    applyMoveToIds(groups);
    exitAfterAction();
  };

  // 共通設定で「チャットを開いたら既読にする」がオンなら、開いているチャットに表示されている未読メールを既読にする。
  // 開いている間に届いたメールも既読にする（純正 Gmail でスレッドを開いているときと同じ）。
  // 画面が裏にあるときは既読にしない（見ていないメールを既読にしないため）
  const [pageVisible, setPageVisible] = useState(true);
  useEffect(() => {
    const onVis = () => setPageVisible(document.visibilityState === "visible");
    onVis();
    document.addEventListener("visibilitychange", onVis);
    return () => document.removeEventListener("visibilitychange", onVis);
  }, []);
  // 別のチャットを開いたら、「未読にする」を押したメールを忘れる（開き直したときは自動の既読の対象にする）
  useEffect(() => { manualUnreadRef.current.clear(); }, [selectedSender]);
  useEffect(() => {
    if (!selectedSender || !pageVisible) return;
    const unread = getActionableEmails([selectedSender], "chat").filter(e =>
      e.labelIds?.includes("UNREAD") && !readInFlightRef.current.has(e.id) && !manualUnreadRef.current.has(e.id) &&
      !!commonMailSettings.autoReadOnOpenChat);
    if (unread.length > 0) applyReadToIds(unread.map(e => e.id), true, undefined, [], true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いているチャット・届いたメール・設定・画面の表示が変わったときだけ確かめる（関数は描画ごとに作り直されるため入れない）
  }, [selectedSender, groupedEmails, commonMailSettings, pageVisible, visibleBoxes]);

  // 共通設定で「メールを開いたら既読にする」がオンなら、詳細を開いたメールを既読にする
  const openedMailId = emailModal?.email?.id;
  useEffect(() => {
    if (!openedMailId) return;
    // 開いたメールの写し（同じ ID のほかのアカウントのメールではなく、開いたメールのアカウントのもの）
    const account = emailModal?.email?.accountId || session?.user?.email || "";
    const mail = messageCopy(openedMailId, account);
    if (!mail?.labelIds?.includes("UNREAD") || readInFlightRef.current.has(mail.id)) return;
    if (commonMailSettings.autoReadOnOpenMail) applyReadToIds([mail.id], true, account, [], true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたメールと設定が変わったときだけ確かめる（関数は描画ごとに作り直されるため入れない）
  }, [openedMailId, commonMailSettings]);

  // 継続フィルターの Re:Mail での自動適用は 2026-12-13 に廃止した（フィルターは Gmail に保存し、実行も Gmail だけが行う。README §13.11）

  // 選択モード（長押し・メニューから入る・選ぶ・抜ける）とメニューバーの操作
  const enterSelectionMode = (type: "chat" | "msg", id: string) => {
    const mode: SelectionMode = type === "chat" ? "chat_select" : "msg_select";
    setSelectionMode(mode);
    setSelectedIds([id]);
    if (type === "chat") {
      const { accountEmail, localKey } = decodeRoomKey(id);
      fetchChatCrossbox(localKey, accountEmail, false, emailsRef.current, true);
    }
    // 重複して積まない（既にselect履歴エントリがある場合はスキップ）
    if (!hasPushedSelectRef.current && window.history.state?.action !== "select") {
      window.history.pushState({ action: "select" }, "", window.location.href);
      hasPushedSelectRef.current = true;
    } else if (window.history.state?.action === "select") {
      hasPushedSelectRef.current = true;
    }
  };

  // 操作の本体（選択モードのアクションバーと、一覧の行のスワイプ・長押しメニューで同じ）。
  // fromSelection のときだけ、確認なしの操作のあとに選択の履歴を1つ戻して選択を終える（行からは選択モードに入っていないので戻さない）
  const runAction = (targetMode: "chat" | "msg", act: string, targets: string[], fromSelection: boolean) => {
    const done = () => { if (fromSelection) safeBack(); };
    if (targetMode === "chat" && (act === "star" || act === "unstar" || act === "important" || act === "unimportant")) {
      // チャットのスター・重要マーク：表示範囲のそのチャットのメールすべて（読み込んでいないものも。applyChatLabelOp）。確認は出さない
      const label = act === "star" || act === "unstar" ? STARRED_LABEL_ID : IMPORTANT_LABEL_ID;
      applyChatLabelOp(targets as RoomKeyStr[], { kind: "labels", selection: { [label]: act === "star" || act === "important" } }, chatScopeExtra);
      done();
      return;
    } else if (act === "star" || act === "unstar") {
      // メッセージのスター。確認は出さずにすぐ行う（純正 Gmail と同じ。外すときも）。モーダルを開いていないので、選択の履歴を1つだけ戻して選択を終える
      applyStarToIds(targets, act === "star");
      done();
      return;
    } else if (act === "important" || act === "unimportant") {
      // メッセージの重要マーク。スターと同じく確認は出さずにすぐ行う（2026-12-20 にラベルの画面から独立させた）
      applyLabelsToIds(targets, { [IMPORTANT_LABEL_ID]: act === "important" });
      done();
      return;
    } else if (act === "labels") {
      // メッセージのユーザーのラベルを選ぶ画面（スター・重要マークはアクションバーのボタン）。適用で選択も終える（exitAfterAction）
      // チャットは、表示範囲のそのチャットのメールすべてに当てる（初期の状態は表示中の読み込み済みのメール。LabelEditModal）
      setModal({ type: "label_edit", targetMode, targets });
    } else if (act === "pin") {
      // チャットのピン留め。確認は出さずにすぐ行う（一覧の上に固定するだけ）
      applyPinToRooms(targets as RoomKeyStr[]);
      done();
      return;
    } else if (act === "unpin") {
      // ピン留めの解除も確認なしですぐ行う（2026-12-25 本人指示）
      (targets as RoomKeyStr[]).forEach(targetId => updateChatConfigByRoomKey(targetId, { isPinned: false }));
      done();
      return;
    } else if (act === "unarchive") {
      // チャットはフィルターも消してすべて戻す確認、メール（アーカイブタブ）はそのメールだけ戻す確認（2026-12-17）
      if (targetMode === "chat") resetCollection();
      setModal({ type: "confirm_unarchive", targetMode, targets });
    } else if (act === "archive") {
      // チャットも削除と同じく、場所ごとの選択画面から確認へ進む（2026-12-25 本人指示）
      // チャットの件数は、場所の選択の画面で表示範囲のそのチャットのメール全体を集めて数える（前の操作の収集は使わない）
      if (targetMode === "chat") resetCollection();
      setModal({ type: "categorized_action_select", targetMode: targetMode as ModalTargetMode, targets, action: "archive" });
    } else if (act === "delete") {
      if (targetMode === "chat") resetCollection();
      setModal({ type: "categorized_action_select", targetMode: targetMode as ModalTargetMode, targets, action: "delete" });
    } else if (act === "move") {
      if (targetMode === "chat") resetCollection();
      setModal({ type: "categorized_action_select", targetMode: targetMode as ModalTargetMode, targets, action: "move" });
    } else if (act === "read" || act === "unread") {
      // 確認の画面は出さずにすぐ行う（いつでも戻せる操作のため）。チャットなら、表示範囲のそのチャットのメールすべて（読み込んでいないものも。applyChatLabelOp）
      if (targetMode === "chat") applyChatLabelOp(targets as RoomKeyStr[], { kind: "read", read: act === "read" }, chatScopeExtra);
      else applyReadToIds(targets, act === "read");
      // モーダルを開いていないので、選択の履歴を1つだけ戻して選択を終える（exitAfterAction はモーダルの分まで戻り、ページから出てしまう）
      done();
      return;
    } else {
      return;
    }
    window.history.pushState({ action: "modal" }, "", window.location.href);
  };

  const handleMenuBarClick = (mode: string) => {
    const targetMode = mode.startsWith("chat") ? "chat" : "msg";
    const act = mode.replace("chat_", "").replace("msg_", "");
    const inSelection = selectionMode === `${targetMode}_select`;

    if (!inSelection || selectedIds.length === 0) return;
    runAction(targetMode, act, [...selectedIds], true);
  };

  // 一覧の行の横スライド（設定の「チャットの操作」。2026-12-19）から1件のチャットに行う。選択モードに入ったときと同じく、
  // そのチャットのほかの場所のメールを取りにいく。確認の画面が要る操作（アーカイブ・削除・ピン解除）はアクションバーと同じ画面を出す
  const runChatAction = (room: RoomKeyStr, act: "pin" | "unpin" | "archive" | "unarchive" | "read" | "unread" | "delete") => {
    if (selectionMode !== "none") return;
    const { accountEmail, localKey } = decodeRoomKey(room);
    fetchChatCrossbox(localKey, accountEmail, false, emailsRef.current, true);
    runAction("chat", act, [room], false);
  };

  // メッセージ画面の吹き出しの横スライド（設定のメッセージの「ジェスチャー」が「メッセージを操作」。2026-12-23）から1通のメールに行う。
  // 選択モードのアクションバーで1通を選んだときと同じ処理・同じ確認の画面（選択モードには入らない）。返信・転送は TalkView で行う
  const runMessageSwipeAction = (msgId: string, act: "read" | "unread" | "star" | "unstar" | "important" | "unimportant" | "labels" | "move" | "archive" | "unarchive" | "delete") => {
    if (selectionMode !== "none") return;
    runAction("msg", act, [msgId], false);
  };

  const handleBackgroundClick = () => {
    if (selectionMode !== "none") safeBack();
  };

  // 選択が0件になったら選択モードを抜けて通常画面に戻る（選択用の履歴も取り除く）
  const exitSelectionMode = () => {
    setSelectionMode("none");
    setSelectedIds([]);
    if (hasPushedSelectRef.current) {
      hasPushedSelectRef.current = false;
      if (window.history.state?.action === "select") window.history.back();
    }
  };

  const toggleSelection = (id: string) => {
    const isAdding = !selectedIds.includes(id);
    const next = isAdding ? [...selectedIds, id] : selectedIds.filter(i => i !== id);
    setSelectedIds(next);
    if (isAdding && selectionMode.startsWith("chat_")) {
      const { accountEmail, localKey } = decodeRoomKey(id);
      fetchChatCrossbox(localKey, accountEmail, false, emailsRef.current, true);
    }
    if (next.length === 0) exitSelectionMode();
  };

  return {
    applyArchiveToIds, applyStarToIds, applyLabelsToIds, applyChatLabelOp, executeResetSelection, renameChat, getActionableEmails, applyReadToIds, applyDeleteToIds, runConfirmedAction, executeConfirmedAction, applyMoveToIds, moveOnScreen, executeBatchMove, messageCopy,
    enterSelectionMode, exitSelectionMode, handleMenuBarClick, runChatAction, runMessageSwipeAction, handleBackgroundClick, toggleSelection,
  };
}
