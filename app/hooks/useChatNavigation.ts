// チャットを開く・戻る：チャットを開く（前のチャットを端末内に置いておき、戻ったらすぐ出す）・相手やグループのチャットを作る・
// 送信元のアドレスを切り替える・モバイルの戻る。useMailApp.ts から分けた（動きは変えない）
import type { MutableRefObject } from "react";
import type { Session } from "next-auth";
import type { ChatConfig, ModalState, SelectionMode } from "../types/mail";
import type { Email } from "../types/email";
import { isComposeBodyEmpty, withQuote } from "../lib/composeHtml";
import type { InlineImage } from "../lib/composeEditor";
import type { ComposeRecipient } from "../lib/composeRecipients";
import type { ChatListTab } from "../lib/filterMatch";
import { type RoomKeyStr, asLocalKey, encodeRoomKey, decodeRoomKey, keysOf } from "../lib/roomKey";
import { mergeEmails } from "../lib/historySync";
import { chatEntry, chatExitHistory } from "../lib/chatExitHistory";
import { menuHistory } from "../lib/menuHistory";
import { searchResume } from "../lib/searchResume";
import type { useMailSync } from "./useMailSync";
import type { useDrafts, CarriedDraft, Attachment } from "./useDrafts";
import type { SetState, ConfigsApi } from "./mailAppTypes";
import { CHAT_LIST_SCROLL_SELECTOR } from "../lib/accountTabs";
import { scrollTopOf } from "../lib/scrollPosition";

type MailSyncApi = ReturnType<typeof useMailSync>;

