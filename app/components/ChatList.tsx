"use client";

import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type TouchEvent } from "react";
import type { MailAppHook } from "../hooks/useMailApp";
import type { RoomKeyStr } from "../lib/roomKey";
import { ActionBar, ArchiveIcon, EditIcon, FolderIcon, PinIcon, ReadIcon, SelectAllIcon, StarIcon, TrashIcon, WarningIcon } from "./ui";
import { Avatar, Badge, Chip, CheckMark, IconButton, Logo, Menu, type MenuItem } from "./kit";
import { isShownEmail } from "../lib/visibleBoxes";
import { isListedStarred } from "../lib/starred";
import { latestTabEmail } from "../lib/chatTabEmails";
import { customTabValue, customTabName } from "../lib/customTabs";
import { gmailOpenUrl, gmailDraftsUrl } from "../lib/gmailLink";
import { ALL_ACCOUNT_TAB, adjacentTab, canSwitchAccountTab, chatTabSlideFrom, shouldShowComposeFab, showsRoomOwnAddress, swipeAxis, swipeOffset, swipeResult, tabBarKeys, underlineAt } from "../lib/accountTabs";
import { chatRowActions, unreadCountOf, horizontalSwipeOwner, listTime, LONG_PRESS_MS, movedBeyondSlop, ROW_ACTION_WIDTH, ROW_REVEAL, rowSwipeEnd, rowSwipeOffset, type ChatRowAct } from "../lib/chatListUi";
import type { ChatListTab } from "../lib/filterMatch";

// 種類のタブ（個人・グループ・スター付き・重要。そのあとに「タブを編集」で足したタブが続く。ラベルは条件から自動で付く。app/lib/customTabs.ts）
const BASE_CHAT_TABS: readonly (readonly [ChatListTab, string])[] = [["individual", "個人チャット"], ["group", "グループチャット"], ["promotions", "プロモーション"], ["otp", "OTP"], ["starred", "スター付き"], ["important", "重要"]];

// 横スワイプで指を離したあと、一覧が切り替え先（または元の位置）へ滑る時間
const SWIPE_SETTLE_MS = 200;

// 押せる範囲を上下に4pxずつ広げる（見た目36pxのピル・チップを、タッチ端末で44pxの的にする）
const TAP_EXTEND = "before:absolute before:inset-x-0 before:-inset-y-1";

// 指の動き（一覧の横スワイプ＝アドレスのタブの切り替え、行の横スワイプ＝アーカイブ・既読など、長押し）の途中の値。
// 指の動きごとに描き直さないよう、一覧・下線・行は DOM の style を直接動かす
type Gesture = {
  x: number; y: number; left: number; dx: number; axis: "x" | "y" | null; owner: "row" | "tabs" | null;
  lastX: number; lastT: number; velocity: number;
  room: RoomKeyStr | null; rowEl: HTMLElement | null; rowOpen: boolean; rowSwipe: boolean; offset: number;
};

