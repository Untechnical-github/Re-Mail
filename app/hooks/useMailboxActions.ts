// 選択したチャット・メールへの操作（アーカイブ・ピン留め・移動・削除・既読／未読）と、継続フィルターの自動適用・開いたら既読にする。
// useMailApp.ts から分けた（動きは変えない）。Gmail への反映はアカウントごとに1回だけ送る（postMailboxChange）
import { useState, useEffect, useRef, type MutableRefObject } from "react";
import type { Session } from "next-auth";
import type { ChatConfig, ModalState, SelectionMode, ModalTargetMode } from "../types/mail";
import type { Email } from "../types/email";
import { messageMatchesFilter, criteriaNeedsContent, isActionBoxRestricted, getFindBarBoxKey, type OwnMatchContext } from "../lib/filterMatch";
import { type LocalKey, type RoomKeyStr, decodeRoomKey, encodeRoomKey, keysOf } from "../lib/roomKey";
import { isChatArchiveRule, newArchiveTargets } from "../lib/chatArchive";
import { nameAfterReset } from "../lib/configName";
import { isShownEmail, type VisibleBoxes } from "../lib/visibleBoxes";
import { logError, logWarn } from "../lib/safeLog";
import { applyStarLabels, isStarred } from "../lib/starred";
import { recordStarOverrides, clearStarOverrides, saveStarOverrides, type StarOverrides } from "../lib/labelOverrides";
import { emailIdsByAccount, groupIdsByAccount, type MoveDestination, type MoveGroup } from "../lib/mailboxOps";
import type { AccountSettings } from "../lib/syncedSettings";
import type { SetState, ConfigsApi, EmailModalState } from "./mailAppTypes";
import type { useMailSync } from "./useMailSync";
import type { useBodyLoader } from "./useBodyLoader";

type BodyLoaderApi = ReturnType<typeof useBodyLoader>;