export function useChatNavigation({
  session, isMobile, setEmails, emailsRef, selectedSender, setSelectedSender, groupedEmails, chatConfigs, chatConfigsRef, activeChatTab, getRoomAddress, updateChatConfig,
  setModal, setSelectionMode, setSelectedIds, hasPushedSelectRef, setFindBarOpen, setFindBarKeyword, setFindBarMatchIndex, hasPushedFindBarRef, chatCacheRef, chatCacheLimitRef, chatNextPageTokenRef, setChatNextPageToken, groupMemberTokensRef,
  setMsgStatusMessage, fetchCrossboxForRoom, fetchChatCrossbox, addDraftChat, carryDraftRef, currentCompose, insertedSignatureRef,
  replyAttachments, replyToMessage, setReplyToMessage, replySubject, setReplySubject, recipients, showInfoToast,
}: {
  session: Session | null;
  isMobile: boolean;
  setEmails: SetState<Email[]>;
  emailsRef: MutableRefObject<Email[]>;
  selectedSender: RoomKeyStr | null;
  setSelectedSender: SetState<RoomKeyStr | null>;
  groupedEmails: Record<RoomKeyStr, Email[]>;
  chatConfigs: Record<RoomKeyStr, ChatConfig>;
  chatConfigsRef: MutableRefObject<Record<RoomKeyStr, ChatConfig>>;
  activeChatTab: ChatListTab;
  getRoomAddress: (room: RoomKeyStr) => string;
  updateChatConfig: ConfigsApi["updateChatConfig"];
  setModal: SetState<ModalState>;
  setSelectionMode: SetState<SelectionMode>;
  setSelectedIds: SetState<string[]>;
  hasPushedSelectRef: MutableRefObject<boolean>;
  setFindBarOpen: SetState<boolean>;
  setFindBarKeyword: SetState<string>;
  setFindBarMatchIndex: SetState<number>;
  hasPushedFindBarRef: MutableRefObject<boolean>;
  chatCacheRef: MutableRefObject<Map<string, { emails: Email[]; chatNextPageToken: string | null; groupMemberTokens?: Record<string, string>; lruTime: number }>>;
  chatCacheLimitRef: MutableRefObject<number>;
  chatNextPageTokenRef: MutableRefObject<string | null>;
  setChatNextPageToken: SetState<string | null>;
  groupMemberTokensRef: MutableRefObject<Record<string, string>>;
  setMsgStatusMessage: SetState<string | null>;
  fetchCrossboxForRoom: MailSyncApi["fetchCrossboxForRoom"];
  fetchChatCrossbox: MailSyncApi["fetchChatCrossbox"];
  addDraftChat: ReturnType<typeof useDrafts>["addDraftChat"];
  carryDraftRef: MutableRefObject<CarriedDraft | null>;
  currentCompose: () => { html: string; images: InlineImage[] };
  insertedSignatureRef: MutableRefObject<string | null>;
  replyAttachments: Attachment[];
  replyToMessage: Email | null;
  setReplyToMessage: SetState<Email | null>;
  replySubject: string;
  setReplySubject: SetState<string>;
  recipients: ComposeRecipient[] | null;
  showInfoToast: (message: string | null, durationMs?: number) => void;
}) {
  // メッセージ画面の「＜」・左端スワイプ・ナビバーのホーム用。履歴を1つ戻すだけだと、
  // 検索バー・選択モードの履歴や、重なった #chat の履歴を消費するだけで画面が変わらず、
  // 2回押さないと一覧へ戻れないことがある（2026-12-18 実機）。画面を直接一覧へ戻し、
  // 今の履歴を一覧用の履歴に置き換える（#chat も外す）
  const backToChatList = () => {
    setSelectedSender(null);
    localStorage.removeItem("remail_selected_sender");
    setModal(null); setSelectionMode("none"); setSelectedIds([]);
    hasPushedSelectRef.current = false;
    setFindBarOpen(false); setFindBarKeyword(""); setFindBarMatchIndex(-1);
    hasPushedFindBarRef.current = false;
    window.history.replaceState({}, "", `${window.location.pathname}${window.location.search}`);
  };

  // スマホのメッセージ画面の「＜」・左端スワイプ用。ブラウザの戻るでチャットの記録から戻ったときと同じ行き先へ、1回で戻る
  // （チャットが積んだ履歴を続けて戻り、着いた先の popstate で一覧・検索結果に揃える。lib/chatExitHistory.ts。2026-12-19 本人指摘）。
  // 履歴で戻れないときは直接一覧へ戻す
  const exitChat = () => {
    if (!selectedSender) { backToChatList(); return; }
    menuHistory.discardAll();
    chatExitHistory.exit(selectedSender, window.history.state, backToChatList);
  };

  // PCのメッセージ画面の「＜」で、戻る状態が無くなったらメッセージ画面だけを閉じる（2026-12-18 本人指示）。
  // 検索・設定の画面は閉じない（検索結果から開いたメッセージを閉じても検索カラムは残る）
  const closeChat = () => {
    if (!selectedSender) return;
    setSelectedSender(null);
    localStorage.removeItem("remail_selected_sender");
    setSelectionMode("none"); setSelectedIds([]);
    hasPushedSelectRef.current = false;
    setFindBarOpen(false); setFindBarKeyword(""); setFindBarMatchIndex(-1);
    hasPushedFindBarRef.current = false;
    if (window.location.hash === "#chat" && window.history.state?.chat) {
      window.history.replaceState({}, "", `${window.location.pathname}${window.location.search}`);
    }
  };

  const safeBack = () => {
    const state = window.history.state;
    if (state && (state.action || state.chat)) {
      window.history.back();
    } else if (isMobile && selectedSender) {
      // スマホ表示でメッセージ画面が開いているのに、履歴側に「チャットを開いた」記録が無いケース
      // （PC表示で開いた後に画面幅が縮んでスマホ表示に切り替わった場合など）へのフォールバック。
      // history.back() 任せだと戻れずメッセージ画面に固定されてしまうため、直接チャット一覧に戻す
      backToChatList();
    } else {
      setModal(null); setSelectionMode("none"); setSelectedIds([]);
    }
  };

  // アクション実行後: モーダルと選択モードを両方終了し履歴も整理する
  const exitAfterAction = () => {
    setModal(null);
    setSelectionMode("none");
    setSelectedIds([]);
    const steps = hasPushedSelectRef.current ? 2 : 1;
    hasPushedSelectRef.current = false;
    window.history.go(-steps);
  };

  const openChat = async (sender: RoomKeyStr, opts?: { replaceHistory?: boolean; fromSearch?: boolean }) => {
    // 検索結果から開いたのでなければ、検索へ戻す用に残した状態は捨てる（あとの戻る操作で検索を開き直さない）
    if (!opts?.fromSearch) searchResume.clear();
    // 現在のチャットを LRU キャッシュに保存
    const prevSender = selectedSender;
    if (prevSender && prevSender !== sender && chatCacheLimitRef.current > 0) {
      // senderRoom はローカルキー（自分のアドレス入り）、From / To と比べるのは相手の部分
      const { localKey: prevKey, partnerKey: prevLocal } = decodeRoomKey(prevSender);
      const senderEmails = emailsRef.current.filter((e) => {
        if (e.senderRoom === prevKey) return true;
        const room = e.from?.split("<")[0].replace(/"/g, "").trim() || "Unknown";
        return room === prevLocal || e.from?.includes(prevLocal) || e.to?.includes(prevLocal);
      });
      chatCacheRef.current.set(prevSender, {
        emails: senderEmails,
        chatNextPageToken: chatNextPageTokenRef.current,
        groupMemberTokens: chatConfigsRef.current[prevSender]?.isGroup ? { ...groupMemberTokensRef.current } : undefined,
        lruTime: Date.now(),
      });
      // LRU 上限を超えた古いエントリを削除
      if (chatCacheRef.current.size > chatCacheLimitRef.current) {
        const sorted = [...chatCacheRef.current.entries()].sort(([, a], [, b]) => a.lruTime - b.lruTime);
        chatCacheRef.current.delete(sorted[0][0]);
      }
    }

    setSelectedSender(sender);
    if (typeof window !== "undefined") {
      localStorage.setItem("remail_selected_sender", sender);
      localStorage.removeItem("remail_scroll_main");
      const asideEl = document.querySelector(CHAT_LIST_SCROLL_SELECTOR);
      if (asideEl) localStorage.setItem(`remail_scroll_aside_${activeChatTab}`, scrollTopOf(asideEl as HTMLElement).toString());
    }
    // 返信元はここでは外さない。チャットを切り替えたら、下書きの読み戻しが移り先の下書きの返信元を入れ直す。
    // ここで外すと、開いているチャットを一覧でもう一度押しただけで返信元が外れ、本文と件名「Re:」だけ残って
    // スレッドの分かれた新しいメールとして送られてしまう（実機で起きた）
    setMsgStatusMessage(null);
    if (isMobile) {
      // 検索結果からのジャンプなど、現在の履歴エントリ(検索モーダル用)を新規に積まず
      // その場でチャット用エントリに置き換えたい場合に replaceHistory を使う
      // （go()/back() は非同期のため、直後に別のpushStateを行うと競合してしまう。
      //   replaceStateは同期的なのでこの問題が起きない）
      if (opts?.replaceHistory) window.history.replaceState(chatEntry(sender), '', `#chat`);
      // 同じチャットをもう一度開いたときは履歴を重ねない（戻るを1回消費するだけの履歴を作らない）
      else if (!(prevSender === sender && window.location.hash === "#chat" && window.history.state?.chat === sender)) {
        window.history.pushState(chatEntry(sender), '', `#chat`);
      }
    }

    // キャッシュがあれば復元、なければ通常フェッチ
    const cached = chatCacheRef.current.get(sender);
    if (cached) {
      cached.lruTime = Date.now();
      setEmails(prev => mergeEmails(prev, cached.emails, session?.user?.email || ""));
      groupMemberTokensRef.current = cached.groupMemberTokens ? { ...cached.groupMemberTokens } : {};
      setChatNextPageToken(cached.chatNextPageToken || "FIRST_PAGE");
      chatNextPageTokenRef.current = cached.chatNextPageToken || "FIRST_PAGE";
    } else {
      groupMemberTokensRef.current = {};
      setChatNextPageToken("FIRST_PAGE");
      await fetchCrossboxForRoom(sender);
    }
    // 追加読み込みはuseEffectベースの自動トリガー（chatNextPageToken変化で発火）に委ねる
  };

  // 「作成」モーダルの確定操作: 既にやり取りのある宛先ならそのチャットを開き、
  // 初めての宛先なら未送信の下書きチャットとして新規に開く
  // accountEmail は新規アドレスを複合化する際にだけ使う（「作成」モーダルのアカウント選択UIから渡される。
  // 未指定時はメインアカウント）。既存の宛先（contactDirectory由来の複合キー）を選んだ場合は
  // そのままそのアカウントで開くため、accountEmailは無視される
  // 宛先とアカウントから、開くチャット（既存ならそのチャット、無ければ新しいチャットのキー）を決める
  // ownAddress はチャットの自分のアドレス（新しいチャットの差出人。未指定は主アドレス）。同じ相手でも自分のアドレスが違えば別のチャット
  const resolveDirectRoom = (identifier: string, accountEmail?: string, ownAddress?: string): { room: RoomKeyStr; existing: boolean } | null => {
    const trimmed = identifier.trim();
    if (!trimmed) return null;
    const myEmail = session?.user?.email || "";
    const targetAccountEmail = accountEmail || myEmail;
    const targetOwn = (ownAddress || targetAccountEmail).trim().toLowerCase();
    // contactDirectory の候補選択は既に複合キー（room）そのものが渡ってくる。
    // 新規入力のメールアドレス/表示名は区切り文字を含まないので、選択されたアカウント名義で複合化する
    let directKey: RoomKeyStr;
    try {
      decodeRoomKey(trimmed);
      directKey = trimmed as RoomKeyStr;
    } catch {
      directKey = encodeRoomKey(targetAccountEmail, asLocalKey(trimmed), targetOwn);
    }

    let existingRoom: RoomKeyStr | null = null;
    if (groupedEmails[directKey] && !chatConfigs[directKey]?.isGroup) {
      existingRoom = directKey;
    } else {
      const idLower = trimmed.toLowerCase();
      // 対象アカウント（targetAccountEmail）が一致するルームだけを既存チャットの候補にする。
      // これを見ないと、別アカウントに同じアドレスの相手がいる場合、そちらのチャットを
      // 誤って開いてしまう（新規に選んだアカウントではなく既存のアカウント側が開かれる）
      existingRoom = keysOf(groupedEmails).find(room =>
        !chatConfigs[room]?.isGroup &&
        decodeRoomKey(room).accountEmail === targetAccountEmail &&
        decodeRoomKey(room).ownAddress === targetOwn &&
        getRoomAddress(room) === idLower
      ) || null;
    }

    return existingRoom ? { room: existingRoom, existing: true } : { room: directKey, existing: false };
  };

  const createOrOpenChat = async (identifier: string, accountEmail?: string, opts?: { replaceHistory?: boolean }, ownAddress?: string): Promise<RoomKeyStr | null> => {
    const target = resolveDirectRoom(identifier, accountEmail, ownAddress);
    if (!target) return null;
    if (!target.existing) addDraftChat(target.room);
    await openChat(target.room, opts);
    return target.room;
  };

  // 返信欄の「送信元」を別の差出人のアドレス（ほかのアカウントのアドレス・同じアカウントのエイリアス）に切り替える。
  // そのアカウントとアドレスで、同じ相手との既存のチャット（無ければ新しいチャット）を開く。入力中の本文・添付・送信先は切り替え先へ持っていく。
  // 返信元は外す（スレッドはアカウント・自分のアドレスごとのチャットにあるため）
  const switchSendAccount = async (targetAccount: string, targetAddress?: string) => {
    const room = selectedSender;
    setModal(null);
    const cameFromModal = typeof window !== "undefined" && window.history.state?.action === "modal";
    const closeModalEntry = () => { if (cameFromModal) window.history.replaceState(isMobile && room ? chatEntry(room) : {}, "", window.location.href); };
    if (!room) { closeModalEntry(); return; }
    const { accountEmail: current, ownAddress: currentOwn, partnerKey } = decodeRoomKey(room);
    const targetOwn = (targetAddress || targetAccount).trim().toLowerCase();
    if (current.toLowerCase() === targetAccount.toLowerCase() && currentOwn === targetOwn) { closeModalEntry(); return; }
    const address = getRoomAddress(room) || partnerKey;
    const now = currentCompose();
    const hasInput = !!(!isComposeBodyEmpty(now.html) || replyAttachments.length || (!replyToMessage && replySubject) || recipients);
    const dest = resolveDirectRoom(address, targetAccount, targetOwn);
    if (!dest || dest.room === room) { closeModalEntry(); return; }
    // 開く前に決めておく（開いた直後に下書きの読み戻しが走るため）。
    // 持っていった内容は、切り替え先で読み戻せたら切り替え元の下書きから消す（両方に残って二重に送られないように）
    if (hasInput) {
      carryDraftRef.current = {
        room: dest.room, fromRoom: room, subject: replyToMessage ? "" : replySubject, html: replyToMessage ? withQuote(now.html, null) : now.html, images: now.images,
        insertedSignature: insertedSignatureRef.current, attachments: replyAttachments,
        recipients, recipientsBase: null, replyToMessage: null,
      };
    }
    if (!dest.existing) addDraftChat(dest.room);
    await openChat(dest.room, { replaceHistory: cameFromModal });
    if (!isMobile && cameFromModal) window.history.replaceState({}, "", window.location.href);
    showInfoToast(`送信元を ${targetOwn} に切り替えました`, 2500);
  };

  // 「作成」モーダルで複数の宛先を選んだ場合のグループチャット作成。
  // members は contactDirectory 由来の複合キーと、新規入力の生アドレスが混在する。
  // accountEmail はこのグループ自身をどのアカウント名義で作るか（「作成」モーダルのアカウント選択UIから
  // 渡される。未指定時はメインアカウント）
  // ownAddress はグループの自分のアドレス（差出人）。未指定なら、既存のチャットから選んだメンバーがみな同じ自分のアドレスならそれ、違えば主アドレス
  const createGroupChat = async (name: string, members: string[], memberAddresses: string[], accountEmail?: string, ownAddress?: string) => {
    const myEmail = accountEmail || session?.user?.email || "";
    const memberOwns = new Set(members.map(m => { try { return decodeRoomKey(m).ownAddress; } catch { return ""; } }).filter(Boolean));
    const groupOwn = (ownAddress || (memberOwns.size === 1 ? [...memberOwns][0] : myEmail)).trim().toLowerCase();
    // グループの設定はローカルキー（自分のアドレス入り）で保存する。メンバーは同じ自分のアドレスの中の相手（partnerKey）
    const groupRoom = encodeRoomKey(myEmail, asLocalKey(`group:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`), groupOwn);
    const groupRoomLocal = decodeRoomKey(groupRoom).localKey;

    const toMemberKey = (m: string): RoomKeyStr => {
      try { decodeRoomKey(m); return m as RoomKeyStr; } catch { return encodeRoomKey(myEmail, asLocalKey(m), groupOwn); }
    };
    const localMembers = members.map(m => decodeRoomKey(toMemberKey(m)).partnerKey);

    await updateChatConfig(groupRoomLocal, {
      customName: name, createdName: name, isGroup: true, groupMembers: localMembers, groupMemberAddresses: memberAddresses,
    }, myEmail);

    setSelectedSender(groupRoom);
    if (typeof window !== "undefined") {
      localStorage.setItem("remail_selected_sender", groupRoom);
      localStorage.removeItem("remail_scroll_main");
    }
    setReplyToMessage(null); setReplySubject("");
    if (isMobile) window.history.pushState(chatEntry(groupRoom), '', '#chat');

    // 各メンバーの過去のやり取りを読み込んでおく（作成直後からグループの内容が見えるように）
    await Promise.all(localMembers.map(m => fetchChatCrossbox(m, myEmail, false).catch(() => {})));
  };

  return { safeBack, backToChatList, exitChat, closeChat, exitAfterAction, openChat, resolveDirectRoom, createOrOpenChat, switchSendAccount, createGroupChat };
}
