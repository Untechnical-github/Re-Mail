"use client";

import { useEffect, useLayoutEffect, useRef, useState, type MutableRefObject, type TouchEvent } from "react";
import type { MailAppHook } from "../hooks/useMailApp";
import type { RoomKeyStr } from "../lib/roomKey";
import { ActionBar, PinIcon, PlusIcon, WarningIcon } from "./ui";
import { isShownEmail } from "../lib/visibleBoxes";
import { chatConfigTab } from "../lib/filterMatch";
import { gmailOpenUrl, gmailDraftsUrl } from "../lib/gmailLink";
import { accountCheckState, isOwnAddressVisible, ownAddressCheckKey, toggleAccountChecks, toggleOwnAddressCheck } from "../lib/ownAddresses";
import { ALL_ACCOUNTS_TAB, accountTabKeys, adjacentTab, shouldShowComposeFab, swipeAxis, swipeOffset, swipeResult, underlineAt } from "../lib/accountTabs";

// 横スワイプで指を離したあと、一覧が切り替え先（または元の位置）へ滑る時間
const SWIPE_SETTLE_MS = 200;

// チャット一覧（左の列。スマホではチャットを開いていないときの全画面）。page.tsx から分けたもの（動きは同じ）
export function ChatList({ app, lastChatIdxRef }: { app: MailAppHook; lastChatIdxRef: MutableRefObject<number> }) {
  const { auth, state, actions, computed, refs } = app;
  const allAccounts = [auth.session?.user?.email || "", ...state.linkedAccounts].filter(Boolean);
  const mainEmail = auth.session?.user?.email || "";
  // アカウントのタブ（README §14.3。app/lib/accountTabs.ts）。ログインしているアカウントが2つ以上のときだけ出す
  const showAccountTabs = allAccounts.length > 1;
  const tabs = accountTabKeys(allAccounts);
  const activeTab = state.activeAccountTab;
  const prevTab = adjacentTab(tabs, activeTab, -1);
  const nextTab = adjacentTab(tabs, activeTab, 1);
  const accountProfile = (acct: string) => {
    const isMain = acct === mainEmail;
    const profile = isMain ? undefined : state.linkedAccountProfiles[acct];
    return {
      name: (isMain ? auth.session?.user?.name : profile?.name) || acct.split("@")[0],
      picture: isMain ? auth.session?.user?.image : profile?.picture,
    };
  };
  // 今の種類のタブ（個人／グループ／フィルター）のチャットだけにする
  const listFor = (list: RoomKeyStr[]) => list.filter((sender) => chatConfigTab(state.chatConfigs[sender]) === state.activeChatTab);
  const overlayOpen = !!(state.modal || state.emailModal || state.attachmentModal || state.composeDialog || state.sendConfirm);
  const showComposeFab = shouldShowComposeFab({ isMobile: state.isMobile, selectedSender: state.selectedSender, selectionMode: state.selectionMode, overlayOpen });

  const tabBarRef = useRef<HTMLDivElement>(null);
  const underlineRef = useRef<HTMLDivElement>(null);
  const tabButtonRefs = useRef<Record<string, HTMLButtonElement | null>>({});
  const listAreaRef = useRef<HTMLDivElement>(null);
  const trackRef = useRef<HTMLDivElement>(null);
  // 横スワイプの途中の値。指の動きごとに描き直さないよう、一覧と下線は DOM の style を直接動かす
  const swipeRef = useRef<{ x: number; y: number; dx: number; axis: "x" | "y" | null; lastX: number; lastT: number; velocity: number } | null>(null);
  const settleTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 横に動かしている間（と離して滑っている間）だけ、隣のタブの一覧を描く
  const [swiping, setSwiping] = useState(false);
  // 選択モード中は横スワイプで切り替えない（選んだチャットがほかのタブに隠れないように）
  const canSwipe = showAccountTabs && state.selectionMode === "none";

  // 下線を、今のタブから dir の向きの隣のタブへ progress（0〜1）だけ寄せた位置に置く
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
  useEffect(() => () => { if (settleTimerRef.current) clearTimeout(settleTimerRef.current); }, []);

  const onSwipeStart = (e: TouchEvent) => {
    if (!canSwipe || settleTimerRef.current || e.touches.length !== 1) return;
    const t = e.touches[0];
    swipeRef.current = { x: t.clientX, y: t.clientY, dx: 0, axis: null, lastX: t.clientX, lastT: performance.now(), velocity: 0 };
  };
  const onSwipeMove = (e: TouchEvent) => {
    const s = swipeRef.current;
    if (!s || e.touches.length !== 1) return;
    const t = e.touches[0];
    const dx = t.clientX - s.x;
    if (!s.axis) {
      s.axis = swipeAxis(dx, t.clientY - s.y);
      if (!s.axis) return;
      if (s.axis === "y") { swipeRef.current = null; return; }
      // 横に決まったら隣のタブの一覧を描く（長押し〔選択モード〕の待ちは、指が動いた時点で行の onTouchMove が止めている）
      setSwiping(true);
    }
    const now = performance.now();
    if (now > s.lastT) s.velocity = (t.clientX - s.lastX) / (now - s.lastT);
    s.lastX = t.clientX;
    s.lastT = now;
    s.dx = dx;
    const width = listAreaRef.current?.clientWidth || 0;
    const offset = swipeOffset(dx, width, !!prevTab, !!nextTab);
    moveTrack(offset, false);
    if (width > 0) placeUnderline(offset < 0 ? 1 : -1, Math.abs(offset) / width, false);
  };
  const onSwipeEnd = () => {
    const s = swipeRef.current;
    swipeRef.current = null;
    if (!s || s.axis !== "x") return;
    const width = listAreaRef.current?.clientWidth || 0;
    const result = swipeResult(s.dx, width, s.velocity, !!prevTab, !!nextTab);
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
  // チャットの行。preview は横スワイプで滑り込んでくる隣のアカウントタブの一覧（見せるだけで押せない）
  const renderRow = (sender: RoomKeyStr, preview: boolean) => {
              const allEmails = computed.groupedEmails[sender] || [];
              const config = state.chatConfigs[sender];

              // 表示中の場所（受信箱＋送信済み）のメールと、読み込みボタンで読み込んだメールだけを数える（app/lib/visibleBoxes.ts）
              // チャットはどれも1つのアカウントのもので、アカウントのタブ・チェックボックスではチャット単位で絞っている（隣のタブの一覧にも同じ形で出す）
              const visibleEmails = allEmails.filter((e) => isShownEmail(e, state.visibleBoxes, state.revealedCrossPrompts));
              const isDraft = state.draftChats.includes(sender) && allEmails.length === 0;
              // ピン留めしたチャットは、表示中の場所のメールが無くても出す（いちばん新しいメールを見出しにする）。
              // 手動で作ったばかりのメール0通のグループも出す（senderList と同じ決まり）
              const isEmptyManualGroup = allEmails.length === 0 && !!config?.isGroup && !config.filterCriteria && !config.autoGroup;
              const latestEmail = visibleEmails[0] || (config?.isPinned ? allEmails[0] : undefined);
              if (!latestEmail && !isDraft && !isEmptyManualGroup) return null;

              const isSelected = state.selectedIds.includes(sender);
              // 表示されているメールに未読があるチャットは、少し太く・明るく出す（Gmail の未読と同じ）
              const hasUnread = visibleEmails.some((e) => e.labelIds?.includes("UNREAD"));
              const isOpened = state.selectedSender === sender && !state.isMobile;
              const count = visibleEmails.length;
              const latestDate = latestEmail ? new Date(latestEmail.date).toLocaleString("ja-JP", { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" }) : "";

              const previewSubject = latestEmail ? (latestEmail.subject || "No Subject") : "";

              const isChatOnlySent = allEmails.every((e) => (e.labelIds?.includes("SENT") || e.isMe) && !e.labelIds?.includes("TRASH"));

              // 送信済みだけのチャットは移動できない（移動先は場所ごとの確認画面で選ぶ）
              const isMoveGrayedOut = state.selectionMode === "chat_move" && isChatOnlySent;

              // ピン留めの対象（ゴミ箱・迷惑メール以外）がいるか判定
              const hasValidFetchedMail = visibleEmails.some((e) => !e.labelIds?.includes("TRASH") && !e.labelIds?.includes("SPAM"));
              
              const hasLiveTarget = hasValidFetchedMail;
              
              const isPinGrayedOut = state.selectionMode === "chat_pin" && !hasLiveTarget;

              const isDeleteGrayedOut = state.selectionMode === "chat_delete" &&
                visibleEmails.length > 0 && visibleEmails.every((e) => e.labelIds?.includes("TRASH") || e.labelIds?.includes("SENT") || e.isMe);

              const isActionGrayedOut = isMoveGrayedOut || isPinGrayedOut || isDeleteGrayedOut;

              // 場所の色分けは廃止した（場所は選択時・詳細で文字で出す）
              const wrapperStyle: React.CSSProperties = { borderRadius: '0.5rem', border: '2px solid transparent' };
              const innerClass = `flex items-center px-2 py-2 rounded cursor-pointer transition ${isActionGrayedOut ? 'opacity-30 pointer-events-none grayscale' : ''} ${state.selectionMode.startsWith("chat_") ? (isSelected ? 'bg-[rgba(88,101,242,0.2)]' : 'hover:bg-[#35373C]') : (isOpened ? 'bg-[#404249] text-white' : 'hover:bg-[#35373C] text-gray-400 hover:text-gray-200')}`;
              const innerStyle: React.CSSProperties = {};

              const senderIdx = computed.senderList.indexOf(sender);
              return (
                <div key={sender} style={wrapperStyle} className="mb-1" data-chat-id={preview ? undefined : sender}>
                  <div
                    onClick={(e) => {
                      e.stopPropagation();
                      if (isActionGrayedOut) return;
                      if (state.selectionMode.startsWith("chat_")) {
                        if (e.shiftKey && lastChatIdxRef.current >= 0) {
                          const min = Math.min(senderIdx, lastChatIdxRef.current);
                          const max = Math.max(senderIdx, lastChatIdxRef.current);
                          const rangeIds = computed.senderList.slice(min, max + 1);
                          actions.setSelectedIds((prev: string[]) => [...new Set([...prev, ...rangeIds])]);
                        } else {
                          actions.toggleSelection(sender);
                          lastChatIdxRef.current = senderIdx;
                        }
                      } else {
                        actions.openChat(sender);
                      }
                    }}
                    onContextMenu={(e) => { e.preventDefault(); }}
                    onTouchStart={() => {
                      if (!state.hasMouse) {
                        refs.touchTimer.current = setTimeout(() => {
                          if (!state.selectionMode.startsWith("chat_")) {
                            actions.enterSelectionMode("chat", sender);
                          } else {
                            actions.toggleSelection(sender);
                          }
                        }, 500);
                      }
                    }}
                    onTouchMove={() => {
                      if (refs.touchTimer.current) { clearTimeout(refs.touchTimer.current); refs.touchTimer.current = null; }
                    }}
                    onTouchEnd={() => {
                      if (refs.touchTimer.current) { clearTimeout(refs.touchTimer.current); refs.touchTimer.current = null; }
                    }}
                    className={innerClass}
                    style={innerStyle}
                  >
                    {/* チェックボックス: 常時表示 */}
                    <div
                      className={`flex-shrink-0 w-4 h-4 mr-3 rounded-sm flex items-center justify-center border cursor-pointer flex-shrink-0
                        ${isSelected ? 'bg-[#5865F2] border-[#5865F2]' : 'border-gray-500'}
                      `}
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isActionGrayedOut) return;
                        if (e.shiftKey && lastChatIdxRef.current >= 0 && state.selectionMode.startsWith("chat_")) {
                          // Shift+クリックで範囲選択
                          const min = Math.min(senderIdx, lastChatIdxRef.current);
                          const max = Math.max(senderIdx, lastChatIdxRef.current);
                          const rangeIds = computed.senderList.slice(min, max + 1);
                          actions.setSelectedIds((prev: string[]) => [...new Set([...prev, ...rangeIds])]);
                        } else {
                          if (!state.selectionMode.startsWith("chat_")) {
                            actions.enterSelectionMode("chat", sender);
                          } else {
                            actions.toggleSelection(sender);
                          }
                          lastChatIdxRef.current = senderIdx;
                        }
                      }}
                    >
                      {isSelected && <div className="w-2 h-2 bg-white rounded-sm"></div>}
                    </div>
                    <div className="flex-1 min-w-0">
                      <div className="flex justify-between items-baseline">
                        <div className="flex items-center gap-1 truncate pr-2">
                          {config?.isPinned && <PinIcon className="w-3 h-3 text-[#FEE75C] flex-shrink-0" />}
                          <span className={`text-sm truncate ${hasUnread ? "font-bold text-white" : "font-semibold"}`}>{actions.roomDisplayName(sender)}</span>
                          {/* 自分のアドレスが2つ以上あるアカウントでは、どの自分のアドレスのチャットかを小さく出す（フィルターはアカウント単位なので出さない） */}
                          {!config?.filterCriteria && actions.ownAddressesFor(actions.roomAccountEmail(sender)).length > 1 && (
                            <span title={actions.roomOwnAddress(sender)} className="text-[10px] text-gray-500 font-normal truncate min-w-0 max-w-[45%]">{actions.roomOwnAddress(sender)}</span>
                          )}
                          {/* ログインしているアカウントが2つ以上なら、どのアカウントのチャットかを全アカウント同じ形で出す */}
                          {state.linkedAccounts.length > 0 && (() => {
                            const acct = actions.roomAccountEmail(sender);
                            const needsReauth = state.reauthNeededAccounts.includes(acct);
                            return (
                              <span
                                title={needsReauth ? `${acct}（ログインが切れています。再ログインしてください）` : acct}
                                className={`text-[9px] font-bold px-1 py-0.5 rounded flex-shrink-0 leading-none flex items-center ${needsReauth ? "bg-red-500/25 text-red-400" : "bg-[#5865F2]/25 text-[#5865F2]"}`}
                              >
                                {needsReauth ? <WarningIcon className="w-2.5 h-2.5" /> : (acct[0]?.toUpperCase() || "?")}
                              </span>
                            );
                          })()}
                        </div>
                        <span className="text-[10px] text-gray-500 flex-shrink-0">{latestDate}</span>
                      </div>
                      <div className="text-[10px] text-[#5865F2] font-bold mt-0.5">{isDraft ? "新規作成中" : `${count}件のメッセージ`}</div>
                      <div className={`text-xs truncate mt-0.5 ${hasUnread ? "font-semibold text-gray-300" : "text-gray-500"}`}>
                        {isDraft || isEmptyManualGroup ? "まだメッセージがありません" : previewSubject}
                      </div>
                    </div>
                  </div>
                </div>
              );
  };

  return (
        <aside className={`${state.isMobile ? 'w-full' : 'w-[320px] border-r'} border-[#1E1F22] bg-[#2B2D31] flex flex-col h-full min-h-0 cursor-pointer`}>
          <div className="p-4 border-b border-[#1E1F22] shadow-sm flex items-center justify-between cursor-default">
            <div className="flex items-center gap-2">
              <div className="w-6 h-6 flex items-center justify-center">
                {state.selectionMode !== "none" && (
                  <button onClick={(e) => { e.stopPropagation(); actions.safeBack(); }} className="text-gray-400 hover:text-white font-bold text-lg transition active:scale-90">←</button>
                )}
              </div>
              <h1 className="text-xl font-extrabold text-white tracking-wide">Re:Mail</h1>
            </div>
            <div className="flex items-center gap-3">
              <button onClick={(e) => { e.stopPropagation(); actions.setModal({ type: "filter_tool", targetMode: "all_chats", targets: [] }); window.history.pushState({ action: "modal" }, "", window.location.href); }} className="text-gray-400 hover:text-white transition" title="フィルター">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M2.628 1.601C5.028 1.206 7.49 1 10 1s4.973.206 7.372.601a.75.75 0 01.628.74v2.288a2.25 2.25 0 01-.659 1.59l-4.682 4.683a2.25 2.25 0 00-.659 1.59v3.037c0 .684-.31 1.33-.844 1.757l-1.937 1.55A.75.75 0 018 18.25v-5.757a2.25 2.25 0 00-.659-1.591L2.659 6.22A2.25 2.25 0 012 4.629V2.34a.75.75 0 01.628-.74z" clipRule="evenodd" /></svg>
              </button>
              <button onClick={(e) => { e.stopPropagation(); actions.setModal({ type: "search", targetMode: "all_chats", targets: [] }); window.history.pushState({ action: "modal" }, "", window.location.href); }} className="text-gray-400 hover:text-white transition" title="検索">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 20 20" fill="currentColor"><path fillRule="evenodd" d="M9 3.5a5.5 5.5 0 100 11 5.5 5.5 0 000-11zM2 9a7 7 0 1112.452 4.391l3.328 3.329a.75.75 0 11-1.06 1.06l-3.329-3.328A7 7 0 012 9z" clipRule="evenodd" /></svg>
              </button>
              <button onClick={(e) => { e.stopPropagation(); actions.setModal({ type: "settings", targetMode: "all_chats", targets: [] }); window.history.pushState({ action: "modal" }, "", window.location.href); }} className="text-gray-400 hover:text-white transition" title="設定">
                <svg xmlns="http://www.w3.org/2000/svg" className="h-5 w-5" viewBox="0 0 24 24" fill="currentColor"><path fillRule="evenodd" d="M11.078 2.25c-.917 0-1.699.663-1.85 1.567L9.05 4.889c-.02.12-.115.26-.297.348a7.493 7.493 0 00-.986.57c-.166.115-.334.126-.45.083L6.3 5.508a1.875 1.875 0 00-2.282.819l-.922 1.597a1.875 1.875 0 00.432 2.385l.84.692c.095.078.17.229.154.43a7.598 7.598 0 000 1.139c.015.2-.059.352-.153.43l-.841.692a1.875 1.875 0 00-.432 2.385l.922 1.597a1.875 1.875 0 002.282.818l1.019-.382c.115-.043.283-.031.45.082.312.214.641.405.985.57.182.088.277.228.297.35l.178 1.071c.151.904.933 1.567 1.85 1.567h1.844c.916 0 1.699-.663 1.85-1.567l.178-1.072c.02-.12.114-.26.297-.349.344-.165.673-.356.985-.57.167-.114.335-.125.45-.082l1.02.382a1.875 1.875 0 002.28-.819l.923-1.597a1.875 1.875 0 00-.432-2.385l-.84-.692c-.095-.078-.17-.229-.154-.43a7.614 7.614 0 000-1.139c-.016-.2.059-.352.153-.43l.84-.692c.708-.582.891-1.59.433-2.385l-.922-1.597a1.875 1.875 0 00-2.282-.818l-1.02.382c-.114.043-.282.031-.449-.083a7.49 7.49 0 00-.985-.57c-.183-.087-.277-.227-.297-.348l-.179-1.072a1.875 1.875 0 00-1.85-1.567h-1.843ZM12 15.75a3.75 3.75 0 100-7.5 3.75 3.75 0 000 7.5Z" clipRule="evenodd" /></svg>
              </button>
              <button onClick={(e) => { e.stopPropagation(); actions.setModal({ type: "account_menu", targetMode: "all_chats", targets: [] }); window.history.pushState({ action: "modal" }, "", window.location.href); }} className="flex-shrink-0" title="アカウント">
                <img
                  src={auth.session?.user?.image || `/api/avatar?name=${encodeURIComponent(auth.session?.user?.name || "U")}`}
                  alt=""
                  referrerPolicy="no-referrer"
                  className="w-7 h-7 rounded-full"
                />
              </button>
            </div>
          </div>

          {/* アカウントのタブ（「すべて」＋アカウントごと。横にスクロールできる1行）。選んでいるタブの下線は滑って移る */}
          {showAccountTabs && (
            <div ref={tabBarRef} role="tablist" aria-label="アカウント" className="relative flex overflow-x-auto border-b border-[#1E1F22] bg-[#232428] cursor-default [scrollbar-width:none]" onClick={(e) => e.stopPropagation()}>
              {tabs.map((tab) => {
                const isActive = tab === activeTab;
                const profile = tab === ALL_ACCOUNTS_TAB ? undefined : accountProfile(tab);
                const needsReauth = state.reauthNeededAccounts.includes(tab);
                return (
                  <button
                    key={tab}
                    ref={(el) => { tabButtonRefs.current[tab] = el; }}
                    role="tab"
                    aria-selected={isActive}
                    title={profile ? (needsReauth ? `${tab}（ログインが切れています。再ログインしてください）` : tab) : "すべてのアカウント"}
                    onClick={() => actions.changeAccountTab(tab)}
                    className={`flex-shrink-0 flex items-center gap-1.5 px-3 py-2.5 text-xs font-bold whitespace-nowrap transition-colors ${isActive ? "text-white" : "text-gray-400 hover:text-gray-200"}`}
                  >
                    {profile ? (
                      <>
                        {/* eslint-disable-next-line @next/next/no-img-element -- ほかのアバターと同じ（Google のプロフィール画像か /api/avatar。next/image の変換は使わない） */}
                        <img src={profile.picture || `/api/avatar?name=${encodeURIComponent(profile.name)}`} alt="" referrerPolicy="no-referrer" className="w-5 h-5 rounded-full flex-shrink-0" />
                        <span className="max-w-[10rem] truncate">{profile.name}</span>
                        {needsReauth && <WarningIcon className="w-3 h-3 flex-shrink-0 text-red-400" />}
                      </>
                    ) : "すべて"}
                  </button>
                );
              })}
              <div ref={underlineRef} aria-hidden="true" className="absolute bottom-0 left-0 h-[3px] w-0 rounded-full bg-[#5865F2] pointer-events-none" />
            </div>
          )}

          {/* 「すべて」タブの中：アカウントのチェックボックス。自分のアドレスが2つ以上あるアカウントは、その下にアドレスを並べた2段にする（ownAddresses.ts） */}
          {activeTab === ALL_ACCOUNTS_TAB && (state.linkedAccounts.length > 0 || allAccounts.some(a => actions.ownAddressesFor(a).length > 1)) && (
            <div className="p-3 border-b border-[#1E1F22] bg-[#232428] cursor-default">
               <div className="flex flex-wrap gap-1 text-[11px] font-bold">
                  {allAccounts.map((acct) => {
                    const isMain = acct === (auth.session?.user?.email || "");
                    const profile = isMain ? undefined : state.linkedAccountProfiles[acct];
                    const pictureSrc = isMain ? auth.session?.user?.image : profile?.picture;
                    const displayName = isMain ? (auth.session?.user?.name || acct) : (profile?.name || acct);
                    const addresses = actions.ownAddressesFor(acct);
                    const accountLabel = state.useIconLabels ? (
                      <img src={pictureSrc || `/api/avatar?name=${encodeURIComponent(displayName)}`} alt="" referrerPolicy="no-referrer" className="w-4 h-4 rounded-full flex-shrink-0" />
                    ) : acct.split("@")[0];
                    if (addresses.length < 2) {
                      return (
                        <label key={acct} onClick={(e) => e.stopPropagation()} title={acct} className="flex items-center gap-1 cursor-pointer bg-[#313338] px-2 py-1.5 rounded flex-1 justify-center hover:bg-[#3f4147]">
                          <input type="checkbox" checked={state.checkAccounts[acct] !== false} onChange={(e) => actions.setCheckAccounts((prev) => ({ ...prev, [acct]: e.target.checked }))} className="accent-[#5865F2]" />
                          {accountLabel}
                        </label>
                      );
                    }
                    const checkState = accountCheckState(state.checkAccounts, state.checkOwnAddresses, acct, addresses);
                    return (
                      <div key={acct} className="w-full flex flex-col gap-1" onClick={(e) => e.stopPropagation()}>
                        <label title={acct} className="flex items-center gap-1 cursor-pointer bg-[#313338] px-2 py-1.5 rounded justify-center hover:bg-[#3f4147]">
                          <input
                            type="checkbox"
                            checked={checkState === "on"}
                            // 一部のアドレスだけオンのときは中間の表示にする
                            ref={(el) => { if (el) el.indeterminate = checkState === "mixed"; }}
                            onChange={() => {
                              const next = toggleAccountChecks(state.checkAccounts, state.checkOwnAddresses, acct, addresses);
                              actions.setCheckAccounts(next.accounts);
                              actions.setCheckOwnAddresses(next.own);
                            }}
                            className="accent-[#5865F2]"
                          />
                          {accountLabel}
                        </label>
                        <div className="flex flex-wrap gap-1 pl-4 font-normal">
                          {addresses.map(addr => (
                            <label key={addr} title={addr} className="flex items-center gap-1 cursor-pointer bg-[#313338] px-2 py-1 rounded flex-1 min-w-0 hover:bg-[#3f4147]">
                              <input
                                type="checkbox"
                                checked={isOwnAddressVisible(state.checkAccounts, state.checkOwnAddresses, acct, addr)}
                                onChange={(e) => {
                                  const next = toggleOwnAddressCheck(state.checkAccounts, state.checkOwnAddresses, acct, addresses, addr, e.target.checked);
                                  actions.setCheckAccounts(next.accounts);
                                  actions.setCheckOwnAddresses(next.own);
                                }}
                                className="accent-[#5865F2] flex-shrink-0"
                              />
                              <span className="truncate">{addr}</span>
                            </label>
                          ))}
                        </div>
                      </div>
                    );
                  })}
               </div>
            </div>
          )}

          {/* アカウントのタブの中：そのアカウントの自分のアドレスのチェックボックス（アドレスが2つ以上のときだけ） */}
          {activeTab !== ALL_ACCOUNTS_TAB && actions.ownAddressesFor(activeTab).length > 1 && (
            <div className="p-3 border-b border-[#1E1F22] bg-[#232428] cursor-default" onClick={(e) => e.stopPropagation()}>
              <div className="flex flex-wrap gap-1 text-[11px]">
                {actions.ownAddressesFor(activeTab).map(addr => (
                  <label key={addr} title={addr} className="flex items-center gap-1 cursor-pointer bg-[#313338] px-2 py-1 rounded flex-1 min-w-0 hover:bg-[#3f4147]">
                    <input
                      type="checkbox"
                      checked={state.checkOwnAddresses[ownAddressCheckKey(activeTab, addr)] !== false}
                      onChange={(e) => {
                        const checked = e.target.checked;
                        actions.setCheckOwnAddresses((prev) => ({ ...prev, [ownAddressCheckKey(activeTab, addr)]: checked }));
                      }}
                      className="accent-[#5865F2] flex-shrink-0"
                    />
                    <span className="truncate">{addr}</span>
                  </label>
                ))}
              </div>
            </div>
          )}

          <ActionBar app={app} isChat={true} />

          {/* 一覧の取得で詳細を読み込めなかったメールがあるとき（レート制限など）。黙って欠けさせずに知らせる */}
          {state.unloadedCount > 0 && (
            <div role="status" className="flex items-center gap-2 px-3 py-2 text-xs text-gray-300 bg-[#232428] border-b border-[#1E1F22] cursor-default" onClick={(e) => e.stopPropagation()}>
              <WarningIcon className="w-3.5 h-3.5 flex-shrink-0 text-[#FEE75C]" />
              <span className="flex-1 min-w-0">{state.unloadedCount} 件のメールを読み込めませんでした</span>
              <button onClick={() => { void actions.retryUnloaded(); }} disabled={state.isRetryingUnloaded} className="flex-shrink-0 font-bold text-[#5865F2] hover:text-white disabled:text-gray-500">{state.isRetryingUnloaded ? "取り直し中…" : "再試行"}</button>
              <a href={gmailOpenUrl(auth.session?.user?.email)} target="_blank" rel="noopener noreferrer" className="flex-shrink-0 font-bold text-[#5865F2] hover:text-white">Gmail で開く</a>
            </div>
          )}

          {/* Gmail の下書きのうち、チャットに出せないもの（宛先がない・100件を超えた分）。押すと Gmail の下書きを開く */}
          {Object.entries(state.gmailDraftOrphans).filter(([account]) => actions.isAccountVisible(account)).flatMap(([account, o]) => [
            o.noRecipient > 0 ? { key: `${account}-none`, account, text: `宛先のない下書きが${o.noRecipient}件あります` } : null,
            o.more > 0 ? { key: `${account}-more`, account, text: `Re:Mail で扱えない下書きが${o.more}件あります` } : null,
          ]).filter((x): x is { key: string; account: string; text: string } => !!x).map(x => (
            <a key={x.key} href={gmailDraftsUrl(x.account)} target="_blank" rel="noopener noreferrer" onClick={(e) => e.stopPropagation()} className="flex items-center gap-2 px-3 py-1.5 text-[11px] text-gray-400 hover:text-gray-200 bg-[#232428] border-b border-[#1E1F22]">
              <span className="flex-1 min-w-0 truncate">{x.text}{Object.keys(state.gmailDraftOrphans).length > 1 ? `（${x.account}）` : ""}</span>
              <span className="flex-shrink-0 font-bold text-[#5865F2]">Gmail で開く</span>
            </a>
          ))}

          {/* 一覧。アカウントのタブが2つ以上あれば、横スワイプで隣のタブの一覧が指に追随して滑り込む（Playlist 方式。accountTabs.ts） */}
          <div
            ref={listAreaRef}
            className="relative flex-1 min-h-0 overflow-hidden"
            style={canSwipe ? { touchAction: "pan-y" } : undefined}
            onTouchStart={onSwipeStart}
            onTouchMove={onSwipeMove}
            onTouchEnd={onSwipeEnd}
            onTouchCancel={onSwipeEnd}
          >
            <div ref={trackRef} className="absolute inset-0">
              {swiping && ([[-1, prevTab], [1, nextTab]] as const).map(([dir, tab]) => tab && (
                <div key={tab} aria-hidden="true" className="absolute inset-y-0 w-full overflow-hidden p-2 space-y-0.5 pointer-events-none" style={{ left: `${dir * 100}%` }}>
                  {listFor(computed.senderListForTab(tab)).map((sender) => renderRow(sender, true))}
                </div>
              ))}
              <div
                data-chat-list-scroll
                className="absolute inset-0 overflow-y-auto p-2 pb-20 space-y-0.5 cursor-default"
                onScroll={(e) => {
                  const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
                  if (scrollHeight - Math.abs(scrollTop) - clientHeight < 50 && !state.isLoadingMoreChats && !state.chatStatusMessage) {
                    actions.handleLoadMoreChats();
                  }
                }}
              >
                 {state.isLoading && <div className="text-xs text-[#5865F2] font-bold p-2 text-center animate-pulse">読み込み中...</div>}
                 {listFor(computed.senderList).map((sender) => renderRow(sender, false))}
                 {computed.senderList.length > 0 && (
                  <div className="flex flex-col items-center p-3 mt-2 border-t border-[#1E1F22]/50">
                    {state.chatStatusMessage ? (
                      <span className="text-xs text-gray-500 font-medium px-2 py-1 bg-[#232428] rounded text-center">{state.chatStatusMessage}</span>
                    ) : state.isLoadingMoreChats ? (
                      <span className="text-xs text-[#5865F2] font-medium animate-pulse">チャットを追加読み込み中...</span>
                    ) : state.isLoading ? (
                      <span className="text-xs text-[#5865F2] font-medium animate-pulse">初期データ読み込み中...</span>
                    ) : null}
                  </div>
                 )}
              </div>
            </div>

            {/* 右下の＋ボタン（作成）。下の種類のタブの上に浮かせる。チャット一覧を見ているときだけ出す（shouldShowComposeFab） */}
            {showComposeFab && (
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  actions.setModal({ type: "compose_new_chat", targetMode: "current_chat", targets: [] });
                  window.history.pushState({ action: "modal" }, "", window.location.href);
                }}
                title="作成"
                aria-label="作成"
                className="absolute right-4 bottom-4 z-10 w-14 h-14 rounded-full bg-[#5865F2] hover:bg-[#4752C4] text-white shadow-lg flex items-center justify-center transition active:scale-95"
              >
                <PlusIcon className="w-6 h-6" />
              </button>
            )}
          </div>

          {/* 種類のタブ（画面の下に固定）。タップで切り替えるだけで、スライドはしない */}
          <nav className="flex-shrink-0 flex gap-1 px-3 pt-2 pb-[max(0.5rem,env(safe-area-inset-bottom))] bg-[#232428] border-t border-[#1E1F22] cursor-default" onClick={(e) => e.stopPropagation()}>
            {([["individual", "個人チャット"], ["group", "グループチャット"], ["filter", "フィルター"]] as const).map(([tab, label]) => (
              <button
                key={tab}
                onClick={() => actions.changeChatTab(tab)}
                aria-pressed={state.activeChatTab === tab}
                className={`flex-1 py-2 rounded text-xs font-bold transition ${state.activeChatTab === tab ? "bg-[#5865F2] text-white" : "bg-[#313338] text-gray-400 hover:bg-[#3f4147]"}`}
              >
                {label}
              </button>
            ))}
          </nav>
        </aside>
  );
}
