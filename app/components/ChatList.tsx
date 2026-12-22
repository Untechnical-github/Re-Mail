"use client";

import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type TouchEvent } from "react";
import type { MailAppHook } from "../hooks/useMailApp";
import type { RoomKeyStr } from "../lib/roomKey";
import { PaneResizer } from "./PaneResizer";
import { usePaneWidth } from "../hooks/usePaneWidth";
import { useNavSwipe } from "../hooks/useNavSwipe";
import { useWheelSlide } from "../hooks/useWheelSlide";
import { useScrollHide } from "../hooks/useScrollHide";
import { effectiveScrollHide } from "../lib/scrollHide";
import { ActionBar, ArchiveIcon, GearIcon, PinIcon, PlusIcon, ReadIcon, TrashIcon, UnarchiveIcon, WarningIcon } from "./ui";
import { Avatar, Badge, Chip, CheckMark, IconButton, Logo } from "./kit";
import { isShownEmail } from "../lib/visibleBoxes";
import { latestTabEmail } from "../lib/chatTabEmails";
import { customTabValue, customTabName } from "../lib/customTabs";
import { labelTabDisplayName } from "../lib/labelTabs";
import { contactTabDisplayName } from "../lib/contactTabs";
import { gmailOpenUrl, gmailDraftsUrl } from "../lib/gmailLink";
import { ALL_ACCOUNT_TAB, adjacentTab, canSwitchAccountTab, chatTabSlideFrom, documentSlidePreview, shouldShowComposeFab, showsRoomOwnAddress, swipeAxis, swipeOffset, swipeResult, tabBarKeys, underlineAt } from "../lib/accountTabs";
import { unreadCountOf, listTime, LONG_PRESS_MS, movedBeyondSlop, swipeTabKeys, dragSelectRange, extendDragSelectVisited, edgeScrollStep, chatSwipeAct, chatSwipeOffset, chatSwipeEnd, type ChatSwipeAct } from "../lib/chatListUi";
import { selectionInput } from "../lib/selectionInput";
import { isReadSyncOn, showsChatUnreadCount, showsUnreadBold, showsUnreadAccent } from "../lib/readSync";
import { roomDraftCount, showsChatDraftCount } from "../lib/gmailDrafts";
import { DEFAULT_CHAT_SWIPE, effectiveSwipeMode, orderByKeys } from "../lib/uiPrefs";
import { setScrollTopOf } from "../lib/scrollPosition";
import type { ChatListTab } from "../lib/filterMatch";

// 種類のタブ（個人・グループ・スター付き・重要。そのあとに「タブを編集」で足したタブが続く。ラベルは条件から自動で付く。app/lib/customTabs.ts）
const BASE_CHAT_TABS: readonly (readonly [ChatListTab, string])[] = [["individual", "メイン"], ["archive", "アーカイブ"], ["spam", "迷惑メール"], ["trash", "ゴミ箱"], ["promotions", "プロモーション"], ["social", "ソーシャル"], ["forums", "フォーラム"], ["updates", "新着"], ["otp", "OTP"], ["starred", "スター"], ["important", "重要"], ["unread", "未読"], ["draft", "下書き"]];

// 横スワイプで指を離したあと、一覧が切り替え先（または元の位置）へ滑る時間
const SWIPE_SETTLE_MS = 200;
// 一覧の下の余白（作成ボタン・ナビバーに隠れないように）。横スライドで滑り込む隣の一覧も同じ余白にする（切り詰めるスクロール位置が同じになる）
const LIST_PAD = "pb-[calc(6rem+env(safe-area-inset-bottom)+var(--rm-browser-bottom))]";
const DOC_LIST_PAD = "pb-[calc(10rem+env(safe-area-inset-bottom))]";

// 押せる範囲を上下に4pxずつ広げる（見た目36pxのピル・チップを、タッチ端末で44pxの的にする）
const TAP_EXTEND = "before:absolute before:inset-x-0 before:-inset-y-1";

// 指の動き（一覧の横スライド＝設定で選んだタブの切り替え・チャットの操作、長押し）の途中の値。
// 指の動きごとに描き直さないよう、一覧・下線・行は DOM の style を直接動かす。
// row は「チャットの操作」で動かしている行（2026-12-19。以前の行のスワイプは 2026-12-15 に廃止し、設定で選ぶ形で戻した）
type Gesture = {
  x: number; y: number; dx: number; axis: "x" | "y" | null;
  lastX: number; lastT: number; velocity: number;
  row?: { room: RoomKeyStr; el: HTMLElement; offset: number; acts: RowSwipe | null };
};
// 行を右・左へスライドしたときに行う操作（行の後ろに出す）
type RowSwipe = { room: RoomKeyStr; right: ChatSwipeAct | null; left: ChatSwipeAct | null };
const ROW_ACT_LABEL: Record<ChatSwipeAct, string> = {
  read: "既読にする", unread: "未読にする", pin: "ピン留め", unpin: "ピン留めを外す", archive: "アーカイブ", unarchive: "アーカイブ解除", delete: "削除",
};
const rowActIcon = (act: ChatSwipeAct) => {
  const c = "w-5 h-5";
  return act === "read" || act === "unread" ? <ReadIcon className={c} /> : act === "pin" || act === "unpin" ? <PinIcon className={c} />
    : act === "unarchive" ? <UnarchiveIcon className={c} /> : act === "delete" ? <TrashIcon className={c} /> : <ArchiveIcon className={c} />;
};

// 長押しドラッグ選択（スマホのチャット一覧だけ。2026-12-18）の途中の値。
// 長押しでは選ぶだけ（外す向きは 2026-12-19 に廃止）。base はドラッグ開始前の選択、anchor は長押し開始行。
// visited は指が一度でも進んだ範囲。指を戻した分は開始前から選ばれていたものも解除する
type DragSelect = {
  base: string[];
  anchor: RoomKeyStr;
  visited: string[];
  ids: string[];
  lastRoom: RoomKeyStr;
  x: number; y: number;
  raf: number | null;
};

