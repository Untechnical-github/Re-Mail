"use client";

import { useEffect, useLayoutEffect, useRef, type MutableRefObject, type ReactNode, type TouchEvent } from "react";
import { smoothScrollBehavior } from "../lib/motion";
import type { MailAppHook } from "../hooks/useMailApp";
import { useScrollHide } from "../hooks/useScrollHide";
import { effectiveScrollHide } from "../lib/scrollHide";
import type { Email } from "../types/email";
import type { RoomKeyStr } from "../lib/roomKey";
import {
  HighlightText, ActionBar, BodyWithLinks, getFileIcon, formatFileSize,
  StarIcon, ImportantIcon, LabelIcon, WarningIcon, ReplyArrowIcon,
} from "./ui";
import { Avatar, Button, CheckMark, Chip, IconButton } from "./kit";
import { FindBar } from "./FindBar";
import { InlineAttachmentImage, VideoAttachmentChip } from "./AttachmentChips";
import { LinkPreviews } from "./LinkPreviews";
import { isMineEmail, getFindBarBoxKey } from "../lib/filterMatch";
import { isInVisibleBoxes, isHiddenEmail, isChatViewReady, BOX_LABELS } from "../lib/visibleBoxes";
import { emailsForChatTab } from "../lib/chatTabEmails";
import { isStarred } from "../lib/starred";
import { anyTalkScrollHide, bandScrollTop, talkBandsOf, talkScrollHideOf } from "../lib/talkBands";
import { useNavProgress } from "../hooks/useNavProgress";
import { isImportant, messageUserLabels } from "../lib/gmailLabels";
import { showsForwardChain, showsRecipients } from "../lib/mailMeta";
import { MailMetaLine } from "./MailMetaLine";
import { attachmentCacheKey } from "../lib/attachmentCache";
import { swipeAxis } from "../lib/accountTabs";
import { markProgrammaticDocumentScroll } from "../lib/scrollPosition";
import { LONG_PRESS_MS, movedBeyondSlop } from "../lib/chatListUi";
import { selectionInput } from "../lib/selectionInput";
import { showsTalkUnreadAccent, showsTalkUnreadBold } from "../lib/readSync";
import { mailBodyModeOf } from "../lib/syncedSettings";
import { cleanseBody } from "../lib/messageParse";
import { backSwipeEnd, backSwipeOffset, bubbleCornerClass, mailExcerpt, REPLY_TRIGGER, replySwipeEnd, replySwipeOffset, talkSwipeOwner } from "../lib/talkUi";

// 指を離したあと、吹き出し・画面が元の位置（または戻る先）へ滑る時間
const SETTLE_MS = 220;

