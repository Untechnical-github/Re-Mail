"use client";

import { useCallback, useEffect, useRef, type MutableRefObject, type ReactNode, type TouchEvent } from "react";
import { smoothScrollBehavior } from "../lib/motion";
import { isFindKey } from "../lib/shortcutKeys";
import type { MailAppHook } from "../hooks/useMailApp";
import { useScrollHide } from "../hooks/useScrollHide";
import { useOverlayInset } from "../hooks/useOverlayInset";
import type { Email } from "../types/email";
import type { RoomKeyStr } from "../lib/roomKey";
import {
  HighlightText, ActionBar, BodyWithLinks, getFileIcon, formatFileSize,
  StarIcon, ImportantIcon, LabelIcon, ReplyArrowIcon,
  ForwardArrowIcon, ReadIcon, FolderIcon, ArchiveIcon, UnarchiveIcon, TrashIcon,
} from "./ui";
import { Avatar, Button, CHOICE_HIT, CheckMark, Chip, IconButton } from "./kit";
import { FindBar } from "./FindBar";
import { ScrollArrows } from "./ScrollArrows";
import { InlineAttachmentImage, VideoAttachmentChip } from "./AttachmentChips";
import { LinkPreviews } from "./LinkPreviews";
import { Translatable, TranslateControl, translationKey, useTranslateLang } from "./Translate";
import { UnsubscribeButton } from "./Unsubscribe";
import { pickUnsubscribe } from "../lib/unsubscribe";
import { subjectWithTranslation } from "../lib/translate";
import { InviteSlot } from "./InviteCard";
import { getFindBarBoxKey } from "../lib/filterMatch";
import { bubbleSideOf } from "../lib/groupEmails";
import { compareNewestFirst } from "../lib/mailOrder";
import { isInVisibleBoxes, isHiddenEmail, isChatViewReady, BOX_LABELS } from "../lib/visibleBoxes";
import { emailsForChatTab } from "../lib/chatTabEmails";
import { isStarred } from "../lib/starred";
import { anyTalkScrollHide, bandScrollTop, talkBandsOf, talkScrollHideOf } from "../lib/talkBands";
import { useNavProgress } from "../hooks/useNavProgress";
import { useWheelSlide } from "../hooks/useWheelSlide";
import { isImportant, messageUserLabels } from "../lib/gmailLabels";
import { showsRecipients } from "../lib/mailMeta";
import { chipFieldsShown, chipLines, splitForwardHeaders } from "../lib/mailChip";
import { MailChip, ReplyChip } from "./MailChip";
import { MailMetaLine } from "./MailMetaLine";
import { attachmentCacheKey } from "../lib/attachmentCache";
import { swipeAxis } from "../lib/accountTabs";
import { LONG_PRESS_MS, movedBeyondSlop } from "../lib/chatListUi";
import { selectionInput } from "../lib/selectionInput";
import { isReadSyncOn, showsTalkUnreadAccent, showsTalkUnreadBold } from "../lib/readSync";
import { DEFAULT_MEDIA, DEFAULT_MSG_SWIPE, type MsgSwipeAction } from "../lib/uiPrefs";
import { mailBodyModeOf } from "../lib/syncedSettings";
import { cleanseBody } from "../lib/messageParse";
import { adjacentRoom, backSwipeEnd, backSwipeOffset, bubbleCornerClass, chatMoveEnd, chatMoveOffset, mailExcerpt, msgSwipeAct, msgSwipeEnd, msgSwipeOffset, REPLY_TRIGGER, talkSwipeOwnerFor, type MsgSwipeAct } from "../lib/talkUi";
import { canForward } from "../lib/replyCompose";

// 指を離したあと、吹き出し・画面が元の位置（または戻る先）へ滑る時間
const SETTLE_MS = 220;

const BackIcon = () => <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.2" strokeLinecap="round" strokeLinejoin="round" className="w-6 h-6"><path d="M15 5l-7 7 7 7" /></svg>;
const SearchIcon = () => <svg aria-hidden="true" xmlns="http://www.w3.org/2000/svg" className="h-6 w-6" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z" clipRule="evenodd" /></svg>;

// 指の動き（長押し。設定の「ジェスチャー」が「チャットを移動」なら左端からの右スワイプ＝一覧へ戻る・ほかの横スワイプ＝前後のチャットへ、
// 「メッセージを操作」なら吹き出しの右・左スワイプ＝選んだ操作）の途中の値。
// 指の動きごとに描き直さないよう、吹き出し・画面は DOM の style を直接動かす
type Gesture = {
  x: number; y: number; left: number; width: number; axis: "x" | "y" | null; owner: "back" | "chat" | "msg" | null;
  lastX: number; lastT: number; velocity: number; offset: number;
  bubbleEl: HTMLElement | null; msgId: string | null; canReply: boolean;
  // チャットを移動：指を置いた所で使えるか（入力欄・横にスクロールできる中身・文字の選択中は使わない）と、移る先（横に決まったときに決める）
  canMoveChat: boolean; rooms: { prev: RoomKeyStr | null; next: RoomKeyStr | null } | null;
  // メッセージを操作のとき、そのメールで右・左へのスライドで行う操作（横に決まったときに決める）
  acts: { right: MsgSwipeAct | null; left: MsgSwipeAct | null } | null;
};

