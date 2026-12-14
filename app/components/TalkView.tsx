"use client";

import { useEffect, useRef, useState, type MouseEvent, type MutableRefObject, type ReactNode, type TouchEvent } from "react";
import { smoothScrollBehavior } from "../lib/motion";
import type { MailAppHook } from "../hooks/useMailApp";
import type { ChatConfig } from "../types/mail";
import type { Email } from "../types/email";
import type { RoomKeyStr } from "../lib/roomKey";
import {
  HighlightText, ActionBar, BodyWithLinks, getFileIcon, formatFileSize, copyMessageBody,
  StarIcon, ImportantIcon, WarningIcon, ReplyArrowIcon, ForwardArrowIcon, CopyIcon, LabelIcon, ReadIcon, ArchiveIcon, FolderIcon, TrashIcon, SelectAllIcon, PinIcon, EditIcon,
} from "./ui";
import { Avatar, Button, CheckMark, Checkbox, Chip, IconButton, Menu, Toast, type MenuItem } from "./kit";
import { InlineAttachmentImage, VideoAttachmentChip } from "./AttachmentChips";
import { LinkPreviews } from "./LinkPreviews";
import { isMineEmail, getFindBarBoxKey } from "../lib/filterMatch";
import { isInVisibleBoxes, isChatViewReady, BOX_LABELS } from "../lib/visibleBoxes";
import { emailsForChatTab } from "../lib/chatTabEmails";
import { isStarred } from "../lib/starred";
import { isImportant, messageUserLabels } from "../lib/gmailLabels";
import { sentRecipientCounts, receivedRole } from "../lib/composeRecipients";
import { attachmentCacheKey } from "../lib/attachmentCache";
import { swipeAxis } from "../lib/accountTabs";
import { LONG_PRESS_MS, movedBeyondSlop } from "../lib/chatListUi";
import { backSwipeEnd, backSwipeOffset, bubbleCornerClass, messageMenuActions, REPLY_TRIGGER, replySwipeEnd, replySwipeOffset, talkSwipeOwner } from "../lib/talkUi";

// 指を離したあと、吹き出し・画面が元の位置（または戻る先）へ滑る時間
const SETTLE_MS = 220;

const BackIcon = () => <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="w-6 h-6"><path d="M15 5l-7 7 7 7" /></svg>;
const SearchIcon = () => <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z" clipRule="evenodd" /></svg>;
const MoreIcon = () => <svg aria-hidden="true" viewBox="0 0 24 24" fill="currentColor" className="w-6 h-6"><circle cx="12" cy="5" r="2" /><circle cx="12" cy="12" r="2" /><circle cx="12" cy="19" r="2" /></svg>;
const FilterIcon = ({ className }: { className: string }) => <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className={className} viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M2.628 1.601C5.028 1.206 7.49 1 10 1s4.973.206 7.372.601a.75.75 0 01.628.74v2.288a2.25 2.25 0 01-.659 1.59l-4.682 4.683a2.25 2.25 0 00-.659 1.59v3.037c0 .684-.31 1.33-.844 1.757l-1.937 1.55A.75.75 0 018 18.25v-5.757a2.25 2.25 0 00-.659-1.591L2.659 6.22A2.25 2.25 0 012 4.629V2.34a.75.75 0 01.628-.74z" clipRule="evenodd" /></svg>;
const SettingsIcon = ({ className }: { className: string }) => <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className={className} viewBox="0 0 24 24" fill="currentColor"><path fillRule="evenodd" d="M11.078 2.25c-.917 0-1.699.663-1.85 1.567L9.05 4.889c-.02.12-.115.26-.297.348a7.493 7.493 0 00-.986.57c-.166.115-.334.126-.45.083L6.3 5.508a1.875 1.875 0 00-2.282.819l-.922 1.597a1.875 1.875 0 00.432 2.385l.84.692c.095.078.17.229.154.43a7.598 7.598 0 000 1.139c.015.2-.059.352-.153.43l-.841.692a1.875 1.875 0 00-.432 2.385l.922 1.597a1.875 1.875 0 002.282.818l1.019-.382c.115-.043.283-.031.45.082.312.214.641.405.985.57.182.088.277.228.297.35l.178 1.071c.151.904.933 1.567 1.85 1.567h1.844c.916 0 1.699-.663 1.85-1.567l.178-1.072c.02-.12.114-.26.297-.349.344-.165.673-.356.985-.57.167-.114.335-.125.45-.082l1.02.382a1.875 1.875 0 002.28-.819l.923-1.597a1.875 1.875 0 00-.432-2.385l-.84-.692c-.095-.078-.17-.229-.154-.43a7.614 7.614 0 000-1.139c-.016-.2.059-.352.153-.43l.84-.692c.708-.582.891-1.59.433-2.385l-.922-1.597a1.875 1.875 0 00-2.282-.818l-1.02.382c-.114.043-.282.031-.449-.083a7.49 7.49 0 00-.985-.57c-.183-.087-.277-.227-.297-.348l-.179-1.072a1.875 1.875 0 00-1.85-1.567h-1.843ZM12 15.75a3.75 3.75 0 100-7.5 3.75 3.75 0 000 7.5Z" clipRule="evenodd" /></svg>;

// 指の動き（吹き出しの右スワイプ＝返信、左端からの右スワイプ＝一覧へ戻る、長押し）の途中の値。
// 指の動きごとに描き直さないよう、吹き出し・画面は DOM の style を直接動かす
type Gesture = {
  x: number; y: number; left: number; width: number; axis: "x" | "y" | null; owner: "back" | "reply" | null;
  lastX: number; lastT: number; velocity: number; offset: number;
  bubbleEl: HTMLElement | null; msgId: string | null; canReply: boolean;
};

// 押せる部品（リンク・ボタン・添付など）の上の長押しは、その部品のふつうの動き（リンクの長押しなど）に任せる
const INTERACTIVE = "a, button, input, textarea, select, label, video, iframe, [role='button']";