export function useMailboxActions({
  session, selectedSender, setSelectedSender, groupedEmails, emailRoomMap, allUniqueEmails, setEmails, starOverridesRef,
  chatConfigsRef, updateChatConfig, updateChatConfigByRoomKey,
  resolveMessageAccountEmail, modal, exitAfterAction, visibleBoxes, revealedCrossPrompts, setRevealedCrossPrompts,
  showErrorToast, accountSettings, emailModal, ownContextOf, loadBodies,
  selectionMode, setSelectionMode, selectedIds, setSelectedIds, setModal, hasPushedSelectRef, emailsRef, fetchChatCrossbox, safeBack,
}: {
  session: Session | null;
  selectedSender: RoomKeyStr | null;
  setSelectedSender: SetState<RoomKeyStr | null>;
  groupedEmails: Record<RoomKeyStr, Email[]>;
  emailRoomMap: Map<string, RoomKeyStr>;
  // メール（アカウント＋ID）のルーム（useRooms.ts）
  allUniqueEmails: Email[];
  setEmails: SetState<Email[]>;
  // 自分で付け外ししたスターの記録（lib/labelOverrides.ts）
  starOverridesRef: MutableRefObject<StarOverrides>;
  chatConfigsRef: MutableRefObject<Record<RoomKeyStr, ChatConfig>>;
  updateChatConfig: ConfigsApi["updateChatConfig"];
  updateChatConfigByRoomKey: ConfigsApi["updateChatConfigByRoomKey"];
  resolveMessageAccountEmail: (messageId: string, accountHint?: string) => string;
  modal: ModalState;
  exitAfterAction: () => void;
  // 表示中の場所（受信箱＋送信済みで固定）。一括操作の対象はこの場所のメールと読み込んだメールだけ
  visibleBoxes: VisibleBoxes;
  revealedCrossPrompts: string[];
  setRevealedCrossPrompts: SetState<string[]>;
  showErrorToast: (message: string) => void;
  accountSettings: Record<string, AccountSettings>;
  emailModal: EmailModalState;
  // フィルターの「受け取ったアドレス」の条件と送受信の判定に使う、メールごとの自分のアドレス（useRooms.ts）
  ownContextOf: (e: Email) => OwnMatchContext;
  // 本文をまだ取っていないメールの本文を取る（useBodyLoader.ts）
  loadBodies: BodyLoaderApi["loadBodies"];
  selectionMode: SelectionMode;
  setSelectionMode: SetState<SelectionMode>;
  selectedIds: string[];
  setSelectedIds: SetState<string[]>;
  setModal: SetState<ModalState>;
  hasPushedSelectRef: MutableRefObject<boolean>;
  emailsRef: MutableRefObject<Email[]>;
  fetchChatCrossbox: ReturnType<typeof useMailSync>["fetchChatCrossbox"];
  safeBack: () => void;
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
  const isTargetCopy = (e: Email, account?: string): boolean => (e.accountId || session?.user?.email || "") === targetAccount(e.id, account);
  // 画面の判定（ボタンを押せるか・場所ごとの件数）に使う、操作の対象になるメールの写し。ID だけで引くとほかのアカウントの写しを見てしまう
  const messageCopy = (id: string, account?: string): Email | undefined => allUniqueEmails.find(e => e.id === id && isTargetCopy(e, account));
  // メールをアカウントごとに分ける（チャット単位の操作は、選んだチャットのメールの accountId で送る）
  const idsByAccount = (list: Email[]) => emailIdsByAccount(list, session?.user?.email || "");

  // メッセージにスターを付ける・外す（Gmail の STARRED ラベル。メッセージのピン留めは廃止してこれに一本化した。README §13.10）。
  // 画面はすぐに変え、Gmail にはアカウントごとに1回だけ送る。失敗したら画面を元に戻して知らせる。
  // 送信直後の仮 ID は Gmail に無いので対象にしない。ゴミ箱・迷惑メールのメールにも付け外しできる（純正 Gmail と同じ）。
  // すでにその状態のメールは送らない（Gmail の呼び出しを増やさないため）。外すときの確認は出さない。
  // modal状態に依存しないため、モーダルからの実行と継続フィルターの自動適用エンジンの両方から呼べる
  const applyStarToIds = (ids: string[], starred: boolean, account?: string) => {
    const wanted = new Set(ids);
    const targets = allUniqueEmails.filter(e => wanted.has(e.id) && isTargetCopy(e, account) && !e.id.startsWith("fake-") && isStarred(e) !== starred);
    if (targets.length === 0) return;
    const myEmail = session?.user?.email || "";
    const changed = new Set(targets.map(e => e.id));
    // account ごとの変更（そのアカウントのメールだけを変える）
    const setStar = (accountEmail: string, accountIds: Set<string>, value: boolean) =>
      setEmails(prev => prev.map(e => (accountIds.has(e.id) && (e.accountId || myEmail) === accountEmail ? applyStarLabels(e, value) : e)));
    const groups = groupIdsByAccount([...changed], id => targetAccount(id, account), myEmail);
    groups.forEach((accountIds, accountEmail) => {
      const idSet = new Set(accountIds);
      // 先に操作を記録する（これ以降の画面の一覧への書き込みは、この間のスターの有無を重ねる。古い取得の結果で戻さないため）
      const refs = accountIds.map(id => ({ id, accountId: accountEmail }));
      recordStarOverrides(starOverridesRef.current, refs, starred, myEmail, Date.now());
      saveStarOverrides(typeof window === "undefined" ? null : window.sessionStorage, starOverridesRef.current, Date.now());
      setStar(accountEmail, idSet, starred);
      const label = starred ? "スターを付ける" : "スターを外す";
      // 失敗したら、記録を消してから画面を戻す（記録が残っていると戻せない）
      const revert = (message: string) => { clearStarOverrides(starOverridesRef.current, refs, myEmail); saveStarOverrides(typeof window === "undefined" ? null : window.sessionStorage, starOverridesRef.current, Date.now()); setStar(accountEmail, idSet, !starred); showErrorToast(message); };
      // keepalive：送った直後に再読み込み・タブを閉じても、Gmail への反映を途中で止めない
      fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, keepalive: true, body: JSON.stringify({ action: "markStar", accountEmail, ids: accountIds, starred }) })
        .then(res => {
          if (res.ok) return;
          logWarn("star.request", { status: res.status, count: accountIds.length });
          revert(res.status === 401
            ? `${label}操作が Gmail に反映されませんでした（ログインが切れています）。プロフィールのボタンから再ログインしてから、もう一度お試しください。画面は元に戻しました。`
            : `${label}操作が Gmail に反映されませんでした。画面は元に戻しました。時間をおいてもう一度お試しいただくか、純正 Gmail で操作してください。`);
        })
        .catch(e => {
          logError("star.request", {}, e);
          revert(`${label}操作が Gmail に反映されなかった可能性があります。画面は元に戻しました。通信状況を確認して、もう一度お試しください。`);
        });
    });
  };
  // チャットのピン留め：一覧の上に固定するだけ（上限なし。メールを読み込み足すことはしない）
  const applyPinToRooms = (rooms: RoomKeyStr[]) => {
    rooms.forEach(room => updateChatConfigByRoomKey(room, { isPinned: true }));
  };

  // reset_select画面で選択された項目（"カテゴリ:chat|msg:id" の複合キー）を、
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

  const getActionableEmails = (targets: string[], targetMode: string) => {
    let result: Email[] = [];
    if (targetMode === "chat") {
      targets.forEach((chat: string) => {
        const chatEmails = groupedEmails[chat as RoomKeyStr] || [];
        // 表示中の場所（受信箱＋送信済み）のメールと、読み込みボタンで読み込んだメールだけ（app/lib/visibleBoxes.ts）
        result.push(...chatEmails.filter((e) => isShownEmail(e, visibleBoxes, revealedCrossPrompts)));
      });
    } else {
      result = allUniqueEmails.filter((e) => targets.includes(e.id));
    }
    return result;
  };

  // メールの移動・削除（ゴミ箱へ）を Gmail に反映する。連携アカウントのメールは、そのアカウントとして送る
  // （accountEmail を付けないとメインアカウントのトークンが使われ、連携アカウントのメールには効かないため）。
  // 画面はもう移した表示になっているので、失敗したら再読み込みで元に戻ることと次の行動を伝える（絶対ルール3）
  const postMailboxChange = (kind: "move" | "delete" | "read" | "unread", ids: string[], destination?: MoveDestination, account?: string) => {
    const myEmail = session?.user?.email || "";
    // 送信直後の仮 ID は Gmail に無いので送らない。アカウントは呼ぶ側が渡したもの、無ければ操作した場所（開いているチャット）のもの
    const groups = groupIdsByAccount(ids.filter(id => !id.startsWith("fake-")), id => targetAccount(id, account), myEmail);
    const label = kind === "delete" ? "削除" : kind === "move" ? "移動" : kind === "read" ? "既読" : "未読";
    groups.forEach((accountIds, accountEmail) => {
      const payload = kind === "delete"
        ? { action: "delete", accountEmail, trashIds: accountIds }
        : kind === "move"
          ? { action: "move", accountEmail, ids: accountIds, destination }
          : { action: "markRead", accountEmail, ids: accountIds, read: kind === "read" };
      fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(payload) })
        .then(res => {
          if (res.ok) return;
          logWarn(`${kind}.request`, { status: res.status, count: accountIds.length });
          showErrorToast(res.status === 401
            ? `${label}がGmailに反映されませんでした（ログインが切れています）。プロフィールのボタンから再ログインしてから、もう一度お試しください。`
            : kind === "read" || kind === "unread"
              // 既読・未読は場所を変えないので、「元の状態に戻る」と伝える
              ? `${label}がGmailに反映されませんでした。再読み込みすると元の既読・未読の状態に戻ります。時間をおいてもう一度お試しいただくか、純正 Gmail で操作してください。`
              : `${label}がGmailに反映されませんでした。再読み込みすると元の場所に戻ります。時間をおいてもう一度お試しいただくか、純正 Gmail で操作してください。`);
        })
        .catch(e => {
          logError(`${kind}.request`, {}, e);
          showErrorToast(`${label}がGmailに反映されなかった可能性があります。通信状況を確認し、再読み込みして確かめてください。`);
        });
    });
  };

  // 既読・未読にする（Gmail の UNREAD ラベルの付け外し）。画面はすぐに変え、Gmail にはアカウントごとに1回だけ送る。
  // すでにその状態のメール・送信直後の仮 ID は送らない（Gmail の呼び出しを増やさないため）
  const readInFlightRef = useRef<Set<string>>(new Set());
  // 自分で「未読にする」を押したメール。開いているチャットの自動の既読で、すぐに既読へ戻さないために覚えておく
  // （チャットを開き直したら忘れる）
  const manualUnreadRef = useRef<Set<string>>(new Set());
  const applyReadToIds = (ids: string[], read: boolean, account?: string) => {
    const wanted = new Set(ids);
    const changed = allUniqueEmails
      .filter(e => wanted.has(e.id) && isTargetCopy(e, account) && !e.id.startsWith("fake-") && !!e.labelIds?.includes("UNREAD") === read)
      .map(e => e.id);
    if (changed.length === 0) return;
    const changedSet = new Set(changed);
    const update = (e: Email): Email => {
      if (!changedSet.has(e.id) || !isTargetCopy(e, account)) return e;
      const labels = (e.labelIds || []).filter(l => l !== "UNREAD");
      return { ...e, labelIds: read ? labels : [...labels, "UNREAD"] };
    };
    setEmails(prev => prev.map(update));
    changed.forEach(id => readInFlightRef.current.add(id));
    if (!read) changed.forEach(id => manualUnreadRef.current.add(id));
    postMailboxChange(read ? "read" : "unread", changed, undefined, account);
    // 送り終わったら、自動の既読でもう一度送れるようにする
    setTimeout(() => changed.forEach(id => readInFlightRef.current.delete(id)), 5000);
  };

  // 削除のコア処理（TRASH・SENT以外の「移動可能なメール」のみをゴミ箱へ移動）。modal状態に依存しないため、
  // 確認モーダル経由の実行と継続フィルターの自動適用エンジンの両方から呼べる
  const applyDeleteToIds = (ids: string[], account?: string) => {
    const deleteEmails = allUniqueEmails.filter((e) => ids.includes(e.id) && isTargetCopy(e, account));
    const trashIds = deleteEmails.filter(e => !e.labelIds?.includes("TRASH") && !e.labelIds?.includes("SENT") && !e.isMe).map(e => e.id);
    if (trashIds.length === 0) return;
    try {
      const applyTrashLabels = (e: Email): Email => {
        if (trashIds.includes(e.id) && isTargetCopy(e, account)) {
          const newLabels = (e.labelIds || []).filter((l: string) => l !== "INBOX" && l !== "SPAM");
          if (!newLabels.includes("TRASH")) newLabels.push("TRASH");
          return { ...e, labelIds: newLabels };
        }
        return e;
      };

      // 最新の一覧に当てる（moveOnScreen と同じ）
      setEmails(prev => prev.map(applyTrashLabels));
      setRevealedCrossPrompts(prev => prev.filter(id => !trashIds.includes(id)));

      postMailboxChange("delete", trashIds, undefined, account);
    } catch (e) { logError("delete", {}, e); }
  };

  const executeConfirmedAction = async () => {
    if (!modal) return;
    const { type, targets, targetMode } = modal;
    
    if (type === "confirm_delete") {
      // チャット単位はそのチャットのアカウントごとに送る。メール単位は開いているチャットのメール（accountOfMessage）
      if (targetMode === "chat") idsByAccount(getActionableEmails(targets, targetMode)).forEach((ids, account) => applyDeleteToIds(ids, account));
      else applyDeleteToIds(targets);
      if (targetMode === "chat" && selectedSender !== null && targets.includes(selectedSender)) setSelectedSender(null);
    }
    else if (type === "confirm_archive" && targetMode === "msg") {
      applyArchiveToIds(targets);
    }
    else if (type === "confirm_unpin") {
      // チャットのピン解除だけ（メッセージのスターを外すときは確認を出さない。handleMenuBarClick の unstar）
      if (targetMode === "chat") {
        const chatTargets = targets as RoomKeyStr[];
        chatTargets.forEach(targetId => updateChatConfigByRoomKey(targetId, { isPinned: false }));
      }
    }

    exitAfterAction();
  };

  // 場所ごとに異なる移動先へバッチ移動
  // 移動のコア処理。modal状態に依存せず exitAfterAction() も呼ばないため、
  // 継続フィルターの自動適用エンジン（バックグラウンド、モーダルもhistoryも関与しない）からも安全に呼べる
  // 画面のメールの場所だけを変える（Gmail には送らない）。accountEmail を渡したときは、そのアカウントのメールだけを変える
  // （チャットのアーカイブは、そのチャットのアカウントで自分で Gmail に送り、結果をまとめて伝える。useChatArchive.ts）
  const moveOnScreen = (groups: MoveGroup[], accountEmail?: string) => {
    const allIds = groups.flatMap(g => g.ids);
    if (allIds.length === 0) return;

    // 移動先は、そのメールのアカウントのグループから決める（同じ ID がほかのアカウントにもあるとき、そちらは動かさない）
    const groupOf = (e: Email) => groups.find(g => g.ids.includes(e.id) && isTargetCopy(e, g.account || accountEmail));

    const applyNewLabels = (e: Email): Email => {
      const dest = groupOf(e)?.destination;
      if (!dest) return e;
      const newLabels = (e.labelIds || []).filter((l: string) => l !== "INBOX" && l !== "TRASH" && l !== "SPAM");
      if (dest !== "ARCHIVE") newLabels.push(dest);
      return { ...e, labelIds: newLabels };
    };

    // 呼んだ時点の描画の emails ではなく最新の一覧に当てる（検索で足したメールや差分取得の結果を、古い一覧で上書きして消さない）
    setEmails(prev => prev.map(applyNewLabels));
    setRevealedCrossPrompts((prev: string[]) => prev.filter(id => !allIds.includes(id)));
  };

  const applyMoveToIds = (groups: MoveGroup[]) => {
    if (groups.every(g => g.ids.length === 0)) return;
    moveOnScreen(groups);
    groups.forEach(({ ids, destination, account }) => {
      if (ids.length > 0) postMailboxChange("move", ids, destination as MoveDestination, account);
    });
  };

  // メールのアーカイブ（Gmail の「アーカイブ」と同じ。受信箱・迷惑メール・ゴミ箱から外す）。その1通だけを動かし、チャットは一覧に残る。
  // アーカイブ済み・送信済みのメールは対象にしない（isActionBoxRestricted と同じ決まり）。継続フィルターからも呼ぶ
  const applyArchiveToIds = (ids: string[], account?: string) => {
    const wanted = new Set(ids);
    const targets = allUniqueEmails
      .filter(e => wanted.has(e.id) && isTargetCopy(e, account) && !isActionBoxRestricted("archive", getFindBarBoxKey(e)))
      .map(e => e.id);
    if (targets.length > 0) applyMoveToIds([{ ids: [...new Set(targets)], destination: "ARCHIVE", account }]);
  };

  const executeBatchMove = async (groups: MoveGroup[]) => {
    applyMoveToIds(groups);
    exitAfterAction();
  };

  // アカウントの設定で「チャットを開いたら既読にする」がオンなら、開いているチャットに表示されている未読メールを既読にする。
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
    const me = session?.user?.email || "";
    const unread = getActionableEmails([selectedSender], "chat").filter(e =>
      e.labelIds?.includes("UNREAD") && !readInFlightRef.current.has(e.id) && !manualUnreadRef.current.has(e.id) &&
      !!accountSettings[e.accountId || me]?.autoReadOnOpenChat);
    if (unread.length > 0) applyReadToIds(unread.map(e => e.id), true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いているチャット・届いたメール・設定・画面の表示が変わったときだけ確かめる（関数は描画ごとに作り直されるため入れない）
  }, [selectedSender, groupedEmails, accountSettings, pageVisible, visibleBoxes]);

  // アカウントの設定で「メールを開いたら既読にする」がオンなら、詳細を開いたメールを既読にする
  const openedMailId = emailModal?.email?.id;
  useEffect(() => {
    if (!openedMailId) return;
    // 開いたメールの写し（同じ ID のほかのアカウントのメールではなく、開いたメールのアカウントのもの）
    const account = emailModal?.email?.accountId || session?.user?.email || "";
    const mail = messageCopy(openedMailId, account);
    if (!mail?.labelIds?.includes("UNREAD") || readInFlightRef.current.has(mail.id)) return;
    if (accountSettings[account]?.autoReadOnOpenMail) applyReadToIds([mail.id], true, account);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたメールと設定が変わったときだけ確かめる（関数は描画ごとに作り直されるため入れない）
  }, [openedMailId, accountSettings]);

  // 継続フィルター（アーカイブ/ピン留め/移動/削除）の自動適用エンジン。
  // allUniqueEmails が更新される（新着メール取得・タブ復帰時の再取得など）たびに、各継続フィルターの
  // filterLastAppliedAt より新しい日時のメールだけを対象に、1回だけ自動的にアクションを適用する
  // （Gmail自身のフィルター機能と同じ考え方）。手動で元に戻した（受信箱へ戻した等）メッセージは
  // カットオフより古い日時のまま残るため、次回以降の自動走査で再び対象になることはない
  useEffect(() => {
    keysOf(chatConfigsRef.current).forEach(stateKey => {
      const cfg = chatConfigsRef.current[stateKey];
      if (!cfg?.filterAction || !cfg.filterContinuous) return;
      // 廃止した「非表示」の継続フィルターはどのメールにも効かせない（Gmail を変えない。README §13.11）
      if (cfg.filterAction === "hide") return;
      const { accountEmail, localKey } = decodeRoomKey(stateKey);
      const cutoff = new Date(cfg.filterLastAppliedAt || cfg.filterCreatedAt || 0).getTime();
      // チャットのアーカイブの継続ルール：そのチャットに新しく届いた受信箱のメールをアーカイブする（対象はチャットへの分け方で決まる。
      // 個人＝その相手、グループ＝参加者の組み合わせ。app/lib/chatArchive.ts）
      if (isChatArchiveRule(cfg)) {
        const targets = newArchiveTargets(groupedEmails[encodeRoomKey(accountEmail, cfg.filterArchiveRoom as LocalKey)] || [], cutoff);
        if (targets.length === 0) return;
        applyArchiveToIds(targets, accountEmail);
        updateChatConfig(localKey, { filterLastAppliedAt: new Date().toISOString() }, accountEmail);
        return;
      }
      if (!cfg.filterCriteria) return;
      // 本文が要る条件のフィルターは、対象になりうるメールの本文をまだ取っていなければ、取ってから判断する。
      // 取り終えるまでこのフィルターは当てず、適用の時刻（filterLastAppliedAt）も進めない（進めると、取ったあとに対象から外れてしまう）
      if (criteriaNeedsContent(cfg.filterCriteria)) {
        const pending = allUniqueEmails.filter((e) => {
          if (!e.partial || (e.accountId || session?.user?.email || "").toLowerCase() !== accountEmail.toLowerCase()) return false;
          const t = new Date(e.date).getTime();
          return !isNaN(t) && t > cutoff;
        });
        if (pending.length > 0) { void loadBodies(pending); return; }
      }
      const newMatches = allUniqueEmails.filter((e) => {
        // フィルターはアカウントごと。そのフィルターのアカウントのメールにだけ効かせる（ほかのアカウントのメールを動かさない）
        if ((e.accountId || session?.user?.email || "").toLowerCase() !== accountEmail.toLowerCase()) return false;
        const t = new Date(e.date).getTime();
        return !isNaN(t) && t > cutoff && messageMatchesFilter(e, cfg.filterCriteria!, accountEmail, ownContextOf(e));
      });
      if (newMatches.length === 0) return;
      const ids = newMatches.map((e) => e.id);
      // 対象はこのフィルターのアカウントのメールだけなので、操作もそのアカウントとして行う（ID だけで引くとほかのアカウントの同じ ID のメールに当たる）
      if (cfg.filterAction === "archive") {
        applyArchiveToIds(ids, accountEmail);
      } else if (cfg.filterAction === "star") {
        applyStarToIds(ids, true, accountEmail);
      } else if (cfg.filterAction === "move") {
        applyMoveToIds([{ ids, destination: cfg.filterDestination!, account: accountEmail }]);
      } else if (cfg.filterAction === "delete") {
        applyDeleteToIds(ids, accountEmail);
      } else if (cfg.filterAction === "read" || cfg.filterAction === "unread") {
        applyReadToIds(ids, cfg.filterAction === "read", accountEmail);
      }
      updateChatConfig(localKey, { filterLastAppliedAt: new Date().toISOString() }, accountEmail);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allUniqueEmails]);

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

  const handleMenuBarClick = (mode: string) => {
    const targetMode = mode.startsWith("chat") ? "chat" : "msg";
    const act = mode.replace("chat_", "").replace("msg_", "");
    const inSelection = selectionMode === `${targetMode}_select`;

    if (!inSelection || selectedIds.length === 0) return;

    if (act === "star" || act === "unstar") {
      // メッセージのスター。確認は出さずにすぐ行う（純正 Gmail と同じ。外すときも）。モーダルを開いていないので、選択の履歴を1つだけ戻して選択を終える
      applyStarToIds([...selectedIds], act === "star");
      safeBack();
      return;
    } else if (act === "pin") {
      // チャットのピン留め。確認は出さずにすぐ行う（一覧の上に固定するだけ）
      applyPinToRooms([...selectedIds] as RoomKeyStr[]);
      safeBack();
      return;
    } else if (act === "unpin") {
      setModal({ type: "confirm_unpin", targetMode: "chat", targets: [...selectedIds] });
    } else if (act === "unarchive") {
      setModal({ type: "confirm_unarchive", targetMode: "chat", targets: [...selectedIds] });
    } else if (act === "archive") {
      if (targetMode === "chat") {
        setModal({ type: "confirm_archive", targetMode: "chat", targets: [...selectedIds] });
      } else {
        setModal({ type: "categorized_action_select", targetMode: "msg", targets: [...selectedIds], action: "archive" });
      }
    } else if (act === "delete") {
      // 選択がすべて手動のグループの場合は、実メールを一切触らない専用の削除フローにする（グループの設定を消すだけ）。
      // 自動のグループは設定が無い（メールから毎回作る）ので、個人チャットと同じくメールの削除にする
      if (targetMode === "chat" && selectedIds.every(id => chatConfigsRef.current[id as RoomKeyStr]?.isGroup && !chatConfigsRef.current[id as RoomKeyStr]?.autoGroup)) {
        setModal({ type: "confirm_delete_group", targetMode: "chat", targets: [...selectedIds] });
      } else {
        setModal({ type: "categorized_action_select", targetMode: targetMode as ModalTargetMode, targets: [...selectedIds], action: "delete" });
      }
    } else if (act === "move") {
      setModal({ type: "categorized_action_select", targetMode: targetMode as ModalTargetMode, targets: [...selectedIds], action: "move" });
    } else if (act === "read" || act === "unread") {
      // 確認の画面は出さずにすぐ行う（いつでも戻せる操作のため）。チャットなら、そのチャットに表示されているメールすべて（チャットのアカウントごとに送る）
      if (targetMode === "chat") idsByAccount(getActionableEmails([...selectedIds], targetMode)).forEach((ids, account) => applyReadToIds(ids, act === "read", account));
      else applyReadToIds([...selectedIds], act === "read");
      // モーダルを開いていないので、選択の履歴を1つだけ戻して選択を終える（exitAfterAction はモーダルの分まで戻り、ページから出てしまう）
      safeBack();
      return;
    }
    window.history.pushState({ action: "modal" }, "", window.location.href);
  };

  const handleBackgroundClick = () => {
    if (selectionMode !== "none") safeBack();
  };

  const toggleSelection = (id: string) => {
    const isAdding = !selectedIds.includes(id);
    const next = isAdding ? [...selectedIds, id] : selectedIds.filter(i => i !== id);
    setSelectedIds(next);
    if (isAdding && selectionMode.startsWith("chat_")) {
      const { accountEmail, localKey } = decodeRoomKey(id);
      fetchChatCrossbox(localKey, accountEmail, false, emailsRef.current, true);
    }
    if (next.length === 0) {
      setSelectionMode("none");
      if (hasPushedSelectRef.current) {
        hasPushedSelectRef.current = false;
        // 選択用の履歴エントリを取り除く
        if (window.history.state?.action === "select") {
          window.history.back();
        }
      }
    }
  };

  return {
    applyArchiveToIds, applyStarToIds, executeResetSelection, renameChat, getActionableEmails, applyReadToIds, applyDeleteToIds, executeConfirmedAction, applyMoveToIds, moveOnScreen, executeBatchMove, messageCopy,
    enterSelectionMode, handleMenuBarClick, handleBackgroundClick, toggleSelection,
  };
}