// チャット一覧（左の列。スマホではチャットを開いていないときの全画面）。page.tsx から分けたもの（動きは同じ）
export function ChatList({ app, lastChatIdxRef }: { app: MailAppHook; lastChatIdxRef: MutableRefObject<number> }) {
  const { auth, state, actions, computed } = app;
  // いちばん左の「すべて」と、アカウントと自分のアドレスを1列に並べたタブ（README §14.3。app/lib/accountTabs.ts）。
  // アドレスのタブが2つ以上のときだけ出す（そのときだけ「すべて」も並ぶ）
  // 並び替え・隠したタブは設定（共通設定 uiPrefs）。隠したタブのチャットは「すべて」に出る
  const accountTabs = state.barAccountTabs;
  const tabs = tabBarKeys(accountTabs);
  const accountColor = (account: string): string | undefined => state.uiPrefs.accountColors?.[account.toLowerCase()];
  const showAccountTabs = tabs.length > 1;
  const activeTab = state.activeAccountTab;
  const prevTab = adjacentTab(tabs, activeTab, -1);
  const nextTab = adjacentTab(tabs, activeTab, 1);
  // プロモーション・OTP・スター付き・重要は設定の「タブ」で非表示にできる（共通設定 hiddenTabs）
  const chatTabs: (readonly [ChatListTab, string])[] = [...BASE_CHAT_TABS.filter(([k]) => !(state.hiddenTabs as string[]).includes(k)), ...state.customTabs.map(t => [customTabValue(t.id), customTabName(t)] as const)];
  // 今の種類のタブ（個人／グループ／スター付き／追加したタブ）で、そのアカウント・自分のアドレスのタブに出すチャット（app/hooks/useMailApp.ts の listForChatTab）
  const listFor = (accountTab: string) => computed.listForChatTab(state.activeChatTab, accountTab);
  const overlayOpen = !!(state.modal || state.emailModal || state.attachmentModal || state.composeDialog || state.sendConfirm);
  const showComposeFab = shouldShowComposeFab({ isMobile: state.isMobile, selectedSender: state.selectedSender, selectionMode: state.selectionMode, overlayOpen });
  const inChatSelection = state.selectionMode.startsWith("chat_");

  const tabBarRef = useRef<HTMLDivElement>(null);
  const underlineRef = useRef<HTMLDivElement>(null);
  const tabButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const listAreaRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const rowSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 長押し・スワイプのあとに来るクリックでチャットを開かない
  const suppressClickRef = useRef(false);
  // 横に動かしている間（と離して滑っている間）だけ、隣のタブの一覧を描く
  const [swiping, setSwiping] = useState(false);
  // 横に動かしている行（後ろのボタンを描く）と、左スワイプでボタンを開いたままの行
  const [swipeRoom, setSwipeRoom] = useState<RoomKeyStr | null>(null);
  const [openRowState, setOpenRow] = useState<RoomKeyStr | null>(null);
  // 長押し・「その他」で開く下からのメニュー（開いた時点の項目。一覧の再描画のたびに作り直してフォーカスを先頭に戻さない）
  const [menu, setMenu] = useState<{ room: RoomKeyStr; items: MenuItem[] } | null>(null);
  // 選択モード中は横スワイプで切り替えない（選んだチャットがほかのタブに隠れないように）
  const canSwitchTab = canSwitchAccountTab(state.selectionMode);
  const canSwipe = showAccountTabs && canSwitchTab;
  // 行のスワイプ・メニューは選択モード中は効かせない（開いていた行・メニューも選択モードに入ったら閉じたものとして扱う）
  const rowGestures = state.selectionMode === "none";
  const openRow = rowGestures ? openRowState : null;

  // 選んでいるタブの紫のピルを、今のタブから dir の向きの隣のタブへ progress（0〜1）だけ寄せた位置に置く
  const placeUnderline = (dir: -1 | 1, progress: number, animate: boolean) => {
    const line = underlineRef.current;
    const from = tabButtonRefs.current[activeTab];
    if (!line || !from) return;
    const neighbor = adjacentTab(tabs, activeTab, dir);
    const to = (neighbor && tabButtonRefs.current[neighbor]) || from;
    const pos = underlineAt({ left: from.offsetLeft, width: from.offsetWidth }, { left: to.offsetLeft, width: to.offsetWidth }, progress);
    line.style.transition = animate ? `left ${SWIPE_SETTLE_MS}ms ease, width ${SWIPE_SETTLE_MS}ms ease` : "none";
    line.style.left = `${pos.left}px`;
    line.style.width = `${pos.width}px`;
  };
  const moveTrack = (offset: number, animate: boolean) => {
    const track = trackRef.current;
    if (!track) return;
    track.style.transition = animate ? `transform ${SWIPE_SETTLE_MS}ms ease-out` : "none";
    track.style.transform = offset ? `translateX(${offset}px)` : "";
  };
  const moveRow = (el: HTMLElement | null, offset: number, animate: boolean) => {
    if (!el) return;
    el.style.transition = animate ? `transform ${SWIPE_SETTLE_MS}ms ease-out` : "none";
    el.style.transform = offset ? `translateX(${offset}px)` : "";
  };
  const rowContentOf = (room: RoomKeyStr) => listAreaRef.current?.querySelector<HTMLElement>(`[data-row-content="${CSS.escape(room)}"]`) || null;
  // 開いた行（と動かしていた行）を元の位置に戻す。後ろのボタンは戻りきってから消す
  const closeRow = (room: RoomKeyStr | null) => {
    if (room) moveRow(rowContentOf(room), 0, true);
    setOpenRow(null);
    if (rowSettleTimerRef.current) clearTimeout(rowSettleTimerRef.current);
    rowSettleTimerRef.current = setTimeout(() => { rowSettleTimerRef.current = null; setSwipeRoom(null); }, SWIPE_SETTLE_MS);
  };

  // タブが変わったら：一覧を元の位置に戻し（スワイプで切り替えたとき）、そのタブのスクロール位置に戻して、下線を滑らせる。
  // 描く前に済ませて、切り替えの瞬間に前の位置が一瞬見えないようにする
  const tabsKey = tabs.join("\n");
  useLayoutEffect(() => {
    moveTrack(0, false);
    const list = listAreaRef.current?.querySelector<HTMLElement>("[data-chat-list-scroll]");
    if (list) list.scrollTop = actions.accountTabScrollTop(activeTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- タブが変わったときだけ戻す
  }, [activeTab]);
  useLayoutEffect(() => {
    placeUnderline(1, 0, true);
    tabButtonRefs.current[activeTab]?.scrollIntoView({ block: "nearest", inline: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- タブ・アカウント・名前（タブの幅）が変わったときだけ動かす
  }, [activeTab, tabsKey, showAccountTabs, state.linkedAccountProfiles]);
  useEffect(() => () => {
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    if (rowSettleTimerRef.current) clearTimeout(rowSettleTimerRef.current);
  }, []);
  // 種類のタブ（個人／グループ）をタップで切り替えたら、新しい一覧を向きに合わせて横から滑り込ませる（個人は左、グループは右から）。
  // 一覧のスクロール位置（種類のタブごと）は useMailApp.ts が戻す。transform で動かすだけなのでスクロール位置は変わらない
  const chatTabSlideRef = useRef<-1 | 0 | 1>(0);
  const onChatTabTap = (tab: ChatListTab) => {
    chatTabSlideRef.current = chatTabSlideFrom(state.activeChatTab, tab, chatTabs.map(([key]) => key));
    actions.changeChatTab(tab);
  };
  useLayoutEffect(() => {
    const dir = chatTabSlideRef.current;
    chatTabSlideRef.current = 0;
    const list = listAreaRef.current?.querySelector<HTMLElement>("[data-chat-list-scroll]");
    if (!dir || !list || typeof list.animate !== "function") return;
    if (window.matchMedia?.("(prefers-reduced-motion: reduce)").matches) return;
    list.animate([{ transform: `translateX(${dir * 100}%)` }, { transform: "translateX(0)" }], { duration: SWIPE_SETTLE_MS, easing: "ease-out" });
  }, [state.activeChatTab]);

  const clearLongPress = () => {
    if (longPressRef.current) { clearTimeout(longPressRef.current); longPressRef.current = null; }
  };
  // 長押し：選択モードでなければ下からのメニュー、チャットの選択モード中は選ぶ／外す（今までどおり）
  const onLongPress = (room: RoomKeyStr) => {
    suppressClickRef.current = true;
    if (openRow) closeRow(openRow);
    if (state.selectionMode === "none") openMenu(room);
    else if (inChatSelection) actions.toggleSelection(room);
    else actions.enterSelectionMode("chat", room);
  };

  const onTouchStart = (e: TouchEvent) => {
    suppressClickRef.current = false;
    clearLongPress();
    gestureRef.current = null;
    if (e.touches.length !== 1) return;
    const t = e.touches[0];
    const target = e.target as Element;
    const room = (target.closest<HTMLElement>("[data-row-room]")?.dataset.rowRoom || null) as RoomKeyStr | null;
    const rowEl = target.closest<HTMLElement>("[data-row-content]");
    // ボタンを開いた行があれば、ほかを触ったら閉じるだけにする（開いた行の後ろのボタン・その行は除く）
    if (openRow && room !== openRow) { closeRow(openRow); suppressClickRef.current = true; return; }
    if (rowEl && room && !state.hasMouse) longPressRef.current = setTimeout(() => { longPressRef.current = null; onLongPress(room); }, LONG_PRESS_MS);
    if (settleTimerRef.current) return;
    const left = listAreaRef.current?.getBoundingClientRect().left || 0;
    gestureRef.current = {
      x: t.clientX, y: t.clientY, left, dx: 0, axis: null, owner: null, lastX: t.clientX, lastT: performance.now(), velocity: 0,
      room, rowEl, rowOpen: !!room && room === openRow, rowSwipe: !!rowEl && rowEl.dataset.rowSwipe === "1", offset: 0,
    };
  };
  const onTouchMove = (e: TouchEvent) => {
    const g = gestureRef.current;
    if (!g || e.touches.length !== 1) { clearLongPress(); return; }
    const t = e.touches[0];
    const dx = t.clientX - g.x;
    const dy = t.clientY - g.y;
    if (movedBeyondSlop(dx, dy)) clearLongPress();
    const width = listAreaRef.current?.clientWidth || 0;
    if (!g.axis) {
      g.axis = swipeAxis(dx, dy);
      if (!g.axis) return;
      if (g.axis === "y") { gestureRef.current = null; return; }
      g.owner = horizontalSwipeOwner({ startX: g.x - g.left, width, onRow: !!g.rowEl, rowSwipe: rowGestures && g.rowSwipe, tabSwipe: canSwipe });
      if (!g.owner) { gestureRef.current = null; return; }
      // 横に決まったら、タブなら隣のタブの一覧を、行なら行の後ろのボタンを描く
      if (g.owner === "tabs") setSwiping(true);
      else {
        if (rowSettleTimerRef.current) { clearTimeout(rowSettleTimerRef.current); rowSettleTimerRef.current = null; }
        setSwipeRoom(g.room);
      }
    }
    const now = performance.now();
    if (now > g.lastT) g.velocity = (t.clientX - g.lastX) / (now - g.lastT);
    g.lastX = t.clientX;
    g.lastT = now;
    g.dx = dx;
    if (g.owner === "row") {
      g.offset = rowSwipeOffset(dx, width, g.rowOpen);
      moveRow(g.rowEl, g.offset, false);
      return;
    }
    const offset = swipeOffset(dx, width, !!prevTab, !!nextTab);
    moveTrack(offset, false);
    if (width > 0) placeUnderline(offset < 0 ? 1 : -1, Math.abs(offset) / width, false);
  };
  const onTouchEnd = () => {
    clearLongPress();
    const g = gestureRef.current;
    gestureRef.current = null;
    if (!g || g.axis !== "x" || !g.owner) return;
    suppressClickRef.current = true;
    const width = listAreaRef.current?.clientWidth || 0;
    if (g.owner === "row") {
      const room = g.room;
      const result = rowSwipeEnd(g.offset, width, g.velocity);
      if (result === "open" && room) {
        moveRow(g.rowEl, -ROW_REVEAL, true);
        setOpenRow(room);
        return;
      }
      closeRow(null);
      moveRow(g.rowEl, 0, true);
      // 右スワイプ：アーカイブ（アーカイブ済みならアーカイブ解除）。確認の画面は選択モードから行うときと同じ
      if (result === "archive" && room) actions.runChatAction(room, actions.isArchivedRoom(room) ? "unarchive" : "archive");
      return;
    }
    const result = swipeResult(g.dx, width, g.velocity, !!prevTab, !!nextTab);
    const target = result === 0 ? null : adjacentTab(tabs, activeTab, result);
    moveTrack(target ? -result * width : 0, true);
    placeUnderline(result === 0 ? 1 : result, target ? 1 : 0, true);
    settleTimerRef.current = setTimeout(() => {
      settleTimerRef.current = null;
      // タブの切り替えと一覧を戻すのは同じ描き直しで行う（useLayoutEffect）
      if (target) actions.changeAccountTab(target);
      else moveTrack(0, false);
      setSwiping(false);
    }, SWIPE_SETTLE_MS);
  };

  // 行の操作（選択モードのアクションバーと同じ決まり。app/lib/chatListUi.ts）
  const rowActionsOf = (room: RoomKeyStr) => chatRowActions({
    emails: computed.groupedEmails[room] || [],
    readTargets: actions.getActionableEmails([room], "chat"),
    pinned: !!state.chatConfigs[room]?.isPinned,
    archived: actions.isArchivedRoom(room),
  });
  const runRowAction = (room: RoomKeyStr, act: ChatRowAct) => {
    if (openRow) closeRow(openRow);
    actions.runChatAction(room, act);
  };
  const openRename = (room: RoomKeyStr) => {
    actions.setRenameInput(actions.roomDisplayName(room));
    actions.setModal({ type: "rename", targetMode: "chat", targets: [room] });
    window.history.pushState({ action: "modal" }, "", window.location.href);
  };
  const menuItems = (room: RoomKeyStr): MenuItem[] => {
    const a = rowActionsOf(room);
    const icon = "w-5 h-5";
    return [
      { key: "select", label: "選択", icon: <SelectAllIcon className={icon} />, onSelect: () => actions.enterSelectionMode("chat", room) },
      { key: "pin", label: a.pin === "pin" ? "ピン留め" : "ピン留めを外す", icon: <PinIcon className={icon} />, onSelect: () => runRowAction(room, a.pin) },
      { key: "read", label: a.read === "unread" ? "未読にする" : "既読にする", icon: <ReadIcon className={icon} />, disabled: !a.read, onSelect: () => { if (a.read) runRowAction(room, a.read); } },
      { key: "rename", label: "名前を変更", icon: <EditIcon className={icon} />, onSelect: () => openRename(room) },
      { key: "move", label: "移動", icon: <FolderIcon className={icon} />, disabled: !a.canMove, onSelect: () => runRowAction(room, "move") },
      { key: "archive", label: a.archive === "archive" ? "アーカイブ" : "アーカイブ解除", icon: <ArchiveIcon className={icon} />, onSelect: () => runRowAction(room, a.archive) },
      { key: "delete", label: "削除", icon: <TrashIcon className={icon} />, danger: true, disabled: !a.canDelete, onSelect: () => runRowAction(room, "delete") },
    ];
  };

  const openMenu = (room: RoomKeyStr) => setMenu({ room, items: menuItems(room) });

  // チャットの行。preview は横スワイプで滑り込んでくる隣のタブの一覧（見せるだけで押せない）。tab はどのタブの一覧の行か
  const renderRow = (sender: RoomKeyStr, preview: boolean, tab: string) => {
    const allEmails = computed.groupedEmails[sender] || [];
    const config = state.chatConfigs[sender];

    // 表示中の場所（受信箱＋送信済み）のメールと、読み込みボタンで読み込んだメールだけを数える（app/lib/visibleBoxes.ts）
    // チャットはどれも1つのアカウントのもので、一覧の上のタブではチャット単位で絞っている（隣のタブの一覧にも同じ形で出す）
    const visibleEmails = allEmails.filter((e) => isShownEmail(e, state.visibleBoxes, state.revealedCrossPrompts));
    const isDraft = state.draftChats.includes(sender) && allEmails.length === 0;
    // 入力欄の下書き（端末の下書き・Gmail から取り込んだ分）に中身があるか（「新規作成中」のチャットも同じ）
    const hasDraft = state.draftContentRooms.has(sender);
    // 受け取ったアドレスとアカウントのアイコンは「すべて」タブの一覧でだけ出す
    const showOwnAddress = showsRoomOwnAddress(tab);
    // ピン留めしたチャットは、表示中の場所のメールが無くても出す（いちばん新しいメールを見出しにする）。
    // 手動で作ったばかりのメール0通のグループも出す（senderList と同じ決まり）
    const isEmptyManualGroup = allEmails.length === 0 && !!config?.isGroup;
    // 個人チャット・グループ以外のタブでは、そのタブの対象メール（OTP タブなら OTP のメール）のうち最新のものを見出しにする（最新のメールが対象でなくても、その件名・時刻は出さない）
    const tabFilter = computed.tabEmailFilter(state.activeChatTab);
    const latestEmail = tabFilter
      ? latestTabEmail(tabFilter, visibleEmails, allEmails)
      : visibleEmails[0] || (config?.isPinned ? allEmails[0] : undefined);
    if (!latestEmail && !isDraft && !isEmptyManualGroup) return null;

    const isSelected = state.selectedIds.includes(sender);
    // 表示されているメールに未読があるチャットは、名前と件名を太く・濃く出し、未読の数を紫のバッジで出す（Gmail の未読と同じ。自分が送ったメールは数えない）
    const unreadCount = unreadCountOf(visibleEmails, (e) => actions.ownContextOf(e).isOwn);
    const hasUnread = unreadCount > 0;
    const hasStar = visibleEmails.some(isListedStarred);
    const isOpened = state.selectedSender === sender && !state.isMobile;
    const count = visibleEmails.length;
    const fullDate = latestEmail ? new Date(latestEmail.date).toLocaleString("ja-JP", { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";
    const latestDate = latestEmail ? listTime(latestEmail.date) : "";

    const previewSubject = latestEmail ? (latestEmail.subject || "No Subject") : "";

    const isChatOnlySent = allEmails.every((e) => (e.labelIds?.includes("SENT") || e.isMe) && !e.labelIds?.includes("TRASH"));

    // 送信済みだけのチャットは移動できない（移動先は場所ごとの確認画面で選ぶ）
    const isMoveGrayedOut = state.selectionMode === "chat_move" && isChatOnlySent;

    // ピン留めの対象（ゴミ箱・迷惑メール以外）がいるか判定
    const hasLiveTarget = visibleEmails.some((e) => !e.labelIds?.includes("TRASH") && !e.labelIds?.includes("SPAM"));
    const isPinGrayedOut = state.selectionMode === "chat_pin" && !hasLiveTarget;

    const isDeleteGrayedOut = state.selectionMode === "chat_delete" &&
      visibleEmails.length > 0 && visibleEmails.every((e) => e.labelIds?.includes("TRASH") || e.labelIds?.includes("SENT") || e.isMe);

    const isActionGrayedOut = isMoveGrayedOut || isPinGrayedOut || isDeleteGrayedOut;

    // 行のスワイプ（右でアーカイブ、左で既読／未読とその他）。メールの無い行（新規作成中・空のグループ）は長押しのメニューだけ
    const canRowSwipe = !preview && rowGestures && allEmails.length > 0;
    const showBehind = canRowSwipe && (swipeRoom === sender || openRow === sender);
    const rowActs = showBehind ? rowActionsOf(sender) : null;
    // チェックは選択モード中と、マウスのある端末（押すと選択モードに入る）で出す。タッチ端末は長押しのメニューの「選択」から入る
    const showCheck = inChatSelection || state.hasMouse;
    // PC（マウス）の行のホバーの操作ボタン。出ている間は時刻・未読の数などを隠し、その位置を置き換える（重ねると時刻・バッジが読めなかった。2026-12-15）
    const hoverBar = state.hasMouse && canRowSwipe && !isActionGrayedOut;
    const hideOnHover = hoverBar ? "group-hover:invisible group-focus-within:invisible" : "";

    const name = actions.roomDisplayName(sender);
    const stateClass = isActionGrayedOut ? "opacity-30 pointer-events-none grayscale" : "";
    const bgClass = inChatSelection
      ? (isSelected ? "bg-active" : "bg-surface hover:bg-hover")
      : (isOpened ? "bg-hover" : "bg-surface hover:bg-hover active:bg-hover");

    const senderIdx = computed.senderList.indexOf(sender);
    const onCheck = (shiftKey: boolean) => {
      if (isActionGrayedOut) return;
      if (shiftKey && lastChatIdxRef.current >= 0 && inChatSelection) {
        // Shift+クリックで範囲選択
        const min = Math.min(senderIdx, lastChatIdxRef.current);
        const max = Math.max(senderIdx, lastChatIdxRef.current);
        const rangeIds = computed.senderList.slice(min, max + 1);
        actions.setSelectedIds((prev: string[]) => [...new Set([...prev, ...rangeIds])]);
      } else {
        if (!inChatSelection) actions.enterSelectionMode("chat", sender);
        else actions.toggleSelection(sender);
        lastChatIdxRef.current = senderIdx;
      }
    };
    return (
      <div key={sender} className="group relative overflow-hidden" data-chat-id={preview ? undefined : sender} data-row-room={preview ? undefined : sender}>
        {/* 行の後ろ（スワイプで見える）。左側＝右スワイプのアーカイブ、右側＝左スワイプで開く既読／未読・その他 */}
        {showBehind && rowActs && (
          <div className="absolute inset-0 flex">
            <div aria-hidden="true" className="flex-1 flex items-center gap-2 pl-6 bg-primary text-white text-sm font-bold">
              <ArchiveIcon className="w-5 h-5" />{rowActs.archive === "archive" ? "アーカイブ" : "アーカイブ解除"}
            </div>
            <button type="button" disabled={!rowActs.read} onClick={(e) => { e.stopPropagation(); if (rowActs.read) runRowAction(sender, rowActs.read); }}
              className="flex flex-col items-center justify-center gap-1 bg-control text-fg text-xs font-bold disabled:opacity-40" style={{ width: ROW_ACTION_WIDTH }}>
              <ReadIcon className="w-5 h-5" />{rowActs.read === "unread" ? "未読にする" : "既読にする"}
            </button>
            <button type="button" onClick={(e) => { e.stopPropagation(); closeRow(sender); openMenu(sender); }}
              className="flex flex-col items-center justify-center gap-1 bg-active text-fg text-xs font-bold" style={{ width: ROW_ACTION_WIDTH }}>
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="w-5 h-5"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>その他
            </button>
          </div>
        )}
        <div
          data-row-content={preview ? undefined : sender}
          data-row-swipe={canRowSwipe ? "1" : undefined}
          aria-label={`${name}、${isDraft ? "新規作成中" : `${count}件のメッセージ`}${hasUnread ? `、未読${unreadCount}件` : ""}`}
          style={openRow === sender ? { transform: `translateX(${-ROW_REVEAL}px)` } : undefined}
          onClick={(e) => {
            e.stopPropagation();
            if (suppressClickRef.current) { suppressClickRef.current = false; return; }
            if (openRow === sender) { closeRow(sender); return; }
            if (isActionGrayedOut) return;
            if (inChatSelection) onCheck(e.shiftKey);
            else actions.openChat(sender);
          }}
          onContextMenu={(e) => {
            // 右クリック：長押しと同じメニュー（選択モード中・メールの無い行・隣のタブの見せるだけの行では出さない）
            e.preventDefault();
            if (!preview && rowGestures) { suppressClickRef.current = false; if (openRow) closeRow(openRow); openMenu(sender); }
          }}
          className={`relative flex items-center gap-3 px-4 py-2.5 min-h-[68px] pointer-coarse:min-h-[72px] cursor-pointer transition-colors select-none [-webkit-touch-callout:none] ${bgClass} ${stateClass}`}
        >
          {showCheck && (
            <button type="button" role="checkbox" aria-checked={isSelected} aria-label={`${name}を選ぶ`}
              onClick={(e) => { e.stopPropagation(); onCheck(e.shiftKey); }}
              className="flex-shrink-0 -ml-2 w-9 h-9 pointer-coarse:w-tap pointer-coarse:h-tap flex items-center justify-center">
              <CheckMark state={isSelected} />
            </button>
          )}
          <Avatar name={name} className="w-12 h-12 pointer-coarse:w-[52px] pointer-coarse:h-[52px] text-lg" />
          <div className="flex-1 min-w-0">
            <div className="flex items-baseline justify-between gap-2">
              <span className={`truncate text-[0.9375rem] pointer-coarse:text-[1.0625rem] ${hasUnread ? "font-bold text-fg" : "font-semibold text-fg-2"}`}>{name}</span>
              <span title={fullDate} className={`flex-shrink-0 text-xs tabular-nums ${hasUnread ? "text-primary font-bold" : "text-faint"} ${hideOnHover}`}>{latestDate}</span>
            </div>
            {/* 「すべて」タブでは、どのアカウントのどの自分のアドレスで受け取ったチャットかを出す（ログインが切れていれば警告） */}
            {showOwnAddress && (() => {
              const acct = actions.roomAccountEmail(sender);
              const own = actions.roomOwnAddress(sender);
              const needsReauth = state.reauthNeededAccounts.includes(acct);
              return (
                <div className="flex items-center gap-1 min-w-0">
                  <span
                    title={needsReauth ? `${acct}（ログインが切れています。再ログインしてください）` : acct}
                    className={`text-[9px] font-bold w-3.5 h-3.5 rounded-full flex-shrink-0 leading-none flex items-center justify-center ${needsReauth ? "bg-danger/25 text-danger-fg" : "bg-primary/25 text-primary"}`}
                  >
                    {needsReauth ? <WarningIcon className="w-2.5 h-2.5" /> : (acct[0]?.toUpperCase() || "?")}
                  </span>
                  <span title={own} className="text-[11px] text-faint truncate min-w-0">{own}</span>
                </div>
              );
            })()}
            <div className="flex items-center gap-2 mt-0.5">
              <span className={`flex-1 min-w-0 truncate text-[0.875rem] pointer-coarse:text-[0.9375rem] ${hasUnread ? "font-semibold text-fg-3" : "text-muted"}`}>
                {hasDraft && <span className="text-primary font-bold">下書きあり・</span>}
                {isDraft ? <span className="text-primary font-bold">新規作成中</span> : isEmptyManualGroup ? "まだメッセージがありません" : previewSubject}
              </span>
              {(config?.isPinned || hasStar || hasUnread) && (
                <span className={`flex-shrink-0 flex items-center gap-1.5 ${hideOnHover}`}>
                  {hasStar && <StarIcon className="w-3.5 h-3.5 text-pin" />}
                  {config?.isPinned && <PinIcon className="w-3.5 h-3.5 text-pin" />}
                  <Badge count={unreadCount} />
                </span>
              )}
            </div>
          </div>
        </div>
        {/* PC（マウス）：行にホバー（またはキーボードでフォーカス）すると、時刻・未読の数の位置に操作ボタン（アーカイブ・既読／未読・その他）。スワイプ・長押しメニューと同じ操作。
            行のホバーと同じ背景で、時刻・バッジ（hideOnHover で隠す）を置き換える */}
        {hoverBar && (
          <div className="absolute right-2 top-1/2 -translate-y-1/2 hidden group-hover:flex group-focus-within:flex pointer-coarse:!hidden items-center gap-0.5 pl-2 rounded-full bg-hover">
            <IconButton label={actions.isArchivedRoom(sender) ? "アーカイブ解除" : "アーカイブ"} onClick={(e) => { e.stopPropagation(); const a = rowActionsOf(sender); runRowAction(sender, a.archive); }} className="!w-8 !h-8 pointer-coarse:!w-8 pointer-coarse:!h-8">
              <ArchiveIcon className="w-[18px] h-[18px]" />
            </IconButton>
            <IconButton label={rowActionsOf(sender).read === "read" ? "既読にする" : "未読にする"} onClick={(e) => { e.stopPropagation(); const a = rowActionsOf(sender); if (a.read) runRowAction(sender, a.read); }} className="!w-8 !h-8 pointer-coarse:!w-8 pointer-coarse:!h-8">
              <ReadIcon className="w-[18px] h-[18px]" />
            </IconButton>
            <IconButton label="その他の操作" aria-haspopup="menu" onClick={(e) => { e.stopPropagation(); closeRow(sender); openMenu(sender); }} className="!w-8 !h-8 pointer-coarse:!w-8 pointer-coarse:!h-8">
              <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="w-[18px] h-[18px]"><circle cx="5" cy="12" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="19" cy="12" r="2" /></svg>
            </IconButton>
          </div>
        )}
      </div>
    );
  };

  const openModal = (type: "search" | "settings" | "account_menu") => {
    actions.setModal({ type, targetMode: "all_chats", targets: [] });
    window.history.pushState({ action: "modal" }, "", window.location.href);
  };

  return (
        <aside className={`${state.isMobile ? 'w-full' : 'w-[380px] border-r'} border-line bg-surface flex flex-col h-full min-h-0 cursor-pointer`}>
          {/* ヘッダー：左にロゴ（選択モード中は戻る）、右に検索・設定・アカウント。フィルターは検索と設定から開く */}
          <header className="flex items-center justify-between gap-2 pl-2 pr-2 min-h-14 bg-glass backdrop-blur-xl backdrop-saturate-150 cursor-default" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-1 min-w-0">
              {state.selectionMode !== "none" ? (
                <IconButton label="選択をやめる" onClick={() => actions.safeBack()}>
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="w-6 h-6"><path d="M15 5l-7 7 7 7" /></svg>
                </IconButton>
              ) : <span className="w-2" aria-hidden="true" />}
              <h1><Logo className="text-[1.75rem] leading-none" /></h1>
            </div>
            <div className="flex items-center">
              <IconButton label="検索" onClick={() => openModal("search")}>
                <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z" clipRule="evenodd" /></svg>
              </IconButton>
              <IconButton label="設定" onClick={() => openModal("settings")}>
                <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" viewBox="0 0 24 24" fill="currentColor"><path fillRule="evenodd" d="M11.078 2.25c-.917 0-1.699.663-1.85 1.567L9.05 4.889c-.02.12-.115.26-.297.348a7.493 7.493 0 00-.986.57c-.166.115-.334.126-.45.083L6.3 5.508a1.875 1.875 0 00-2.282.819l-.922 1.597a1.875 1.875 0 00.432 2.385l.84.692c.095.078.17.229.154.43a7.598 7.598 0 000 1.139c.015.2-.059.352-.153.43l-.841.692a1.875 1.875 0 00-.432 2.385l.922 1.597a1.875 1.875 0 002.282.818l1.019-.382c.115-.043.283-.031.45.082.312.214.641.405.985.57.182.088.277.228.297.35l.178 1.071c.151.904.933 1.567 1.85 1.567h1.844c.916 0 1.699-.663 1.85-1.567l.178-1.072c.02-.12.114-.26.297-.349.344-.165.673-.356.985-.57.167-.114.335-.125.45-.082l1.02.382a1.875 1.875 0 002.28-.819l.923-1.597a1.875 1.875 0 00-.432-2.385l-.84-.692c-.095-.078-.17-.229-.154-.43a7.614 7.614 0 000-1.139c-.016-.2.059-.352.153-.43l.84-.692c.708-.582.891-1.59.433-2.385l-.922-1.597a1.875 1.875 0 00-2.282-.818l-1.02.382c-.114.043-.282.031-.449-.083a7.49 7.49 0 00-.985-.57c-.183-.087-.277-.227-.297-.348l-.179-1.072a1.875 1.875 0 00-1.85-1.567h-1.843ZM12 15.75a3.75 3.75 0 100-7.5 3.75 3.75 0 000 7.5Z" clipRule="evenodd" /></svg>
              </IconButton>
              <IconButton label="アカウント" onClick={() => openModal("account_menu")}>
                <img
                  src={auth.session?.user?.image || `/api/avatar?name=${encodeURIComponent(auth.session?.user?.name || "U")}`}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-8 h-8 rounded-full"
                />
              </IconButton>
            </div>
          </header>

          {/* 「すべて」とアカウントと自分のアドレスのピル（アカウントごとに主アドレス → エイリアス。横にスクロールできる1行）。
              選んでいるタブの紫のピルは滑って移る（一覧の横スワイプにも指で追随する）。選択モード中は切り替えない */}
          {showAccountTabs && (
            <div ref={tabBarRef} role="tablist" aria-label="アカウント" className="relative flex gap-2 overflow-x-auto px-3 py-2 cursor-default [scrollbar-width:none]" onClick={(e) => e.stopPropagation()}>
              <div ref={underlineRef} aria-hidden="true" className="absolute top-2 bottom-2 left-0 w-0 rounded-full bg-primary pointer-events-none" />
              {tabs.length > accountTabs.length && (
                <button
                  key={ALL_ACCOUNT_TAB}
                  ref={(el) => { tabButtonRefs.current[ALL_ACCOUNT_TAB] = el; }}
                  role="tab"
                  aria-selected={activeTab === ALL_ACCOUNT_TAB}
                  title="すべてのアカウント・アドレス"
                  disabled={activeTab !== ALL_ACCOUNT_TAB && !canSwitchTab}
                  onClick={() => actions.changeAccountTab(ALL_ACCOUNT_TAB)}
                  className={`relative ${TAP_EXTEND} flex-shrink-0 h-9 px-4 border rounded-full text-sm font-bold whitespace-nowrap transition-colors ${activeTab === ALL_ACCOUNT_TAB ? "text-white border-transparent" : canSwitchTab ? "text-fg-3 border-line hover:bg-hover" : "text-dim border-line cursor-not-allowed"}`}
                >
                  すべて
                </button>
              )}
              {accountTabs.map(({ key: tab, account, address, primary }) => {
                const isActive = tab === activeTab;
                const needsReauth = state.reauthNeededAccounts.includes(account);
                const pair = primary ? account : `${account} の ${address}`;
                return (
                  <button
                    key={tab}
                    ref={(el) => { tabButtonRefs.current[tab] = el; }}
                    role="tab"
                    aria-selected={isActive}
                    title={needsReauth ? `${pair}（ログインが切れています。再ログインしてください）` : pair}
                    disabled={!isActive && !canSwitchTab}
                    onClick={() => actions.changeAccountTab(tab)}
                    className={`relative ${TAP_EXTEND} flex-shrink-0 flex items-center gap-1.5 h-9 px-3.5 border rounded-full text-sm font-bold whitespace-nowrap transition-colors ${isActive ? "text-white border-transparent" : canSwitchTab ? "text-fg-3 border-line hover:bg-hover" : "text-dim border-line cursor-not-allowed"}`}
                  >
                    {/* ラベルはアドレスだけ（主アドレスもエイリアスも。アバターとアカウント名は出さない）。アカウントの色（設定）があれば前に小さな丸 */}
                    {accountColor(account) && <span aria-hidden="true" className="w-2.5 h-2.5 rounded-full flex-shrink-0 ring-1 ring-white/40" style={{ background: accountColor(account) }} />}
                    <span className="max-w-[14rem] truncate">{address}</span>
                    {needsReauth && <WarningIcon className={`w-3.5 h-3.5 flex-shrink-0 ${isActive ? "text-white" : "text-danger-fg"}`} />}
                  </button>
                );
              })}
            </div>
          )}

          {/* 種類のチップ（アドレスのピルの下。出ないときはヘッダーの下）。タップで一覧も向きに合わせて滑る。
              選択モード中も切り替えられる。増えて溢れたら横にスクロールできる（一覧の横スワイプとは別の場所なので競合しない）。
              タブの追加・編集・非表示は設定の「タブ」 */}
          <div role="tablist" aria-label="チャットの種類" className="flex gap-2 overflow-x-auto px-3 pt-1 pb-2 border-b border-line cursor-default [scrollbar-width:none]" onClick={(e) => e.stopPropagation()}>
            {chatTabs.map(([tab, label]) => {
              const selected = state.activeChatTab === tab;
              return (
                <Chip
                  key={tab}
                  role="tab"
                  aria-selected={selected}
                  aria-pressed={undefined}
                  selected={selected}
                  title={label}
                  onClick={() => onChatTabTap(tab)}
                  className={`relative ${TAP_EXTEND}`}
                >
                  <span className="block max-w-[10rem] truncate">{label}</span>
                </Chip>
              );
            })}
          </div>

          <ActionBar app={app} isChat={true} />

          {/* 一覧の取得で詳細を読み込めなかったメールがあるとき（レート制限など）。黙って欠けさせずに知らせる */}
          {state.unloadedCount > 0 && (
            <div role="status" className="flex items-center gap-2 px-4 py-1 text-xs text-fg-3 bg-surface-2 border-b border-line cursor-default" onClick={(e) => e.stopPropagation()}>
              <WarningIcon className="w-4 h-4 flex-shrink-0 text-pin" />
              <span className="flex-1 min-w-0">{state.unloadedCount} 件のメールを読み込めませんでした{state.unloadedAutoRetry ? "（自動で取り直しています）" : ""}</span>
              <button onClick={() => { void actions.retryUnloaded(); }} disabled={state.isRetryingUnloaded} className="flex-shrink-0 min-h-9 pointer-coarse:min-h-tap px-1 font-bold text-primary hover:text-fg disabled:text-faint">{state.isRetryingUnloaded ? "取り直し中…" : "再試行"}</button>
              <a href={gmailOpenUrl(auth.session?.user?.email)} target="_blank" rel="noopener noreferrer" className="flex-shrink-0 min-h-9 pointer-coarse:min-h-tap px-1 flex items-center font-bold text-primary hover:text-fg">Gmail で開く</a>
            </div>
          )}

          {/* Gmail の下書きのうち、チャットに出せないもの（宛先がない・100件を超えた分）。押すと Gmail の下書きを開く */}
          {Object.entries(state.gmailDraftOrphans).filter(([account]) => actions.isAccountVisible(account)).flatMap(([account, o]) => [
            o.noRecipient > 0 ? { key: `${account}-none`, account, text: `宛先のない下書きが${o.noRecipient}件あります` } : null,
            o.more > 0 ? { key: `${account}-more`, account, text: `Re:Mail で扱えない下書きが${o.more}件あります` } : null,
          ]).filter((x): x is { key: string; account: string; text: string } => !!x).map(x => (
            <a key={x.key} href={gmailDraftsUrl(x.account)} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="flex items-center gap-2 px-4 min-h-9 pointer-coarse:min-h-tap text-xs text-muted hover:text-fg-2 bg-surface-2 border-b border-line">
              <span className="flex-1 min-w-0 truncate">{x.text}{Object.keys(state.gmailDraftOrphans).length > 1 ? `（${x.account}）` : ""}</span>
              <span className="flex-shrink-0 font-bold text-primary">Gmail で開く</span>
            </a>
          ))}

          {/* 一覧。アカウントのタブが2つ以上あれば、横スワイプで隣のタブの一覧が指に追随して滑り込む（Playlist 方式。accountTabs.ts）。
              行の上の横スワイプは行の操作（右でアーカイブ、左で既読／未読・その他）。両方使えるときは、一覧の左右の端から動かすとタブの切り替え（chatListUi.ts の horizontalSwipeOwner） */}
          <div
            ref={listAreaRef}
            className="relative flex-1 min-h-0 overflow-hidden"
            style={canSwipe || rowGestures ? { touchAction: "pan-y" } : undefined}
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
            onTouchCancel={onTouchEnd}
          >
            <div ref={trackRef} className="absolute inset-0">
              {swiping && ([[-1, prevTab], [1, nextTab]] as const).map(([dir, tab]) => tab && (
                <div key={tab} aria-hidden="true" className="absolute inset-y-0 w-full overflow-hidden pointer-events-none" style={{ left: `${dir * 100}%` }}>
                  {listFor(tab).map((sender) => renderRow(sender, true, tab))}
                </div>
              ))}
              <div
                data-chat-list-scroll
                className="absolute inset-0 overflow-y-auto pb-[calc(6rem+env(safe-area-inset-bottom))] cursor-default"
                onScroll={(e) => {
                  if (openRow) closeRow(openRow);
                  const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
                  if (scrollHeight - Math.abs(scrollTop) - clientHeight < 50 && !state.isLoadingMoreChats && !state.chatStatusMessage) {
                    actions.handleLoadMoreChats();
                  }
                }}
              >
                 {state.isLoading && <div className="text-xs text-primary font-bold p-2 text-center animate-pulse">読み込み中...</div>}
                 {computed.customTabPendingCount > 0 && <div className="text-xs text-faint p-2 text-center">本文を読み込んで、このタブの条件を確かめています…（{computed.customTabPendingCount}通）</div>}
                 {listFor(activeTab).map((sender) => renderRow(sender, false, activeTab))}
                 {computed.senderList.length > 0 && (
                  <div className="flex flex-col items-center p-3 mt-2">
                    {state.chatStatusMessage ? (
                      <span className="text-xs text-faint font-medium px-3 py-1.5 bg-surface-2 rounded-full text-center">{state.chatStatusMessage}</span>
                    ) : state.isLoadingMoreChats ? (
                      <span className="text-xs text-primary font-medium animate-pulse">チャットを追加読み込み中...</span>
                    ) : state.isLoading ? (
                      <span className="text-xs text-primary font-medium animate-pulse">初期データ読み込み中...</span>
                    ) : state.hasMoreChatsToLoad && (state.chatAutoStopped || state.selectedSender) ? (
                      // 画面が埋まらないままの自動の読み込みは途中で止めている（見えていない分で Gmail の利用上限を使わないため）。続きはここかスクロールで読む
                      <button onClick={() => { void actions.handleLoadMoreChats(); }} className="min-h-tap px-4 text-sm text-primary font-bold hover:text-fg">さらに読み込む</button>
                    ) : null}
                  </div>
                 )}
              </div>
            </div>

            {/* 一覧の右下の作成ボタン（直径60pxの紫の丸・鉛筆）。チャット一覧を見ているときだけ出す（shouldShowComposeFab） */}
            {showComposeFab && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  actions.setModal({ type: "compose_new_chat", targetMode: "current_chat", targets: [] });
                  window.history.pushState({ action: "modal" }, "", window.location.href);
                }}
                title="作成"
                aria-label="作成"
                className="absolute right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-10 w-[60px] h-[60px] rounded-full bg-primary hover:bg-primary-strong text-white shadow-pop flex items-center justify-center transition active:scale-95"
              >
                <EditIcon className="w-6 h-6" />
              </button>
            )}
          </div>

          {/* 長押し・左スワイプの「その他」で開く、下からのメニュー（選択モードのアクションバーと同じ操作を1件に。名前変更・選択も） */}
          {menu && rowGestures && <Menu onClose={() => setMenu(null)} items={menu.items} label={`${actions.roomDisplayName(menu.room)}の操作`} />}
        </aside>
  );
}