const BackIcon = () => <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="w-6 h-6"><path d="M15 5l-7 7 7 7" /></svg>;
const SearchIcon = () => <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z" clipRule="evenodd" /></svg>;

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
export function TalkView({ app, lastMsgIdxRef, collapseCompose, subjectFindHighlight, bodyFindHighlight, composer, newUi = false, navHidden = false }: {
  app: MailAppHook;
  lastMsgIdxRef: MutableRefObject<number>;
  collapseCompose: () => void;
  subjectFindHighlight: string;
  bodyFindHighlight: string;
  composer: ReactNode;
  newUi?: boolean;
  navHidden?: boolean;
}) {
  const { auth, state, actions, computed } = app;
  const showForwardChain = showsForwardChain(state.commonMailSettings);
  const showRecipientsMeta = showsRecipients(state.commonMailSettings);
  // 開いているチャットのトークに出すメール：個人チャット・グループは全メール、ほかのタブはそのタブの対象メールだけ（lib/chatTabEmails.ts）。
  // 検索バーで今フォーカスしている一致箇所のメールは、タブの対象外でも出す（∧∨でそこへスクロールして見せるため。2026-12-17）
  const findTargetId = state.findBarOpen && state.findBarMatchIndex >= 0 ? computed.findBarMatches[state.findBarMatchIndex]?.id : undefined;
  // 検索バーで一致したメールは、本文が省略・非表示・折りたたみでも本文すべてを出す（一致箇所を見せるため）
  const findMatchedIds = new Set(state.findBarOpen ? computed.findBarMatches.map((m: { id: string }) => m.id) : []);
  const chatEmails = (() => {
    if (!state.selectedSender) return [];
    const all = computed.groupedEmails[state.selectedSender] || [];
    const list = emailsForChatTab(computed.tabEmailFilter(state.activeChatTab), all);
    if (!findTargetId || list.some(e => e.id === findTargetId)) return list;
    const target = all.find(e => e.id === findTargetId);
    if (!target) return list;
    return [...list, target].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
  })();

  // ∧∨（前へ／次へ）でフォーカスが移ったら、その一致箇所（オレンジの強調）が画面中央に来るようスクロールする。
  // 読み込みボタンで出すメールは描画が1回遅れることがあるため、見つかるまで少し待って探し直す（2026-12-17）
  useEffect(() => {
    if (!state.findBarOpen || state.findBarMatchIndex < 0) return;
    let cancelled = false;
    const timers: ReturnType<typeof setTimeout>[] = [];
    const tryScroll = (attempt: number) => {
      if (cancelled) return;
      const mark = document.querySelector('mark[data-find-active="true"]');
      if (mark) {
        mark.scrollIntoView({ behavior: smoothScrollBehavior(), block: "center" });
        return;
      }
      if (attempt < 6) timers.push(setTimeout(() => tryScroll(attempt + 1), 50));
    };
    const raf = requestAnimationFrame(() => requestAnimationFrame(() => tryScroll(0)));
    return () => { cancelled = true; cancelAnimationFrame(raf); timers.forEach(clearTimeout); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- フォーカスの移動と、読み込みボタンで出したときだけ追う
  }, [state.findBarOpen, state.findBarMatchIndex, state.revealedCrossPrompts]);
  // スマホの新しいUIは文書自体をスクロールさせる（Safari のツールバーを隠すため。2026-12-18）。
  // 入力欄の上下は HomePage の --rm-nav-progress と globals.css の .rm-sticky-footer で行う
  const [scrollHide] = useScrollHide();
  const documentScroll = effectiveScrollHide(scrollHide, newUi, state.isMobile).documentScroll;
  // メッセージ画面の上の帯（設定で選ぶ。lib/talkBands.ts）と、スクロールでまとめて隠すときの状態（チャットを替えたら出し直す）
  const bands = talkBandsOf(state.uiPrefs);
  const talkUnreadBold = showsTalkUnreadBold(state.commonMailSettings, state.uiPrefs);
  const talkUnreadAccent = showsTalkUnreadAccent(state.commonMailSettings, state.uiPrefs);
  const hasBands = (bands.starred && computed.starredMsgsInChat.length > 0) || (bands.important && computed.importantMsgsInChat.length > 0) || (bands.labels && computed.labelBandInChat.length > 0);
  // スクロールで帯・ヘッダー・入力欄を隠す・出すは、タブバー・ナビゲーションバーと同じ共通の仕組み（useNavProgress）でスクロール量に1対1で追随する。
  // 1つの進み具合で、設定で隠すことにしたものだけを動かす（入力欄・帯は設定の「メッセージ」の「スクロールで隠す」、ヘッダーは「共通」の「ヘッダー」。lib/talkBands.ts の talkScrollHideOf）。
  // 文書スクロール（スマホ）は場所を残したままずらし、枠内スクロール（PC）は高さも詰める（2026-12-21 本人指示）
  const talkHide = talkScrollHideOf(state.uiPrefs, scrollHide.homeHeader);
  const anyTalkHide = anyTalkScrollHide(talkHide);
  // 選択モード中はアクションバーをヘッダーの下に重ねるので、ヘッダーは隠さない（ホームのタブバーと同じ）
  const selecting = state.selectionMode !== "none";
  const bandsRef = useRef<HTMLDivElement>(null);
  const headWrapRef = useRef<HTMLDivElement>(null);
  const composerWrapRef = useRef<HTMLDivElement>(null);
  const bandPrevRef = useRef(0);
  // wrap の中身（inner）を進み具合の分だけ dir の向き（-1 上・1 下）へずらす。collapse のときは wrap の高さも詰める。
  // 半分以上引っ込んだら押せなくし、読み上げからも外す（ずらしを外したら元に戻す）
  const slideAway = (wrap: HTMLElement, inner: HTMLElement, progress: number, dir: -1 | 1, collapse: boolean, inertEl: HTMLElement) => {
    const h = inner.offsetHeight;
    inner.style.transform = progress > 0 ? `translate3d(0, ${dir * progress * h}px, 0)` : "";
    wrap.style.height = progress > 0 && collapse ? `${(1 - progress) * h}px` : "";
    wrap.style.overflow = progress > 0 && collapse ? "hidden" : "";
    const hidden = progress >= 0.5;
    inertEl.inert = hidden;
    if (hidden) inertEl.setAttribute("aria-hidden", "true"); else inertEl.removeAttribute("aria-hidden");
    return h;
  };
  const bandNav = useNavProgress((progress) => {
    const wrap = bandsRef.current;
    const inner = wrap?.firstElementChild as HTMLElement | null | undefined;
    if (wrap && inner) slideAway(wrap, inner, talkHide.bands ? progress : 0, -1, !documentScroll, wrap);
    // ヘッダー：上へ。文書スクロールでは、ヘッダーの下に貼り付けた検索・帯の枠もヘッダーの分だけ一緒に上へずらす
    const headWrap = headWrapRef.current;
    const head = headWrap?.firstElementChild as HTMLElement | null | undefined;
    if (headWrap && head) {
      const p = talkHide.header && !selecting ? progress : 0;
      const h = slideAway(headWrap, head, p, -1, !documentScroll, head);
      mainRef.current?.querySelectorAll<HTMLElement>("[data-talk-below-head]").forEach(el => {
        el.style.transform = p > 0 && documentScroll ? `translate3d(0, ${-p * h}px, 0)` : "";
      });
    }
    // 入力欄：下へ。入力中（入力欄の中にフォーカスがあるとき）は隠さない（入力している本文を見えなくしない）
    const composerWrap = composerWrapRef.current;
    const composerEl = composerWrap?.firstElementChild as HTMLElement | null | undefined;
    if (composerWrap && composerEl) {
      const typing = !!document.activeElement && composerWrap.contains(document.activeElement);
      slideAway(composerWrap, composerEl, talkHide.composer && !typing ? progress : 0, 1, !documentScroll, composerEl);
    }
  });
  const onBandScroll = (distance: number) => {
    const top = bandScrollTop(distance);
    bandNav.onScroll(bandPrevRef.current, top);
    bandPrevRef.current = top;
  };
  const labelCycleRef = useRef(new Map<string, number>());
  useEffect(() => {
    bandNav.cancel();
    bandPrevRef.current = 0;
    bandNav.apply(0);
  }, [state.selectedSender, hasBands, documentScroll, talkHide.bands, talkHide.header, talkHide.composer, selecting]); // eslint-disable-line react-hooks/exhaustive-deps -- bandNav の関数は ref と描画コールバックだけを使う
  useEffect(() => { labelCycleRef.current = new Map(); }, [state.selectedSender]);
  const scrollToMessage = (id: string | undefined) => {
    if (id) document.getElementById(`msg-${id}`)?.scrollIntoView({ behavior: smoothScrollBehavior(), block: "center" });
  };
  // 帯の行（文書スクロールのときは貼り付ける枠に、そうでないときはスクロール枠の上に置く）
  const renderBandRows = () => (
    <>
                  {bands.starred && computed.starredMsgsInChat.length > 0 && (
                    <div className="bg-surface border-b border-line px-3 py-1.5 flex gap-1.5 overflow-x-auto scrollbar-none items-center cursor-default">
                       <span title="スター"><StarIcon className="w-4 h-4 text-pin flex-shrink-0 mx-1" /></span>
                       {computed.starredMsgsInChat.map((m) => (
                          <Chip key={`star-${m.id}`} className="max-w-[200px]" onClick={(e) => { e.stopPropagation(); scrollToMessage(m.id); }}>
                             <span className="truncate">{m.subject || m.snippet}</span>
                          </Chip>
                       ))}
                    </div>
                  )}
                  {bands.important && computed.importantMsgsInChat.length > 0 && (
                    <div className="bg-surface border-b border-line px-3 py-1.5 flex gap-1.5 overflow-x-auto scrollbar-none items-center cursor-default">
                       <span title="重要"><ImportantIcon className="w-4 h-4 text-pin flex-shrink-0 mx-1" /></span>
                       {computed.importantMsgsInChat.map((m) => (
                          <Chip key={`important-${m.id}`} className="max-w-[200px]" onClick={(e) => { e.stopPropagation(); scrollToMessage(m.id); }}>
                             <span className="truncate">{m.subject || m.snippet}</span>
                          </Chip>
                       ))}
                    </div>
                  )}
                  {bands.labels && computed.labelBandInChat.length > 0 && (
                    <div className="bg-surface border-b border-line px-3 py-1.5 flex gap-1.5 overflow-x-auto scrollbar-none items-center cursor-default">
                       <span title="ラベル"><LabelIcon className="w-4 h-4 text-pin flex-shrink-0 mx-1" /></span>
                       {computed.labelBandInChat.map((l) => (
                          <Chip key={`label-${l.key}`} className="max-w-[200px]" onClick={(e) => {
                            e.stopPropagation();
                            const i = (labelCycleRef.current.get(l.key) ?? -1) + 1;
                            const next = i < l.messageIds.length ? i : 0;
                            labelCycleRef.current.set(l.key, next);
                            scrollToMessage(l.messageIds[next]);
                          }}>
                             <span className="truncate">{l.name}</span>
                             <span className="text-faint flex-shrink-0">{l.messageIds.length}</span>
                          </Chip>
                       ))}
                    </div>
                  )}
    </>
  );
  // 文書ごとスクロールするときの「スクロールしたらまとめて隠す」（最新のメール〔一番下〕からの距離で決める。枠内スクロールは onScroll で行う）
  useEffect(() => {
    if (!documentScroll || !anyTalkHide) return;
    const onScroll = () => {
      onBandScroll(document.documentElement.scrollHeight - window.scrollY - window.innerHeight);
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [documentScroll, anyTalkHide]); // eslint-disable-line react-hooks/exhaustive-deps -- onBandScroll は ref だけを使う
  void navHidden;
  const docScrollRef = useRef<{ room: string | null; height: number; nearBottom: boolean }>({ room: null, height: 0, nearBottom: true });
  useEffect(() => {
    if (!documentScroll) return;
    const onScroll = () => {
      docScrollRef.current.nearBottom = document.documentElement.scrollHeight - window.scrollY - window.innerHeight < 160;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [documentScroll]);
  // 開いたときは最新（いちばん下）から。古いメールが上に追加されたときは見ている位置を保ち、
  // 下の端を見ているときに新しいメール・画像で高さが伸びたら下端に追随する
  useLayoutEffect(() => {
    if (!documentScroll || !state.selectedSender) return;
    const height = document.documentElement.scrollHeight;
    const prev = docScrollRef.current;
    if (prev.room !== state.selectedSender) {
      docScrollRef.current = { room: state.selectedSender, height, nearBottom: true };
      markProgrammaticDocumentScroll(height);
      window.scrollTo(0, height);
      return;
    }
    if (height === prev.height) return;
    const delta = height - prev.height;
    prev.height = height;
    if (delta > 0 && window.scrollY < 240 && !prev.nearBottom) {
      markProgrammaticDocumentScroll(window.scrollY + delta);
      window.scrollBy(0, delta);
    } else if (prev.nearBottom) {
      markProgrammaticDocumentScroll(height);
      window.scrollTo(0, height);
    }
  });
  // 上の端に近づいたら古いメールを追加読み込みする（枠内スクロールの onScroll の代わり）
  const loadOlderRef = useRef({ isLoadingMore: state.isLoadingMore, msgStatusMessage: state.msgStatusMessage, actions });
  useEffect(() => { loadOlderRef.current = { isLoadingMore: state.isLoadingMore, msgStatusMessage: state.msgStatusMessage, actions }; });
  useEffect(() => {
    if (!documentScroll) return;
    const onScroll = () => {
      const st = loadOlderRef.current;
      if (window.scrollY < 50 && !st.isLoadingMore && !st.msgStatusMessage) st.actions.handleLoadMoreMessage();
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [documentScroll]);
  const inMsgSelection = state.selectionMode.startsWith("msg_");
  // 選択の仕組み（マウスがあれば左のチェック、無ければ長押し＋アバターのチェック。画面の幅では決めない。selectionInput.ts）
  const selectInput = selectionInput(state.hasMouse);
  // 吹き出しのスワイプ・長押しのメニュー・端からの戻るは、選択モード中は効かせない
  const gestures = state.selectionMode === "none";
  // メールの選択を外したら、選んでいた文字の選択も外す（次に選んだとき前の文字選択が残らないように。2026-12-19 本人指示）
  const wasInMsgSelectionRef = useRef(false);
  useEffect(() => {
    if (wasInMsgSelectionRef.current && !inMsgSelection && typeof window !== "undefined") window.getSelection()?.removeAllRanges();
    wasInMsgSelectionRef.current = inMsgSelection;
  }, [inMsgSelection]);
  // 吹き出しの文字を選べるか。タッチ端末では長押しを選択モードに使うので、選択モードの外では文字を選ばせない。
  // 選択モード中は長押しで選択を外さず、文字を選んでコピーできるようにする（2026-12-19 本人指示）。
  // iOS Safari は user-select:none・-webkit-touch-callout:none でも長押しで文字が選ばれることが多い（ブラウザの制約）
  const bubbleTextSelectable = !selectInput.longPress || inMsgSelection;

  const mainRef = useRef<HTMLElement>(null);
  const gestureRef = useRef<Gesture | null>(null);
  const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 長押し・スワイプのあとに来るクリックで、吹き出しの詳細・リンクを開かない（次に触れたときに解く）
  const suppressClickRef = useRef(false);
  // 吹き出しの長押し・右クリックのメニューは 2026-12-15 に廃止（長押しは選択モードに入るだけ。操作はアクションバー）
  useEffect(() => () => {
    if (longPressRef.current) clearTimeout(longPressRef.current);
    if (settleTimerRef.current) clearTimeout(settleTimerRef.current);
  }, []);

  const pushModalHistory = () => window.history.pushState({ action: "modal" }, "", window.location.href);
  // ---- 1通のメッセージの操作（選択モードのアクションバーと同じ処理。ui.tsx の ActionBar・useMailboxActions.ts の runAction） ----
  // 返信：アクションバーの「リプライ」と同じく、返信元の置き換え（返信／全員に返信の選択）まで行い、送信スペースを開く
  const replyTo = (msg: Email) => {
    actions.chooseReplyTarget(msg);
    actions.setComposeActive(true);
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
  // 長押し：メニューは出さず、そのまま選択モードに入る（長押ししたメッセージは選ばれた状態。2026-12-15）。
  // メッセージの選択モード中の長押しは選ぶ／外すをせず、ブラウザの文字の選択に任せる（2026-12-19 本人指示）
  const onLongPress = (msgId: string, bubbleEl: HTMLElement) => {
    // 文字の選択が始まっていたら、そちらに任せる
    if (hasTextSelectionIn(bubbleEl)) return;
    suppressClickRef.current = true;
    gestureRef.current = null;
    actions.enterSelectionMode("msg", msgId);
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
    if (bubbleEl && msgId && selectInput.longPress && !inMsgSelection && !selecting && !target.closest(INTERACTIVE)) {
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
      // 画面を右へ滑らせきってから、戻るボタンと同じ処理で戻る
      moveEl(main, g.width, true);
      settleTimerRef.current = setTimeout(() => { settleTimerRef.current = null; moveEl(main, 0, false); actions.exitChat(); }, SETTLE_MS);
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
  // PC（新しいUI・もともとのUIとも）はチャットを開いている間だけメッセージ画面に「＜」を置く（2026-12-18 本人指示）。
  // 選択モード・検索バーなど戻る状態があればまずそれを戻し、無ければメッセージ画面を閉じる。
  // 閉じたあと（チャット未選択の空の画面）には「＜」を出さない。スマホは従来どおり1回で一覧へ戻る
  // （行き先はブラウザの戻るでチャットから戻ったときと同じ。検索結果から開いたなら検索結果へ。useChatNavigation の exitChat）
  const onHeaderBack = () => {
    if (state.isMobile) { actions.exitChat(); return; }
    if (state.selectionMode !== "none") { actions.safeBack(); return; }
    if (state.findBarOpen) { actions.closeFindBar(); return; }
    if (state.selectedSender) actions.closeChat();
  };
  const renderHeader = (room: RoomKeyStr, full: boolean) => {
    const name = actions.roomDisplayName(room);
    const acct = actions.roomAccountEmail(room);
    const needsReauth = state.reauthNeededAccounts.includes(acct);
    const subtitle = (() => {
      if (!full) return null;
      // 相手のアドレスは返信の宛先と同じ決め方（roomPartner）。送ったメールしか無いチャットや、連携アカウントのアドレスを sendAs に持つアカウントで
      // 届いたメールを「自分のメール」と見て相手が見つからず、自分のアドレスだけが出ていた（2026-12-15 本番）
      try { return actions.getRoomAddress(room) || null; } catch { return null; }
    })();
    // 自分のアドレスが2つ以上あるアカウントでは、このチャットの自分のアドレスを小さく出す
    const showOwn = full && actions.ownAddressesFor(acct).length > 1;
    return (
      <header className={`flex items-center gap-1 pl-1 pr-1 rm-top-header flex-shrink-0 rm-glass border-b border-line cursor-default ${documentScroll ? "sticky top-0 z-30" : "z-10"}`} onClick={(e) => e.stopPropagation()}>
        {/* チャットを開いているメッセージ画面では「＜」を出す（スマホ・PC、新しいUI・もともとのUIとも。2026-12-18 本人指示） */}
        <IconButton label="戻る" onClick={onHeaderBack}><BackIcon /></IconButton>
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
          </>
        )}
      </header>
    );
  };

  const room = state.selectedSender;
  return (
        <main
          ref={mainRef}
          className={`${state.isMobile ? 'w-full' : 'flex-1 min-w-0'} flex flex-col bg-app relative cursor-pointer ${documentScroll ? 'min-h-[100lvh]' : ''}`}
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
          {/* メールがあるチャット・新規作成中の下書きチャット・手動で作ったメール0通のグループはトーク画面と入力欄を出す（visibleBoxes.ts の isChatViewReady） */}
          {room && isChatViewReady({
            emails: computed.groupedEmails[room],
            isDraft: state.draftChats.includes(room),
          }) ? (
            <>
              {/* ヘッダー：スクロールで隠すときに中身をずらす枠（文書スクロールでは箱を作らず、ヘッダーをそのまま上端に貼り付ける） */}
              <div ref={headWrapRef} className={documentScroll ? "contents" : "flex-shrink-0 z-10"}>{renderHeader(room, true)}</div>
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

              {state.findBarOpen && !documentScroll && <FindBar app={app} sticky={false} />}

              {/* スター・重要マーク・ラベルの帯（どれを出すかは設定。押すとそのメールへ動く。ラベルは押すたびに同じラベルの次に古いメールへ。lib/talkBands.ts）。
スクロールで隠す設定のときは、古いほうへスクロールした量に1対1で追随して引っ込め、戻したら出す（useNavProgress）。
                  文書ごとスクロールするとき（スマホ）は、トークの中の検索と一緒にヘッダーの下へ貼り付け（最新のメールから開くので、
                  流れに置くと一番上までスクロールしないと見えないため。2026-12-21 本人指示）、隠すときは場所を残したままヘッダーの下へ滑り込ませる
                  （場所を詰めるとメールの位置が動き、下端からの距離が変わって出し直しを繰り返すため）。枠内スクロール（PC）は高さも詰める */}
              {documentScroll && (state.findBarOpen || hasBands) && (
                <div data-talk-below-head className="sticky rm-below-header z-20">
                  {state.findBarOpen && <div className="relative z-10"><FindBar app={app} sticky={false} /></div>}
                  {hasBands && (
                    <div ref={bandsRef} data-talk-bands className="overflow-hidden"><div className="will-change-transform">{renderBandRows()}</div></div>
                  )}
                </div>
              )}
              {/* メッセージ選択のアクションバー：ヘッダーの下に重ねる（高さ0の枠。選択モードに入ってもメッセージが動かない）。
                  文書スクロールの貼り付ける枠より後に置き、同じ高さに貼り付いたとき上に重なるようにする */}
              <div className={`${documentScroll ? "sticky rm-below-header" : "relative"} h-0 z-20`}><ActionBar app={app} isChat={false} overlay="float" /></div>

              {!documentScroll && hasBands && (
                <div ref={bandsRef} data-talk-bands className="overflow-hidden"><div className="will-change-transform">{renderBandRows()}</div></div>
              )}

              <div
                key={room} // 宛先が変わるたびにスクロール枠を完全に作り直し、位置を一番下へリセットする
                data-talk-scroll
                data-document-scroll={documentScroll ? "1" : undefined}
                className={documentScroll
                  ? "flex-1 justify-end px-3 py-4 flex flex-col cursor-default"
                  : "flex-1 overflow-y-auto overflow-x-hidden px-3 pointer-fine:px-4 py-4 flex flex-col-reverse scrollbar-thin cursor-default"}
                // 横の指の動きは吹き出しの返信・端からの戻るに使う（縦のスクロールと拡大はブラウザのまま）
                style={{ touchAction: "pan-y pinch-zoom" }}
                onWheel={collapseCompose}
                onTouchMove={collapseCompose}
                onScroll={(e) => {
                  const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
                  if (anyTalkHide) {
                    onBandScroll(Math.abs(scrollTop));
                  }
                  if (scrollHeight - Math.abs(scrollTop) - clientHeight < 50 && !state.isLoadingMore && !state.msgStatusMessage) {
                    actions.handleLoadMoreMessage();
                  }
                }}
              >
                {chatEmails.length === 0 && (
                  <div className={`${documentScroll ? "min-h-[50dvh]" : "flex-1"} flex items-center justify-center text-faint text-sm cursor-default`}>
                    まだメッセージがありません。最初のメッセージを送信しましょう。
                  </div>
                )}
                {documentScroll && computed.groupedEmails[room] && (state.msgStatusMessage || state.isLoadingMore) && (
                  <div className="flex justify-center my-4 w-full">
                    {state.msgStatusMessage ? (
                      <span className="text-xs text-faint font-medium px-3 py-1.5 bg-surface rounded-full border border-line">{state.msgStatusMessage}</span>
                    ) : (
                      <span className="text-xs text-primary font-medium px-3 py-1.5 animate-pulse">過去のメッセージを読み込み中...</span>
                    )}
                  </div>
                )}
                {(documentScroll ? [...chatEmails].reverse() : chatEmails).map((email) => {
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
                    // 選択モード中もアバターは消さない。スマホは選んだものだけチェックに変え、PCはアバターのまま左にチェックを出す（2026-12-17）
                    const partnerAvatar = !isMe && <Avatar name={senderName} selected={selectInput.avatarCheck && inMsgSelection && isSelected} className="w-8 h-8 text-sm mb-6" />;

                    // 表示中の場所（受信箱＋送信済み）のメールか。ほかの場所のメールは、読み込みボタンを押すまで中身を出さない
                    // 「完全に非表示」の場所のメールは、出さず読み込みボタンも出さない（共通設定。README §13.2）
                    // アーカイブ・迷惑メール・ゴミ箱タブでは、表示設定にかかわらずその場所のメールを直接出す
                    // 検索バーの場所でアーカイブ・迷惑・ゴミ箱を選んだときは、その場所のメールを設定（ボタン読み込み・完全に非表示）にかかわらず本文まで出す（2026-12-18）
                    const boxKeyOfEmail = getFindBarBoxKey(email);
                    const shownByFind = state.findBarOpen && (boxKeyOfEmail === "archive" || boxKeyOfEmail === "spam" || boxKeyOfEmail === "trash") && !!state.findBarBoxFilter[boxKeyOfEmail];
                    const inBoxTab = state.activeChatTab === "archive" || state.activeChatTab === "spam" || state.activeChatTab === "trash";
                    if (!inBoxTab && email.id !== findTargetId && !shownByFind && isHiddenEmail({ ...email, accountId: mailAccount }, state.visibleBoxes)) return null;
                    const isCurrentBox = inBoxTab || isInVisibleBoxes({ ...email, accountId: mailAccount }, state.visibleBoxes);
                    // 場所の名前（色分けは廃止した。場所は文字で出す）
                    const boxName = BOX_LABELS[getFindBarBoxKey(email)];

                    if (!isCurrentBox && !shownByFind && !state.revealedCrossPrompts.includes(email.id)) {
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

                    // 場所は、読み込みボタンで出したほかの場所のメールだけ文字で出す（選択中には出さない。2026-12-17）
                    const showBoxName = !isCurrentBox;

                    const msgIdx = chatEmails.indexOf(email);
                    // 「メールの本文」が省略：件名と抜粋だけ、非表示：件名だけ（本文と同じ大きさ）。どちらもタップで本文を取ってモーダルで開く（折りたたみは使わない）
                    const bodyMode = mailBodyModeOf(state.commonMailSettings);
                    const bodyRevealed = state.shownBodyIds.includes(email.id); // 検索結果から開いたメールは本文を出す
                    const findMatched = findMatchedIds.has(email.id);
                    const showBody = bodyMode === "show" || bodyRevealed || findMatched || shownByFind;
                    const subjectOnly = bodyMode === "hidden" && !showBody;
                    const isCollapsed = showBody && !findMatched && state.collapseLinesCount !== null && !state.expandedMsgIds.includes(email.id);
                    // 「返信先」チップ用: このメッセージがどのメッセージへの返信かを解決する
                    const replyTarget = (email.replyToId || email.inReplyTo)
                      ? computed.allUniqueEmails.find((e) => (email.replyToId && e.id === email.replyToId) || (email.inReplyTo && e.messageIdHeader === email.inReplyTo))
                      : null;
                    const displaySubject = (email.subject || "").trim();
                    const hasVisibleSubject = !!displaySubject;
                    const shownText = subjectOnly ? "" : showBody ? email.body : mailExcerpt(email, t => cleanseBody(t, !!email.isForward));
                    const hasBody = !!shownText && !!shownText.trim();
                    // スター・重要マーク・Gmail のラベル（README §14.4）。ラベルの名前はそのアカウントのラベルの一覧から
                    const userLabels = messageUserLabels(email, state.labelsByAccount[email.accountId || auth.session?.user?.email || ""]?.labels);
                    const starred = isStarred(email);
                    const important = isImportant(email);
                    const hasMarks = starred || important || userLabels.length > 0;
                    // チェックはマウスのある端末だけ左に出す（押すと選択モードに入る）。マウスの無い端末（スマホ・タブレット）はアバターをチェックに変える（自分の吹き出しは左端に重ねて出し、位置を動かさない）
                    const showCheck = selectInput.checkbox;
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
                        {/* 自分の吹き出しにはアバターが無いので、マウスの無い端末で選んだときだけ左端にチェックの丸を重ねる（場所を取らないので吹き出しは動かない） */}
                        {selectInput.avatarCheck && inMsgSelection && isSelected && isMe && (
                          <span className="absolute left-0 top-1/2 -translate-y-1/2 pointer-events-none"><Avatar name={senderName} selected className="w-8 h-8 text-sm" /></span>
                        )}

                        <div data-bubble-id={email.id} className={`flex flex-col max-w-[78%] min-w-0 ${isMe ? 'items-end' : 'items-start'} ${bubbleTextSelectable ? '' : 'select-none [-webkit-touch-callout:none]'}`}
                          // タッチ端末の選択モードの外では、長押しで標準のメニュー・文字の選択を出さない（右クリックのある PC は変えない）
                          onContextMenu={bubbleTextSelectable ? undefined : (e) => { if (!(e.target as Element).closest(INTERACTIVE)) e.preventDefault(); }}>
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
                              className={`px-3.5 py-2.5 max-w-full text-[0.9375rem] pointer-coarse:text-base leading-relaxed whitespace-pre-wrap ${bubbleTextSelectable ? 'select-text' : ''} transition-[box-shadow,transform] cursor-pointer ${bubbleCornerClass(isMe)} ${email.labelIds?.includes("UNREAD") ? `${talkUnreadBold ? 'font-semibold' : ''} ${talkUnreadAccent ? 'ring-2 ring-inset ring-primary' : ''}` : ''} ${isSelected ? 'ring-2 ring-fg ring-offset-2 ring-offset-app' : ''} ${isMe ? 'bg-primary text-white' : 'bg-bubble text-fg'}`}
                              style={{ wordBreak: 'break-word', overflowWrap: 'anywhere' }}
                              onClick={(e) => {
                                e.stopPropagation();
                                if (isActionGrayedOut) return;
                                if (inMsgSelection) {
                                  // 長押しで文字を選んだあとのクリックでは選択を外さない（2026-12-19）
                                  if (hasTextSelectionIn(e.currentTarget)) return;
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
                              {hasVisibleSubject && !subjectOnly && (
                                <div className={`font-bold text-[0.8125rem] leading-snug mb-1 ${hasBody ? `pb-1 mb-1.5 border-b ${isMe ? 'border-white/30' : 'border-line'}` : ''} ${isMe ? 'text-white/90' : 'text-fg-2'}`}><HighlightText text={displaySubject} highlight={subjectFindHighlight} field="subject" activeField={activeFindField} activeIndex={activeFindIndex} /></div>
                              )}
                              <div
                                style={isCollapsed && state.collapseLinesCount ? {
                                  display: '-webkit-box',
                                  WebkitLineClamp: state.collapseLinesCount,
                                  WebkitBoxOrient: 'vertical',
                                  overflow: 'hidden',
                                } : undefined}
                              >
                                {subjectOnly ? (
                                  <span>{hasVisibleSubject ? <HighlightText text={displaySubject} highlight={subjectFindHighlight} field="subject" activeField={activeFindField} activeIndex={activeFindIndex} /> : "(件名なし)"}</span>
                                ) : hasVisibleSubject || hasBody ? (
                                  <BodyWithLinks text={shownText || ""} highlight={bodyFindHighlight} htmlLinks={showBody ? email.htmlLinks : undefined} field="body" activeField={activeFindField} activeIndex={activeFindIndex} />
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
                           {/* 吹き出しの下に小さく：スター・重要マーク・ラベル・差出人（相手）・日時・場所・宛先の表示 */}
                           <div className={`flex flex-wrap items-center gap-x-1.5 gap-y-1 mt-1 mx-2 text-[11px] text-muted select-none ${isMe ? 'justify-end' : 'justify-start'}`}>
                              {/* スター・重要マーク・ラベルは先頭に。相手のメールはアバターの下（差出人名の左）から並べ、印が短いときは差出人名の位置を変えない（2026-12-19 本人指示） */}
                              {hasMarks && (
                                <span className={`flex flex-wrap items-center gap-x-1.5 gap-y-1 ${isMe ? '' : '-ml-12 min-w-[42px]'}`}>
                                  {starred && <span title="スター"><StarIcon className="w-3.5 h-3.5 text-pin flex-shrink-0" /></span>}
                                  {important && <span title="重要"><ImportantIcon className="w-3.5 h-3.5 text-pin flex-shrink-0" /></span>}
                                  {userLabels.slice(0, 6).map(l => (
                                    <span key={l.id} className="text-[10px] leading-none px-1.5 py-0.5 rounded-full max-w-[140px] truncate"
                                      style={{ background: l.color?.backgroundColor || "var(--rm-control)", color: l.color?.textColor || "inherit" }}>{l.name}</span>
                                  ))}
                                  {userLabels.length > 6 && <span className="text-[10px] opacity-70">+{userLabels.length - 6}</span>}
                                </span>
                              )}
                              {!isMe && <span className="font-bold text-fg-3">{senderName}</span>}
                              <span className="tabular-nums">{dateText}</span>
                              {showBoxName && <span className="px-1.5 rounded-full bg-sunken text-fg-3">{boxName}</span>}
                           </div>
                           {/* メールの表示（共通設定・既定オフ。2026-12-22 本人指示で時間の横から差出人名の下へ移し、転送元を足した）：転送元と To/Cc/Bcc（MailMetaLine.tsx） */}
                           {(showForwardChain || showRecipientsMeta) && (
                             <MailMetaLine email={email} isMe={isMe} myAddresses={actions.myAddressesFor(mailAccount)}
                               myName={mailAccount.toLowerCase() === (auth.session?.user?.email || "").toLowerCase() ? auth.session?.user?.name || undefined : (state.linkedAccountProfiles as Record<string, { name?: string }> | undefined)?.[mailAccount]?.name}
                               showForward={showForwardChain} showRecipients={showRecipientsMeta} />
                           )}
                        </div>
                      </div>
                    );
                })}

                {!documentScroll && computed.groupedEmails[room] && (
                  <div className="flex justify-center my-4 w-full">
                    {state.msgStatusMessage ? (
                      <span className="text-xs text-faint font-medium px-3 py-1.5 bg-surface rounded-full border border-line">{state.msgStatusMessage}</span>
                    ) : state.isLoadingMore ? (
                      <span className="text-xs text-primary font-medium px-3 py-1.5 animate-pulse">過去のメッセージを読み込み中...</span>
                    ) : null}
                  </div>
                )}
              </div>

              {/* 入力欄：スクロールで隠すときに中身をずらす枠（文書スクロールでは箱を作らず、入力欄をそのまま下端に貼り付ける。
                  設定を切り替えても枠の形は変えず、入力中の本文を作り直さない。引っ込みかけのところを押して入力を始めたら、すぐ全部出す） */}
              <div ref={composerWrapRef} className={documentScroll ? "contents" : undefined}
                onFocusCapture={() => {
                  const el = composerWrapRef.current?.firstElementChild as HTMLElement | null | undefined;
                  if (composerWrapRef.current && el) slideAway(composerWrapRef.current, el, 0, 1, !documentScroll, el);
                }}>{composer}</div>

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
            // チャット未選択の空の画面にはヘッダーも「＜」も出さない（PCの新しいUI・もともとのUIとも。2026-12-18 本人指示）
            <div className="flex flex-1 items-center justify-center text-faint font-bold cursor-default">
              左のリストからチャットを選択してください
            </div>
          )}
        </main>
  );
}