// メッセージを操作で吹き出しの後ろに出す印（選択モードのアクションバーのボタンと同じアイコン）
// 固定バーの1行。横に見切れたら、タブバーと同じ左右の矢印（ScrollArrows）で少しずつ滑らせる（マウスのある端末だけ。2026-12-23 本人指示）
function BandRow({ hasMouse, contentKey, children }: { hasMouse: boolean; contentKey: string; children: ReactNode }) {
  const ref = useRef<HTMLDivElement>(null);
  return (
    <div className="relative bg-surface border-b border-line cursor-default">
      <div ref={ref} className="px-3 py-1.5 flex gap-1.5 overflow-x-auto scrollbar-none items-center">{children}</div>
      <ScrollArrows scrollerRef={ref} enabled={hasMouse} contentKey={contentKey} />
    </div>
  );
}
function msgSwipeIcon(choice: MsgSwipeAction, archiveTab: boolean) {
  const c = "w-4 h-4";
  if (choice === "none") return null;
  if (choice === "forward") return <ForwardArrowIcon className={c} />;
  if (choice === "reply") return <ReplyArrowIcon className={c} />;
  if (choice === "read") return <ReadIcon className={c} />;
  if (choice === "star") return <StarIcon className={c} filled={false} />;
  if (choice === "important") return <ImportantIcon className={c} filled={false} />;
  if (choice === "labels") return <LabelIcon className={c} />;
  if (choice === "move") return <FolderIcon className={c} />;
  if (choice === "archive") return archiveTab ? <UnarchiveIcon className={c} /> : <ArchiveIcon className={c} />;
  return <TrashIcon className={c} />;
}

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
export function TalkView({ app, lastMsgIdxRef, collapseCompose, subjectFindHighlight, bodyFindHighlight, composer, navHidden = false, newUi = false }: {
  app: MailAppHook;
  lastMsgIdxRef: MutableRefObject<number>;
  collapseCompose: () => void;
  subjectFindHighlight: string;
  bodyFindHighlight: string;
  composer: ReactNode;
  navHidden?: boolean;
  newUi?: boolean;
}) {
  const { auth, state, actions, computed } = app;
  const showRecipientsMeta = showsRecipients(state.commonMailSettings);
  // 返信チップ・転送チップに出す項目（設定の「チップの表示」。lib/mailChip.ts）
  const chipFields = chipFieldsShown(state.uiPrefs);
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
    return [...list, target].sort(compareNewestFirst);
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
  // スクロールはメッセージ一覧の枠の中だけ（スマホ・PC とも。2026-12-22 本人指示で文書スクロールをやめた）。
  // 上のヘッダー・検索・帯と下の入力欄は枠に浮かせ（高さは useOverlayInset が測る）、メッセージはその裏まで広げる
  const [scrollHide] = useScrollHide();
  const topBarsRef = useOverlayInset("--rm-inset-top");
  const bottomBarRef = useOverlayInset("--rm-inset-bottom");
  // メッセージ画面の上の帯（設定で選ぶ。lib/talkBands.ts）と、スクロールでまとめて隠すときの状態（チャットを替えたら出し直す）
  const bands = talkBandsOf(state.uiPrefs);
  const talkUnreadBold = showsTalkUnreadBold(state.commonMailSettings, state.uiPrefs);
  const talkUnreadAccent = showsTalkUnreadAccent(state.commonMailSettings, state.uiPrefs);
  const hasBands = (bands.starred && computed.starredMsgsInChat.length > 0) || (bands.important && computed.importantMsgsInChat.length > 0) || (bands.labels && computed.labelBandInChat.length > 0);
  // スクロールで帯・ヘッダー・入力欄を隠す・出すは、タブバー・ナビゲーションバーと同じ共通の仕組み（useNavProgress）でスクロール量に1対1で追随する。
  // 1つの進み具合で、設定で隠すことにしたものだけを動かす（入力欄・帯は設定の「メッセージ」の「スクロールで隠す」、ヘッダーは「共通」の「ヘッダー」。lib/talkBands.ts の talkScrollHideOf）。
  // どれも枠に浮かせたまま位置（transform）だけで動かし、高さは変えない（メッセージはバーの裏に潜り込む。2026-12-22 本人指示）
  const talkHide = talkScrollHideOf(state.uiPrefs, scrollHide.homeHeader);
  const anyTalkHide = anyTalkScrollHide(talkHide);
  // 選択モード中はアクションバーをヘッダーの下に重ねるので、ヘッダーは隠さない（ホームのタブバーと同じ）
  const selecting = state.selectionMode !== "none";
  const bandsRef = useRef<HTMLDivElement>(null);
  const headWrapRef = useRef<HTMLDivElement>(null);
  const composerWrapRef = useRef<HTMLDivElement | null>(null);
  const composerWrapCb = useCallback((el: HTMLDivElement | null) => { composerWrapRef.current = el; bottomBarRef(el); }, [bottomBarRef]);
  const bandPrevRef = useRef(0);
  // inner を進み具合の分だけ dir の向き（-1 上・1 下）へずらす（transform だけ。高さは変えない）。
  // 半分以上引っ込んだら押せなくし（隠れて空いた所は下のメッセージを押せる）、読み上げからも外す（ずらしを外したら元に戻す）
  const slideAway = (inner: HTMLElement, progress: number, dir: -1 | 1, inertEl: HTMLElement) => {
    const h = inner.offsetHeight;
    inner.style.transform = progress > 0 ? `translate3d(0, ${dir * progress * h}px, 0)` : "";
    const hidden = progress >= 0.5;
    inertEl.inert = hidden;
    inertEl.style.pointerEvents = hidden ? "none" : "";
    if (hidden) inertEl.setAttribute("aria-hidden", "true"); else inertEl.removeAttribute("aria-hidden");
    return h;
  };
  const bandNav = useNavProgress((progress) => {
    const wrap = bandsRef.current;
    const inner = wrap?.firstElementChild as HTMLElement | null | undefined;
    if (wrap && inner) slideAway(inner, talkHide.bands ? progress : 0, -1, wrap);
    // ヘッダー：上へ。ヘッダーの下に浮かせた検索・帯の枠もヘッダーの分だけ一緒に上へずらす
    const headWrap = headWrapRef.current;
    const head = headWrap?.firstElementChild as HTMLElement | null | undefined;
    if (headWrap && head) {
      const p = talkHide.header && !selecting ? progress : 0;
      const h = slideAway(head, p, -1, head);
      mainRef.current?.querySelectorAll<HTMLElement>("[data-talk-below-head]").forEach(el => {
        el.style.transform = p > 0 ? `translate3d(0, ${-p * h}px, 0)` : "";
      });
    }
    // 入力欄：下へ。入力中（入力欄の中にフォーカスがあるとき）は隠さない（入力している本文を見えなくしない）
    const composerWrap = composerWrapRef.current;
    const composerEl = composerWrap?.firstElementChild as HTMLElement | null | undefined;
    if (composerWrap && composerEl) {
      const typing = !!document.activeElement && composerWrap.contains(document.activeElement);
      slideAway(composerEl, talkHide.composer && !typing ? progress : 0, 1, composerEl);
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
  }, [state.selectedSender, hasBands, talkHide.bands, talkHide.header, talkHide.composer, selecting]); // eslint-disable-line react-hooks/exhaustive-deps -- bandNav の関数は ref と描画コールバックだけを使う
  useEffect(() => { labelCycleRef.current = new Map(); }, [state.selectedSender]);
  // Ctrl/⌘+F：メッセージ画面を開いている間は、ブラウザ標準の検索ではなくこの画面の検索（検索ボタンと同じ）を出す。
  // 開いている間は押し直しで検索欄へ戻る。モーダルが前面にあるときは標準のまま
  const hasChat = !!state.selectedSender;
  const hasModal = !!state.modal;
  const findBarOpenRef = useRef(state.findBarOpen);
  useEffect(() => { findBarOpenRef.current = state.findBarOpen; }, [state.findBarOpen]);
  const actionsRef = useRef(actions);
  useEffect(() => { actionsRef.current = actions; });
  useEffect(() => {
    if (!hasChat || hasModal) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isFindKey(e)) return;
      e.preventDefault();
      if (!findBarOpenRef.current) actionsRef.current.openFindBar();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [hasChat, hasModal]);
  const scrollToMessage = (id: string | undefined) => {
    if (id) document.getElementById(`msg-${id}`)?.scrollIntoView({ behavior: smoothScrollBehavior(), block: "center" });
  };
  // 帯の行（ヘッダーの下に浮かせた枠に置く）
  const renderBandRows = () => (
    <>
                  {bands.starred && computed.starredMsgsInChat.length > 0 && (
                    <BandRow hasMouse={state.hasMouse} contentKey={computed.starredMsgsInChat.map((m) => m.id).join(",")}>
                       <span title="スター"><StarIcon className="w-4 h-4 text-pin flex-shrink-0 mx-1" /></span>
                       {computed.starredMsgsInChat.map((m) => (
                          <Chip key={`star-${m.id}`} className="max-w-[200px]" onClick={(e) => { e.stopPropagation(); scrollToMessage(m.id); }}>
                             <span className="truncate">{m.subject || m.snippet}</span>
                          </Chip>
                       ))}
                    </BandRow>
                  )}
                  {bands.important && computed.importantMsgsInChat.length > 0 && (
                    <BandRow hasMouse={state.hasMouse} contentKey={computed.importantMsgsInChat.map((m) => m.id).join(",")}>
                       <span title="重要"><ImportantIcon className="w-4 h-4 text-pin flex-shrink-0 mx-1" /></span>
                       {computed.importantMsgsInChat.map((m) => (
                          <Chip key={`important-${m.id}`} className="max-w-[200px]" onClick={(e) => { e.stopPropagation(); scrollToMessage(m.id); }}>
                             <span className="truncate">{m.subject || m.snippet}</span>
                          </Chip>
                       ))}
                    </BandRow>
                  )}
                  {bands.labels && computed.labelBandInChat.length > 0 && (
                    <BandRow hasMouse={state.hasMouse} contentKey={computed.labelBandInChat.map((l) => `${l.key}${l.messageIds.length}`).join(",")}>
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
                    </BandRow>
                  )}
    </>
  );
  void navHidden;
  const inMsgSelection = state.selectionMode.startsWith("msg_");
  // 選択の仕組み（マウスがあれば左のチェック、無ければ長押し＋アバターのチェック。画面の幅では決めない。selectionInput.ts）
  const selectInput = selectionInput(state.hasMouse);
  // 吹き出しのスワイプ・長押しのメニュー・端からの戻るは、選択モード中は効かせない
  const gestures = state.selectionMode === "none";
  // 横スライドの動作（設定のメッセージの「ジェスチャー」。既定はチャットを移動＝前後のチャットへ・左端から一覧へ戻る。2026-12-23）
  const talkSwipe = state.uiPrefs.talkSwipe ?? "chat";
  const msgSwipeRight = state.uiPrefs.swipeMsgRight ?? DEFAULT_MSG_SWIPE.right;
  const msgSwipeLeft = state.uiPrefs.swipeMsgLeft ?? DEFAULT_MSG_SWIPE.left;
  const mediaMode = state.uiPrefs.media || DEFAULT_MEDIA;
  // 翻訳（共通設定。既定はオフで、オフのときは何も描かず、何もつながない。README §13.21）
  const translateMode = state.uiPrefs.translate;
  const translateLang = useTranslateLang(state.uiPrefs.translateLang);
  // メールの選択を外したら、選んでいた文字の選択も外す（次に選んだとき前の文字選択が残らないように。2026-12-19 本人指示）
  const wasInMsgSelectionRef = useRef(false);
  useEffect(() => {
    if (wasInMsgSelectionRef.current && !inMsgSelection && typeof window !== "undefined") window.getSelection()?.removeAllRanges();
    wasInMsgSelectionRef.current = inMsgSelection;
  }, [inMsgSelection]);
  // 吹き出しの文字を選べるか。タッチ端末では長押しを選択モードに使うので、選択モードの外では文字を選ばせない。
  // 選択モード中は長押しで選択を外さず、文字を選んでコピーできるようにする（2026-12-19 本人指示）。
  // iOS Safari は user-select:none・-webkit-touch-callout:none でも長押しで文字が選ばれることが多い（ブラウザの制約）
  // PC（マウスのある端末）も同じく、メールを選ぶ前（選択モードの外）は文字を選ばせない（2026-12-23 本人指示）
  const bubbleTextSelectable = inMsgSelection;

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
  // 吹き出しの後ろの印（左端＝右へスライドしたとき、右端＝左へスライドしたとき）を、スライドの進み具合だけ出す
  const showReplyHint = (bubbleEl: HTMLElement | null, progress: number, side: "left" | "right" = "left") => {
    const hint = bubbleEl?.parentElement?.querySelector<HTMLElement>(side === "left" ? "[data-reply-hint]" : "[data-swipe-hint-right]");
    if (hint) hint.style.opacity = String(Math.max(0, Math.min(1, progress)));
  };
  const hideSwipeHints = (bubbleEl: HTMLElement | null) => { showReplyHint(bubbleEl, 0, "left"); showReplyHint(bubbleEl, 0, "right"); };
  // メッセージを操作：そのメールで右・左へのスライドに選んだ操作をする向き（アクションバーで1通を選んだときと同じ決まり。talkUi.ts の msgSwipeAct）
  const msgSwipeActsOf = (msgId: string | null): Gesture["acts"] => {
    const msg = msgId ? actions.messageCopy(msgId, state.selectedSender ? actions.roomAccountEmail(state.selectedSender) : undefined) : null;
    if (!msg) return { right: null, left: null };
    const facts = { id: msg.id, labelIds: msg.labelIds, activeChatTab: state.activeChatTab, readSyncOn: isReadSyncOn(state.commonMailSettings) };
    return { right: msgSwipeAct(msgSwipeRight, facts), left: msgSwipeAct(msgSwipeLeft, facts) };
  };
  // チャットを移動：一覧に今出ている並び（開いているタブ・アドレスのタブ）で、開いているチャットの前・次
  const chatNeighbors = (): Gesture["rooms"] => {
    const list = computed.listForChatTab(state.activeChatTab, state.activeAccountTab);
    return { prev: adjacentRoom(list, state.selectedSender, "prev"), next: adjacentRoom(list, state.selectedSender, "next") };
  };
  // メッセージを操作で選んだ操作をする。返信・転送はアクションバーの「リプライ」「転送」と同じ、ほかは選択モードのアクションバーと同じ処理（useMailboxActions の runMessageSwipeAction）
  const runMsgSwipe = (msgId: string, act: MsgSwipeAct) => {
    const msg = actions.messageCopy(msgId, state.selectedSender ? actions.roomAccountEmail(state.selectedSender) : undefined);
    if (!msg) return;
    if (act === "reply") { replyTo(msg); return; }
    if (act === "forward") {
      // 送信直後で添付のあるメールは転送できない（アクションバーの「転送」と同じ。lib/replyCompose.ts の canForward）
      if (!canForward(msg)) return;
      actions.setModal({ type: "compose_new_chat", targetMode: "current_chat", targets: [], composeMode: "forward", forwardMessage: msg });
      pushModalHistory();
      return;
    }
    actions.runMessageSwipeAction(msg.id, act);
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
    startSlide(t.clientX, t.clientY, target);
  };
  // 横スライドの始まり・動き・終わり（指とトラックパッドの2本指〔useWheelSlide.ts〕で共通）
  const startSlide = (x: number, y: number, eventTarget: EventTarget | null) => {
    gestureRef.current = null;
    const main = mainRef.current;
    if (!main || settleTimerRef.current || !(eventTarget instanceof Element)) return;
    const target = eventTarget;
    const bubbleEl = target.closest<HTMLElement>("[data-bubble-id]");
    const msgId = bubbleEl?.dataset.bubbleId || null;
    const selecting = !!bubbleEl && hasTextSelectionIn(bubbleEl);
    const rect = main.getBoundingClientRect();
    gestureRef.current = {
      x, y, left: rect.left, width: rect.width, axis: null, owner: null,
      lastX: x, lastT: performance.now(), velocity: 0, offset: 0,
      bubbleEl, msgId, canReply: !!bubbleEl && !selecting && !inHorizontalScroller(target, bubbleEl), acts: null,
      canMoveChat: !composerWrapRef.current?.contains(target) && !target.closest("input, textarea, select, [contenteditable]") && !hasTextSelectionIn(main) && !inHorizontalScroller(target, main),
      rooms: null,
    };
  };
  const onTouchMove = (e: TouchEvent) => {
    if (!gestureRef.current || e.touches.length !== 1) { clearLongPress(); return; }
    moveSlide(e.touches[0].clientX, e.touches[0].clientY);
  };
  const moveSlide = (x: number, y: number) => {
    const g = gestureRef.current;
    if (!g) { clearLongPress(); return; }
    const dx = x - g.x;
    const dy = y - g.y;
    if (movedBeyondSlop(dx, dy)) clearLongPress();
    if (!g.axis) {
      g.axis = swipeAxis(dx, dy);
      if (!g.axis) return;
      if (g.axis === "y") { gestureRef.current = null; return; }
      // 前後のチャットへの移動は、ページ内検索を開いている間は使わない（検索の履歴・位置を残したまま別のチャットへ移らない）
      g.owner = talkSwipeOwnerFor(talkSwipe, { startX: g.x - g.left, dx, onBubble: g.canReply, edgeBack: gestures && state.isMobile, replySwipe: gestures, chatMove: gestures && !state.findBarOpen && g.canMoveChat });
      if (!g.owner) { gestureRef.current = null; return; }
      if (g.owner === "msg") g.acts = msgSwipeActsOf(g.msgId);
      if (g.owner === "chat") g.rooms = chatNeighbors();
    }
    const now = performance.now();
    if (now > g.lastT) g.velocity = (x - g.lastX) / (now - g.lastT);
    g.lastX = x;
    g.lastT = now;
    if (g.owner === "msg") {
      g.offset = msgSwipeOffset(dx, !!g.acts?.right, !!g.acts?.left);
      moveEl(g.bubbleEl, g.offset, false);
      // 操作の無い向きには印を出さない
      showReplyHint(g.bubbleEl, g.offset > 0 && g.acts?.right ? g.offset / REPLY_TRIGGER : 0, "left");
      showReplyHint(g.bubbleEl, g.offset < 0 && g.acts?.left ? -g.offset / REPLY_TRIGGER : 0, "right");
      return;
    }
    if (g.owner === "chat") {
      g.offset = chatMoveOffset(dx, g.width, !!g.rooms?.prev, !!g.rooms?.next);
      moveEl(mainRef.current, g.offset, false);
      return;
    }
    g.offset = backSwipeOffset(dx, g.width);
    moveEl(mainRef.current, g.offset, false);
  };
  const onTouchEnd = () => {
    clearLongPress();
    if (endSlide()) suppressClickRef.current = true;
  };
  // 横に動かしたら true（指のときは、そのあとに来るクリックを受けない）
  const endSlide = (): boolean => {
    const g = gestureRef.current;
    gestureRef.current = null;
    if (!g || !g.owner) return false;
    if (g.owner === "msg") {
      moveEl(g.bubbleEl, 0, true);
      hideSwipeHints(g.bubbleEl);
      const result = msgSwipeEnd(g.offset, !!g.acts?.right, !!g.acts?.left);
      const act = result === "right" ? g.acts?.right : result === "left" ? g.acts?.left : null;
      if (act && g.msgId) runMsgSwipe(g.msgId, act);
      return true;
    }
    const main = mainRef.current;
    if (g.owner === "chat") {
      const dir = chatMoveEnd(g.offset, g.width, g.velocity, !!g.rooms?.prev, !!g.rooms?.next);
      const dest = dir ? g.rooms?.[dir] : null;
      if (!dest || !main) { moveEl(main, 0, true); return true; }
      // 画面を指の向きへ滑らせきってから、一覧で押したのと同じ処理で移り（スマホは今のチャットの履歴を置き換え、戻るで一覧へ）、反対側から滑り込ませる
      const sign = g.offset > 0 ? 1 : -1;
      moveEl(main, sign * g.width, true);
      settleTimerRef.current = setTimeout(() => {
        settleTimerRef.current = null;
        moveEl(main, -sign * g.width, false);
        actions.openChat(dest, { replaceHistory: true });
        void main.offsetWidth;
        moveEl(main, 0, true);
      }, SETTLE_MS);
      return true;
    }
    if (backSwipeEnd(g.offset, g.width, g.velocity) === "back") {
      // 画面を右へ滑らせきってから、戻るボタンと同じ処理で戻る
      moveEl(main, g.width, true);
      settleTimerRef.current = setTimeout(() => { settleTimerRef.current = null; moveEl(main, 0, false); actions.exitChat(); }, SETTLE_MS);
    } else moveEl(main, 0, true);
    return true;
  };
  // ブラウザが指の操作を取り上げた（端末の戻るジェスチャーなど）ときは、動かしたものを元に戻すだけ
  const onTouchCancel = () => {
    clearLongPress();
    cancelSlide();
  };
  const cancelSlide = () => {
    const g = gestureRef.current;
    gestureRef.current = null;
    if (!g?.owner) return;
    if (g.owner === "msg") { moveEl(g.bubbleEl, 0, true); hideSwipeHints(g.bubbleEl); }
    else moveEl(mainRef.current, 0, true);
  };
  // トラックパッドの2本指の横スライド（マウスのある端末で、設定の「ジェスチャー」が「何もしない」以外のとき、メッセージ画面の上でだけ。
  // useWheelSlide.ts。2026-12-23 本人指示）。指と同じ処理で、止まったら離したとみなす。クリックは来ないので、あとのクリックは止めない。
  // 動かすものが無い（選択モード中・チャット未選択・チャットを移動でページ内検索中）ときはブラウザのジェスチャー（戻る・進む）のまま
  const wheelSlideRef = useWheelSlide(
    state.hasMouse && gestures && !!state.selectedSender && (talkSwipe === "message" || (talkSwipe === "chat" && !state.findBarOpen)),
    { start: (x, y, target) => startSlide(x, y, target), move: moveSlide, end: () => { endSlide(); }, cancel: cancelSlide },
  );
  // <main> はいつも出しているので、付いたあとに1回だけ渡す
  useEffect(() => { wheelSlideRef(mainRef.current); }, [wheelSlideRef]);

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
    const subtitle = (() => {
      if (!full) return null;
      // 相手のアドレスは返信の宛先と同じ決め方（roomPartner）。送ったメールしか無いチャットや、連携アカウントのアドレスを sendAs に持つアカウントで
      // 届いたメールを「自分のメール」と見て相手が見つからず、自分のアドレスだけが出ていた（2026-12-15 本番）
      try { return actions.getRoomAddress(room) || null; } catch { return null; }
    })();
    // PCの新しいUIでは、検索結果・設定の遷移先と同じく半透明にせず不透明にする（globals.css の rm-solid-header。2026-12-23 本人指示）
    return (
      <header className={`flex items-center gap-1 pl-1 pr-1 rm-top-header flex-shrink-0 ${newUi && !state.isMobile ? "rm-solid-header" : "rm-glass"} border-b border-line cursor-default relative z-30 pointer-events-auto`} onClick={(e) => e.stopPropagation()}>
        {/* チャットを開いているメッセージ画面では「＜」を出す（スマホ・PC、新しいUI・もともとのUIとも。2026-12-18 本人指示） */}
        <IconButton label="戻る" onClick={onHeaderBack}><BackIcon /></IconButton>
        <Avatar name={name} className="w-10 h-10 text-base" />
        <div className="flex-1 min-w-0 ml-1.5">
          <h2 className="font-bold text-base pointer-coarse:text-[1.0625rem] leading-tight truncate text-fg">{name}</h2>
          {full && subtitle && (
            <div className="flex items-center gap-1.5 min-w-0 text-xs text-faint leading-tight mt-0.5">
              {subtitle && <span className="truncate min-w-0">{subtitle}</span>}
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
          className={`${state.isMobile ? 'w-full' : 'flex-1 min-w-0'} flex flex-col bg-app relative cursor-pointer`}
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
          {/* メールがあるチャット・作成中の下書きチャット・手動で作ったメール0通のグループはトーク画面と入力欄を出す（visibleBoxes.ts の isChatViewReady） */}
          {room && isChatViewReady({
            emails: computed.groupedEmails[room],
            isDraft: state.draftChats.includes(room),
          }) ? (
            <>
              {/* ヘッダー・アーカイブの知らせ・トークの中の検索・帯・選択のアクションバーは、メッセージ一覧の枠の上に浮かせる（.rm-float-top。2026-12-22 本人指示）。
                  メッセージはその裏まで広がり、スクロールで隠すときは位置（transform）だけで動かす（useNavProgress）。
                  帯は最新のメールから開いても見えるようヘッダーの下に置き（2026-12-21 本人指示）、隠すときはヘッダーの下へ滑り込ませる。
                  ヘッダーを隠すときは、その下の枠（data-talk-below-head）もヘッダーの分だけ一緒に上へずらす */}
              <div ref={topBarsRef} className="rm-float-top z-20">
                <div ref={headWrapRef} className="relative z-30">{renderHeader(room, true)}</div>
                <div data-talk-below-head className="relative">
                  {/* メッセージ選択のアクションバー：ヘッダーのすぐ下に重ねる（高さ0の枠。選択モードに入ってもメッセージが動かない） */}
                  <div className="relative h-0 z-20 pointer-events-auto"><ActionBar app={app} isChat={false} overlay="float" /></div>
                  {/* アーカイブしているチャット（検索などから開いたとき）。解除はここか、フィルターの一覧から */}
                  {actions.isArchivedRoom(room) && (
                    <div className="flex items-center justify-end gap-2 pl-4 pr-2 py-1 text-xs text-muted bg-surface border-b border-line cursor-default pointer-events-auto" onClick={(e) => e.stopPropagation()}>
                      <Button variant="ghost" size="sm" className="flex-shrink-0 !text-primary"
                        onClick={() => { actions.resetCollection(); actions.setModal({ type: "confirm_unarchive", targetMode: "chat", targets: [room] }); pushModalHistory(); }}>
                        アーカイブを解除
                      </Button>
                    </div>
                  )}
                  {state.findBarOpen && <div className="relative z-10 pointer-events-auto"><FindBar app={app} sticky={false} /></div>}
                  {/* スター・重要マーク・ラベルの帯（どれを出すかは設定。押すとそのメールへ動く。ラベルは押すたびに同じラベルの次に古いメールへ。lib/talkBands.ts）。
                      スクロールで隠す設定のときは、古いほうへスクロールした量に1対1で追随して引っ込め、戻したら出す（useNavProgress） */}
                  {hasBands && (
                    <div ref={bandsRef} data-talk-bands className="overflow-hidden pointer-events-auto"><div className="will-change-transform">{renderBandRows()}</div></div>
                  )}
                </div>
              </div>

              <div
                key={room} // 宛先が変わるたびにスクロール枠を完全に作り直し、位置を一番下へリセットする
                data-talk-scroll
                className="flex-1 min-h-0 overflow-y-auto overflow-x-hidden overscroll-contain px-3 pointer-fine:px-4 py-4 flex flex-col-reverse scrollbar-thin cursor-default scroll-pt-[var(--rm-inset-top,0px)] scroll-pb-[var(--rm-inset-bottom,0px)]"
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
                {/* 下に浮かせた入力欄の裏に潜り込む分（新しいものが下の flex-col-reverse なので最初の子が一番下）。余白ではなく箱で取る（逆向きの枠の端の余白はブラウザによって効かない） */}
                <div aria-hidden="true" className="flex-shrink-0 h-[var(--rm-inset-bottom,0px)]" />
                {chatEmails.length === 0 && (
                  <div className="flex-1 flex items-center justify-center text-faint text-sm cursor-default">
                    メールはありません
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
                    // 本文取得・sendAs の読み込みを待たず、チャットへの分け方と同じ決め方で最初から自分側・相手側で組む（判定できない間だけ出さずに待つ。sendAs を読めなかったときだけ待たずに決める。bubbleSideOf）
                    const roomAccount = actions.roomAccountEmail(room);
                    const side = bubbleSideOf(email, actions.ownBookFor(roomAccount), state.sendAsStatus.failed.includes(roomAccount));
                    if (side === "pending") return null;
                    const isMe = side === "own";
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
                                  {boxName}のメールを表示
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
                    // 「メールの本文」が省略：件名と抜粋だけ、非表示：件名だけ（本文と同じ大きさ）。どちらもタップか「もっと見る」で本文を取ってモーダルで開く
                    const bodyMode = mailBodyModeOf(state.commonMailSettings);
                    const bodyRevealed = state.shownBodyIds.includes(email.id); // 検索結果から開いたメールは本文を出す
                    const findMatched = findMatchedIds.has(email.id);
                    const showBody = bodyMode === "show" || bodyRevealed || findMatched || shownByFind;
                    const subjectOnly = bodyMode === "hidden" && !showBody;
                    // 「返信先」チップ用: このメッセージがどのメッセージへの返信かを解決する
                    const replyTarget = (email.replyToId || email.inReplyTo)
                      ? computed.allUniqueEmails.find((e) => (email.replyToId && e.id === email.replyToId) || (email.inReplyTo && e.messageIdHeader === email.inReplyTo))
                      : null;
                    const displaySubject = (email.subject || "").trim();
                    const hasVisibleSubject = !!displaySubject;
                    // 転送メールは本文の転送の見出しを外して出し、代わりに転送チップを出す（表示だけ。送る本文はそのまま。lib/mailChip.ts）
                    const forwardSplit = email.isForward && !subjectOnly
                      ? splitForwardHeaders(showBody ? email.body : mailExcerpt(email, t => cleanseBody(t, true)))
                      : null;
                    const shownText = subjectOnly ? "" : forwardSplit ? forwardSplit.text : showBody ? email.body : mailExcerpt(email, t => cleanseBody(t, !!email.isForward));
                    const hasBody = !!shownText && !!shownText.trim();
                    // 翻訳するのは吹き出しに出している件名と本文（抜粋ならその抜粋）
                    const trTexts = [displaySubject, shownText || ""];
                    const hasTranslate = !!translateMode && (hasVisibleSubject || hasBody);
                    // 配信停止（List-Unsubscribe があるメールだけ。翻訳ボタンの左隣）
                    const hasUnsub = !!pickUnsubscribe(email.listUnsubscribe, email.oneClick ? "List-Unsubscribe=One-Click" : undefined);
                    const hasFoot = hasTranslate || hasUnsub;
                    const trKey = translateMode ? translationKey(`${email.accountId || ""}:${email.id}`, translateLang, trTexts) : "";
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
                        {/* メッセージを操作のとき、右へスライドの操作の印を吹き出しの後ろの左端に、左へスライドの操作の印を右端に出す */}
                        {talkSwipe === "message" && (
                          <span data-reply-hint aria-hidden="true" className="absolute left-1 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-control text-fg flex items-center justify-center opacity-0 pointer-events-none">
                            {msgSwipeIcon(msgSwipeRight, state.activeChatTab === "archive")}
                          </span>
                        )}
                        {talkSwipe === "message" && (
                          <span data-swipe-hint-right aria-hidden="true" className="absolute right-1 top-1/2 -translate-y-1/2 w-8 h-8 rounded-full bg-control text-fg flex items-center justify-center opacity-0 pointer-events-none">
                            {msgSwipeIcon(msgSwipeLeft, state.activeChatTab === "archive")}
                          </span>
                        )}
                        {showCheck && (
                          <button type="button" role="checkbox" aria-checked={isSelected} aria-label="このメッセージを選ぶ"
                            onClick={(e) => { e.stopPropagation(); onCheck(e.shiftKey); }}
                            className={`${CHOICE_HIT} self-center -m-1 pointer-coarse:m-0 ${isMe ? 'mr-auto' : ''}`}>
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
                          onContextMenu={bubbleTextSelectable || !selectInput.longPress ? undefined : (e) => { if (!(e.target as Element).closest(INTERACTIVE)) e.preventDefault(); }}>
                           {(email.replyToId || email.inReplyTo) && (
                             // 返信チップ：押すと返信元をメールの詳細モーダルで開く（チャットは移らない。見つからなければ何もしない。2026-12-31 本人指示）
                             <ReplyChip email={email} target={replyTarget ?? null} account={email.accountId || auth.session?.user?.email || ""} isMe={isMe} fields={chipFields}
                               onClick={() => { void actions.openReplyTarget(email); }} />
                           )}
                           {forwardSplit?.headers.map((h, i) => (
                             // 転送チップ：表示だけ（押しても何も起きない）
                             <MailChip key={i} kind="forward" isMe={isMe} lines={chipLines(h, chipFields)} />
                           ))}
                           <div
                              className={`relative px-3.5 ${hasFoot ? 'pt-2.5 pb-1.5' : 'py-2.5'} max-w-full text-[0.9375rem] pointer-coarse:text-base leading-relaxed whitespace-pre-wrap ${bubbleTextSelectable ? 'select-text' : ''} transition-[box-shadow,transform] cursor-pointer ${bubbleCornerClass(isMe)} ${email.labelIds?.includes("UNREAD") ? `${talkUnreadBold ? 'font-semibold' : ''} ${talkUnreadAccent ? 'ring-2 ring-inset ring-primary' : ''}` : ''} ${isSelected ? 'ring-2 ring-fg ring-offset-2 ring-offset-app' : ''} ${isMe ? 'bg-primary text-white' : 'bg-bubble text-fg'}`}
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
                                } else {
                                  actions.openEmailModal(email);
                                }
                              }}
                           >
                              {/* 訳したときは訳を出す（件名は原文の後ろに括弧付きで訳を並べる。差出人名は訳さない。検索の一致の印は原文にだけ付ける） */}
                              <Translatable tkey={trKey}>{(tr) => (<>
                              {/* 件名は吹き出しの上に小さく太字で */}
                              {hasVisibleSubject && !subjectOnly && (
                                <div className={`font-bold text-[0.8125rem] leading-snug mb-1 ${hasBody ? `pb-1 mb-1.5 border-b ${isMe ? 'border-white/30' : 'border-line'}` : ''} ${isMe ? 'text-white/90' : 'text-fg-2'}`}><HighlightText text={tr ? subjectWithTranslation(displaySubject, tr[0]) : displaySubject} highlight={tr ? "" : subjectFindHighlight} field="subject" activeField={activeFindField} activeIndex={activeFindIndex} /></div>
                              )}
                              <div>
                                {subjectOnly ? (
                                  <span>{hasVisibleSubject ? <HighlightText text={tr ? subjectWithTranslation(displaySubject, tr[0]) : displaySubject} highlight={tr ? "" : subjectFindHighlight} field="subject" activeField={activeFindField} activeIndex={activeFindIndex} /> : "(件名なし)"}</span>
                                ) : hasVisibleSubject || hasBody ? (
                                  <BodyWithLinks text={tr ? tr[1] : shownText || ""} highlight={tr ? "" : bodyFindHighlight} htmlLinks={showBody && !tr ? email.htmlLinks : undefined} field="body" activeField={activeFindField} activeIndex={activeFindIndex} />
                                ) : (
                                  <span>(件名なし)</span>
                                )}
                              </div>
                              </>)}</Translatable>
                              {(!showBody || hasFoot) && (
                                // 選択モード中は高さを変えないよう出したままにし、押すと吹き出しのタップと同じく選択を切り替える（モーダルは開かない）。「もっと見る」は左・翻訳ボタンは同じ行の右端。全文表示では翻訳ボタンだけの行を下に置く。自動の翻訳は本文を取ってから訳す（抜粋を訳してから本文でもう一度訳さない）
                                <div className={`flex items-center justify-between gap-x-3 ${showBody ? 'mt-1' : hasFoot ? 'mt-[0.5lh]' : 'mt-[1lh]'}`}>
                                  {!showBody && <button type="button" className="text-sm underline opacity-80" onClick={(e) => { if (inMsgSelection) return; e.stopPropagation(); if (!isActionGrayedOut) actions.openEmailModal(email); }}>もっと見る</button>}
                                  {hasFoot && (
                                    <div className="ml-auto flex items-center gap-2">
                                      {hasUnsub && <UnsubscribeButton app={app} email={email} onPrimary={isMe} />}
                                      {hasTranslate && (
                                        <TranslateControl tkey={trKey} texts={trTexts} lang={translateLang} auto={translateMode === "auto"} watch={!showBody || !email.partial} onPrimary={isMe} />
                                      )}
                                    </div>
                                  )}
                                </div>
                              )}
                           </div>
                           {state.uiPrefs.linkPreview && bodyMode === "show" && <LinkPreviews email={email} />}
                           {email.attachments && email.attachments.length > 0 && (
                             <div className={`flex flex-wrap gap-2 mt-1.5 ${isMe ? 'justify-end' : 'justify-start'}`}>
                               {email.attachments.map((att, attIdx) => {
                                 // attachmentId は再取得のたびに変わることがあるため、
                                 // 添付順+ファイル名+サイズで安定したキャッシュキーを作る
                                 const cacheKey = attachmentCacheKey(email.accountId || auth.session?.user?.email || "", email.id, attIdx, att.filename, att.size);
                                 // 設定の「画像と動画」が「ボタンを押して表示」なら、画像・動画もその場で読まず、ほかの添付と同じ入口にする（押すとモーダルで表示）
                                 if (mediaMode === "direct" && att.mimeType.startsWith('image/')) {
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
                                 if (mediaMode === "direct" && att.mimeType.startsWith('video/')) {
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
                           {/* 招待の予定のカード（添付の下。本文の表示方法に関わらず出す。メールのモーダルには出さないので、モーダルを開いている間も出したまま。README §13.20） */}
                           {email.invite && (
                             <div className={`mt-1.5 flex w-full min-w-0 max-w-full ${isMe ? 'justify-end' : 'justify-start'}`}>
                               <InviteSlot app={app} email={email} account={email.accountId || auth.session?.user?.email || ""} mine={isMe} />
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
                           {/* メールの表示（共通設定・既定オフ。2026-12-22 本人指示で時間の横から差出人名の下へ移し、転送元は同年12-31に廃止）：To/Cc/Bcc（MailMetaLine.tsx） */}
                           {showRecipientsMeta && (
                             <MailMetaLine email={email} isMe={isMe} myAddresses={actions.myAddressesFor(mailAccount)} showRecipients={showRecipientsMeta} />
                           )}
                        </div>
                      </div>
                    );
                })}

                {computed.groupedEmails[room] && (
                  <div className="flex justify-center my-4 w-full">
                    {state.msgStatusMessage ? (
                      <span className="text-xs text-faint font-medium px-3 py-1.5 bg-surface rounded-full border border-line">{state.msgStatusMessage}</span>
                    ) : state.isLoadingMore ? (
                      <span className="text-xs text-primary font-medium px-3 py-1.5 animate-pulse">読み込み中</span>
                    ) : null}
                  </div>
                )}
                {/* 上に浮かせたヘッダー・帯の裏に潜り込む分（逆向きの枠なので最後の子が一番上） */}
                <div aria-hidden="true" className="flex-shrink-0 h-[var(--rm-inset-top,0px)]" />
              </div>

              {/* 入力欄：メッセージ一覧の枠の下に浮かせる枠（高さは useOverlayInset が測る）。スクロールで隠すときは中身を transform だけで下へずらす。
                  設定を切り替えても枠の形は変えず、入力中の本文を作り直さない。引っ込みかけのところを押して入力を始めたら、すぐ全部出す */}
              <div ref={composerWrapCb} className="absolute inset-x-0 bottom-0 z-20 pointer-events-none"
                onFocusCapture={() => {
                  const el = composerWrapRef.current?.firstElementChild as HTMLElement | null | undefined;
                  if (el) slideAway(el, 0, 1, el);
                }}>{composer}</div>

            </>
          ) : room ? (
            // リロード直後・タブ復元直後などデータ読み込み中は、
            // 「チャットを選択してください」ではなくメッセージ画面のUIを先に出す
            <>
              {renderHeader(room, false)}
              <div className="flex flex-1 items-center justify-center text-faint text-sm cursor-default">
                読み込み中
              </div>
            </>
          ) : (
            // チャット未選択の空の画面にはヘッダーも「＜」も出さない（PCの新しいUI・もともとのUIとも。2026-12-18 本人指示）
            <div className="flex flex-1 cursor-default" />
          )}
        </main>
  );
}