// チャット一覧（左の列。スマホではチャットを開いていないときの全画面）。page.tsx から分けたもの（動きは同じ）
export function ChatList({ app, lastChatIdxRef, newUi = false, navHidden = false }: { app: MailAppHook; lastChatIdxRef: MutableRefObject<number>; newUi?: boolean; navHidden?: boolean }) {
  const { auth, state, actions, computed } = app;
  // スマホの新しいUIは文書自体をスクロールさせる（Safari のツールバーを隠すため。2026-12-18）
  const [scrollHide] = useScrollHide();
  const documentScroll = effectiveScrollHide(scrollHide, newUi, state.isMobile).documentScroll;
  const [paneWidth, setPaneWidth] = usePaneWidth("home");
  const resizable = newUi && !state.isMobile;
  void navHidden; // 作成ボタンの上下は HomePage の --rm-nav-progress と globals.css の .rm-fab-bottom で行う
  // いちばん左の「すべて」と、アカウントと自分のアドレスを1列に並べたタブ（README §14.3。app/lib/accountTabs.ts）。
  // アドレスのタブが2つ以上のときだけ出す（そのときだけ「すべて」も並ぶ）
  // 並び替え・隠したタブは設定（共通設定 uiPrefs）。隠したタブのチャットは「すべて」に出る
  const accountTabs = state.barAccountTabs;
  const tabs = tabBarKeys(accountTabs);
  const showAccountTabs = tabs.length > 1;
  const activeTab = state.activeAccountTab;
  // プロモーション・ソーシャル・フォーラム・新着・OTP・スター付き・重要は設定の「タブ」で非表示にできる（共通設定 hiddenTabs）。
  // 並びは設定の「タブ」でドラッグして入れ替えた順（共通設定 uiPrefs.kindTabOrder。保存に無いタブは元の順で後ろ。2026-12-18）
  const chatTabs: (readonly [ChatListTab, string])[] = orderByKeys([
    ...BASE_CHAT_TABS.filter(([k]) => !(state.hiddenTabs as string[]).includes(k)),
    // ラベルタブは「すべて」と、そのラベルのアカウントのアドレスタブのときだけ出す（2026-12-17）
    ...state.labelTabs.filter(t => !(state.hiddenTabs as string[]).includes(t.value) &&
      (activeTab === ALL_ACCOUNT_TAB || accountTabs.find(x => x.key === activeTab)?.account.toLowerCase() === t.account.toLowerCase()))
      .map(t => [t.value as ChatListTab, labelTabDisplayName(t, state.labelTabs)] as const),
    // Google コンタクトのラベルごとのタブ（ラベルタブの後。出し方はラベルタブと同じ。2026-12-21）
    ...state.contactTabs.filter(t => !(state.hiddenTabs as string[]).includes(t.value) &&
      (activeTab === ALL_ACCOUNT_TAB || accountTabs.find(x => x.key === activeTab)?.account.toLowerCase() === t.account.toLowerCase()))
      .map(t => [t.value as ChatListTab, contactTabDisplayName(t, state.contactTabs, state.labelTabs.map(l => l.name))] as const),
    ...state.customTabs.map(t => [customTabValue(t.id), customTabName(t)] as const),
  ], ([k]) => k, state.uiPrefs.kindTabOrder);
  const overlayOpen = !!(state.modal || state.emailModal || state.attachmentModal || state.composeDialog || state.sendConfirm);
  const showComposeFab = shouldShowComposeFab({ isMobile: state.isMobile, selectedSender: state.selectedSender, selectionMode: state.selectionMode, overlayOpen });
  const inChatSelection = state.selectionMode.startsWith("chat_");
  // 選択の仕組み（マウスがあれば左のチェック、無ければ長押し＋アバターのチェック。画面の幅では決めない。selectionInput.ts）
  const selectInput = selectionInput(state.hasMouse);
  // 一覧の横スライドの動作（共通設定 uiPrefs.swipeTabs。既定はアドレスタブ）。種類タブを選んだときは種類のタブ（個人／グループ…）が切り替わる。
  // ナビゲーションバーはホーム→検索→設定へ移り（新しいUIだけ。useNavSwipe.ts）、チャットの操作は行を右・左へ動かして選んだ操作をする（2026-12-19）
  const swipeMode = effectiveSwipeMode(state.uiPrefs.swipeTabs, newUi);
  const navSwipe = useNavSwipe(app, swipeMode === "nav" && state.selectionMode === "none");
  const chatTabKeys = chatTabs.map(([key]) => key);
  const swipeKeys = swipeTabKeys(swipeMode, showAccountTabs ? tabs : [], chatTabKeys);
  const swipeCurrent = swipeMode === "kind" ? state.activeChatTab : activeTab;
  const prevTab = swipeKeys ? adjacentTab([...swipeKeys], swipeCurrent, -1) : null;
  const nextTab = swipeKeys ? adjacentTab([...swipeKeys], swipeCurrent, 1) : null;

  const tabBarRef = useRef<HTMLDivElement>(null);
  const underlineRef = useRef<HTMLDivElement>(null);
  const tabButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const listAreaRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const dragSelectRef = useRef<DragSelect | null>(null);
  const [dragSelecting, setDragSelecting] = useState(false);
  // 長押しタイマー・自動スクロールのコールバックから最新の選択状態と操作を使う
  const latestRef = useRef({ selectedIds: state.selectedIds, selectionMode: state.selectionMode, actions });
  useEffect(() => { latestRef.current = { selectedIds: state.selectedIds, selectionMode: state.selectionMode, actions }; });
  // 一覧を閉じるとき（ナビバーで検索・設定へ移るなど）今の位置を覚え、ホームへ戻ったら同じ位置から出す（2026-12-19。
  // 閉じる前の DOM が残っているうちに読むため layout effect の後始末で）
  useLayoutEffect(() => () => { latestRef.current.actions.rememberChatListScroll(); }, []);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 長押し・スワイプのあとに来るクリックでチャットを開かない
  const suppressClickRef = useRef(false);
  // 横に動かしている間（と離して滑っている間）だけ、隣のタブの一覧を描く
  const [swiping, setSwiping] = useState(false);
  // 選択モード中は横スワイプで切り替えない（選んだチャットがほかのタブに隠れないように）
  const canSwitchTab = canSwitchAccountTab(state.selectionMode);
  const canSwipe = !!swipeKeys && canSwitchTab;
  // 「チャットの操作」で横に動かしている行（後ろに操作の名前を出す）。選択モード中は動かさない
  const canRowSwipe = swipeMode === "chat" && state.selectionMode === "none";
  const [rowSwipe, setRowSwipe] = useState<RowSwipe | null>(null);
  const rowSettleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const moveRow = (el: HTMLElement | null, offset: number, animate: boolean) => {
    if (!el) return;
    el.style.transition = animate ? `transform ${SWIPE_SETTLE_MS}ms ease-out` : "none";
    el.style.transform = offset ? `translateX(${offset}px)` : "";
  };
  // 戻りきったら、後ろの操作の名前を消し、行の動きの指定も外す（色の変わり方を元に戻す）
  const settleRow = (el: HTMLElement) => {
    if (rowSettleTimerRef.current) clearTimeout(rowSettleTimerRef.current);
    rowSettleTimerRef.current = setTimeout(() => { rowSettleTimerRef.current = null; el.style.transition = ""; setRowSwipe(null); }, SWIPE_SETTLE_MS);
  };
  // そのチャットで、右・左へのスライドに選んだ操作をする向き（選択モードのアクションバーと同じ決まり。chatListUi.ts の chatSwipeAct）
  const rowSwipeOf = (room: RoomKeyStr): RowSwipe => {
    const facts = {
      emails: computed.groupedEmails[room] || [],
      readTargets: actions.getActionableEmails([room], "chat"),
      pinned: !!state.chatConfigs[room]?.isPinned,
      archived: actions.isArchivedRoom(room),
      activeChatTab: state.activeChatTab,
    };
    return {
      room,
      right: chatSwipeAct(state.uiPrefs.swipeChatRight ?? DEFAULT_CHAT_SWIPE.right, facts),
      left: chatSwipeAct(state.uiPrefs.swipeChatLeft ?? DEFAULT_CHAT_SWIPE.left, facts),
    };
  };

  // 選んでいるタブの紫のピルを、今のタブから dir の向きの隣のタブへ progress（0〜1）だけ寄せた位置に置く
  // 置けたら true（タブのボタンがまだ無いときは置かない）
  const placeUnderline = (dir: -1 | 1, progress: number, animate: boolean): boolean => {
    if (swipeMode === "kind" && progress > 0) return false; // 種類タブを動かすときは、アドレスの下線は動かさない
    const line = underlineRef.current;
    const from = tabButtonRefs.current[activeTab];
    if (!line || !from) return false;
    const neighbor = adjacentTab(tabs, activeTab, dir);
    const to = (neighbor && tabButtonRefs.current[neighbor]) || from;
    const pos = underlineAt({ left: from.offsetLeft, width: from.offsetWidth }, { left: to.offsetLeft, width: to.offsetWidth }, progress);
    line.style.transition = animate ? `left ${SWIPE_SETTLE_MS}ms ease, width ${SWIPE_SETTLE_MS}ms ease` : "none";
    line.style.left = `${pos.left}px`;
    line.style.width = `${pos.width}px`;
    return true;
  };
  // 最後にピルを置いたタブ。最初に置くとき（リロード・一覧を出し直したとき）と、タブが同じまま幅・並びだけ変わったときは滑らせない。
  // 滑らせると、ピルの初めの位置（左端の「すべて」）から今のタブへ切り替わったように見える（2026-12-18 実機）
  const placedTabRef = useRef<string | null>(null);
  const moveTrack = (offset: number, animate: boolean) => {
    const track = trackRef.current;
    if (!track) return;
    track.style.transition = animate ? `transform ${SWIPE_SETTLE_MS}ms ease-out` : "none";
    track.style.transform = offset ? `translateX(${offset}px)` : "";
  };

  // タブが変わったら：一覧を元の位置に戻し（スワイプで切り替えたとき）、そのタブのスクロール位置に戻して、下線を滑らせる。
  // 描く前に済ませて、切り替えの瞬間に前の位置が一瞬見えないようにする
  const tabsKey = tabs.join("\n");
  useLayoutEffect(() => {
    moveTrack(0, false);
    const list = listAreaRef.current?.querySelector<HTMLElement>("[data-chat-list-scroll]");
    if (list) setScrollTopOf(list, actions.accountTabScrollTop(activeTab));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- タブが変わったときだけ戻す
  }, [activeTab]);
  // 種類タブを切り替えたときも、一覧を元の位置に戻し、そのタブのスクロール位置に戻す（useMailApp.ts も次のフレームで同じ位置に戻す）。
  // 描く前に戻して、横スライドで見えていた隣の一覧と同じ位置から出す（次のフレームまで前のタブの位置が見えて飛ばないように。2026-12-21）。
  // 最初に出したとき（ホームへ戻ったときなど）は、アドレスタブの位置（上）のまま
  const shownChatTabRef = useRef(state.activeChatTab);
  useLayoutEffect(() => {
    moveTrack(0, false);
    if (shownChatTabRef.current === state.activeChatTab) return;
    shownChatTabRef.current = state.activeChatTab;
    const list = listAreaRef.current?.querySelector<HTMLElement>("[data-chat-list-scroll]");
    if (list) setScrollTopOf(list, actions.chatTabScrollTop(state.activeChatTab));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 種類のタブが変わったときだけ戻す
  }, [state.activeChatTab]);
  // 横スライドで隣のタブの一覧を出したら、切り替えたあとに戻すスクロール位置で見たときと同じ縦位置に置く（Playlist 方式。2026-12-21）。
  // 枠の中だけスクロールする画面は、隣の一覧の枠を同じ位置までスクロールする（ブラウザが同じように切り詰める）。
  // 文書ごとスクロールする画面は、見えている部分を覆う枠を置き、中身を切り替え後の位置へずらす（documentSlidePreview）
  useLayoutEffect(() => {
    if (!swiping) return;
    const area = listAreaRef.current;
    if (!area) return;
    const pane = area.closest("aside");
    for (const el of area.querySelectorAll<HTMLElement>("[data-swipe-preview]")) {
      const saved = Number(el.dataset.scrollTarget) || 0;
      if (!documentScroll) { el.scrollTop = saved; continue; }
      const body = el.querySelector<HTMLElement>("[data-swipe-preview-body]");
      if (!body || !pane) continue;
      const scrollY = window.scrollY;
      const paneRect = pane.getBoundingClientRect();
      const paneTop = paneRect.top + scrollY;
      const frame = documentSlidePreview({
        saved, scrollY, viewportHeight: window.innerHeight,
        listTop: area.getBoundingClientRect().top + scrollY, previewHeight: body.offsetHeight,
        paneTop, paneMinHeight: parseFloat(getComputedStyle(pane).minHeight) || 0,
        belowPane: document.documentElement.scrollHeight - (paneTop + paneRect.height),
      });
      el.style.top = `${frame.top}px`;
      el.style.height = `${frame.height}px`;
      body.style.transform = `translateY(${frame.shift}px)`;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 隣の一覧を出したときだけ置く
  }, [swiping]);
  useLayoutEffect(() => {
    const animate = placedTabRef.current !== null && placedTabRef.current !== activeTab;
    // 置けなかった（タブバーが出ていない）ら、次に出たときを最初の配置として扱う
    placedTabRef.current = placeUnderline(1, 0, animate) ? activeTab : null;
    tabButtonRefs.current[activeTab]?.scrollIntoView({ block: "nearest", inline: "nearest" });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- タブ・アカウント・名前（タブの幅）が変わったときだけ動かす
  }, [activeTab, tabsKey, showAccountTabs, state.linkedAccountProfiles]);
  useEffect(() => () => {
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
    if (longPressRef.current) clearTimeout(longPressRef.current);
    if (dragSelectRef.current?.raf) cancelAnimationFrame(dragSelectRef.current.raf);
  }, []);
  // 長押しが成立したあとの指の移動では、ブラウザのスクロールも引っ張ってリロードも始めさせない。
  // React の touchmove は passive 扱いで preventDefault が効かないことがあるため、passive でないリスナーを付ける。
  // 長押し前は付けたまま素通しするので、通常の引っ張りでは従来どおりリロードできる
  useEffect(() => {
    const el = listAreaRef.current;
    if (!el) return;
    const block = (e: globalThis.TouchEvent) => { if (dragSelectRef.current) e.preventDefault(); };
    el.addEventListener("touchmove", block, { passive: false });
    return () => el.removeEventListener("touchmove", block);
  }, []);
  // 文書スクロールでは一覧の箱の onScroll が来ないので、window のスクロールで下端に近づいたら追加読み込みする
  const loadMoreStateRef = useRef({ isLoadingMoreChats: state.isLoadingMoreChats, chatStatusMessage: state.chatStatusMessage, actions });
  useEffect(() => { loadMoreStateRef.current = { isLoadingMoreChats: state.isLoadingMoreChats, chatStatusMessage: state.chatStatusMessage, actions }; });
  useEffect(() => {
    if (!documentScroll) return;
    const onScroll = () => {
      const st = loadMoreStateRef.current;
      const nearBottom = document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 50;
      if (nearBottom && !st.isLoadingMoreChats && !st.chatStatusMessage) st.actions.handleLoadMoreChats();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [documentScroll]);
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
  const stopDragSelect = () => {
    const drag = dragSelectRef.current;
    if (drag?.raf) cancelAnimationFrame(drag.raf);
    dragSelectRef.current = null;
    setDragSelecting(false);
    // 長押しで選択を外して0件になったら、指を離した時点で選択モードを抜けて通常画面に戻る。
    // ドラッグの途中では抜けない（指を戻して選び直せるようにするため）
    if (drag && drag.ids.length === 0) latestRef.current.actions.exitSelectionMode();
  };
  // 長押し開始行から指の位置の行までの範囲に選択を当てる（間の行も含む。進んだ範囲を覚え、指を戻した分は解除する）
  const applyDragSelectAt = (x: number, y: number) => {
    const drag = dragSelectRef.current;
    const area = listAreaRef.current;
    if (!drag || !area) return;
    const room = document.elementFromPoint(x, y)?.closest<HTMLElement>("[data-row-room]")?.dataset.rowRoom as RoomKeyStr | undefined;
    if (!room || room === drag.lastRoom) return;
    const rows = [...area.querySelectorAll<HTMLElement>("[data-row-room]")].map(el => el.dataset.rowRoom as RoomKeyStr);
    if (!rows.includes(room)) return;
    drag.lastRoom = room;
    drag.visited = extendDragSelectVisited(drag.visited, rows, drag.anchor, room);
    drag.ids = dragSelectRange(drag.base, rows, drag.anchor, room, true, drag.visited);
    latestRef.current.actions.setSelectedIds(drag.ids);
  };
  // 指が一覧の上下の端に近い間は自動でスクロールし、スクロールで指の下に来た行も選ぶ
  const dragAutoScroll = () => {
    const drag = dragSelectRef.current;
    const list = listAreaRef.current?.querySelector<HTMLElement>("[data-chat-list-scroll]");
    if (!drag || !list) return;
    // 文書スクロールでは一覧の箱は画面より大きいので、端は表示領域の端（ヘッダー＋タブの下〜画面下端）で判定する
    const rect = documentScroll ? { top: 112, bottom: window.innerHeight } : list.getBoundingClientRect();
    const step = edgeScrollStep(drag.y, rect.top, rect.bottom);
    if (step) {
      if (documentScroll) window.scrollBy(0, step);
      else list.scrollTop += step;
      applyDragSelectAt(drag.x, drag.y);
    }
    drag.raf = requestAnimationFrame(dragAutoScroll);
  };
  // 長押し：メニューは出さず、そのまま選択モードに入る（長押しした行は選ばれた状態。2026-12-15）。チャットの選択モード中も選ぶだけ。
  // 長押しでは選択を外さない（選んだ行を長押ししても選んだまま。2026-12-19 本人指示）。
  // そのまま指を滑らせると、長押し開始行から指の行までの範囲を選ぶ。
  // 指を戻した分は開始前から選ばれていたものも解除し、越えれば反対側が対象になる（スマホのチャット一覧だけ。2026-12-18）。
  // 移動・削除などの操作モード中は従来どおり長押しの1件だけ（使えない行を巻き込まない）
  const onLongPress = (room: RoomKeyStr, x: number, y: number) => {
    suppressClickRef.current = true;
    const latest = latestRef.current;
    if (latest.selectionMode !== "none" && latest.selectionMode !== "chat_select") {
      if (!latest.selectedIds.includes(room)) latest.actions.toggleSelection(room);
      return;
    }
    // 横スライドの途中でもタブ移動へ進ませない（選択モード中はもともと無効）
    moveRow(gestureRef.current?.row?.el ?? null, 0, true);
    gestureRef.current = null;
    moveTrack(0, false);
    setSwiping(false);
    const base = latest.selectionMode === "none" ? [] : [...latest.selectedIds];
    const ids = dragSelectRange(base, [room], room, room, true);
    if (latest.selectionMode === "none") latest.actions.enterSelectionMode("chat", room);
    else latest.actions.setSelectedIds(ids);
    dragSelectRef.current = { base, anchor: room, visited: [room], ids, lastRoom: room, x, y, raf: null };
    setDragSelecting(true);
    dragSelectRef.current.raf = requestAnimationFrame(dragAutoScroll);
  };

  const onTouchStart = (e: TouchEvent) => {
    suppressClickRef.current = false;
    clearLongPress();
    gestureRef.current = null;
    if (e.touches.length !== 1) { stopDragSelect(); return; }
    const t = e.touches[0];
    const target = e.target as Element;
    const room = (target.closest<HTMLElement>("[data-row-room]")?.dataset.rowRoom || null) as RoomKeyStr | null;
    const rowEl = target.closest<HTMLElement>("[data-row-content]");
    if (rowEl && room && selectInput.longPress) longPressRef.current = setTimeout(() => { longPressRef.current = null; onLongPress(room, t.clientX, t.clientY); }, LONG_PRESS_MS);
    startSlide(t.clientX, t.clientY, target, e.currentTarget);
  };
  // 横スライドの始まり・動き・終わり（指とトラックパッドの2本指〔useWheelSlide.ts〕で共通）
  const startSlide = (x: number, y: number, target: EventTarget | null, root: Element) => {
    gestureRef.current = null;
    navSwipe.slide.start(x, y, target, root);
    if (canRowSwipe) {
      // メールの無い行（新規作成中・空のグループ）と、戻りきっていない行は動かさない
      const el = target instanceof Element ? target : null;
      const room = (el?.closest<HTMLElement>("[data-row-room]")?.dataset.rowRoom || null) as RoomKeyStr | null;
      const rowEl = el?.closest<HTMLElement>("[data-row-content]");
      if (!rowEl || !room || rowSettleTimerRef.current || !(computed.groupedEmails[room]?.length)) return;
      gestureRef.current = { x, y, dx: 0, axis: null, lastX: x, lastT: performance.now(), velocity: 0, row: { room, el: rowEl, offset: 0, acts: null } };
      return;
    }
    if (settleTimerRef.current || !canSwipe) return;
    gestureRef.current = { x, y, dx: 0, axis: null, lastX: x, lastT: performance.now(), velocity: 0 };
  };
  const onTouchMove = (e: TouchEvent) => {
    const drag = dragSelectRef.current;
    if (drag) {
      if (e.touches.length !== 1) { stopDragSelect(); return; }
      const t = e.touches[0];
      drag.x = t.clientX;
      drag.y = t.clientY;
      applyDragSelectAt(t.clientX, t.clientY);
      return;
    }
    // 2本目の指が来たら、ナビゲーションの移動はやめ、タブ・行は今の位置のまま（離したときに決める）
    if (e.touches.length !== 1) { navSwipe.slide.cancel(); clearLongPress(); return; }
    moveSlide(e.touches[0].clientX, e.touches[0].clientY);
  };
  const moveSlide = (x: number, y: number) => {
    navSwipe.slide.move(x, y);
    const g = gestureRef.current;
    if (!g) { clearLongPress(); return; }
    const dx = x - g.x;
    const dy = y - g.y;
    if (movedBeyondSlop(dx, dy)) clearLongPress();
    const width = listAreaRef.current?.clientWidth || 0;
    if (!g.axis) {
      g.axis = swipeAxis(dx, dy);
      if (!g.axis) return;
      if (g.axis === "y") { gestureRef.current = null; return; }
      // 横に決まったら、タブなら隣のタブの一覧を、行なら行の後ろの操作を描く
      if (g.row) { g.row.acts = rowSwipeOf(g.row.room); setRowSwipe(g.row.acts); }
      else setSwiping(true);
    }
    const now = performance.now();
    if (now > g.lastT) g.velocity = (x - g.lastX) / (now - g.lastT);
    g.lastX = x;
    g.lastT = now;
    g.dx = dx;
    if (g.row) {
      const acts = g.row.acts;
      g.row.offset = chatSwipeOffset(dx, width, !!acts?.right, !!acts?.left);
      moveRow(g.row.el, g.row.offset, false);
      return;
    }
    const offset = swipeOffset(dx, width, !!prevTab, !!nextTab);
    moveTrack(offset, false);
    if (width > 0) placeUnderline(offset < 0 ? 1 : -1, Math.abs(offset) / width, false);
  };
  const onTouchEnd = () => {
    clearLongPress();
    if (dragSelectRef.current) { stopDragSelect(); suppressClickRef.current = true; return; }
    if (endSlide()) suppressClickRef.current = true;
  };
  // 横に動かしたら true（指のときは、そのあとに来るクリックを受けない）
  const endSlide = (): boolean => {
    if (navSwipe.slide.end()) return true;
    const g = gestureRef.current;
    gestureRef.current = null;
    if (!g || g.axis !== "x") return false;
    const width = listAreaRef.current?.clientWidth || 0;
    if (g.row) {
      // 行を元の位置へ戻してから、選んだ操作をする（確認が要る操作はアクションバーと同じ確認の画面）。後ろの操作の名前は戻りきってから消す
      const { room, el, offset, acts } = g.row;
      const result = chatSwipeEnd(offset, width, g.velocity, !!acts?.right, !!acts?.left);
      moveRow(el, 0, true);
      const act = result === "right" ? acts?.right : result === "left" ? acts?.left : null;
      if (act) actions.runChatAction(room, act);
      settleRow(el);
      return true;
    }
    const result = swipeResult(g.dx, width, g.velocity, !!prevTab, !!nextTab);
    const target = result === 0 ? null : result < 0 ? prevTab : nextTab;
    moveTrack(target ? -result * width : 0, true);
    placeUnderline(result === 0 ? 1 : result, target ? 1 : 0, true);
    settleTimerRef.current = setTimeout(() => {
      settleTimerRef.current = null;
      // タブの切り替えと一覧を戻すのは同じ描き直しで行う（useLayoutEffect）
      if (target) { if (swipeMode === "kind") actions.changeChatTab(target as ChatListTab); else actions.changeAccountTab(target); }
      else moveTrack(0, false);
      setSwiping(false);
    }, SWIPE_SETTLE_MS);
    return true;
  };

  // 指が取り消されたとき（着信など）は、行の操作・ナビゲーションの移動はせずに戻すだけ（タブの切り替えは今までどおり）
  const onTouchCancel = () => {
    navSwipe.onTouchCancel();
    const g = gestureRef.current;
    if (!g?.row) { onTouchEnd(); return; }
    clearLongPress();
    gestureRef.current = null;
    moveRow(g.row.el, 0, true);
    settleRow(g.row.el);
  };

  // トラックパッドの2本指の横スライド（PC でマウスがあるとき、ヘッダーの無いチャット一覧の上でだけ。ほかの画面の上ではブラウザのジェスチャー。
  // useWheelSlide.ts。2026-12-21 本人指示）。指と同じ処理で、止まったら離したとみなす。クリックは来ないので、あとのクリックは止めない。
  // 取り消されたら、指と同じく行・ナビゲーションは戻すだけ、タブは今の位置で決める
  const cancelSlide = () => {
    navSwipe.slide.cancel();
    const g = gestureRef.current;
    if (!g?.row) { endSlide(); return; }
    gestureRef.current = null;
    moveRow(g.row.el, 0, true);
    settleRow(g.row.el);
  };
  const wheelSlideRef = useWheelSlide(newUi && !state.isMobile && state.hasMouse && (canSwipe || canRowSwipe || (swipeMode === "nav" && state.selectionMode === "none")), { start: startSlide, move: moveSlide, end: () => { endSlide(); }, cancel: cancelSlide });

  // 未読の太字とバッジは Gmail と既読を同期しているときだけ（lib/readSync.ts）
  const readSyncOn = isReadSyncOn(state.commonMailSettings);
  const showUnreadCount = showsChatUnreadCount(state.commonMailSettings, state.uiPrefs);
  const showDraftCount = showsChatDraftCount(state.commonMailSettings, state.uiPrefs);
  const unreadBold = showsUnreadBold(state.commonMailSettings, state.uiPrefs);
  const unreadAccent = showsUnreadAccent(state.commonMailSettings, state.uiPrefs);

  // チャットの行。preview は横スワイプで滑り込んでくる隣のタブの一覧（見せるだけで押せない）。tab・chatTab はどのアドレスタブ・種類のタブの一覧の行か
  // （隣の種類のタブの一覧も、切り替えたあとと同じ件名・時刻・件数で出す。2026-12-21）
  const renderRow = (sender: RoomKeyStr, preview: boolean, tab: string, chatTab: string) => {
    const allEmails = computed.groupedEmails[sender] || [];
    const config = state.chatConfigs[sender];

    // 表示中の場所（受信箱＋送信済み）のメールと、読み込みボタンで読み込んだメールだけを数える（app/lib/visibleBoxes.ts）
    // チャットはどれも1つのアカウントのもので、一覧の上のタブではチャット単位で絞っている（隣のタブの一覧にも同じ形で出す）
    // アーカイブ・迷惑メール・ゴミ箱タブでは、その場所のメールで件数・未読を数える（表示設定にかかわらずタブ内では見られる）
    const boxTabFilter = chatTab === "archive" || chatTab === "spam" || chatTab === "trash"
      ? computed.tabEmailFilter(chatTab) : null;
    const visibleEmails = boxTabFilter ? allEmails.filter(boxTabFilter)
      : allEmails.filter((e) => isShownEmail(e, state.visibleBoxes, state.revealedCrossPrompts));
    const isDraft = state.draftChats.includes(sender) && allEmails.length === 0;
    // 下書きの数：入力欄の下書き（端末の下書き・Gmail から取り込んだ分）に中身があれば1つ、入力欄に出していない Gmail の下書きを足す
    // （「新規作成中」のチャットも同じ。設定でオンにしたときだけ出す。2026-12-22 本人指示で「下書きあり・」から変えた）
    const draftCount = showDraftCount ? roomDraftCount(state.draftContentRooms.has(sender), state.gmailOtherDrafts[sender]) : 0;
    // 受け取ったアドレスとアカウントのアイコンは「すべて」タブの一覧でだけ出す
    const showOwnAddress = showsRoomOwnAddress(tab);
    // ピン留めしたチャットは、表示中の場所のメールが無くても出す（いちばん新しいメールを見出しにする）。
    // 手動で作ったばかりのメール0通のグループも出す（senderList と同じ決まり）
    const isEmptyManualGroup = allEmails.length === 0 && !!config?.isGroup;
    // 個人チャット・グループ以外のタブでは、そのタブの対象メール（OTP タブなら OTP のメール）のうち最新のものを見出しにする（最新のメールが対象でなくても、その件名・時刻は出さない）
    const tabFilter = computed.tabEmailFilter(chatTab);
    const latestEmail = tabFilter
      ? latestTabEmail(tabFilter, visibleEmails, allEmails)
      : visibleEmails[0] || (config?.isPinned ? allEmails[0] : undefined);
    if (!latestEmail && !isDraft && !isEmptyManualGroup) return null;

    const isSelected = state.selectedIds.includes(sender);
    // 表示されているメールに未読があるチャットは、名前と件名を太く・濃く出し、未読の数を紫のバッジで出す（Gmail の未読と同じ。自分が送ったメールは数えない）。
    // どちらも Gmail と既読を同期しているときだけ（同期していないと未読が溜まる一方なので。バッジは設定で隠せる。2026-12-21 本人指示。lib/readSync.ts）
    const unreadCount = readSyncOn ? unreadCountOf(visibleEmails, (e) => actions.ownContextOf(e).isOwn) : 0;
    const hasUnread = unreadCount > 0;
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

    // チェックはマウスのある端末だけ左に出す（押すと選択モードに入る）。マウスの無い端末（スマホ・タブレット）は左にボタンを足さず、
    // 選んだ行のアバター自体をチェックに変える（選択前後で行の位置・幅が変わらない。2026-12-17。判定は 2026-12-21 に画面の幅からマウスの有無へ）
    const showCheck = selectInput.checkbox;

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
    // 「チャットの操作」で動かしている行の後ろ。左側＝右へスライドしたときの操作、右側＝左へスライドしたときの操作
    const behind = !preview && rowSwipe?.room === sender ? rowSwipe : null;
    const behindSide = (act: ChatSwipeAct | null, side: "left" | "right") => act && (
      <div className={`flex-1 flex items-center gap-2 text-sm font-bold text-on-primary ${act === "delete" ? "bg-danger" : "bg-primary"} ${side === "left" ? "justify-start pl-6" : "justify-end pr-6"}`}>
        {rowActIcon(act)}{ROW_ACT_LABEL[act]}
      </div>
    );
    return (
      <div key={sender} className="relative overflow-hidden" data-chat-id={preview ? undefined : sender} data-row-room={preview ? undefined : sender}>
        {behind && (
          <div aria-hidden="true" className="absolute inset-0 flex">
            {behindSide(behind.right, "left") || <div className="flex-1" />}
            {behindSide(behind.left, "right") || <div className="flex-1" />}
          </div>
        )}
        <div
          data-row-content={preview ? undefined : sender}
          aria-label={`${name}、${isDraft ? "新規作成中" : `${count}件のメッセージ`}${hasUnread ? `、未読${unreadCount}件` : ""}`}
          onClick={(e) => {
            e.stopPropagation();
            if (suppressClickRef.current) { suppressClickRef.current = false; return; }
            if (isActionGrayedOut) return;
            if (inChatSelection) onCheck(e.shiftKey);
            else actions.openChat(sender);
          }}
          // 長押し・右クリックのメニューは 2026-12-15 に廃止（長押しは選択モードに入るだけ。操作はアクションバー）。標準のメニューも出さない
          onContextMenu={(e) => e.preventDefault()}
          className={`relative flex items-center gap-3 px-4 py-2.5 min-h-[68px] pointer-coarse:min-h-[72px] cursor-pointer transition-colors select-none [-webkit-touch-callout:none] ${bgClass} ${stateClass} ${hasUnread && unreadAccent ? "ring-2 ring-inset ring-primary" : ""}`}
        >
          {showCheck && (
            <button type="button" role="checkbox" aria-checked={isSelected} aria-label={`${name}を選ぶ`}
              onClick={(e) => { e.stopPropagation(); onCheck(e.shiftKey); }}
              className="flex-shrink-0 -ml-2 w-9 h-9 pointer-coarse:w-tap pointer-coarse:h-tap flex items-center justify-center">
              <CheckMark state={isSelected} />
            </button>
          )}
          {/* ピン留めの印はアバターの右下にアクセントの紫の丸で重ねる（2026-12-19 本人指示） */}
          <span className="relative flex-shrink-0">
            <Avatar name={name} selected={selectInput.avatarCheck && inChatSelection && isSelected} className="w-12 h-12 pointer-coarse:w-[52px] pointer-coarse:h-[52px] text-lg" />
            {config?.isPinned && (
              <span title="ピン留め" className="absolute -right-0.5 -bottom-0.5 w-5 h-5 rounded-full bg-primary text-white ring-2 ring-surface flex items-center justify-center">
                <PinIcon className="w-3 h-3" />
              </span>
            )}
          </span>
          <div className="flex-1 min-w-0">
            <div className="flex items-baseline justify-between gap-2">
              <span className={`truncate text-[0.9375rem] pointer-coarse:text-[1.0625rem] ${hasUnread ? `${unreadBold ? "font-bold" : "font-semibold"} text-fg` : "font-semibold text-fg-2"}`}>{name}</span>
              <span title={fullDate} className={`flex-shrink-0 text-xs tabular-nums ${hasUnread ? `text-primary ${unreadBold ? "font-bold" : ""}` : "text-faint"}`}>{latestDate}</span>
            </div>
            {/* 「すべて」タブでは、どのアカウントのどの自分のアドレスで受け取ったチャットかを出す（ログインが切れていれば警告） */}
            {showOwnAddress && (() => {
              const acct = actions.roomAccountEmail(sender);
              const own = actions.roomOwnAddress(sender);
              const needsReauth = state.reauthNeededAccounts.includes(acct);
              // アカウントのアイコンは作成画面の差出人と同じ実際のアイコン（無ければ名前から作るアイコン。2026-12-20 本人指示）
              const profile = acct === auth.session?.user?.email ? { name: auth.session?.user?.name || undefined, picture: auth.session?.user?.image || undefined } : state.linkedAccountProfiles[acct];
              return (
                <div className="flex items-center gap-1 min-w-0">
                  {needsReauth ? (
                    <span
                      title={`${acct}（ログインが切れています。再ログインしてください）`}
                      className="w-3.5 h-3.5 rounded-full flex-shrink-0 leading-none flex items-center justify-center bg-danger/25 text-danger-fg"
                    >
                      <WarningIcon className="w-2.5 h-2.5" />
                    </span>
                  ) : (
                    // eslint-disable-next-line @next/next/no-img-element -- アカウントの小さなプロフィール画像。next/image の最適化は Worker の中継が増えるので使わない（ほかのアカウント画像と同じ）
                    <img title={acct} src={profile?.picture || `/api/avatar?name=${encodeURIComponent(profile?.name || acct)}`} alt="" referrerPolicy="no-referrer" className="w-3.5 h-3.5 rounded-full flex-shrink-0" />
                  )}
                  <span title={own} className="text-[11px] text-faint truncate min-w-0">{own}</span>
                </div>
              );
            })()}
            {/* 下書きの数は宛先（名前）と件名の間に出す（2026-12-22 本人指示） */}
            {draftCount > 0 && <div className="truncate text-xs text-primary font-bold">下書きが{draftCount}件あります</div>}
            <div className="flex items-center gap-2 mt-0.5">
              <span className={`flex-1 min-w-0 truncate text-[0.875rem] pointer-coarse:text-[0.9375rem] ${hasUnread ? `${unreadBold ? "font-semibold" : ""} text-fg-3` : "text-muted"}`}>
                {isDraft ? <span className="text-primary font-bold">新規作成中</span> : isEmptyManualGroup ? "まだメッセージがありません" : previewSubject}
              </span>
              {/* スター・重要・ラベルは一覧に出さず、トークの吹き出しの下に出す（2026-12-19 本人指示） */}
              {hasUnread && showUnreadCount && (
                <span className="flex-shrink-0 flex items-center gap-1.5">
                  <Badge count={unreadCount} />
                </span>
              )}
            </div>
          </div>
        </div>
      </div>
    );
  };

  // 一覧の中身（読み込み中の知らせ・チャットの行・下の読み込みの知らせ）。横スライドで滑り込む隣のタブの一覧も同じものを描く
  // （中身や上下の知らせが違うと、切り替えた瞬間に行がずれる。2026-12-21）
  const renderListBody = (tab: string, chatTab: string, preview: boolean) => {
    const pending = chatTab === state.activeChatTab ? computed.customTabPendingCount : computed.customTabPendingCountFor(chatTab);
    return (
      <>
        {state.isLoading && <div className="text-xs text-primary font-bold p-2 text-center animate-pulse">読み込み中...</div>}
        {pending > 0 && <div className="text-xs text-faint p-2 text-center">本文を読み込んで、このタブの条件を確かめています…（{pending}通）</div>}
        {computed.listForChatTab(chatTab, tab).map((sender) => renderRow(sender, preview, tab, chatTab))}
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
              <button tabIndex={preview ? -1 : undefined} onClick={() => { void actions.handleLoadMoreChats(); }} className="min-h-tap px-4 text-sm text-primary font-bold hover:text-fg">さらに読み込む</button>
            ) : null}
          </div>
        )}
      </>
    );
  };

  const openModal = (type: "search" | "settings") => {
    actions.setModal({ type, targetMode: "all_chats", targets: [] });
    window.history.pushState({ action: "modal" }, "", window.location.href);
  };

  return (
        <aside ref={wheelSlideRef} style={resizable ? { width: paneWidth } : undefined} className={`${state.isMobile ? 'w-full' : `${resizable ? 'flex-shrink-0 relative' : 'w-[380px]'} border-r`} border-line bg-surface flex flex-col ${documentScroll ? 'min-h-[100lvh]' : 'h-full min-h-0'} cursor-pointer`}>
          {/* ヘッダー。アカウントアイコンは出さない（2026-12-18）。
              PCの新しいUIはナビゲーションバーの右隣の画面なので、「＜」もヘッダーも出さない（2026-12-18 本人指示）。
              PCのもともとのUIはロゴを左端に置き、「＜」はチャット画面には出さない（チャットを開いたメッセージ画面に出す）。
              スマホの新しいUIはロゴだけ（選択の解除はアクションバーのキャンセル）。
              スマホのもともとのUIはロゴと検索・設定（選択モードでは戻る）。
              設定でホーム画面のヘッダーをスクロールで隠すときは、タブバーと同じ進み具合で上へ引っ込める（globals.css の .rm-home-header。
              選択モード中は戻るを押せるよう閉じない。2026-12-21 本人指示） */}
          {newUi && !state.isMobile ? null : (
          <header className={`flex items-center justify-between gap-2 ${state.isMobile && !newUi ? "pl-2" : "pl-4"} pr-2 rm-top-header flex-shrink-0 rm-glass cursor-default ${documentScroll ? `sticky top-0 z-30 ${state.selectionMode === "none" ? "rm-home-header" : ""}` : ""}`} onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-1 min-w-0">
              {state.isMobile && !newUi && state.selectionMode !== "none" ? (
                <IconButton label="選択をやめる" onClick={() => actions.safeBack()}>
                  <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="w-6 h-6"><path d="M15 5l-7 7 7 7" /></svg>
                </IconButton>
              ) : state.isMobile && !newUi ? <span className="w-9 h-9 pointer-coarse:w-tap pointer-coarse:h-tap flex-shrink-0" aria-hidden="true" /> : null}
              <h1><Logo className="text-[1.75rem] leading-none" /></h1>
            </div>
            {!newUi && (
            <div className="flex items-center">
              <IconButton label="検索" onClick={() => openModal("search")}>
                <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z" clipRule="evenodd" /></svg>
              </IconButton>
              <IconButton label="設定" onClick={() => openModal("settings")}>
                <GearIcon />
              </IconButton>
            </div>
            )}
          </header>
          )}

          {/* アドレスタブ・種類タブの2行。選択モードのアクションバーはこの2行の上にぴったり重ねる（一覧の位置が動かない）。
              スマホの新しいUIでは、ナビバーと同じように下へスクロールしたらヘッダーの下へ滑り込んで閉じ、
              上へ戻したら出てくる（globals.css の .rm-tab-bar。2026-12-18）。ヘッダーも隠すときは、ヘッダーの分も一緒に上へずらす。
              選択モード中はアクションバーを操作できるよう閉じない */}
          <div className={`relative flex-shrink-0 ${documentScroll ? `sticky rm-below-header z-20 bg-surface ${state.selectionMode === "none" ? "rm-tab-bar" : ""}` : ""}`}>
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
                    {/* ラベルはアドレスだけ（主アドレスもエイリアスも。アバターとアカウント名は出さない） */}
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

          <ActionBar app={app} isChat={true} overlay="cover" />
          </div>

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

          {/* 一覧。設定の「横スライドで動かすタブ」（既定はアドレスタブ）のタブが2つ以上あれば、横スライドで隣のタブの一覧が指に追随して滑り込む（Playlist 方式。accountTabs.ts）。
              種類タブを選んだときは種類のタブが、どちらも動かさないときは何も起きない。行の横スワイプは廃止（2026-12-15）。長押しは選択モードに入る */}
          <div
            ref={listAreaRef}
            className={documentScroll ? "relative" : "relative flex-1 min-h-0 overflow-hidden"}
            style={dragSelecting ? { touchAction: "none" } : canSwipe || canRowSwipe || swipeMode === "nav" ? { touchAction: "pan-y" } : undefined}
            onTouchStart={onTouchStart}
            onTouchMove={onTouchMove}
            onTouchEnd={onTouchEnd}
            onTouchCancel={onTouchCancel}
          >
            <div ref={trackRef} className={documentScroll ? "relative" : "absolute inset-0"}>
              {/* 隣のタブの一覧は、切り替えたあとの一覧と同じ中身・同じ縦位置で描く（Playlist 方式。2026-12-21）。
                  中身は下の一覧と同じ renderListBody、縦位置は切り替え後に戻すスクロール位置（useLayoutEffect で合わせる） */}
              {swiping && ([[-1, prevTab], [1, nextTab]] as const).map(([dir, tab]) => tab && (
                <div
                  key={tab}
                  data-swipe-preview
                  data-scroll-target={swipeMode === "kind" ? actions.chatTabScrollTop(tab) : actions.accountTabScrollTop(tab)}
                  aria-hidden="true"
                  className={documentScroll ? "absolute top-0 w-full overflow-hidden pointer-events-none" : `absolute inset-y-0 w-full overflow-hidden pointer-events-none ${LIST_PAD}`}
                  // 文書ごとスクロールする画面では、置くまで高さ0（測る間に文書を伸ばさない）
                  style={documentScroll ? { left: `${dir * 100}%`, height: 0 } : { left: `${dir * 100}%` }}
                >
                  {documentScroll
                    ? <div data-swipe-preview-body className={DOC_LIST_PAD}>{renderListBody(swipeMode === "kind" ? activeTab : tab, swipeMode === "kind" ? tab : state.activeChatTab, true)}</div>
                    : renderListBody(swipeMode === "kind" ? activeTab : tab, swipeMode === "kind" ? tab : state.activeChatTab, true)}
                </div>
              ))}
              <div
                data-chat-list-scroll
                data-document-scroll={documentScroll ? "1" : undefined}
                className={documentScroll
                  ? `${DOC_LIST_PAD} cursor-default ${dragSelecting ? "overscroll-none" : ""}`
                  : `absolute inset-0 overflow-y-auto ${LIST_PAD} cursor-default ${dragSelecting ? "overscroll-none" : ""}`}
                onScroll={(e) => {
                  const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
                  if (scrollHeight - Math.abs(scrollTop) - clientHeight < 50 && !state.isLoadingMoreChats && !state.chatStatusMessage) {
                    actions.handleLoadMoreChats();
                  }
                }}
              >
                {renderListBody(activeTab, state.activeChatTab, false)}
              </div>
            </div>

            {/* 一覧の右下の作成ボタン（直径60pxの紫の丸・＋。2026-12-19 鉛筆から変更）。チャット一覧を見ているときだけ出す（shouldShowComposeFab） */}
            {showComposeFab && !resizable && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  actions.setModal({ type: "compose_new_chat", targetMode: "current_chat", targets: [] });
                  window.history.pushState({ action: "modal" }, "", window.location.href);
                }}
                title="作成"
                aria-label="作成"
                className={documentScroll
                  ? "fixed right-4 rm-fab-bottom rm-fab-btn z-40 w-[60px] h-[60px] rounded-full bg-primary hover:bg-primary-strong text-white shadow-pop flex items-center justify-center active:scale-95"
                  : `absolute right-4 bottom-[calc(1rem+env(safe-area-inset-bottom)+var(--rm-browser-bottom))] z-10 w-[60px] h-[60px] rounded-full bg-primary hover:bg-primary-strong text-white shadow-pop flex items-center justify-center transition active:scale-95`}
              >
                <PlusIcon className="w-7 h-7" />
              </button>
            )}
            {resizable && <PaneResizer width={paneWidth} onChange={setPaneWidth} label="チャット一覧とメッセージの境界" />}
          </div>
        </aside>
  );
}