// 指の下に横にスクロールできる中身（広い表など）があるか（あれば横スワイプはその中身のスクロールに任せる）
function inHorizontalScroller(target: Element, stop: Element): boolean {
  for (let el: Element | null = target; el && el !== stop; el = el.parentElement) {
    if (el.scrollWidth > el.clientWidth + 1) {
      const ox = getComputedStyle(el).overflowX;
      if (ox === "auto" || ox === "scroll") return true;
    }
  }
  return false;
}

// 吹き出しの中の文字を選んでいるか（選んでいる間は長押し・スワイプを効かせず、文字の選択に任せる）
function hasTextSelectionIn(el: Element): boolean {
  const sel = typeof window !== "undefined" ? window.getSelection() : null;
  if (!sel || sel.isCollapsed || sel.rangeCount === 0) return false;
  return el.contains(sel.getRangeAt(0).commonAncestorContainer);
}

// トーク画面（見出し・ページ内検索・スターの帯・メッセージ一覧。入力欄は composer として受け取って下に置く）。README §14.4
export function TalkView({ app, lastMsgIdxRef, collapseCompose, selectedGroupConfig, subjectFindHighlight, bodyFindHighlight, composer }: {
  app: MailAppHook;
  lastMsgIdxRef: MutableRefObject<number>;
  collapseCompose: () => void;
  selectedGroupConfig: ChatConfig | undefined;
  subjectFindHighlight: string;
  bodyFindHighlight: string;
  composer: ReactNode;
}) {
  const { auth, state, actions, computed } = app;
  // 開いているチャットのトークに出すメール：個人チャット・グループは全メール、ほかのタブはそのタブの対象メールだけ（lib/chatTabEmails.ts）
  const chatEmails = state.selectedSender ? emailsForChatTab(computed.tabEmailFilter(state.activeChatTab), computed.groupedEmails[state.selectedSender] || []) : [];
  const inMsgSelection = state.selectionMode.startsWith("msg_");
  // 吹き出しのスワイプ・長押しのメニュー・端からの戻るは、選択モード中は効かせない（長押しは選ぶ／外すになる）
  const gestures = state.selectionMode === "none";

  const mainRef = useRef<HTMLElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 長押し・スワイプのあとに来るクリックで、吹き出しの詳細・リンクを開かない（次に触れたときに解く）
  const suppressClickRef = useRef(false);
  // 吹き出しの長押しで開く下からのメニューと、ヘッダーの「その他」のメニュー（どちらも開いた時点の項目。描き直しのたびに作り直してフォーカスを先頭に戻さない）
  const [msgMenu, setMsgMenu] = useState<{ title: string; items: MenuItem[] } | null>(null);
  const [moreMenu, setMoreMenu] = useState<MenuItem[] | null>(null);
  const [copied, setCopied] = useState(false);
  useEffect(() => () => {
    if (longPressRef.current) clearTimeout(longPressRef.current);
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
  }, []);
  // 選択モードに入ったら、開いていたメニューは閉じたものとして扱う
  const menuOpen = gestures ? msgMenu : null;

  const pushModalHistory = () => window.history.pushState({ action: "modal" }, "", window.location.href);
  const openAppModal = (type: "filter_tool" | "settings" | "account_menu") => {
    actions.setModal({ type, targetMode: "all_chats", targets: [] });
    pushModalHistory();
  };

  // ---- 1通のメッセージの操作（選択モードのアクションバーと同じ処理。ui.tsx の ActionBar・useMailboxActions.ts の runAction） ----
  // 返信：アクションバーの「リプライ」と同じく、返信元の置き換え（返信／全員に返信の選択）まで行い、送信スペースを開く
  const replyTo = (msg: Email) => {
    actions.chooseReplyTarget(msg);
    actions.setComposeActive(true);
  };
  const messageMenuItems = (msg: Email): MenuItem[] => {
    const a = messageMenuActions(msg);
    const icon = "w-5 h-5";
    return [
      { key: "reply", label: "返信", icon: <ReplyArrowIcon className={icon} />, onSelect: () => replyTo(msg) },
      {
        key: "forward", label: "転送", icon: <ForwardArrowIcon className={icon} />, onSelect: () => {
          actions.setModal({ type: "compose_new_chat", targetMode: "current_chat", targets: [], composeMode: "forward", forwardMessage: msg });
          pushModalHistory();
        },
      },
      {
        key: "copy", label: "コピー", icon: <CopyIcon className={icon} />, onSelect: () => {
          void copyMessageBody(app, msg).then((ok) => {
            if (!ok) return;
            setCopied(true);
            setTimeout(() => setCopied(false), 1500);
          });
        },
      },
      // スター・重要マーク・Gmail のラベルは、アクションバーの「ラベル」と同じ画面でまとめて選ぶ（「スター」だけのボタンは 2026-12-13 に「ラベル」へ置き換えた）
      { key: "labels", label: "スター・ラベル", icon: <LabelIcon className={icon} />, onSelect: () => actions.runMessageAction(msg.id, "labels") },
      { key: "read", label: a.read === "read" ? "既読にする" : "未読にする", icon: <ReadIcon className={icon} />, onSelect: () => actions.runMessageAction(msg.id, a.read) },
      { key: "archive", label: "アーカイブ", icon: <ArchiveIcon className={icon} />, disabled: !a.canArchive, onSelect: () => actions.runMessageAction(msg.id, "archive") },
      { key: "move", label: "移動", icon: <FolderIcon className={icon} />, disabled: !a.canMove, onSelect: () => actions.runMessageAction(msg.id, "move") },
      { key: "delete", label: "削除", icon: <TrashIcon className={icon} />, danger: true, disabled: !a.canDelete, onSelect: () => actions.runMessageAction(msg.id, "delete") },
      { key: "select", label: "選択", icon: <SelectAllIcon className={icon} />, onSelect: () => actions.enterSelectionMode("msg", msg.id) },
    ];
  };
  // ヘッダーの「その他」：スマホではフィルター・設定・アカウント（一覧のヘッダーと同じ入口）、どちらでもこのチャットのピン留め・名前変更・アーカイブ
  const moreMenuItems = (room: RoomKeyStr): MenuItem[] => {
    const icon = "w-5 h-5";
    const pinned = !!state.chatConfigs[room]?.isPinned;
    const archived = actions.isArchivedRoom(room);
    const items: MenuItem[] = [];
    if (state.isMobile) {
      items.push(
        { key: "filter", label: "フィルター", icon: <FilterIcon className={icon} />, onSelect: () => openAppModal("filter_tool") },
        { key: "settings", label: "設定", icon: <SettingsIcon className={icon} />, onSelect: () => openAppModal("settings") },
        {
          key: "account", label: "アカウント", onSelect: () => openAppModal("account_menu"),
          icon: (
            // eslint-disable-next-line @next/next/no-img-element -- ログインしているアカウントのプロフィール画像（一覧のヘッダーと同じ）
            <img src={auth.session?.user?.image || `/api/avatar?name=${encodeURIComponent(auth.session?.user?.name || "U")}`} alt="" referrerPolicy="no-referrer" className="w-5 h-5 rounded-full" />
          ),
        },
      );
    }
    items.push(
      { key: "pin", label: pinned ? "ピン留めを外す" : "ピン留め", icon: <PinIcon className={icon} />, onSelect: () => actions.runChatAction(room, pinned ? "unpin" : "pin") },
      {
        key: "rename", label: "名前を変更", icon: <EditIcon className={icon} />, onSelect: () => {
          actions.setRenameInput(actions.roomDisplayName(room));
          actions.setModal({ type: "rename", targetMode: "chat", targets: [room] });
          pushModalHistory();
        },
      },
      { key: "archive", label: archived ? "アーカイブ解除" : "アーカイブ", icon: <ArchiveIcon className={icon} />, onSelect: () => actions.runChatAction(room, archived ? "unarchive" : "archive") },
    );
    return items;
  };

  // ---- 指の操作 ----
  const clearLongPress = () => {
    if (longPressRef.current) { clearTimeout(longPressRef.current); longPressRef.current = null; }
  };
  const moveEl = (el: HTMLElement | null, offset: number, animate: boolean) => {
    if (!el) return;
    el.style.transition = animate ? `transform ${SETTLE_MS}ms ease-out` : "none";
    el.style.transform = offset ? `translateX(${offset}px)` : "";
  };
  const showReplyHint = (bubbleEl: HTMLElement | null, progress: number) => {
    const hint = bubbleEl?.parentElement?.querySelector<HTMLElement>("[data-reply-hint]");
    if (hint) hint.style.opacity = String(Math.max(0, Math.min(1, progress)));
  };
  // 長押し：選択モードでなければ下からのメニュー、メッセージの選択モード中は選ぶ／外す（今までどおり）
  const onLongPress = (msgId: string, bubbleEl: HTMLElement) => {
    // 文字の選択が始まっていたら、そちらに任せる
    if (hasTextSelectionIn(bubbleEl)) return;
    suppressClickRef.current = true;
    gestureRef.current = null;
    if (state.selectionMode === "none") {
      const msg = actions.messageCopy(msgId, state.selectedSender ? actions.roomAccountEmail(state.selectedSender) : undefined);
      if (msg) setMsgMenu({ title: msg.subject || msg.snippet || "メッセージ", items: messageMenuItems(msg) });
    } else if (inMsgSelection) actions.toggleSelection(msgId);
    else actions.enterSelectionMode("msg", msgId);
  };

  // 右クリック（PC）：長押しと同じメニュー。文字を選んでいるとき・リンクの上・選択モード中・入力欄などは、ブラウザ標準のメニューのままにする
  const onBubbleContextMenu = (e: MouseEvent<HTMLElement>, msgId: string) => {
    if (!gestures || !state.hasMouse) return;
    const target = e.target as Element;
    if (target.closest("a, button, input, textarea, [contenteditable]")) return;
    const bubbleEl = e.currentTarget;
    if (hasTextSelectionIn(bubbleEl)) return;
    const msg = actions.messageCopy(msgId, state.selectedSender ? actions.roomAccountEmail(state.selectedSender) : undefined);
    if (!msg) return;
    e.preventDefault();
    setMsgMenu({ title: msg.subject || msg.snippet || "メッセージ", items: messageMenuItems(msg) });
  };

  const onTouchStart = (e: TouchEvent) => {
    suppressClickRef.current = false;
    clearLongPress();
    gestureRef.current = null;
    if (e.touches.length !== 1 || settleTimerRef.current) return;
    const target = e.target as Element;
    // メニュー・ダイアログの中の指は受けない
    if (target.closest("[role='dialog']")) return;
    const main = mainRef.current;
    if (!main) return;
    const t = e.touches[0];
    const bubbleEl = target.closest<HTMLElement>("[data-bubble-id]");
    const msgId = bubbleEl?.dataset.bubbleId || null;
    const selecting = !!bubbleEl && hasTextSelectionIn(bubbleEl);
    if (bubbleEl && msgId && !state.hasMouse && !selecting && !target.closest(INTERACTIVE)) {
      longPressRef.current = setTimeout(() => { longPressRef.current = null; onLongPress(msgId, bubbleEl); }, LONG_PRESS_MS);
    }
    const rect = main.getBoundingClientRect();
    gestureRef.current = {
      x: t.clientX, y: t.clientY, left: rect.left, width: rect.width, axis: null, owner: null,
      lastX: t.clientX, lastT: performance.now(), velocity: 0, offset: 0,
      bubbleEl, msgId, canReply: !!bubbleEl && !selecting && !inHorizontalScroller(target, bubbleEl),
    };
  };
  const onTouchMove = (e: TouchEvent) => {
    const g = gestureRef.current;
    if (!g || e.touches.length !== 1) { clearLongPress(); return; }
    const t = e.touches[0];
    const dx = t.clientX - g.x;
    const dy = t.clientY - g.y;
    if (movedBeyondSlop(dx, dy)) clearLongPress();
    if (!g.axis) {
      g.axis = swipeAxis(dx, dy);
      if (!g.axis) return;
      if (g.axis === "y") { gestureRef.current = null; return; }
      g.owner = talkSwipeOwner({ startX: g.x - g.left, dx, onBubble: g.canReply, edgeBack: gestures && state.isMobile, replySwipe: gestures });
      if (!g.owner) { gestureRef.current = null; return; }
    }
    const now = performance.now();
    if (now > g.lastT) g.velocity = (t.clientX - g.lastX) / (now - g.lastT);
    g.lastX = t.clientX;
    g.lastT = now;
    if (g.owner === "reply") {
      g.offset = replySwipeOffset(dx);
      moveEl(g.bubbleEl, g.offset, false);
      showReplyHint(g.bubbleEl, g.offset / REPLY_TRIGGER);
      return;
    }
    g.offset = backSwipeOffset(dx, g.width);
    moveEl(mainRef.current, g.offset, false);
  };
  const onTouchEnd = () => {
    clearLongPress();
    const g = gestureRef.current;
    gestureRef.current = null;
    if (!g || !g.owner) return;
    suppressClickRef.current = true;
    if (g.owner === "reply") {
      moveEl(g.bubbleEl, 0, true);
      showReplyHint(g.bubbleEl, 0);
      if (replySwipeEnd(g.offset) !== "reply" || !g.msgId) return;
      const msg = actions.messageCopy(g.msgId, state.selectedSender ? actions.roomAccountEmail(state.selectedSender) : undefined);
      if (msg) replyTo(msg);
      return;
    }
    const main = mainRef.current;
    if (backSwipeEnd(g.offset, g.width, g.velocity) === "back") {
      // 画面を右へ滑らせきってから、戻るボタンと同じ処理で一覧へ戻る
      moveEl(main, g.width, true);
      settleTimerRef.current = setTimeout(() => { settleTimerRef.current = null; moveEl(main, 0, false); actions.safeBack(); }, SETTLE_MS);
    } else moveEl(main, 0, true);
  };
  // ブラウザが指の操作を取り上げた（端末の戻るジェスチャーなど）ときは、動かしたものを元に戻すだけ
  const onTouchCancel = () => {
    clearLongPress();
    const g = gestureRef.current;
    gestureRef.current = null;
    if (!g?.owner) return;
    if (g.owner === "reply") { moveEl(g.bubbleEl, 0, true); showReplyHint(g.bubbleEl, 0); }
    else moveEl(mainRef.current, 0, true);
  };

  // ---- ヘッダー ----
  const renderHeader = (room: RoomKeyStr, full: boolean) => {
    const name = actions.roomDisplayName(room);
    const acct = actions.roomAccountEmail(room);
    const needsReauth = state.reauthNeededAccounts.includes(acct);
    const subtitle = (() => {
      if (!full) return null;
      if (selectedGroupConfig?.isGroup) return `グループ・${(selectedGroupConfig.groupMembers || []).length}人`;
      const firstPartner = (computed.groupedEmails[room] || []).find((e) => !isMineEmail(e, actions.ownAddressesFor(acct)));
      if (!firstPartner) return null;
      const addrMatch = firstPartner.from.match(/<([^>]+)>/);
      return addrMatch ? addrMatch[1].trim() : firstPartner.from.trim();
    })();
    // 自分のアドレスが2つ以上あるアカウントでは、このチャットの自分のアドレスを小さく出す
    const showOwn = full && actions.ownAddressesFor(acct).length > 1;
    return (
      <header className="flex items-center gap-1 pl-1 pr-1 min-h-14 bg-glass backdrop-blur-xl backdrop-saturate-150 border-b border-line z-10 cursor-default" onClick={(e) => e.stopPropagation()}>
        {state.isMobile ? <IconButton label="戻る" onClick={() => actions.safeBack()}><BackIcon /></IconButton> : <span className="w-2" aria-hidden="true" />}
        <Avatar name={name} className="w-10 h-10 text-base" />
        <div className="flex-1 min-w-0 ml-1.5">
          <h2 className="font-bold text-base pointer-coarse:text-[1.0625rem] leading-tight truncate text-fg">{name}</h2>
          {full && (subtitle || state.linkedAccounts.length > 0 || showOwn) && (
            <div className="flex items-center gap-1.5 min-w-0 text-xs text-faint leading-tight mt-0.5">
              {state.linkedAccounts.length > 0 && (
                <span
                  title={needsReauth ? `${acct}（ログインが切れています。再ログインしてください）` : acct}
                  className={`text-[9px] font-bold w-3.5 h-3.5 rounded-full flex-shrink-0 leading-none flex items-center justify-center ${needsReauth ? "bg-danger/25 text-danger-fg" : "bg-primary/25 text-primary"}`}
                >
                  {needsReauth ? <WarningIcon className="w-2.5 h-2.5" /> : (acct[0]?.toUpperCase() || "?")}
                </span>
              )}
              {subtitle && <span className="truncate min-w-0">{subtitle}</span>}
              {showOwn && (
                <span title={`自分のアドレス：${actions.roomOwnAddress(room)}`} className="text-[10px] truncate flex-shrink min-w-0">
                  {actions.roomOwnAddress(room)}
                </span>
              )}
            </div>
          )}
        </div>
        {full && (
          <>
            <IconButton label="検索" onClick={() => actions.openFindBar()}><SearchIcon /></IconButton>
            <IconButton label="その他" aria-haspopup="menu" onClick={() => setMoreMenu(moreMenuItems(room))}><MoreIcon /></IconButton>
          </>
        )}
      </header>
    );
  };

  const room = state.selectedSender;
  return (
        <main
          ref={mainRef}
          className={`${state.isMobile ? 'w-full' : 'flex-1'} flex flex-col bg-app relative cursor-pointer`}
          onTouchStart={onTouchStart}
          onTouchMove={onTouchMove}
          onTouchEnd={onTouchEnd}
          onTouchCancel={onTouchCancel}
          onClickCapture={(e) => {
            // 長押し・スワイプのあとのクリックは、吹き出しの詳細・リンク・ボタンに届けない
            if (!suppressClickRef.current) return;
            suppressClickRef.current = false;
            e.preventDefault();
            e.stopPropagation();
          }}
        >
          {copied && <Toast>コピーしました</Toast>}
          {/* メールがあるチャット・新規作成中の下書きチャット・手動で作ったメール0通のグループはトーク画面と入力欄を出す（visibleBoxes.ts の isChatViewReady） */}
          {room && isChatViewReady({
            emails: computed.groupedEmails[room],
            isDraft: state.draftChats.includes(room),
            isManualGroup: !!state.chatConfigs[room]?.isGroup,
          }) ? (
            <>
              {renderHeader(room, true)}
              {/* アーカイブしているチャット（検索などから開いたとき）。解除はここか、フィルターの一覧から */}
              {actions.isArchivedRoom(room) && (
                <div className="flex items-center gap-2 pl-4 pr-2 py-1 text-xs text-muted bg-surface border-b border-line cursor-default" onClick={(e) => e.stopPropagation()}>
                  <span className="flex-1 min-w-0">このチャットはアーカイブしています（新しく届くメールも自動でアーカイブします）</span>
                  <Button variant="ghost" size="sm" className="flex-shrink-0 !text-primary"
                    onClick={() => { actions.setModal({ type: "confirm_unarchive", targetMode: "chat", targets: [room] }); pushModalHistory(); }}>
                    アーカイブを解除
                  </Button>
                </div>
              )}

              {state.findBarOpen && (
                <div className="px-3 py-2 bg-surface border-b border-line flex-shrink-0 cursor-default" onClick={(e) => e.stopPropagation()}>
                  <div className="flex items-center gap-1">
                    <input
                      autoFocus
                      type="text"
                      aria-label="トークの中を検索"
                      value={state.findBarKeyword}
                      onChange={(e) => actions.updateFindBarKeyword(e.target.value)}
                      onKeyDown={(e) => {
                        if (e.key === "Enter") {
                          e.preventDefault();
                          if (e.shiftKey) actions.goToPrevFindMatch(); else actions.goToNextFindMatch();
                        }
                      }}
                      placeholder="キーワードで検索..."
                      className="flex-1 min-w-0 bg-sunken text-sm text-fg-2 px-4 min-h-9 pointer-coarse:min-h-tap rounded-full focus:outline-none focus:ring-2 focus:ring-primary"
                    />
                    <span className="text-xs text-faint flex-shrink-0 min-w-[36px] text-center select-none tabular-nums">
                      {computed.findBarMatches.length > 0 ? `${state.findBarMatchIndex >= 0 ? state.findBarMatchIndex + 1 : "-"}/${computed.findBarMatches.length}` : "0/0"}
                    </span>
                    <IconButton label="前の一致" onClick={() => actions.goToPrevFindMatch()} disabled={computed.findBarMatches.length === 0}>
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><path d="M6 15l6-6 6 6" /></svg>
                    </IconButton>
                    <IconButton label="次の一致" onClick={() => actions.goToNextFindMatch()} disabled={computed.findBarMatches.length === 0}>
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><path d="M6 9l6 6 6-6" /></svg>
                    </IconButton>
                    <IconButton label="検索を閉じる" onClick={() => actions.closeFindBar()}>
                      <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" className="w-5 h-5"><path d="M6 6l12 12M18 6L6 18" /></svg>
                    </IconButton>
                  </div>
                  <div className="flex gap-4 mt-1 px-1">
                    <Checkbox checked={state.findBarSearchSubject} onChange={actions.setFindBarSearchSubject} label="件名" />
                    <Checkbox checked={state.findBarSearchBody} onChange={actions.setFindBarSearchBody} label="本文" />
                  </div>
                  <div className="flex gap-1.5 mt-1.5 pt-2 border-t border-line overflow-x-auto scrollbar-none">
                    {([["inbox", "受信箱"], ["archive", "アーカイブ"], ["sent", "送信済"], ["spam", "迷惑"], ["trash", "ゴミ箱"]] as const).map(([key, label]) => (
                      <Chip key={key} selected={state.findBarBoxFilter[key]} onClick={() => actions.setFindBarBox(key, !state.findBarBoxFilter[key])}>{label}</Chip>
                    ))}
                  </div>
                </div>
              )}

              <ActionBar app={app} isChat={false} />

              {computed.starredMsgsInChat.length > 0 && (
                <div className="bg-surface border-b border-line px-3 py-1.5 flex gap-1.5 overflow-x-auto scrollbar-none items-center cursor-default">
                   <StarIcon className="w-4 h-4 text-pin flex-shrink-0 mx-1" />
                   {computed.starredMsgsInChat.map((m) => (
                      <Chip key={`star-${m.id}`} className="max-w-[200px]" onClick={(e) => { e.stopPropagation(); document.getElementById(`msg-${m.id}`)?.scrollIntoView({behavior: smoothScrollBehavior(), block: 'center'}); }}>
                         <span className="truncate">{m.subject || m.snippet}</span>
                      </Chip>
                   ))}
                </div>
              )}

              <div
                key={room} // 宛先が変わるたびにスクロール枠を完全に作り直し、位置を一番下へリセットする
                className="flex-1 overflow-y-auto overflow-x-hidden px-3 pointer-fine:px-4 py-4 flex flex-col-reverse scrollbar-thin cursor-default"
                // 横の指の動きは吹き出しの返信・端からの戻るに使う（縦のスクロールと拡大はブラウザのまま）
                style={{ touchAction: "pan-y pinch-zoom" }}
                onWheel={collapseCompose}
                onTouchMove={collapseCompose}
                onScroll={(e) => {
                  const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
                  if (scrollHeight - Math.abs(scrollTop) - clientHeight < 50 && !state.isLoadingMore && !state.msgStatusMessage) {
                    actions.handleLoadMoreMessage();
                  }
                }}
              >
                {chatEmails.length === 0 && (
                  <div className="flex-1 flex items-center justify-center text-faint text-sm cursor-default">
                    まだメッセージがありません。最初のメッセージを送信しましょう。
                  </div>
                )}
                {chatEmails.map((email) => {
                    const isTrash = email.labelIds?.includes("TRASH");
                    const isSpam = email.labelIds?.includes("SPAM");
                    const isInbox = email.labelIds?.includes("INBOX");
                    const isSent = email.labelIds?.includes("SENT") || email.isMe;
                    const isArchive = !isTrash && !isSpam && !isInbox && !isSent;

                    if (!actions.isAccountVisible(email.accountId)) return null;
                    // 連携アカウントのチャットでは「自分」がメインアカウントとは限らないため、このルーム自身が属するアカウントのアドレスで判定する
                    // （メインアカウントのアドレスで判定すると、連携アカウント側の受信メールが差出人＝メインアカウントの場合に誤って「自分が送った」扱いになる）
                    const isMe = isMineEmail(email, actions.ownAddressesFor(actions.roomAccountEmail(room)));
                    // このメールのアカウント（宛先の表示などのアカウント設定を引くのに使う）
                    const mailAccount = email.accountId || actions.roomAccountEmail(room);
                    const isSelected = state.selectedIds.includes(email.id);
                    const senderName = email.from.split("<")[0].replace(/"/g, "").trim() || "Unknown";
                    const dateText = new Date(email.date).toLocaleString("ja-JP", { year: "numeric", month: "short", day: "numeric", hour: "2-digit", minute: "2-digit" });
                    const partnerAvatar = !isMe && !inMsgSelection && <Avatar name={senderName} className="w-8 h-8 text-sm mb-6" />;

                    // 表示中の場所（受信箱＋送信済み）のメールか。ほかの場所のメールは、読み込みボタンを押すまで中身を出さない
                    const isCurrentBox = isInVisibleBoxes(email, state.visibleBoxes);
                    // 場所の名前（色分けは廃止した。場所は文字で出す）
                    const boxName = BOX_LABELS[getFindBarBoxKey(email)];

                    if (!isCurrentBox && !state.revealedCrossPrompts.includes(email.id)) {
                        return (
                          <div id={`msg-${email.id}`} key={`prompt-${email.id}`} className={`flex w-full mb-4 items-end gap-2 cursor-default ${isMe ? 'justify-end' : 'justify-start'}`}>
                            {partnerAvatar}
                            <div className={`flex flex-col max-w-[78%] ${isMe ? 'items-end' : 'items-start'}`}>
                               <button
                                  type="button"
                                  onClick={(e) => { e.stopPropagation(); actions.setRevealedCrossPrompts(p => [...p, email.id]); }}
                                  className={`min-h-tap px-4 py-2.5 ${bubbleCornerClass(isMe)} text-sm font-bold text-left border-2 border-dashed border-primary/60 bg-surface text-fg-2 hover:bg-hover transition active:scale-[0.98]`}
                               >
                                  {boxName}のメールが含まれています。読み込みますか？
                               </button>
                               <div className="flex items-center gap-1.5 mt-1 mx-2 text-[11px] text-muted select-none">
                                  {!isMe && <span className="font-bold text-fg-3">{senderName}</span>}
                                  <span>{dateText}</span>
                               </div>
                            </div>
                          </div>
                        );
                    }

                    const currentFindMatch = state.findBarOpen && state.findBarMatchIndex >= 0 ? computed.findBarMatches[state.findBarMatchIndex] : undefined;
                    const isCurrentFindTarget = currentFindMatch?.id === email.id;
                    const activeFindField = isCurrentFindTarget ? currentFindMatch!.field : undefined;
                    const activeFindIndex = isCurrentFindTarget ? currentFindMatch!.fieldIndex : undefined;

                    const isSentMailMoveRestricted = state.selectionMode === "msg_move" && isSent;
                    // アーカイブ済み・送信済みのメールはアーカイブできない
                    const isMsgArchiveGrayedOut = state.selectionMode === "msg_archive" && (isArchive || isSent);
                    // 削除モード時、ゴミ箱にあるメールと送信済みメールはグレーアウトして選択不能にする
                    const isDeleteGrayedOut = state.selectionMode === "msg_delete" && (isTrash || isSent);
                    const isActionGrayedOut = isMsgArchiveGrayedOut || isSentMailMoveRestricted || isDeleteGrayedOut;

                    // 場所は、選択中と、読み込みボタンで出したほかの場所のメールだけ文字で出す（色分けは廃止した）
                    const showBoxName = inMsgSelection || !isCurrentBox;

                    const msgIdx = chatEmails.indexOf(email);
                    const isCollapsed = state.collapseLinesCount !== null && !state.expandedMsgIds.includes(email.id);
                    // 「返信先」チップ用: このメッセージがどのメッセージへの返信かを解決する
                    const replyTarget = (email.replyToId || email.inReplyTo)
                      ? computed.allUniqueEmails.find((e) => (email.replyToId && e.id === email.replyToId) || (email.inReplyTo && e.messageIdHeader === email.inReplyTo))
                      : null;
                    const displaySubject = (email.subject || "").trim();
                    const hasVisibleSubject = !!displaySubject;
                    const hasBody = !!email.body && !!email.body.trim();
                    // スター・重要マーク・Gmail のラベル（README §14.4）。ラベルの名前はそのアカウントのラベルの一覧から
                    const userLabels = messageUserLabels(email, state.labelsByAccount[email.accountId || auth.session?.user?.email || ""]?.labels);
                    // チェックは選択モード中と、マウスのある端末（押すと選択モードに入る）で出す。タッチ端末は長押しのメニューの「選択」から入る
                    const showCheck = inMsgSelection || state.hasMouse;
                    const onCheck = (shiftKey: boolean) => {
                      if (isActionGrayedOut) return;
                      if (shiftKey && lastMsgIdxRef.current >= 0 && inMsgSelection) {
                        const min = Math.min(msgIdx, lastMsgIdxRef.current);
                        const max = Math.max(msgIdx, lastMsgIdxRef.current);
                        const rangeIds = chatEmails.slice(min, max + 1).map((m) => m.id);
                        actions.setSelectedIds((prev: string[]) => [...new Set([...prev, ...rangeIds])]);
                      } else {
                        if (!inMsgSelection) actions.enterSelectionMode("msg", email.id);
                        else actions.toggleSelection(email.id);
                        lastMsgIdxRef.current = msgIdx;
                      }
                    };
                    return (
                      <div
                        id={`msg-${email.id}`}
                        key={email.id}
                        data-msg-id={email.id}
                        className={`relative flex w-full mb-4 items-end gap-2 cursor-default transition ${isActionGrayedOut ? 'opacity-30 pointer-events-none grayscale' : ''} ${isMe ? 'justify-end' : 'justify-start'}`}
                      >
                        {/* 右スワイプで出す返信の印（吹き出しの後ろの左端） */}
                        <span data-reply-hint aria-hidden="true" className="absolute left-1 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-control text-fg flex items-center justify-center opacity-0 pointer-events-none">
                          <ReplyArrowIcon className="w-4 h-4" />
                        </span>
                        {showCheck && (
                          <button type="button" role="checkbox" aria-checked={isSelected} aria-label="このメッセージを選ぶ"
                            onClick={(e) => { e.stopPropagation(); onCheck(e.shiftKey); }}
                            className={`flex-shrink-0 self-center w-9 h-9 pointer-coarse:w-tap pointer-coarse:h-tap flex items-center justify-center ${isMe ? 'mr-auto' : ''}`}>
                            <CheckMark state={isSelected} />
                          </button>
                        )}
                        {partnerAvatar}

                        <div data-bubble-id={email.id} onContextMenu={(e) => onBubbleContextMenu(e, email.id)} className={`flex flex-col max-w-[78%] min-w-0 ${isMe ? 'items-end' : 'items-start'}`}>
                           {(email.replyToId || email.inReplyTo) && (
                             <button
                               type="button"
                               onClick={(e) => { e.stopPropagation(); actions.jumpToReplyTarget(email); }}
                               className={`flex items-center gap-2 mb-1 max-w-full pl-3 pr-4 min-h-9 py-1.5 rounded-xl bg-sunken border-l-4 hover:bg-hover transition text-left ${isMe ? 'self-end' : 'self-start'}`}
                               style={{ borderColor: replyTarget ? 'var(--rm-primary-strong)' : 'var(--rm-faint)' /* 見つからない返信元はグレーにする */ }}
                             >
                               <ReplyArrowIcon className="w-4 h-4 flex-shrink-0 text-muted" />
                               <span className="text-xs text-fg-3 truncate">{replyTarget ? (replyTarget.subject || "(件名なし)") : "元のメッセージ"}</span>
                             </button>
                           )}
                           <div
                              className={`px-3.5 py-2.5 max-w-full text-[0.9375rem] pointer-coarse:text-base leading-relaxed whitespace-pre-wrap select-text transition-[box-shadow,transform] cursor-pointer ${bubbleCornerClass(isMe)} ${email.labelIds?.includes("UNREAD") ? 'font-semibold' : ''} ${isSelected ? 'ring-2 ring-fg ring-offset-2 ring-offset-app' : ''} ${isMe ? 'bg-primary text-white' : 'bg-bubble text-fg'}`}
                              style={{ wordBreak: 'break-word', overflowWrap: 'anywhere' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isActionGrayedOut) return;
                                if (inMsgSelection) {
                                  if (e.shiftKey && lastMsgIdxRef.current >= 0) {
                                    const min = Math.min(msgIdx, lastMsgIdxRef.current);
                                    const max = Math.max(msgIdx, lastMsgIdxRef.current);
                                    const rangeIds = chatEmails.slice(min, max + 1).map((m) => m.id);
                                    actions.setSelectedIds((prev: string[]) => [...new Set([...prev, ...rangeIds])]);
                                  } else {
                                    actions.toggleSelection(email.id);
                                    lastMsgIdxRef.current = msgIdx;
                                  }
                                } else if (isCollapsed) {
                                  // 折りたたみ時はまず展開、展開済みならモーダルを開く
                                  actions.toggleMsgExpand(email.id);
                                } else {
                                  actions.openEmailModal(email);
                                }
                              }}
                           >
                              {/* 件名は吹き出しの上に小さく太字で */}
                              {hasVisibleSubject && (
                                <div className={`font-bold text-[0.8125rem] leading-snug mb-1 ${isMe ? 'text-white/90' : 'text-fg-2'}`}><HighlightText text={displaySubject} highlight={subjectFindHighlight} field="subject" activeField={activeFindField} activeIndex={activeFindIndex} /></div>
                              )}
                              <div
                                style={isCollapsed && state.collapseLinesCount ? {
                                  display: '-webkit-box',
                                  WebkitLineClamp: state.collapseLinesCount,
                                  WebkitBoxOrient: 'vertical',
                                  overflow: 'hidden',
                                } : undefined}
                              >
                                {hasVisibleSubject || hasBody ? (
                                  <BodyWithLinks text={email.body} highlight={bodyFindHighlight} htmlLinks={email.htmlLinks} field="body" activeField={activeFindField} activeIndex={activeFindIndex} />
                                ) : (
                                  <span>(件名なし)</span>
                                )}
                              </div>
                              {isCollapsed && (
                                <div className="text-xs mt-1.5 opacity-60">もっと見る...</div>
                              )}
                           </div>
                           {state.uiPrefs.linkPreview && <LinkPreviews email={email} />}
                           {email.attachments && email.attachments.length > 0 && (
                             <div className={`flex flex-wrap gap-2 mt-1.5 ${isMe ? 'justify-end' : 'justify-start'}`}>
                               {email.attachments.map((att, attIdx) => {
                                 // attachmentId は再取得のたびに変わることがあるため、
                                 // 添付順+ファイル名+サイズで安定したキャッシュキーを作る
                                 const cacheKey = attachmentCacheKey(email.accountId || auth.session?.user?.email || "", email.id, attIdx, att.filename, att.size);
                                 if (att.mimeType.startsWith('image/')) {
                                   return (
                                     <InlineAttachmentImage
                                       key={cacheKey}
                                       attachment={att}
                                       messageId={email.id}
                                       accountId={email.accountId}
                                       cacheKey={cacheKey}
                                       onOpen={(base64) => actions.openAttachmentModal({ ...att, messageId: email.id, accountId: email.accountId, cacheKey }, base64)}
                                     />
                                   );
                                 }
                                 if (att.mimeType.startsWith('video/')) {
                                   return (
                                     <VideoAttachmentChip
                                       key={cacheKey}
                                       attachment={att}
                                       messageId={email.id}
                                       accountId={email.accountId}
                                       cacheKey={cacheKey}
                                       onOpen={() => actions.openAttachmentModal({ ...att, messageId: email.id, accountId: email.accountId, cacheKey })}
                                     />
                                   );
                                 }
                                 return (
                                   <button
                                     type="button"
                                     key={cacheKey}
                                     onClick={(e) => { e.stopPropagation(); actions.openAttachmentModal({ ...att, messageId: email.id, accountId: email.accountId, cacheKey }); }}
                                     className="flex items-center gap-3 min-h-tap px-3 py-2 rounded-card bg-surface border border-line hover:bg-hover transition text-left w-60 max-w-full active:scale-[0.98]"
                                   >
                                     <span className="flex-shrink-0 w-9 h-9 rounded-xl bg-sunken flex items-center justify-center">{getFileIcon(att.mimeType, "w-5 h-5")}</span>
                                     <span className="min-w-0">
                                       <span className="block text-sm font-bold truncate text-fg-2">{att.filename}</span>
                                       <span className="block text-xs text-muted">{formatFileSize(att.size)}</span>
                                     </span>
                                   </button>
                                 );
                               })}
                             </div>
                           )}
                           {/* 吹き出しの下に小さく：差出人（相手）・日時・場所・宛先の表示・スター・重要マーク・ラベル */}
                           <div className={`flex flex-wrap items-center gap-x-1.5 gap-y-1 mt-1 mx-2 text-[11px] text-muted select-none ${isMe ? 'justify-end' : 'justify-start'}`}>
                              {!isMe && <span className="font-bold text-fg-3">{senderName}</span>}
                              <span className="tabular-nums">{dateText}</span>
                              {showBoxName && <span className="px-1.5 rounded-full bg-sunken text-fg-3">{boxName}</span>}
                              {/* 宛先の表示設定（アカウント設定・既定オフ）。送ったメールは人数、受け取ったメールは自分がどの欄で受け取ったか */}
                              {isMe && state.accountSettings[mailAccount]?.showSentRecipients && (() => {
                                const counts = sentRecipientCounts(email);
                                return counts ? <span className="px-1.5 rounded-full bg-sunken text-fg-3">{counts}</span> : null;
                              })()}
                              {!isMe && state.accountSettings[mailAccount]?.showReceivedRecipients && (
                                <span className="px-1.5 rounded-full bg-sunken text-fg-3">{receivedRole(email, actions.myAddressesFor(mailAccount))}</span>
                              )}
                              {isStarred(email) && <span title="スター"><StarIcon className="w-3.5 h-3.5 text-pin flex-shrink-0" /></span>}
                              {isImportant(email) && <span title="重要"><ImportantIcon className="w-3.5 h-3.5 text-pin flex-shrink-0" /></span>}
                              {userLabels.slice(0, 6).map(l => (
                                <span key={l.id} className="text-[10px] leading-none px-1.5 py-0.5 rounded-full max-w-[140px] truncate"
                                  style={{ background: l.color?.backgroundColor || "var(--rm-control)", color: l.color?.textColor || "inherit" }}>{l.name}</span>
                              ))}
                              {userLabels.length > 6 && <span className="text-[10px] opacity-70">+{userLabels.length - 6}</span>}
                           </div>
                        </div>
                      </div>
                    );
                })}

                {computed.groupedEmails[room] && (
                  <div className="flex justify-center my-4 w-full">
                    {state.msgStatusMessage ? (
                      <span className="text-xs text-faint font-medium px-3 py-1.5 bg-surface rounded-full border border-line">{state.msgStatusMessage}</span>
                    ) : state.isLoadingMore ? (
                      <span className="text-xs text-primary font-medium px-3 py-1.5 animate-pulse">過去のメッセージを読み込み中...</span>
                    ) : null}
                  </div>
                )}
              </div>

              {composer}

              {/* 吹き出しの長押しで開く、下からのメニュー（選択モードのアクションバーと同じ操作を1通に。選択も） */}
              {menuOpen && <Menu onClose={() => setMsgMenu(null)} items={menuOpen.items} label={`「${menuOpen.title}」の操作`} />}
              {moreMenu && <Menu onClose={() => setMoreMenu(null)} items={moreMenu} label={`${actions.roomDisplayName(room)}の操作`} />}
            </>
          ) : room ? (
            // リロード直後・タブ復元直後などデータ読み込み中は、
            // 「チャットを選択してください」ではなくメッセージ画面のUIを先に出す
            <>
              {renderHeader(room, false)}
              <div className="flex flex-1 items-center justify-center text-faint text-sm cursor-default">
                読み込み中...
              </div>
            </>
          ) : (
            <div className="flex flex-1 items-center justify-center text-faint font-bold cursor-default">
              左のリストからチャットを選択してください
            </div>
          )}
        </main>
  );
}
