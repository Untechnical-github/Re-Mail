import { useStableSession } from "./useStableSession";
import { useNotifications } from "./useNotifications";
import type { UndoWindow } from "../lib/sendUndo";
import { useState, useEffect, useMemo, useRef, useCallback, type Dispatch, type SetStateAction } from "react";
import { setDefaultRecipientsResolver, scanDraftContent } from "../lib/drafts";
import { applyLabelOverrides, loadLabelOverrides, type LabelOverrides } from "../lib/labelOverrides";
import { menuHistory } from "../lib/menuHistory";
import { isSearchEntry, searchResume } from "../lib/searchResume";
import { navTabHistory } from "../lib/navTabHistory";
import { chatEntry, chatExitHistory } from "../lib/chatExitHistory";
import { pcChatHistory } from "../lib/pcChatHistory";
import { BASE_ENTRY, isHistoryLoad, isOrphanEntry, shouldRestoreModal, startupBaseOps } from "../lib/historyBase";
import { scrollTopOf, setScrollTopOf } from "../lib/scrollPosition";
import { isStaleAfterReload, modalAfterPop, restoredModalHistory, shouldCloseChatOnPop, skippedSettingsForward } from "../lib/mailAppHelpers";
import { useGmailLabels } from "./useGmailLabels";
import { useContactGroups } from "./useContactGroups";
import { useCalendarInvites } from "./useCalendarInvites";
import { ChatConfig, SelectionMode, ModalState } from "../types/mail";
import { Email } from "../types/email";
import { clearDeviceData, clearLegacyPinnedCache, DEVICE_OWNER_KEY } from "../lib/deviceData";
import { isComposeBodyEmpty, hasForwardQuote } from "../lib/composeHtml";
import type { InlineImage } from "../lib/composeEditor";
import type { ComposeEditorApi } from "../components/ComposeEditor";
import { ChatListTab, parseChatListTab } from "../lib/filterMatch";
import { RoomKeyStr, type LocalKey, decodeRoomKey, encodeRoomKey, keysOf } from "../lib/roomKey";
import { logError, logWarn } from "../lib/safeLog";
import { mailBodyModeOf, searchTapActionOf, type SearchTapAction, type AccountSettings, type CommonMailSettings } from "../lib/syncedSettings";

import { type ComposeRecipient } from "../lib/composeRecipients";
import { mailIdentity, stillUnloaded } from "../lib/historySync";
import { normalizeAliasReceived } from "../lib/groupEmails";
import { useSendAs } from "./useSendAs";
import { useConfigs } from "./useConfigs";
import { useDrafts, useDraftChatCleanup } from "./useDrafts";
import { useGmailDraftSync, type DraftLinkRef, type GmailDraftSyncApi } from "./useGmailDraftSync";
import { useGmailDraftInbound, type DraftChoice } from "./useGmailDraftInbound";
import type { OutgoingContent, PreparedOutgoing } from "./useSend";
import { useMailboxActions } from "./useMailboxActions";
import { useCompose } from "./useCompose";
import { useDriveAttach } from "./useDriveAttach";
import { useSend } from "./useSend";
import { useForward } from "./useForward";
import { useEmailModals } from "./useEmailModals";
import { useMailSync } from "./useMailSync";
import { useAttachmentProbe } from "./useAttachmentProbe";
import { useBodyLoader } from "./useBodyLoader";
import { useStarredFetch } from "./useStarredFetch";
import { tabFetchPlan } from "../lib/tabFetch";
import { useLoadMore } from "./useLoadMore";
import { useFindBar } from "./useFindBar";
import { useRooms } from "./useRooms";
import { useChatList } from "./useChatList";
import { useChatArchive } from "./useChatArchive";
import { useChatCollect } from "./useChatCollect";
import { archivedRoomsOf, archivedRoomsFromFilters, isChatArchiveRule, type ArchiveFilterInfo } from "../lib/chatArchive";
import { loadFailed } from "../lib/loadRetry";
import { enqueueRelogin, fetchSessionCheck, RELOGIN_FLAG_KEY, type ReloginReason, type ReloginRequest } from "../lib/relogin";
import { chatArchiveOf, filtersReadable, chatArchiveFilter, filtersToCreate, legacyFilterToGmail, type GmailFilter, type NewGmailFilter } from "../lib/gmailFilters";
import { useGmailFilters } from "./useGmailFilters";
import { useGmailSettings } from "./useGmailSettings";
import { isListedCategory, isListedOtpCached, type CategoryTab } from "../lib/otpDetect";
import { sortRoomsByTabLatest } from "../lib/chatTabEmails";
import { roomHiddenFromMain, PLACE_TAB_KEYS, orderAccountTabs, sanitizeUiPrefs, resolveTheme, FONT_SIZE_PX, THEME_STORAGE_KEY, FONT_SIZE_STORAGE_KEY, DEFAULT_SCROLLBAR, type UiPrefs, type Theme, type FontSize } from "../lib/uiPrefs";
import { useChatNavigation } from "./useChatNavigation";
import { useAccounts } from "./useAccounts";
import type { EmailModalState, AttachmentModalState } from "./mailAppTypes";
import { isListedStarred, isListedImportant, isListedUnread, markedRooms } from "../lib/starred";
import { isListedLabel, labelTabsOf, parseLabelTab } from "../lib/labelTabs";
import { contactMemberAddresses, contactTabGone, contactTabRooms, contactTabsOf, parseContactTab } from "../lib/contactTabs";
import { labelBandItems } from "../lib/talkBands";
import { resolveChatTab, customTabRooms, emailMatchesTab, emailsNeedingBodyForTab, customTabValue, customTabIdOf, addCustomTab, updateCustomTab, removeCustomTab, setTabHidden, type CustomTab, type TabConditions, type HideableTab } from "../lib/customTabs";

// 追加したタブの条件が本文を要するとき、一度に本文を取る最大の通数（新しい順）。古いメールは「さらに読み込む」・チャットを開いたときに揃う
const CUSTOM_TAB_BODY_LIMIT = 200;
const SHOWN_BODY_IDS_MAX = 200;
// 起動時に読み飛ばす古い履歴の記録の数の上限と、戻るの1回を待つ時間
const RESTORE_STALE_HISTORY_MAX = 10;
const RESTORE_STALE_POP_WAIT_MS = 1000;
// 読み飛ばされた設定の記録へ進み直すとき、popstate を待つ時間（来なければ設定を閉じる）
const SETTINGS_FORWARD_WAIT_MS = 500;
import { ownAddressList, senderChoices, visibleSenderChoices, sendAsLoadStatus, checkReceiveOnlyAddress, receivingAddresses, discoverOwnAddresses } from "../lib/ownAddresses";
import { parseAddress } from "../lib/mime";
import { ACCOUNT_TAB_STORAGE_KEY, ALL_ACCOUNT_TAB, CHAT_LIST_SCROLL_SELECTOR, accountOfTab, accountTabList, sameAccount, actionTabOf, canSwitchAccountTab, isAccountInTab, isRoomShownInTab, parseAccountTabKey, resolveAccountTab, roomTabKey } from "../lib/accountTabs";
import { isShownEmail, resolveBoxes, boxDisplayMode, type BoxesResolver } from "../lib/visibleBoxes";
import { extraBoxesOf } from "../lib/chatCollect";
import { getFindBarBoxKey } from "../lib/filterMatch";
import { MOUSE_QUERY } from "../lib/selectionInput";

// 入力欄の確認画面（チャットを移る・引用の注意）
export type ComposeDialog =
  // secondaryLabel・onSecondary：確認のボタンのほかにもう1つの選び方（ドライブのファイルを共有せずに送信）
  | { kind: "confirm"; title: string; message: string; confirmLabel: string; onConfirm: () => void; onCancel?: () => void; secondaryLabel?: string; onSecondary?: () => void }
  // Gmail の下書きとこの画面の入力の両方が書き換えられた：知らせて比べて見せる（閉じたら入力を残して同期を再開する）
  | { kind: "draftConflict"; gmail: { preview: string; date: number }; local: { preview: string; date: number }; onDismiss: () => void }
  // 同じ相手への Gmail の下書きが複数あるときに選ぶ（onDelete は入力欄に出していない下書きを消す）
  | { kind: "draftPicker"; items: DraftChoice[]; onPick: (key: string) => void; onDelete: (key: string) => void };

export function useMailApp() {
  const { data: session, status, update: updateSession } = useStableSession();
  const [emails, setEmailsRaw] = useState<Email[]>([]);
  // 自分で付け外ししたラベル（スター・重要マーク・ユーザーのラベル）の記録（lib/labelOverrides.ts）。画面の一覧への書き込みは必ずここを通し、古い取得の結果で戻さない。
  // ログインのアカウントは ref で持つ（古い setEmails を持ったままの処理があっても、同じ判断になるように）
  // 再読み込みをまたいで sessionStorage に持つ（lib/labelOverrides.ts）
  const [initialLabelOverrides] = useState<LabelOverrides>(() => loadLabelOverrides(typeof window === "undefined" ? null : window.sessionStorage, Date.now()));
  const labelOverridesRef = useRef<LabelOverrides>(initialLabelOverrides);
  const sessionEmailRef = useRef("");
  useEffect(() => { sessionEmailRef.current = session?.user?.email || ""; }, [session]);
  const setEmails: Dispatch<SetStateAction<Email[]>> = useCallback((u) => {
    setEmailsRaw(prev => applyLabelOverrides(typeof u === "function" ? (u as (p: Email[]) => Email[])(prev) : u, labelOverridesRef.current, sessionEmailRef.current, Date.now()));
  }, []);
  const [isLoading, setIsLoading] = useState(false);
  const [selectedSender, setSelectedSender] = useState<RoomKeyStr | null>(() => {
    if (typeof window === "undefined") return null;
    // リロードやタブを閉じても開いていたメッセージ画面を復元できるよう localStorage に保存する
    const saved = localStorage.getItem("remail_selected_sender");
    if (!saved) return null;
    try {
      decodeRoomKey(saved);
      return saved as RoomKeyStr;
    } catch {
      // 読めない値は無視する（開いていたチャットを復元しないだけで、ほかは止めない）
      return null;
    }
  });
  const [chatConfigs, setChatConfigs] = useState<Record<RoomKeyStr, ChatConfig>>({} as Record<RoomKeyStr, ChatConfig>);
  // 個別メッセージ単位の設定（ピン留め）。room単位のchatConfigsとはキー空間が異なる
  // （chatConfigsのキーは相手名/group:xxxxのようなroom、こちらはGmailメッセージIDそのもの）

  const [isLoadingMore, setIsLoadingMore] = useState(false);
  // メッセージ画面上部に表示するCtrl+F風の検索バー（キーワードのハイライト・上下移動を兼ねる）。
  // 検索モーダルの結果からジャンプして開く場合と、メッセージ画面の検索ボタンから直接開く場合がある
  const [findBarOpen, setFindBarOpen] = useState(false);
  const [findBarKeyword, setFindBarKeyword] = useState("");
  const [findBarMatchIndex, setFindBarMatchIndex] = useState(-1);
  // 検索バーの対象フィールド（件名/本文）。両方ONなら両方、片方だけなら片方の中のみを検索・ハイライト対象にする
  const [findBarSearchSubject, setFindBarSearchSubjectState] = useState(true);
  const [findBarSearchBody, setFindBarSearchBodyState] = useState(true);
  // 検索バー独自の場所フィルター（既存のチェックボックスとは非同期＝別管理）。件名/本文の絞り込みとは別枠で表示する
  const [findBarBoxFilter, setFindBarBoxFilter] = useState<Record<"inbox" | "archive" | "sent" | "spam" | "trash", boolean>>({
    inbox: true, archive: true, sent: true, spam: true, trash: true,
  });
  const skipFindBarAutoCloseRef = useRef(false);
  const hasPushedFindBarRef = useRef(false);
  // Re:Mail 独自の表示の設定（共通設定。並び順・テーマ・文字サイズ・Enter で送信など。app/lib/uiPrefs.ts）。D1 から読むまでは既定
  const [uiPrefs, setUiPrefsState] = useState<UiPrefs>({});
  const setUiPrefs = (patch: Partial<UiPrefs>) => setUiPrefsState(prev => sanitizeUiPrefs({ ...prev, ...patch }));
  // テーマ・文字サイズ（D1 から読むまではこの端末の写し）。自動は端末の明るさの設定に合わせ、変わったら追う
  const [storedLook] = useState<{ theme: Theme | null; fontSize: FontSize | null }>(() => {
    if (typeof window === "undefined") return { theme: null, fontSize: null };
    try { return { theme: localStorage.getItem(THEME_STORAGE_KEY) as Theme | null, fontSize: localStorage.getItem(FONT_SIZE_STORAGE_KEY) as FontSize | null }; } catch { return { theme: null, fontSize: null }; }
  });
  const [prefersLight, setPrefersLight] = useState<boolean>(() => typeof window !== "undefined" && !!window.matchMedia?.("(prefers-color-scheme: light)").matches);
  useEffect(() => {
    const mq = typeof window !== "undefined" ? window.matchMedia?.("(prefers-color-scheme: light)") : undefined;
    if (!mq) return;
    const onChange = () => setPrefersLight(mq.matches);
    mq.addEventListener("change", onChange);
    return () => mq.removeEventListener("change", onChange);
  }, []);
  const resolvedTheme = resolveTheme(uiPrefs.theme || storedLook.theme || "auto", prefersLight);
  const fontSizePref: FontSize = uiPrefs.fontSize || storedLook.fontSize || "normal";
  // <html> に当てる（色の置き換えは globals.css）
  useEffect(() => {
    document.documentElement.dataset.theme = resolvedTheme;
    document.documentElement.style.fontSize = `${FONT_SIZE_PX[fontSizePref] || 16}px`;
    try {
      if (uiPrefs.theme) localStorage.setItem(THEME_STORAGE_KEY, uiPrefs.theme);
      if (uiPrefs.fontSize) localStorage.setItem(FONT_SIZE_STORAGE_KEY, uiPrefs.fontSize);
    } catch { /* 保存できない環境では、この画面の間だけ */ }
  }, [resolvedTheme, fontSizePref, uiPrefs.theme, uiPrefs.fontSize]);
  // スクロールバーの非表示（PC版だけ。効く条件は globals.css の any-pointer: fine）。モーダルも含めるため <html> に当てる
  useEffect(() => {
    document.documentElement.dataset.scrollbar = uiPrefs.scrollbar || DEFAULT_SCROLLBAR;
  }, [uiPrefs.scrollbar]);
  // アカウント設定（アカウントごと。名前と型は app/lib/syncedSettings.ts の ACCOUNT_SETTING_TYPES）。
  // 今は「メールの外部の画像を、押さずに毎回読み込むか」だけ（既定はオフ。読み込むと送り手に開封が伝わる）。
  // そのアカウントの D1 の置き場所に持ち、ログアウトしても変えない。読み込むまでは既定（オフ）のまま
  const [accountSettings, setAccountSettings] = useState<Record<string, AccountSettings>>({});
  // アカウント設定を読み終えたか（Gmail の下書きとの同期は、読み終えるまで始めない。オフにしている人の分を保存しないため）
  const [accountSettingsLoaded, setAccountSettingsLoaded] = useState(false);
  // 宛先の表示設定（共通設定・既定はオフ）。送ったメールに「To 1・Cc 2・Bcc 1」、受け取ったメールに自分の立場（To / Cc）を出す
  // 表示中の場所（app/lib/visibleBoxes.ts）。場所のチェックボックスは廃止し、受信箱＋送信済みで固定にした。
  // チャット一覧・トーク・検索・一括操作の対象範囲はこれに合わせる（ほかの場所のメールは、トークの読み込みボタンで1通ずつ出す）
  // 以前の場所・アカウント・自分のアドレスのチェックボックスの端末の値は使わないので消す（チャット一覧はタブで分ける。app/lib/accountTabs.ts）
  useEffect(() => {
    try {
      for (const k of ["remail_box_settings", "remail_account_settings", "remail_own_address_settings"]) localStorage.removeItem(k);
    } catch { /* 使えない環境では何も残っていない */ }
  }, []);
  // メールの所属アカウント（e.accountId、未設定ならメインアカウント）が、選んでいるタブ（チャット一覧の上。
  // app/lib/accountTabs.ts）のアカウントか。場所の表示とは独立した、ハードなフィルター（revealedCrossPromptsによる個別解除は無い）
  // 「すべて」タブなら全アカウント
  const isAccountVisible = (accountId?: string) => isAccountInTab(accountTabs, activeAccountTab, accountId || (session?.user?.email || ""));
  // チャット画面のタブ（メイン・アーカイブ・追加したタブなど）。設定ではなく画面の状態なので、
  // この端末のブラウザにだけ保存する（D1には保存しない＝他の端末には同期されない）ので、
  // リロード・タブを閉じる・ログアウトをまたいでも維持されるが、別端末には影響しない
  const [rawChatTab, setActiveChatTab] = useState<ChatListTab>(() => {
    if (typeof window === "undefined") return "individual";
    // 廃止した「フィルター」タブ（"filter"）が保存されていたら個人タブとして読む
    return parseChatListTab(localStorage.getItem("remail_active_chat_tab"));
  });
  // 「タブを編集」で足したタブ（共通設定）。タブを消したあとに、そのタブを選んだままにならないよう、読み終えたあとは個人タブへ戻す
  const [customTabs, setCustomTabs] = useState<CustomTab[]>([]);
  const [customTabsLoaded, setCustomTabsLoaded] = useState(false);
  // 非表示にしたスター・重要タブ（共通設定）。選んでいたら個人タブに戻す
  const [hiddenTabs, setHiddenTabs] = useState<HideableTab[]>([]);
  // 送信取り消しの秒数（共通設定。0＝オフ）と、いま待っている送信（取り消しの窓。lib/sendUndo.ts）
  const [sendUndoSeconds, setSendUndoSeconds] = useState(0);
  // アカウント設定から移した共通設定（外部の画像・下書き・既読・宛先の表示・場所の表示。2026-12-17）
  const [commonMailSettings, setCommonMailSettings] = useState<CommonMailSettings>({});
  const [pendingSend, setPendingSend] = useState<{ room: RoomKeyStr; until: number } | null>(null);
  const pendingSendRef = useRef<UndoWindow | null>(null);
  const cancelPendingSend = () => { pendingSendRef.current?.cancel(); };
  const activeChatTab: ChatListTab = resolveChatTab(rawChatTab, customTabs, customTabsLoaded, hiddenTabs);
  useEffect(() => {
    if (typeof window !== "undefined") localStorage.setItem("remail_active_chat_tab", activeChatTab);
  }, [activeChatTab]);

  // タブ（個人/グループ）ごとに一覧のスクロール位置を独立して保持する。
  // 切り替え前に必ず「今表示しているタブ」のスクロール位置を保存してから切り替える
  // （切り替え後に読み取ると、DOMは既に新タブの中身になっており、スクロール量も
  //   短い一覧に合わせてブラウザ側でクランプされてしまっていることがあるため）
  const changeChatTab = (newTab: ChatListTab) => {
    if (newTab === activeChatTab) return;
    if (typeof window !== "undefined") {
      const asideEl = document.querySelector(CHAT_LIST_SCROLL_SELECTOR);
      if (asideEl) localStorage.setItem(`remail_scroll_aside_${activeChatTab}`, scrollTopOf(asideEl as HTMLElement).toString());
    }
    setActiveChatTab(newTab);
  };

  // その種類のタブで保存してあるスクロール位置（切り替え後に戻す位置。横スライド中の隣の一覧も同じ位置で見せる。ChatList.tsx）
  const chatTabScrollTop = (chatTab: string): number => {
    if (typeof window === "undefined") return 0;
    const saved = parseInt(localStorage.getItem(`remail_scroll_aside_${chatTab}`) || "", 10);
    return Number.isFinite(saved) ? saved : 0;
  };
  // 切り替え後、そのタブ自身の保存済みスクロール位置を復元する
  useEffect(() => {
    if (typeof window === "undefined") return;
    requestAnimationFrame(() => {
      const asideEl = document.querySelector(CHAT_LIST_SCROLL_SELECTOR);
      if (asideEl) setScrollTopOf(asideEl as HTMLElement, chatTabScrollTop(activeChatTab));
    });
  }, [activeChatTab]);

  // アカウントごとのGmail一覧取得ページトークン。キーはaccountEmail、値がnullならそのアカウントは
  // 読み込み終わり（トークン未取得＝まだ読み込んでいないアカウントとは区別する）
  const [currentNextPageTokens, setCurrentNextPageTokens] = useState<Record<string, string | null>>({});

  const [chatNextPageToken, setChatNextPageToken] = useState<string | null>("FIRST_PAGE");

  const [chatStatusMessage, setChatStatusMessage] = useState<string | null>(null);
  const [msgStatusMessage, setMsgStatusMessage] = useState<string | null>(null);
  const [isLoadingMoreChats, setIsLoadingMoreChats] = useState(false);

  const loadingMoreChatsRef = useRef(false);
  const loadingMoreMsgRef = useRef(false);
  const currentNextPageTokensRef = useRef<Record<string, string | null>>({});

  // 連携済みアカウントのメールアドレス一覧（メインアカウント自身は含まない）
  const [linkedAccounts, setLinkedAccounts] = useState<string[]>([]);
  // 連携アカウントの一覧を読み終えたか（読めなかったときは false のまま。自分のアドレスの判定に使う。ownAddresses.ts の receivingAddresses）
  const [linkedAccountsLoaded, setLinkedAccountsLoaded] = useState(false);
  const linkedAccountsRef = useRef<string[]>([]);
  useEffect(() => { linkedAccountsRef.current = linkedAccounts; }, [linkedAccounts]);
  // 表示中の場所（app/lib/visibleBoxes.ts）。受信箱＋送信済みは固定、アーカイブ・迷惑メール・ゴミ箱は共通設定
  // （普通に表示／ボタン読み込み／完全に非表示。全アカウント共通。2026-12-17）で決める
  const mainAccountEmail = session?.user?.email || "";
  const visibleBoxes = useMemo<BoxesResolver>(() => { const r = resolveBoxes(commonMailSettings); return () => r; }, [commonMailSettings]);
  const checkInbox = true, checkSent = true;
  // 「メールの本文」（既定は表示）。省略・非表示なら、本文は自動では取らず、タップ・返信・転送・コピーのときに取る（README §14.4）
  const showMailBody = mailBodyModeOf(commonMailSettings) === "show";
  const checkArchive = boxDisplayMode(commonMailSettings, "archive") === "show";
  const checkSpam = boxDisplayMode(commonMailSettings, "spam") === "show";
  const checkTrash = boxDisplayMode(commonMailSettings, "trash") === "show";
  // チャット一覧の上のタブ（「アカウント␣自分のアドレス」）。この端末にだけ保存する（ログアウトで消える）。
  // 保存した値はアカウント・自分のアドレスの一覧を読み終えるまで分からないので、そのまま持っておき、表示では今あるタブに合わせる
  // （無い・壊れた値・ログアウトしたアカウントならいちばん左のタブ、無くなった自分のアドレスならそのアカウントの主アドレス。
  // タブの並びは useSendAs の後で作る）
  const [savedAccountTab, setSavedAccountTab] = useState<string>(() => {
    if (typeof window === "undefined") return "";
    try { return localStorage.getItem(ACCOUNT_TAB_STORAGE_KEY) || ""; } catch { return ""; }
  });
  const allAccountEmails = [session?.user?.email || "", ...linkedAccounts].filter(Boolean);
  // リフレッシュトークンが失効し再連携が必要な連携アカウント（linkedAccountsの部分集合）。
  // トークンリフレッシュに失敗しても連携アカウントのフェッチは黙ってスキップされるだけなので、
  // ここに載っているアカウントはUI側で警告バッジ等を出し、再連携（/api/accounts/connect）へ誘導する
  const [reauthNeededAccounts, setReauthNeededAccounts] = useState<string[]>([]);
  // 一覧の取得で、詳細を読み込めなかったメール（レート制限など）。アカウントごとのメッセージ ID。あれば画面で知らせる
  const [unloadedIds, setUnloadedIds] = useState<Record<string, string[]>>({});
  // 読み込めなかったメールのうち、いまの一覧にまだ無いもの（ほかの取得で読み込めたメールは数えない。lib/historySync.ts の stillUnloaded）
  const unloadedPending = useMemo(() => stillUnloaded(unloadedIds, emails, session?.user?.email || ""), [unloadedIds, emails, session]);
  const unloadedCount = Object.values(unloadedPending).reduce((n, ids) => n + ids.length, 0);
  // 連携アカウントの表示専用プロフィール（名前・アバター画像）。認証・照合ロジックには一切使わず、
  // アカウントメニューやアイコン表示設定でのアバター表示だけに使う。連携済みでも古いデータや
  // 未再連携のアカウントはキーが無い場合があり、その時はメールアドレスから生成したアバターにフォールバックする
  const [linkedAccountProfiles, setLinkedAccountProfiles] = useState<Record<string, { name?: string; picture?: string }>>({});

  const [replySubject, setReplySubject] = useState("");
  // 入力欄の HTML（本文・引用・署名を1つの HTML のまま持つ。本文中の画像は cid:）と本文中の画像。
  // 入力欄（ComposeEditor）が変わるたびに少し待って知らせてくる。中身を入れ替えるときは loadCompose で editorLoad の番号を増やす
  const [composeHtml, setComposeHtml] = useState("");
  const [composeImages, setComposeImages] = useState<InlineImage[]>([]);
  const [editorLoad, setEditorLoad] = useState<{ seq: number; html: string; images: InlineImage[] }>({ seq: 0, html: "", images: [] });
  const editorApiRef = useRef<ComposeEditorApi | null>(null);
  // 最後に入れた署名（手で書き換えたかを見分けるため。下書きにも残す）
  const insertedSignatureRef = useRef<string | null>(null);
  const composeBodyEmpty = useMemo(() => isComposeBodyEmpty(composeHtml), [composeHtml]);
  // 送れる中身が無いか（転送の引用があれば本文が空でも送れる。送信ボタン）
  const composeSendEmpty = useMemo(() => composeBodyEmpty && !hasForwardQuote(composeHtml), [composeBodyEmpty, composeHtml]);
  // 最後に知った入力欄の中身（入れ替え・変更の知らせのたびにすぐ書く）。入力欄が無い・準備中（メッセージ画面を閉じた・
  // 設定や検索を開いた・iframe の読み込み中）のときの currentCompose はこれを返す（空と読んで下書きを空で上書きしないため。2026-12-19）
  const composeLatestRef = useRef<{ html: string; images: InlineImage[] }>({ html: "", images: [] });
  const loadCompose = (html: string, images: InlineImage[]) => {
    composeLatestRef.current = { html, images };
    setComposeHtml(html);
    setComposeImages(images);
    setEditorLoad(prev => ({ seq: prev.seq + 1, html, images }));
  };
  // 入れ替えの中身も今の入力に合わせる（番号は変えない）。入力欄を開き直したとき（作り直したとき）に、最後に読み込んだ中身でなく打った中身を出すため
  const onEditorChange = (html: string, images: InlineImage[]) => {
    composeLatestRef.current = { html, images };
    setComposeHtml(html);
    setComposeImages(images);
    setEditorLoad(prev => (prev.html === html && prev.images === images ? prev : { ...prev, html, images }));
  };
  // 今の入力欄の中身（知らせの待ち時間のあいだに打った分も含める）
  const currentCompose = (): { html: string; images: InlineImage[] } => {
    const api = editorApiRef.current;
    return api ? { html: api.getHtml(), images: api.getImages() } : composeLatestRef.current;
  };
  const [isSending, setIsSending] = useState(false);
  const [replyToMessage, setReplyToMessage] = useState<Email | null>(null);
  // 非同期の処理（差出人の設定を待つあいだ）で、まだ同じ返信元を選んでいるかを見るため
  const replyToMessageRef = useRef<Email | null>(null);
  useEffect(() => { replyToMessageRef.current = replyToMessage; }, [replyToMessage]);
  // 作成中のメールに添付するファイル（送信するまではローカルのbase64として保持する）
  const [replyAttachments, setReplyAttachments] = useState<{ filename: string; mimeType: string; size: number; data: string }[]>([]);
  const [attachError, setAttachError] = useState<string | null>(null);
  // 入力中の宛先（To / Cc / Bcc）。null は既定（開いているチャットの相手を To に1人）のまま。
  // recipientsBase は返信元を選んで置き換えたときの内容（そこから自分で変えたかの判定に使う。null は既定）
  const [recipients, setRecipients] = useState<ComposeRecipient[] | null>(null);
  const [recipientsBase, setRecipientsBase] = useState<ComposeRecipient[] | null>(null);
  const [composeDialog, setComposeDialog] = useState<ComposeDialog | null>(null);
  // 送信スペース（差出人・宛先・返信元・件名）を開いているか。送信スペースを押す・リプライを押すと開き、
  // 送信スペース以外を押す・メッセージ一覧のスクロールが始まるとたたむ（page.tsx。スクロールは TalkView.tsx から呼ぶ）
  const [composeActive, setComposeActive] = useState(false);

  // UI表示用: 複合キーからアカウント内のローカルな識別子（表示名など）だけを取り出す。
  // customNameが無いチャットのフォールバック表示など、Modals.tsx側で複合キーをそのまま
  // 画面に出してしまわないようにするために使う（roomKeyの直接パースを一元化するルールのため、
  // UI側はこのヘルパー経由でのみローカル部分を取得する）
  // 自分のアドレスごとのチャットでは、ローカルキーに自分のアドレスが入っているので、相手の部分（partnerKey）だけを出す
  const roomLocalKey = (room: string): string => {
    try { return decodeRoomKey(room).partnerKey; } catch { return room; }
  };
  // チャットの自分のアドレス（小文字。主アドレスのチャットならアカウントのアドレス）
  const roomOwnAddress = (room: string): string => {
    try { return decodeRoomKey(room).ownAddress; } catch { return (session?.user?.email || "").toLowerCase(); }
  };

  // UI表示用: 複合キーが属するアカウントのメールアドレスを取り出す（アカウントバッジ表示用）
  const roomAccountEmail = (room: string): string => {
    try { return decodeRoomKey(room).accountEmail; } catch { return session?.user?.email || ""; }
  };

  const openRoomAccount = selectedSender ? roomAccountEmail(selectedSender) : "";
  const sendAsAccountsKey = [session?.user?.email || "", ...((linkedAccounts as string[]) || [])].filter(Boolean).join(",");
  const { sendAsByAccount, setSendAsByAccount, sendAsFailed, applySendAsPatch, myAddressesFor, getSendAs, ensureSendAs, ownBooks, ownBookFor, ownAddressesFor } = useSendAs({ sessionEmail: session?.user?.email || "", openRoomAccount, sendAsAccountsKey, accountSettings, linkedAccountsLoaded });
  // チャット一覧の上のタブの並び（アカウントごとに主アドレス → sendAs の別名・受信専用アドレス。app/lib/accountTabs.ts）
  // 並びは共通設定 uiPrefs.accountTabOrder の順（無いタブは後ろに元の順）。隠したタブ（hiddenAccountTabs）はタブバーにだけ出さない（「すべて」には入る）
  // 起動時は前回のタブ（この端末に保存したタブ）。隠したタブなら「すべて」。起動時に開くタブの設定は 2026-12-22 本人指示で廃止
  const startupSaved = savedAccountTab;
  // 保存してあった別名（sendAs）のタブは、sendAs が読めるまでは並びに無い。そのままだと主アドレスのタブ（すべて）から切り替わって見えるので、
  // 読めるまでは（読めなかったときも含め、読み終えるまで）保存してあったタブをそのまま並べる。読めて無かったら外れ、今ある並びに合わせ直す
  const pendingTab = parseAccountTabKey(startupSaved);
  const pendingTabAccount = pendingTab.address ? allAccountEmails.find(a => sameAccount(a, pendingTab.account)) : undefined;
  const pendingTabKeep = !!pendingTabAccount && sendAsByAccount[pendingTabAccount] === undefined && !sendAsFailed[pendingTabAccount];
  const accountTabs = orderAccountTabs(accountTabList(allAccountEmails.map(account => ({
    account,
    addresses: pendingTabKeep && account === pendingTabAccount ? [...ownAddressesFor(account), pendingTab.address] : ownAddressesFor(account),
  }))), uiPrefs.accountTabOrder);
  const barAccountTabs = orderAccountTabs(accountTabs, [], uiPrefs.hiddenAccountTabs);
  const accountTabsKey = accountTabs.map(t => t.key).join(",");
  const resolvedTab = resolveAccountTab(startupSaved, accountTabs);
  const activeAccountTab = barAccountTabs.some(t => t.key === resolvedTab) ? resolvedTab : resolveAccountTab("all", barAccountTabs);
  // 作成・フィルターツールの対象のタブ（「すべて」なら右隣＝先頭のアドレスのタブ）とそのアカウント
  const activeActionTab = actionTabOf(accountTabs, activeAccountTab);
  const activeTabAccount = accountOfTab(accountTabs, activeAccountTab);
  // 差出人の選択肢（作成と差出人の切り替え。アカウントの順に、差出人に使えるアドレス。sendAs が読めるまでは主アドレスと自動で見分けたプラスエイリアスだけ）。
  // 共通設定で非表示にした差出人は選択肢に出さない（allSenderChoiceList は設定画面で表示／非表示を切り替えるための全部）
  const allSenderChoiceList = senderChoices(allAccountEmails, ownBooks);
  const senderChoiceList = visibleSenderChoices(allSenderChoiceList, uiPrefs.hiddenSenderAddresses);
  // sendAs の読み込みの状態（読み込み中・読めなかったアカウント）。作成と差出人の切り替えで、エイリアスが揃う前に手で指定させない
  const sendAsStatus = sendAsLoadStatus(allAccountEmails, sendAsByAccount, sendAsFailed, reauthNeededAccounts);
  // アカウントの名前（プラスエイリアスから送るときの表示名）
  const accountNameOf = (account: string): string | undefined =>
    account === (session?.user?.email || "") ? (session?.user?.name || undefined) : linkedAccountProfiles[account]?.name;

  const selectedSenderRef = useRef(selectedSender);
  useEffect(() => { selectedSenderRef.current = selectedSender; }, [selectedSender]);

  const [hasMouse, setHasMouse] = useState(true);
  const [isMobile, setIsMobile] = useState(false);
  const [selectionMode, setSelectionMode] = useState<SelectionMode>("none");
  const [selectedIds, setSelectedIds] = useState<string[]>([]);
  const [modal, setModal] = useState<ModalState>(null);
  // popstate で今のモーダルを読むため（設定の記録が読み飛ばされたかの判定。lib/mailAppHelpers.ts の skippedSettingsForward）
  const modalRef = useRef<ModalState>(null);
  useEffect(() => { modalRef.current = modal; }, [modal]);
  const settingsForwardTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 起動時に直前の画面（検索・設定などのモーダル）を戻し終えたか・連携アカウントと起動時のタブの設定が揃ったか。
  // どちらも済むまでは、ホームやすべてタブを一瞬も出さず読み込み表示にする（HomePage.tsx）
  const [uiRestored, setUiRestored] = useState(false);
  const [startupResolved, setStartupResolved] = useState(false);
  // 起動時に戻るで読み飛ばす分（下の古い記録を戻るとき。popstate の処理に渡さない）
  const skipRestorePopsRef = useRef(0);
  useEffect(() => {
    let cancelled = false;
    // 起動した瞬間の記録と履歴の数（下で土台を積むか決める。lib/historyBase.ts）
    const initialState = window.history.state;
    const initialLength = window.history.length;
    let historyLoad = false;
    try { historyLoad = isHistoryLoad(performance.getEntriesByType("navigation")); } catch { /* 読めなければ新しく開いたものとして積む（土台が重なっても戻るが1回増えるだけ） */ }
    // Next.js が pushState に自分の記録（__NA）を写す仕組みは、この effect より後（親の AppRouter の effect）で入る。
    // その前に積んだ記録へ戻ると Next.js がページを読み直す（戻るが効かない・ホームへ飛ぶ）ので、1拍おいてから履歴を触る
    const timer = setTimeout(async () => {
      try {
        // 画面に戻らない記録（メニュー・シート・検索結果・検索バー）が今の記録なら、その下まで戻る（lib/mailAppHelpers.ts の isStaleAfterReload）
        // 新しく開いたのに閉じる前の記録が残っているなら戻らない（戻るとサイトの外へ出る。下で土台に置き換える）
        for (let i = 0; i < RESTORE_STALE_HISTORY_MAX && !cancelled && !isOrphanEntry(initialState, historyLoad) && isStaleAfterReload(window.history.state); i++) {
          const moved = await new Promise<boolean>(resolve => {
            const done = (ok: boolean) => { clearTimeout(t); window.removeEventListener("popstate", onPop); resolve(ok); };
            const onPop = () => done(true);
            const t = setTimeout(() => { skipRestorePopsRef.current = 0; done(false); }, RESTORE_STALE_POP_WAIT_MS);
            window.addEventListener("popstate", onPop);
            skipRestorePopsRef.current++;
            window.history.back();
          });
          if (!moved) break;
        }
        if (cancelled) return;
        // 履歴から開いてもブラウザの戻るをアプリで受けられるよう、土台を1つ積む（「＜」と同じ行き先にする。lib/historyBase.ts）
        const base = startupBaseOps(initialState, window.history.length > initialLength, window.history.state, window.location.hash, historyLoad);
        const href = window.location.href;
        const noHash = href.split("#")[0];
        if (base.replaceBase) window.history.replaceState({ ...BASE_ENTRY }, "", noHash);
        if (base.push) window.history.pushState(base.push.state, "", base.push.keepHash ? href : noHash);
        const saved = localStorage.getItem("remail_ui_state");
        const ui = saved ? JSON.parse(saved) : null;
        // 履歴・ブックマーク・アドレス入力から新しく開いたときは、設定などのモーダルを戻さずホームを開く（2026-12-28 本人決定。lib/historyBase.ts）
        if (ui?.modal && shouldRestoreModal(historyLoad)) {
          // 履歴はリロード後も残っているので、その記録がそのモーダルならそのまま使う（戻るで1つ前の画面へ。lib/mailAppHelpers.ts）
          const restored = restoredModalHistory(ui.modal, `${Date.now()}-${Math.random().toString(36).slice(2)}`, window.history.state);
          for (const entry of restored.entries) window.history.pushState(entry, "", window.location.href);
          setModal(restored.modal);
        }
      } catch (e) { logError("uiState.restore", {}, e); }
      if (!cancelled) setUiRestored(true);
    }, 0);
    return () => { cancelled = true; clearTimeout(timer); };
  }, []);
  const [renameInput, setRenameInput] = useState("");
  const [revealedCrossPrompts, setRevealedCrossPrompts] = useState<string[]>([]);
  // 返信元メッセージへジャンプしようとして見つからなかった場合のトースト表示
  const isJumpingToReplyRef = useRef(false);
  // 送信・転送・移動・削除など、alert()に頼らず一貫してユーザーに伝えたい汎用エラートースト
  const [errorToast, setErrorToast] = useState<string | null>(null);
  // 読み込みに失敗したときの「再試行」（トーストに出す。押したらその読み込みをもう一度行う。2026-12-28 本人指示）
  const [errorToastRetry, setErrorToastRetry] = useState<(() => void) | null>(null);
  const errorToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 送信の結果が分からず、送信済みにも見つからなかったときの「再送しますか？」の確認
  // actionLabel は確認ダイアログの実行ボタンの文字（既定は「再送」。下書きが無くなっていたときは「送信」）
  const [sendConfirm, setSendConfirm] = useState<{ message: string; resend: () => Promise<void>; actionLabel?: string } | null>(null);
  // 転送中・転送完了など、エラーではない知らせ（null で消す。duration を省くと消えない）
  const [infoToast, setInfoToast] = useState<string | null>(null);
  const infoToastTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const showInfoToast = (message: string | null, durationMs?: number) => {
    if (infoToastTimerRef.current) clearTimeout(infoToastTimerRef.current);
    setInfoToast(message);
    if (message && durationMs) infoToastTimerRef.current = setTimeout(() => setInfoToast(null), durationMs);
  };
  const showErrorToast = (message: string, onRetry?: () => void) => {
    // 空の文は出さない（ログイン切れ・権限なしは文を出さずログイン画面で案内するため、失敗の文が空になる）
    if (!message) return;
    // エラーを出すときは、送信中などの知らせは消す（古い知らせが残らないように）
    setInfoToast(null);
    if (errorToastTimerRef.current) clearTimeout(errorToastTimerRef.current);
    setErrorToast(message);
    setErrorToastRetry(onRetry ? () => onRetry : null);
    // 「再試行」があるときは押せるよう長めに出す
    errorToastTimerRef.current = setTimeout(() => { setErrorToast(null); setErrorToastRetry(null); }, onRetry ? 10000 : 4000);
  };
  // 下書き（チャットごとの入力中の内容と、まだ送っていない下書きチャット）は useDrafts.ts
  // 開いているチャットの Gmail の下書きとの同期の状態と、そのためのつなぎ（useGmailDraftSync.ts。下の useSend の後で入れる）
  const draftLinkRef: DraftLinkRef = useRef(null);
  const onCarriedRef = useRef<GmailDraftSyncApi["onCarried"] | null>(null);
  // 差分同期で下書きが変わったとき（useMailSync.ts → useGmailDraftInbound.ts）
  const draftSyncResultRef = useRef<((account: string, draftChanged: boolean, deleted: string[]) => void) | null>(null);
  // Gmail から読み込んだ下書きの署名は入れ替えない（useCompose.ts の署名の決まりで1度だけ見る）
  const keepSignatureRef = useRef<((room: string) => boolean) | null>(null);
  const prepareOutgoingRef = useRef<((c: OutgoingContent, opts?: { noFetch?: boolean }) => Promise<PreparedOutgoing>) | null>(null);
  const { draftChats, draftChatsRef, addDraftChat, removeDraftChat, draftReadyRoom, carryDraftRef, draftContentRooms, presetRecipients, stash: draftStash } = useDrafts({
    selectedSender, showErrorToast, setReplySubject, insertedSignatureRef, loadCompose, setReplyToMessage, setReplyAttachments, setRecipients, setRecipientsBase, setAttachError, replySubject, composeHtml, composeImages, replyToMessage, replyAttachments, recipients, recipientsBase,
    linkRef: draftLinkRef, onCarriedRef,
  });

  // ログイン切れ・権限なしは通知文を出さず、ログイン画面に移って「再ログインが必要です」「再ログインと権限の同意が必要です」とだけ案内する
  // （2026-12-27 本人指示。lib/relogin.ts・components/ReloginScreen.tsx）。ログインのセッションのアカウントのログイン切れは、本当に切れていれば
  // 読み込み直して HomePage のログイン画面へ（端末の下書きは残る）。ほかのアカウント・権限なしは、ログイン画面を画面の上に重ねる
  // （入力中の内容・ほかのアカウントは止めない＝絶対ルール3。「戻る」で元の画面に戻れる）。待っているアカウントは順に出す
  const [reloginQueue, setReloginQueue] = useState<ReloginRequest[]>([]);
  // 読むだけの操作・裏の読み込みではログイン画面を出さない（チャットを開いただけで点滅していた。2026-12-31 本人報告）。
  // 出すのは、押した操作（保存・作成・削除・差出人の切り替え・再ログインのボタン）で断られたときだけ。
  // 自動の書き込み（開いたときの既読・下書きの同期）で断られたものは、同じアカウント・理由につき1度だけ出す（「戻る」のあと繰り返し出さない）
  const reloginBackgroundShownRef = useRef<Set<string>>(new Set());
  // 混んでいて断られた・通信できないときはログインが切れたことにしない（lib/relogin.ts の checkSessionResponse）
  const confirmSessionExpired = async (): Promise<boolean> => (await fetchSessionCheck()) === "expired";
  const toSessionLogin = (reason: ReloginReason) => {
    try { sessionStorage.setItem(RELOGIN_FLAG_KEY, reason); } catch { /* 印を残せなくてもログイン画面には移る */ }
    window.location.reload();
  };
  // 本当にログインが切れていて、ログイン画面へ移ったら true（一時的・確かめられないときは false）
  // overlay：ログインのセッションのアカウントでも読み込み直さず、画面の上に重ねる（送信の 401。入力中の内容を画面に残す）
  const requestRelogin = async (account: string, reason: ReloginReason, opts: { background?: boolean; overlay?: boolean } = {}): Promise<boolean> => {
    if (!account) return false;
    const key = `${reason} ${account.toLowerCase()}`;
    if (opts.background && reloginBackgroundShownRef.current.has(key)) return false;
    reloginBackgroundShownRef.current.add(key);
    const isSession = account.toLowerCase() === (session?.user?.email || "").toLowerCase();
    if (isSession && reason === "expired") {
      if (!(await confirmSessionExpired())) { reloginBackgroundShownRef.current.delete(key); return false; }
      if (!opts.overlay) { toSessionLogin("expired"); return true; }
    }
    setReloginQueue(prev => enqueueRelogin(prev, { account, reason }));
    return true;
  };
  const closeRelogin = () => setReloginQueue(prev => prev.slice(1));

  // メッセージ折りたたみ・モーダル関連
  // 本文が省略・非表示の設定でも、検索結果から開いたメールは本文を出す（README §14.4）
  const [shownBodyIds, setShownBodyIds] = useState<string[]>([]);
  const [emailModal, setEmailModal] = useState<EmailModalState>(null);

  const [attachmentModal, setAttachmentModal] = useState<AttachmentModalState>(null);
  const attachmentOpenRef = useRef(false);
  const attachmentShownRef = useRef<AttachmentModalState>(null);
  useEffect(() => { attachmentOpenRef.current = !!attachmentModal; attachmentShownRef.current = attachmentModal; }, [attachmentModal]);
  const shownEmailIdRef = useRef<string | undefined>(undefined);
  useEffect(() => { shownEmailIdRef.current = emailModal?.email.id; }, [emailModal]);


  const searchTimeoutRef = useRef<NodeJS.Timeout | null>(null);
  const hasPushedSelectRef = useRef(false);
  const activeLoadRef = useRef<number>(0);
  const signingOutRef = useRef(false);
  const isInitialFilterRun = useRef(true); 
  // 以前のピン留めの端末キャッシュ（メールの中身入り。永続読み込みの廃止で使わなくなった）を起動時に消す
  useEffect(() => { void clearLegacyPinnedCache(); }, []);
  // この端末で前に別の人がログインしていた（ログアウトせずに切り替わった）場合は、前の人のデータを消す
  useEffect(() => {
    const me = session?.user?.email;
    if (!me) return;
    try {
      const owner = localStorage.getItem(DEVICE_OWNER_KEY);
      if (owner && owner !== me) {
        void clearDeviceData().then(() => { try { localStorage.setItem(DEVICE_OWNER_KEY, me); } catch { /* 保存できなくても動作は続ける */ } });
      } else if (!owner) {
        localStorage.setItem(DEVICE_OWNER_KEY, me);
      }
    } catch { /* 端末の保存領域が使えない環境では何も残っていない */ }
  }, [session?.user?.email]);

  const chatConfigsRef = useRef(chatConfigs);
  useEffect(() => { chatConfigsRef.current = chatConfigs; }, [chatConfigs]);

  const emailsRef = useRef(emails);
  useEffect(() => { emailsRef.current = emails; }, [emails]);



  // チャットを閉じたら展開状態をリセット
  useEffect(() => { currentNextPageTokensRef.current = currentNextPageTokens; }, [currentNextPageTokens]);

  // チャット単位の LRU キャッシュ（チャット切り替え時に復元）
  const [chatCacheLimit, _setChatCacheLimit] = useState<number>(() => {
    if (typeof window === "undefined") return 10;
    const s = localStorage.getItem("remail_chat_cache_limit");
    return s ? Math.max(0, parseInt(s, 10)) : 10;
  });
  const chatCacheLimitRef = useRef<number>(chatCacheLimit);
  const setChatCacheLimit = (n: number) => {
    const v = Math.max(0, n);
    chatCacheLimitRef.current = v;
    _setChatCacheLimit(v);
    if (typeof window !== "undefined") localStorage.setItem("remail_chat_cache_limit", String(v));
    const cache = chatCacheRef.current;
    const sorted = [...cache.entries()].sort(([, a], [, b]) => a.lruTime - b.lruTime);
    while (cache.size > v) cache.delete(sorted.shift()![0]);
  };
  const chatCacheRef = useRef<Map<string, { emails: Email[]; chatNextPageToken: string | null; groupMemberTokens?: Record<string, string>; lruTime: number }>>(new Map());
  const chatNextPageTokenRef = useRef<string | null>("FIRST_PAGE");
  useEffect(() => { chatNextPageTokenRef.current = chatNextPageToken; }, [chatNextPageToken]);
  // グループチャットの「追加読み込み」用: メンバーごとに独立したページングトークンを保持する
  // （グループのローカルキー自体は group:xxxx でGmail検索語にならないため、chatNextPageToken
  // という単一の値では対応できず、メンバーのアドレスごとに個別のページングが必要になる）
  const groupMemberTokensRef = useRef<Record<string, string>>({});

  // フィルター単位のキャッシュ（フィルター切り替え時に復元）
  const filterCacheRef = useRef<Map<string, { emails: Email[]; currentNextPageTokens: Record<string, string | null> }>>(new Map());
  const filterKeyRef = useRef<string>("true-true-false-false-false");
  // emails state が実際にどのフィルターの取得結果を反映しているかを示す。
  // フィルターを連続で切り替えると、直前の取得がキャンセルされ emails が更新されないまま
  // filterKeyRef だけ次のキーに進んでしまうことがある。その状態でキャッシュへ書き込むと
  // 「まだ何も取得していない新フィルター」に「古いフィルターの中身」が誤って紐付いてしまい、
  // 次にそのフィルターへ戻ったときに空(または無関係)なキャッシュが復元される不具合になるため、
  // 実際に取得が完了したフィルターキーと filterKeyRef が一致する場合のみキャッシュを書き込む
  const emailsFilterKeyRef = useRef<string>(filterKeyRef.current);

  useEffect(() => {
    const handleStateSave = () => {
      const asideEl = document.querySelector(CHAT_LIST_SCROLL_SELECTOR);
      const mainEl = document.querySelector("[data-talk-scroll]");
      if (asideEl) localStorage.setItem(`remail_scroll_aside_${activeChatTab}`, scrollTopOf(asideEl as HTMLElement).toString());
      if (mainEl) localStorage.setItem("remail_scroll_main", scrollTopOf(mainEl as HTMLElement).toString());

      // 起動時の復元が済む前（まだ前回の画面を戻していない）は、前回の保存を上書きしない
      if (!uiRestored) return;
      // 表示中のモーダル・選択中の内容・作成中の返信もリロード/タブを閉じた後に復元できるよう保存する。
      // emailModal/replyToMessage はデータ再取得後に同じメッセージを探し直すのではなく、
      // 表示に必要な内容そのものを保存しておく（再取得タイミングに依存させないため）
      const uiState = {
        selectionMode,
        selectedIds,
        modal,
        renameInput,
        // 入力中の返信はチャットごとの下書き（app/lib/drafts.ts）に保存するので、ここには入れない
        emailModalEmail: emailModal?.email ?? null,
        attachmentModal: attachmentModal ? {
          filename: attachmentModal.filename,
          mimeType: attachmentModal.mimeType,
          size: attachmentModal.size,
          attachmentId: attachmentModal.attachmentId,
          messageId: attachmentModal.messageId,
          accountId: attachmentModal.accountId,
          cacheKey: attachmentModal.cacheKey,
        } : null,
      };
      try { localStorage.setItem("remail_ui_state", JSON.stringify(uiState)); } catch {}
    };
    const handleVisibilityHidden = () => {
      if (document.visibilityState === "hidden") handleStateSave();
    };

    // beforeunload はタブを閉じる際やモバイルで発火しないことがあるため、
    // pagehide / visibilitychange も併用して確実に保存する
    window.addEventListener("beforeunload", handleStateSave);
    window.addEventListener("pagehide", handleStateSave);
    document.addEventListener("visibilitychange", handleVisibilityHidden);
    return () => {
      window.removeEventListener("beforeunload", handleStateSave);
      window.removeEventListener("pagehide", handleStateSave);
      document.removeEventListener("visibilitychange", handleVisibilityHidden);
    };
  }, [selectedSender, selectionMode, selectedIds, modal, renameInput, replySubject, composeHtml, replyToMessage, emailModal, attachmentModal, activeChatTab, uiRestored]);

  const allUniqueEmails = useMemo(() => {
    // アカウント＋ID で重ねる（連携アカウントどうしのメールは同じ ID のことがあり、ID だけだと片方が消える）
    const myEmail = session?.user?.email || "";
    const map = new Map<string, Email>();
    emails.forEach(e => map.set(mailIdentity(e, myEmail), e));
    // 下書き（DRAFT）は吹き出しに出さない（端末のキャッシュに前の一覧の下書きが残っていても出さない。下書きは入力欄に出す）
    // エイリアス（別のアカウントのアドレス）から届いたメールに Gmail が付けた「送信済み」は、検索・削除などでも外して扱う（groupEmails.ts）
    return Array.from(map.values())
      .filter(e => !(e.labelIds || []).includes("DRAFT"))
      .map(e => {
        const account = e.accountId || myEmail;
        return normalizeAliasReceived(e, account, ownAddressesFor(account), receivingAddresses(ownBookFor(account)));
      });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ownAddressesFor は ownBooks から引くだけ（描画ごとに作り直されるため入れない）
  }, [emails, session, ownBooks]);

  // 設定の読み込み・保存（チャットの設定・共通設定・アカウント設定）は useConfigs.ts
  const {
    loadD1Configs, applySyncedSettings, setSyncedSettingsReady, savedSyncedKeyRef, setAccountSetting, alwaysLoadImagesFor, neverLoadImagesFor, setCommonMailSetting, updateChatConfig, deleteChatConfig, updateChatConfigByRoomKey, deleteChatConfigByRoomKey,
  } = useConfigs({
    session, showErrorToast, selectedSender, setSelectedSender, setChatConfigs, chatConfigsRef, accountSettings, setAccountSettings, setAccountSettingsLoaded, uiPrefs, setUiPrefs: setUiPrefsState, customTabs, setCustomTabs, setCustomTabsLoaded, hiddenTabs, setHiddenTabs, sendUndoSeconds, setSendUndoSeconds, commonMailSettings, setCommonMailSettings,
  });

  useEffect(() => {
    // マウスの有無（選択の仕組みの共通の判定。selectionInput.ts）
    const mediaQuery = window.matchMedia(MOUSE_QUERY);
    setHasMouse(mediaQuery.matches);
    const handler = (e: MediaQueryListEvent) => setHasMouse(e.matches);
    mediaQuery.addEventListener('change', handler);
    const resizeHandler = () => setIsMobile(window.innerWidth < 768);
    resizeHandler();
    window.addEventListener('resize', resizeHandler);
    return () => { mediaQuery.removeEventListener('change', handler); window.removeEventListener('resize', resizeHandler); };
  }, []);

  // リロード/タブ復元で selectedSender が localStorage から直接セットされた場合や、
  // PC表示（両ペイン表示。検索の画面の右側などでは履歴を積まない）でチャットを開いた後に画面幅が縮んでスマホ表示に
  // 切り替わった場合、openChat() の pushState を経由していないため history に "#chat" が積まれていない。
  // その状態のままモバイルの戻るボタン(safeBack)を押すと history.state に
  // 何も入っていないため「チャット画面を閉じる」が発火せず、画面が固定されてしまう。
  // isMobile・selectedSender のどちらが変化しても、その都度 history 側をチャットが開いている
  // 状態に揃え直す（safeBack 側のフォールバックと二重の保険にする）
  useEffect(() => {
    if (!isMobile || !selectedSender) return;
    if (window.location.hash !== '#chat') {
      window.history.pushState(chatEntry(selectedSender), '', '#chat');
    } else if (!window.history.state?.action && window.history.state?.chat !== selectedSender) {
      // #chat のまま履歴の記録だけが無い・古い場合は、今の履歴をこのチャットの記録に揃える
      // （古い #chat を残すと、次にチャットを開いたとき戻るを1回消費するだけの履歴になる）
      window.history.replaceState({ chat: selectedSender }, '', '#chat');
    }
  }, [isMobile, selectedSender]);

  // PC：チャットの記録（#chat）が無いまま出ているメッセージ画面（作成のモーダルから開いた・検索の画面から開いて検索を閉じた・起動時に戻した）に、
  // 起動時の復元のあと・戻るのあとで記録を積む（ブラウザの戻るで閉じられるように。lib/pcChatHistory.ts）。
  // チャットを開いた直後に積まないのは、モーダルを閉じる history.go() の途中に積むと戻った先がずれるため
  const [pcChatEntryTick, setPcChatEntryTick] = useState(0);
  useEffect(() => {
    if (isMobile || !uiRestored) return;
    const room = selectedSenderRef.current;
    if (!room || modalRef.current) return;
    if (window.location.hash === "#chat") {
      if (typeof window.history.state?.chat === "string") pcChatHistory.mark();
      return;
    }
    window.history.pushState(chatEntry(room), "", "#chat");
    pcChatHistory.mark();
  }, [isMobile, uiRestored, pcChatEntryTick]);

  useEffect(() => {
    const handlePopState = (e: PopStateEvent) => {
      // ナビバーの検索⇄設定の切り替えで、前のタブの履歴を戻した分は画面の切り替えだけ（lib/navTabHistory.ts）
      if (navTabHistory.handlePop()) return;
      // 「＜」でチャットから出る途中の、まだチャットの中の記録は続けて戻るだけ（着いた先は下の処理でブラウザの戻ると同じに。lib/chatExitHistory.ts）
      if (chatExitHistory.handlePop(e.state, window.location.hash)) return;
      // PCでチャットの記録より前へ戻ったら、メッセージ画面だけを閉じる（下の検索・設定の画面はそのまま。lib/pcChatHistory.ts）。
      // もともとのUIで検索を閉じて開いたチャットからブラウザの戻るで戻ったときは、スマホと同じく検索結果へ戻す（「＜」では戻さない）
      const pcLeave = window.innerWidth >= 768 ? pcChatHistory.handlePop(window.location.hash) : null;
      if (pcLeave) {
        setSelectedSender(null);
        localStorage.removeItem("remail_selected_sender");
        setEmailModal(null);
        setAttachmentModal(null);
        setSelectionMode("none"); setSelectedIds([]); hasPushedSelectRef.current = false;
        setFindBarOpen(false); setFindBarKeyword(""); setFindBarMatchIndex(-1); hasPushedFindBarRef.current = false;
        const resumeModal = !pcLeave.quiet && isSearchEntry(e.state) ? searchResume.arm() : null;
        if (resumeModal) setModal(prev => prev || resumeModal);
        return;
      }
      // 検索結果のメールをモーダルで開いていたなら、戻るでそのモーダルだけ閉じる（検索結果の画面と履歴はそのまま。README §14.7）
      if (searchResume.takeEmailOverlay()) {
        if (attachmentOpenRef.current) setAttachmentModal(null); else setEmailModal(null);
        return;
      }
      // メニューを開いたとき積んだ履歴の分は、メニューを閉じるだけ（モーダル・選択モードは触らない）
      if (menuHistory.handlePop()) return;
      // 起動時に古い記録を読み飛ばした分（上の復元）
      if (skipRestorePopsRef.current > 0) { skipRestorePopsRef.current--; return; }
      const state = e.state;
      if (settingsForwardTimerRef.current) { clearTimeout(settingsForwardTimerRef.current); settingsForwardTimerRef.current = null; }
      // 開き直した設定の最初の画面の記録がブラウザに読み飛ばされ、設定を開く前の記録に着いたら、
      // 閉じずにその記録まで進み直す（着いた先の popstate で1つ手前の画面に揃う。先に記録が無く進めなければ閉じる）
      const forward = skippedSettingsForward(modalRef.current, state);
      if (forward > 0) {
        settingsForwardTimerRef.current = setTimeout(() => { settingsForwardTimerRef.current = null; setModal(null); }, SETTINGS_FORWARD_WAIT_MS);
        window.history.go(forward);
        return;
      }
      // 検索から開いたフィルターを閉じた（戻った）ときは、検索に戻る（検索語・条件はそのまま。SearchModal の resume）
      // 検索結果から開いたチャットから戻ったときは、検索結果の画面へ戻す（条件・結果はそのまま。SearchModal の resume）
      const resumeModal = isSearchEntry(state) ? searchResume.arm() : null;
      // チャットの記録へ戻っただけ（チャットの上のモーダルを閉じたとき）なら、検索へ戻す分は残す
      if (!resumeModal && !(state as { chat?: unknown } | null)?.chat) searchResume.clear();
      setModal(prev => resumeModal && !prev ? resumeModal : modalAfterPop(prev, state));
      setEmailModal(null);
      setAttachmentModal(null);
      if (!state || state.action !== "select") { setSelectionMode("none"); setSelectedIds([]); hasPushedSelectRef.current = false; } else { hasPushedSelectRef.current = true; }
      if (!state || state.action !== "findbar") {
        setFindBarOpen(false); setFindBarKeyword(""); setFindBarMatchIndex(-1); hasPushedFindBarRef.current = false;
      } else { hasPushedFindBarRef.current = true; }
      if (window.innerWidth < 768 && shouldCloseChatOnPop(state, window.location.hash, selectedSenderRef.current)) {
        setSelectedSender(null);
        localStorage.removeItem("remail_selected_sender");
      }
      // PCで記録の無いまま出ているチャットに、戻り終えたあと記録を積む（下の effect）
      setPcChatEntryTick(n => n + 1);
    };
    window.addEventListener('popstate', handlePopState);
    return () => window.removeEventListener('popstate', handlePopState);
  }, []);

  useEffect(() => {
    if (!selectedSender && isMobile) {
      setTimeout(() => {
        const asideScroll = localStorage.getItem(`remail_scroll_aside_${activeChatTab}`);
        const asideEl = document.querySelector(CHAT_LIST_SCROLL_SELECTOR);
        if (asideScroll && asideEl) {
          setScrollTopOf(asideEl as HTMLElement, parseInt(asideScroll, 10));
        }
      }, 50);
    }
  }, [selectedSender, isMobile, activeChatTab]);

  // メールの詳細と添付のプレビューのモーダル・メッセージの折りたたみは useEmailModals.ts
  const { openEmailModal, printEmail, retryEmailModal, closeEmailModal, openAttachmentModal, retryAttachmentModal, closeAttachmentModal } = useEmailModals({ session, isModalOpen: () => !!modalRef.current, shownEmailId: () => shownEmailIdRef.current,
    attachmentShown: (a) => attachmentShownRef.current?.messageId === a.messageId && attachmentShownRef.current?.attachmentId === a.attachmentId, setEmailModal, setAttachmentModal, showErrorToast, loadBodies: (emails, opts) => loadBodiesRef.current(emails, opts) });

  // 本文をまだ取っていないメール（一覧の軽い取得・端末のキャッシュ）の本文を取るのは useBodyLoader.ts
  const { loadBodies } = useBodyLoader({ session, setEmails });
  const loadBodiesRef = useRef(loadBodies);
  loadBodiesRef.current = loadBodies;

  // 一覧の取得と差分同期は useMailSync.ts
  const { searchServerSide, hasLoadedOnceRef, scheduleListCacheSave, fetchChatCrossbox, fetchCrossboxForRoom, fetchGroupLoadMore, isRetryingUnloaded, unloadedAutoRetry, retryUnloaded } = useMailSync({
    session, updateSession, emailsRef, setEmails, setIsLoading, selectedSender, signingOutRef, unloadedIds: unloadedPending, setUnloadedIds,
    chatConfigsRef, loadD1Configs, applySyncedSettings, savedSyncedKeyRef, setSyncedSettingsReady,
    linkedAccountsRef, setLinkedAccounts, setLinkedAccountsLoaded, setReauthNeededAccounts, setLinkedAccountProfiles, draftSyncResultRef,
    visibleBoxes, checkInbox, checkArchive, checkSpam, checkTrash, checkSent, filterKeyRef, isInitialFilterRun, emailsFilterKeyRef, filterCacheRef, activeChatTab,
    setCurrentNextPageTokens, currentNextPageTokensRef, groupMemberTokensRef, setChatNextPageToken, chatNextPageTokenRef, setChatStatusMessage,
    setSelectionMode, setSelectedIds, setModal, setStartupResolved, setRenameInput, openEmailModal, openAttachmentModal, setRevealedCrossPrompts, activeLoadRef, searchTimeoutRef,
  });
  // 一覧が変わったら、端末のキャッシュ（本文なし）を少し待って保存する（useMailSync.ts の scheduleListCacheSave。README §8.7）
  // eslint-disable-next-line react-hooks/exhaustive-deps -- 一覧が変わったときだけ（関数は描画ごとに作り直されるため入れない）
  useEffect(() => { scheduleListCacheSave(); }, [emails]);

  // 自分のアドレスの自動の見分け（README §7.7。ownAddresses.ts の discoverOwnAddresses）：送受信で使われている
  // sendAs に無いアドレス（プラスエイリアス・転送されてくるアドレスなど）を、手で登録しなくてもタブ・チャットに分ける。
  // 見つけた分は受信専用アドレスの保存先に足し、次回以降も安定させる。アカウント設定と連携アカウントの一覧を
  // 読み終えるまでは保存しない（読む前の値で上書きしない・ほかのアカウントの主アドレスを自分のものにしないため）。
  // 一覧が続けて変わるあいだは少し待ってからまとめて見る
  const allAccountEmailsKey = allAccountEmails.join(",");
  useEffect(() => {
    if (!accountSettingsLoaded || !linkedAccountsLoaded || !allAccountEmailsKey) return;
    const timer = setTimeout(() => {
      const myEmail = session?.user?.email || "";
      for (const account of allAccountEmailsKey.split(",")) {
        const book = ownBooks[account];
        if (!book) continue;
        const found = discoverOwnAddresses(
          allUniqueEmails.filter(e => (e.accountId || myEmail) === account),
          book,
        );
        if (found.length === 0) continue;
        const saved = accountSettings[account]?.receiveOnlyAddresses || [];
        setAccountSetting(account, { receiveOnlyAddresses: [...saved, ...found.filter(a => !saved.includes(a))] });
      }
    }, 800);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- setAccountSetting は描画ごとに作り直されるため入れない
  }, [allUniqueEmails, ownBooks, accountSettings, accountSettingsLoaded, linkedAccountsLoaded, allAccountEmailsKey, session]);

  // フィルター変化時（チャットタブの切り替えを含む）に選択をキャンセル
  useEffect(() => {
    if (selectionMode === "none") return;
    setSelectionMode("none");
    setSelectedIds([]);
    if (hasPushedSelectRef.current) {
      hasPushedSelectRef.current = false;
      if (typeof window !== "undefined" && window.history.state?.action === "select") {
        window.history.back();
      }
    }
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [checkInbox, checkArchive, checkSpam, checkTrash, checkSent, activeChatTab]);

  // チャットを切り替えたら検索バーを閉じる。ただし検索結果からのジャンプ直後は消さない
  // （jumpToSearchResult が selectedSender を変えると同時に検索バーを開くため）
  // ここでは履歴操作はせず状態のリセットのみ行う（履歴側は closeFindBar / 戻る操作で整理される）
  useEffect(() => {
    if (skipFindBarAutoCloseRef.current) { skipFindBarAutoCloseRef.current = false; return; }
    if (findBarOpen) {
      setFindBarOpen(false);
      setFindBarKeyword("");
      setFindBarMatchIndex(-1);
      hasPushedFindBarRef.current = false;
    }
  }, [selectedSender]);

  // ルームの計算（チャットへの分け方・メッセージのルームとアカウント・相手・宛先の候補）は useRooms.ts
  const {
    roomConfigs, getGroupMembers, roomDisplayName,
    ownAddressOfEmail, ownContextOf, groupedEmails, groupedEmailsRef, emailRoomMap, roomOfEmail, resolveRoomOfEmail, resolveMessageAccountEmail, getRoomPartner, getRoomAddress, contactDirectory, groupReplyPools,
  } = useRooms({ session, chatConfigs, allUniqueEmails, linkedAccounts, ownBooks });
  // 画面とこの先のフックは、自動で作ったグループを重ねた設定（roomConfigs）を見る。保存の重ね合わせ（updateChatConfig）も
  // chatConfigsRef を元にするので、自動のグループを名前変更・ピン留めしたときは、グループとしての値ごと保存される
  useEffect(() => { chatConfigsRef.current = roomConfigs; }, [roomConfigs]);
  // 開いているチャットのメールで、本文をまだ取っていないものの本文を取る（一覧は本文なしで取るため。README §13.5）。
  // 取れなかったら一度だけ知らせる（そのあいだは冒頭〔snippet〕を出し、少しあとの更新で取り直す）
  const bodyFailNoticeRef = useRef<string | null>(null);
  // 取れなかったときの取り直し（5秒・15秒・30秒あと。起動直後は一覧の読み込みで Gmail の利用上限に触れやすく、
  // 取り直さないと、そのチャットは冒頭のまま止まっていた）。チャットが変わる・本文が取れたらやり直しの回数を戻す
  const bodyRetryRef = useRef<{ room: string | null; attempt: number; timer: ReturnType<typeof setTimeout> | null }>({ room: null, attempt: 0, timer: null });
  const [bodyRetryTick, setBodyRetryTick] = useState(0);
  useEffect(() => {
    if (!selectedSender) return;
    const room = selectedSender;
    const retry = bodyRetryRef.current;
    if (retry.room !== room) { if (retry.timer) clearTimeout(retry.timer); retry.room = room; retry.attempt = 0; retry.timer = null; }
    const partial = (groupedEmails[room] || []).filter(e => e.partial);
    // 本文を表示しない設定のときは、チャットを開いただけでは本文を取らない（タップ・返信・転送・コピーのときに取る）
    if (partial.length === 0 || !showMailBody) { retry.attempt = 0; return; }
    // 時計で呼ばれたとき（attempt が進んでいる）は、前の失敗の待ちを飛ばして取り直す
    void loadBodies(partial, { force: retry.attempt > 0 }).then(({ failed }) => {
      if (failed.length === 0) { retry.attempt = 0; return; }
      const delays = [3_000, 8_000, 15_000, 30_000];
      // 取り直している間は知らせない（冒頭だけを出しておく）。取り直しを使い切っても読めなければ「本文の読み込みに失敗しました」
      // （チャットを開き直すと、もう一度取り直す。2026-12-27 本人指示）
      if (retry.attempt >= delays.length && bodyFailNoticeRef.current !== room) {
        bodyFailNoticeRef.current = room;
        // 「再試行」は、そのチャットを開いている間だけ、待たずにもう一度取りにいく（取り直しの時計はもう使い切っている）
        showErrorToast(loadFailed("本文"), () => {
          if (bodyRetryRef.current.room !== room) return;
          bodyFailNoticeRef.current = null;
          setBodyRetryTick(t => t + 1);
        });
      }
      if (retry.room !== room || retry.timer || retry.attempt >= delays.length) return;
      retry.timer = setTimeout(() => { retry.timer = null; retry.attempt += 1; setBodyRetryTick(t => t + 1); }, delays[retry.attempt]);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いているチャットとそのメールが変わったときだけ（関数は描画ごとに作り直されるため入れない）
  }, [selectedSender, groupedEmails, bodyRetryTick, showMailBody]);
  // 本文が省略・非表示のときは、添付のあるメールだけ本文を取って添付のチップを出す（useAttachmentProbe.ts。本文は出さない）
  useAttachmentProbe({
    session, enabled: !showMailBody, room: selectedSender, emails: selectedSender ? (groupedEmails[selectedSender] || []) : [],
    addressesOf: (room: RoomKeyStr) => {
      if (chatConfigsRef.current[room]?.isGroup) return getGroupMembers(room).map(m => m.address);
      const a = getRoomAddress(room);
      return a ? [a] : [];
    },
    loadBodies, showErrorToast,
  });
  // 下書きチャットから離れたとき、何も書いていなければ一覧から消す（useDrafts.ts）
  useDraftChatCleanup({
    selectedSender, selectedSenderRef, draftChatsRef, groupedEmailsRef, carryDraftRef, draftReadyRoom, currentCompose, replySubject, insertedSignatureRef, replyToMessage, replyAttachments, recipients, recipientsBase, removeDraftChat,
  });

  // チャットを出すか（tab はタブの名前）：個人・グループはそのタブの「アカウント＋自分のアドレス」のチャットだけ（「すべて」なら全部）
  const isRoomVisibleIn = (tab: string, room: RoomKeyStr): boolean => {
    // 読めない名前のチャットは、以前と同じくメインアカウント（の主アドレス）のものとみなす
    const main = session?.user?.email || "";
    let d: { accountEmail: string; ownAddress: string };
    try { d = decodeRoomKey(room); } catch { d = { accountEmail: main, ownAddress: main }; }
    return isRoomShownInTab(accountTabs, tab, { account: d.accountEmail, ownAddress: d.ownAddress });
  };
  const isRoomVisible = (room: RoomKeyStr): boolean => isRoomVisibleIn(activeAccountTab, room);

  // タブを移す。タブ（と個人/グループ）ごとのスクロール位置はメモリにだけ持つ。
  // 開いているチャット（PC）が切り替え先のタブに無ければ閉じる（keepSelected のときは閉じない）
  const accountTabScrollRef = useRef<Record<string, number>>({});
  const switchAccountTab = (tab: string, keepSelected: boolean) => {
    const next = resolveAccountTab(tab, accountTabs);
    if (!next) return;
    if (next === activeAccountTab) return;
    const el = document.querySelector(CHAT_LIST_SCROLL_SELECTOR);
    if (el) accountTabScrollRef.current[`${activeAccountTab}\n${activeChatTab}`] = scrollTopOf(el as HTMLElement);
    setSavedAccountTab(next);
    try { localStorage.setItem(ACCOUNT_TAB_STORAGE_KEY, next); } catch { /* 保存できない環境では、この画面の間だけ覚える */ }
    if (!keepSelected && selectedSender && !isRoomVisibleIn(next, selectedSender)) {
      setSelectedSender(null);
      try { localStorage.removeItem("remail_selected_sender"); localStorage.removeItem("remail_scroll_main"); } catch { /* 同上 */ }
    }
  };
  // タップ・横スワイプでの切り替え。選択モード中は受け付けない（画面側でも止めている。README §14.3）
  const changeAccountTab = (tab: string) => {
    if (!canSwitchAccountTab(selectionMode)) return;
    switchAccountTab(tab, false);
  };
  const accountTabScrollTop = (tab: string): number => accountTabScrollRef.current[`${tab}\n${activeChatTab}`] || 0;
  // 一覧を閉じる（ナビバーで検索・設定へ移る・チャットを開く）ときに今の位置を覚え、ホームへ戻ったら同じ位置から出す（2026-12-19）
  const rememberChatListScroll = () => {
    const el = document.querySelector(CHAT_LIST_SCROLL_SELECTOR);
    if (el) accountTabScrollRef.current[`${activeAccountTab}\n${activeChatTab}`] = scrollTopOf(el as HTMLElement);
  };
  useEffect(() => {
    requestAnimationFrame(() => {
      const el = document.querySelector(CHAT_LIST_SCROLL_SELECTOR);
      if (el) setScrollTopOf(el as HTMLElement, accountTabScrollTop(activeAccountTab));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- タブが変わったときだけ戻す
  }, [activeAccountTab]);
  // 検索などから、今のタブに無いチャットを開いたら、そのチャットの「アカウント＋自分のアドレス」のタブに移る（開いたチャットが一覧と合うように。
  // 「すべて」を選んでいればどのチャットも入っているので移らない）。
  // 自分のアドレスの一覧があとから読めてタブが増えたときにも合わせ直す（accountTabsKey）
  useEffect(() => {
    if (!selectedSender || isRoomVisibleIn(activeAccountTab, selectedSender)) return;
    let d: ReturnType<typeof decodeRoomKey>;
    try { d = decodeRoomKey(selectedSender); } catch { return; }
    const target = roomTabKey(accountTabs, d.accountEmail, d.ownAddress);
    // 開いたチャットは閉じない
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 開いたチャットに合わせてタブを移すのは、チャットを開いた後でしか決められない
    if (target) switchAccountTab(target, true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたチャットが変わったとき・タブの並びが変わったときだけ合わせる
  }, [selectedSender, accountTabsKey]);
  const roomVisibilityKey = JSON.stringify([activeAccountTab, accountTabsKey]);
  // Gmail の設定（自動返信・差出人の名前と署名。設定画面で読む。useGmailSettings.ts）
  const gmailSettings = useGmailSettings({ session, onSendAsSaved: applySendAsPatch, onRelogin: (a, r) => { void requestRelogin(a, r); } });
  // Gmail のフィルター（アカウントごと。フィルターの保存先・実行は Gmail だけ。useGmailFilters.ts）
  const allAccountsForFilters = [session?.user?.email || "", ...linkedAccounts].filter(Boolean);
  const { filtersByAccount, loadFilters, createFilters, deleteFilter, searchExistingMail, applyToExistingMail } = useGmailFilters({ session, accounts: allAccountsForFilters, enabled: linkedAccountsLoaded, onRelogin: (a, r) => { void requestRelogin(a, r); } });
  // Gmail のラベル（アカウントごと。吹き出しの表示・ラベルを選ぶ画面・フィルターの「ラベルを付ける」。useGmailLabels.ts）
  const { labelsByAccount, loadLabels, createLabel, renameLabel, deleteLabel } = useGmailLabels({ session, accounts: allAccountsForFilters, enabled: linkedAccountsLoaded, onRelogin: (a, r) => { void requestRelogin(a, r); } });
  // Google コンタクトのラベル（グループとして使う。設定・作成画面・宛先の画面を開いたときだけ読む。useContactGroups.ts）
  const contactGroups = useContactGroups({ session, onRelogin: (a, r) => { void requestRelogin(a, r); } });
  // 招待メールの予定のカードの回答（カードが画面に入ったときだけ読む。useCalendarInvites.ts）。
  const calendarInvites = useCalendarInvites({ onRelogin: (a, r) => { void requestRelogin(a, r); }, showErrorToast });
  // 裏の読み込み（フィルター・ラベル・コンタクトのラベル・Gmail の設定・連携の失効）でログイン切れ・権限なしと分かっても、
  // ログイン画面は出さない（読むだけの操作のため。各画面の「再ログイン」ボタン・書き込みで断られたときに出す。2026-12-31 本人報告）
  // ラベルごとのタブ（重要の後・追加したタブの前。ラベル一覧は既存の取得結果を使い、API取得は増やさない。2026-12-17）
  const allAccountsKey = allAccountsForFilters.join(",");
  const labelTabs = useMemo(() => labelTabsOf(labelsByAccount, allAccountsKey ? allAccountsKey.split(",") : []), [labelsByAccount, allAccountsKey]);
  const activeLabelTab = labelTabs.find(t => t.value === activeChatTab) || null;
  // 選んでいたラベルタブのラベルが消えた（取得済みで一覧に無い）ら個人タブへ戻す
  useEffect(() => {
    const ref = parseLabelTab(activeChatTab);
    if (!ref || activeLabelTab) return;
    const st = Object.entries(labelsByAccount).find(([a]) => a.toLowerCase() === ref.account)?.[1];
    if (st && st.status !== "loading") setActiveChatTab("individual");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ラベル一覧が変わったときだけ
  }, [activeChatTab, labelTabs, labelsByAccount]);
  // ラベルタブは「すべて」と、そのラベルのアカウントのアドレスタブのときだけ出す。
  // ほかのアカウントのタブへ移って表示されなくなったら個人チャットへ戻す（2026-12-17）
  // コンタクトのラベルごとのタブも同じ（2026-12-21）
  useEffect(() => {
    const ref = parseLabelTab(activeChatTab) || parseContactTab(activeChatTab);
    if (!ref || activeAccountTab === ALL_ACCOUNT_TAB) return;
    if (parseAccountTabKey(activeAccountTab).account !== ref.account) setActiveChatTab("individual");
  }, [activeChatTab, activeAccountTab]);
  // Google コンタクトのラベルごとのタブ（Gmail のラベルタブの後。2026-12-21 本人指示。lib/contactTabs.ts）。
  // ラベルの一覧は起動時に裏で（優先度 low）アカウントごとに1回だけ読む（People API 1回／アカウント）。権限の無いアカウントは "scope" になり、タブを出さない
  const contactGroupsRequestedRef = useRef(new Set<string>());
  useEffect(() => {
    if (!linkedAccountsLoaded) return;
    for (const a of allAccountsKey.split(",")) {
      const key = a.toLowerCase();
      if (!a || contactGroupsRequestedRef.current.has(key)) continue;
      contactGroupsRequestedRef.current.add(key);
      void contactGroups.loadContactGroups(a, "low");
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- アカウントがそろったとき・増えたときだけ（読むのは1アカウント1回）
  }, [linkedAccountsLoaded, allAccountsKey]);
  const contactTabs = useMemo(() => contactTabsOf(contactGroups.contactGroupsByAccount, allAccountsKey ? allAccountsKey.split(",") : []), [contactGroups.contactGroupsByAccount, allAccountsKey]);
  const activeContactTab = contactTabs.find(t => t.value === activeChatTab) || null;
  // 読み終えたラベルのメンバーの主のアドレス（キーは contactMemberKey）
  const contactMemberSets = useMemo(() => {
    const out: Record<string, Set<string>> = {};
    for (const [key, list] of Object.entries(contactGroups.contactMembers)) out[key] = contactMemberAddresses(list);
    return out;
  }, [contactGroups.contactMembers]);
  // タブのメンバーを、まだ読んでいなければ読む（タブを開いたとき・検索のタブ条件で選んだとき。読めなければ理由と次の行動をトーストで伝える）
  const contactMembersRequestedRef = useRef(new Set<string>());
  const ensureContactTabMembers = (values: readonly string[]) => {
    for (const v of values) {
      const tab = contactTabs.find(t => t.value === v);
      if (!tab) continue;
      const key = contactGroups.contactMemberKey(tab.account, tab.groupId);
      if (contactGroups.contactMembers[key] || contactMembersRequestedRef.current.has(key)) continue;
      contactMembersRequestedRef.current.add(key);
      void contactGroups.loadContactMembers(tab.account, tab.groupId).then(r => {
        contactMembersRequestedRef.current.delete(key);
        if (!r.ok) showErrorToast(r.message, r.retryable ? () => ensureContactTabMembers([v]) : undefined);
      });
    }
  };
  useEffect(() => {
    if (activeContactTab) ensureContactTabMembers([activeContactTab.value]);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたタブが変わったときだけ
  }, [activeContactTab?.value]);
  // 選んでいたコンタクトのタブのラベルが消えた・権限が無いと分かった・アカウントがいなくなったらメインへ戻す
  useEffect(() => {
    const ref = parseContactTab(activeChatTab);
    if (!ref || activeContactTab) return;
    const accountGone = linkedAccountsLoaded && !allAccountsKey.split(",").some(a => a.toLowerCase() === ref.account);
    // eslint-disable-next-line react-hooks/set-state-in-effect -- ラベルの一覧は裏で読むので、消えたと分かるのは読み終えた後だけ
    if (accountGone || contactTabGone(contactGroups.contactGroupsByAccount, ref)) setActiveChatTab("individual");
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ラベルの一覧・アカウントが変わったときだけ
  }, [activeChatTab, contactTabs, contactGroups.contactGroupsByAccount, linkedAccountsLoaded, allAccountsKey]);
  // そのコンタクトのタブに出すチャット（rooms の並びのまま。メンバーを読むまでは空）
  const contactRoomsOf = (ref: { account: string; groupId: string }, rooms: readonly RoomKeyStr[]): RoomKeyStr[] =>
    contactTabRooms(rooms, ref, contactMemberSets[contactGroups.contactMemberKey(ref.account, ref.groupId)] || new Set<string>(), room => {
      try { return { account: decodeRoomKey(room).accountEmail, address: getRoomAddress(room) || null }; } catch { return null; }
    });
  // チャットのアーカイブの Gmail のフィルター（その相手・参加者のいずれかからのメールをアーカイブ。gmailFilters.ts の chatArchiveOf）
  const archiveFilterInfos = useMemo<ArchiveFilterInfo[]>(() => Object.entries(filtersByAccount).flatMap(([account, st]) =>
    filtersReadable(st) ? st.filters.flatMap(f => { const a = chatArchiveOf(f); return a ? [{ account, filterId: f.id, addresses: a.addresses, ownAddress: a.ownAddress }] : []; }) : []), [filtersByAccount]);
  // チャットの相手（個人）・参加者（グループ）のアドレス（アーカイブのフィルターとチャットを結びつけるのに使う）
  const roomAddressesOf = (room: RoomKeyStr): string[] => {
    if (roomConfigs[room]?.isGroup) return getGroupMembers(room).map(m => m.address);
    const a = getRoomAddress(room);
    return a ? [a] : [];
  };
  // アーカイブしているチャット。一覧には出さない（app/lib/chatArchive.ts）：Gmail のチャットのアーカイブのフィルターに当たるチャットと、まだ移していない以前の継続ルールのチャット
  const archivedRooms = useMemo(() => {
    const out = archivedRoomsOf(roomConfigs);
    archivedRoomsFromFilters(keysOf(groupedEmails), archiveFilterInfos, roomAddressesOf).forEach((ref, room) => { if (!out.has(room)) out.set(room, ref); });
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- roomAddressesOf は roomConfigs と groupedEmails から引くだけ（描画ごとに作り直されるため入れない）
  }, [roomConfigs, groupedEmails, archiveFilterInfos]);
  // チャット一覧（並び・ピン留め／名前を変えたものの一覧・消えたチャットを閉じる）は useChatList.ts
  const { senderList, allTabsSenderList, starredSenderList, importantSenderList, categorySenderLists, otpSenderList, unreadSenderList, unrepliedSenderList, pinnedChats, nameChangedChats } = useChatList({
    session, groupedEmails, chatConfigs: roomConfigs, isRoomVisible, roomVisibilityKey,
    visibleBoxes, revealedCrossPrompts, draftChats, hasLoadedOnceRef, isLoading, selectedSender, setSelectedSender, archivedRooms,
    chatSort: uiPrefs.chatSort || "date",
  });

  // 種類タブを開いたとき、読み込み範囲の外の対象メールも取って一覧に当てる（useStarredFetch.ts・lib/tabFetch.ts）。
  // アーカイブだけ除外検索で、迷惑メール・ゴミ箱・カテゴリ・スター付き・重要・ラベルは labelIds で取る
  const markedFetchAccounts = [session?.user?.email || "", ...linkedAccounts].filter(a => !!a && isAccountVisible(a));
  useStarredFetch({ session, plan: tabFetchPlan(activeChatTab, activeLabelTab?.labelId), accounts: activeLabelTab ? [activeLabelTab.account] : markedFetchAccounts, setEmails });

  // 追加したタブ（「タブを編集」。app/lib/customTabs.ts）：条件に合うメール（表示中の場所のもの）を含むチャット。フィルターと同じ判定（messageMatchesFilter）。
  // 一覧に出すチャット（senderList の元の allTabsSenderList）だけが対象なので、ピン留めが先の並びのまま。アドレスのタブの絞り込みは listForChatTab で行う
  const customRoomSets = useMemo(() => {
    const revealed = new Set(revealedCrossPrompts);
    const out: Record<string, Set<RoomKeyStr>> = {};
    for (const tab of customTabs) {
      out[tab.id] = new Set(customTabRooms(tab, allTabsSenderList, room => groupedEmails[room] || [], e => isShownEmail(e, visibleBoxes, revealed), session?.user?.email || "", e => ownContextOf(e)));
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ownContextOf は ownBooks から引くだけ（描画ごとに作り直されるため入れない。自分のアドレスが変わったら groupedEmails も変わる）
  }, [customTabs, allTabsSenderList, groupedEmails, visibleBoxes, revealedCrossPrompts, session]);

  // メインに出さないチャット（共通設定 uiPrefs.hiddenFromMain「メインでも表示」をオフにしたタブ。uiPrefs.ts の roomHiddenFromMain）。
  // メール単位の種類（アーカイブ・迷惑メール・ゴミ箱・カテゴリ・OTP・スター・重要・未読・ラベル・追加したタブ）は、表示中のメールがすべて当たるチャット。
  // チャット単位の種類（未返信・下書き・コンタクトのラベル）は、そのタブに出るチャット。ピン留めしたチャットは隠さない
  const hiddenFromMainKey = (uiPrefs.hiddenFromMain || []).join(",");
  const hiddenMainRooms = useMemo(() => {
    const kinds = hiddenFromMainKey ? hiddenFromMainKey.split(",").filter(k => !PLACE_TAB_KEYS.includes(k)) : [];
    const out = new Set<RoomKeyStr>();
    if (kinds.length === 0) return out;
    const revealed = new Set(revealedCrossPrompts);
    const me = session?.user?.email || "";
    const tabById = new Map(customTabs.map(t => [t.id, t]));
    const roomKinds = kinds.filter(k => k === "unreplied" || k === "draft" || !!parseContactTab(k));
    const mailKinds = kinds.filter(k => !roomKinds.includes(k));
    const matches = (kind: string, e: Email): boolean => {
      if (kind === "archive" || kind === "spam" || kind === "trash") return !e.id.startsWith("fake-") && getFindBarBoxKey(e) === kind;
      if (kind === "promotions" || kind === "social" || kind === "forums" || kind === "updates") return isListedCategory(e, kind);
      if (kind === "otp") return isListedOtpCached(e);
      if (kind === "starred") return isListedStarred(e);
      if (kind === "important") return isListedImportant(e);
      if (kind === "unread") return isListedUnread(e);
      const labelRef = parseLabelTab(kind);
      if (labelRef) return isListedLabel(e, labelRef, me);
      const tab = tabById.get(customTabIdOf(kind) || "");
      return !!tab && emailMatchesTab(e, tab, me, ownContextOf(e));
    };
    const unreplied = roomKinds.includes("unreplied") ? new Set(unrepliedSenderList) : null;
    for (const r of allTabsSenderList) {
      if (roomConfigs[r]?.isPinned) continue;
      if (unreplied?.has(r) || (roomKinds.includes("draft") && draftContentRooms.has(r))) { out.add(r); continue; }
      if (roomKinds.some(k => !!parseContactTab(k) && contactRoomsOf(parseContactTab(k)!, [r]).length > 0)) { out.add(r); continue; }
      const shown = (groupedEmails[r] || []).filter(e => isShownEmail(e, visibleBoxes, revealed));
      if (roomHiddenFromMain(shown, mailKinds, matches)) out.add(r);
    }
    return out;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ownContextOf・contactRoomsOf は描画ごとに作り直されるため入れない（customRoomSets と同じ）
  }, [hiddenFromMainKey, allTabsSenderList, groupedEmails, roomConfigs, customTabs, visibleBoxes, revealedCrossPrompts, session, unrepliedSenderList, draftContentRooms, contactMemberSets, contactTabs]);

  // 種類のタブ（chatTab）と、一覧の上のアカウント・自分のアドレスのタブ（accountTab）に出すチャット
  const markedListOf = (chatTab: string): RoomKeyStr[] | null => {
    // アーカイブ・迷惑メール・ゴミ箱タブ：その場所のメールだけのチャット。アーカイブしたチャットも出す
    if (chatTab === "archive" || chatTab === "spam" || chatTab === "trash") {
      return markedRooms(groupedEmails, e => !e.id.startsWith("fake-") && getFindBarBoxKey(e) === chatTab, { archived: () => false, pinned: r => !!roomConfigs[r]?.isPinned });
    }
    if (chatTab === "starred") return starredSenderList;
    if (chatTab === "important") return importantSenderList;
    if (chatTab === "unread") return unreadSenderList;
    // 未返信タブ：メッセージ画面は個人チャットと同じ（tabEmailFilter は null）
    if (chatTab === "unreplied") return unrepliedSenderList;
    // 下書きタブ：件名か本文のある下書きがあるチャット（個人・グループ・作成中のチャット。並びは一覧と同じ。lib/drafts.ts の hasDraftText）。
    // メッセージ画面は個人チャットと同じ（tabEmailFilter は null）
    if (chatTab === "draft") return allTabsSenderList.filter(r => draftContentRooms.has(r));
    if (chatTab === "otp") return otpSenderList;
    if (chatTab === "promotions" || chatTab === "social" || chatTab === "forums" || chatTab === "updates") return categorySenderLists[chatTab as CategoryTab];
    const ref = parseLabelTab(chatTab);
    if (ref) {
      const me = session?.user?.email || "";
      return markedRooms(groupedEmails, e => isListedLabel(e, ref, me), { archived: r => archivedRooms.has(r), pinned: r => !!roomConfigs[r]?.isPinned });
    }
    return null;
  };
  // 種類のタブの「対象メール」の判定（lib/chatTabEmails.ts）。個人チャット・グループは null（全メールが対象）
  const tabEmailFilter = (chatTab: string): ((e: Email) => boolean) | null => {
    if (chatTab === "archive" || chatTab === "spam" || chatTab === "trash") return e => !e.id.startsWith("fake-") && getFindBarBoxKey(e) === chatTab;
    if (chatTab === "starred") return isListedStarred;
    if (chatTab === "important") return isListedImportant;
    if (chatTab === "unread") return isListedUnread;
    if (chatTab === "promotions" || chatTab === "social" || chatTab === "forums" || chatTab === "updates") return e => isListedCategory(e, chatTab);
    if (chatTab === "otp") return isListedOtpCached;
    const labelRef = parseLabelTab(chatTab);
    if (labelRef) { const me = session?.user?.email || ""; return e => isListedLabel(e, labelRef, me); }
    const tab = customTabs.find(t => customTabValue(t.id) === chatTab);
    if (!tab) return null;
    const me = session?.user?.email || "";
    return e => emailMatchesTab(e, tab, me, ownContextOf(e));
  };
  const listForChatTab = (chatTab: string, accountTab: string): RoomKeyStr[] => {
    const marked = markedListOf(chatTab);
    if (marked) return marked.filter(r => isRoomVisibleIn(accountTab, r));
    const customId = customTabIdOf(chatTab);
    const rooms = allTabsSenderList.filter(r => isRoomVisibleIn(accountTab, r));
    // 個人チャット以外のタブの並びは、共通設定の「並び順」を使わず、対象メールのうち最新のものの受信順（新しい順）
    const byTabLatest = (list: RoomKeyStr[]) => sortRoomsByTabLatest(list, r => groupedEmails[r] || [], tabEmailFilter(chatTab), {
      pinned: r => !!roomConfigs[r]?.isPinned,
      draft: r => draftChats.includes(r) && (groupedEmails[r] || []).length === 0,
    });
    if (customId) { const set = customRoomSets[customId]; return set ? byTabLatest(rooms.filter(r => set.has(r))) : []; }
    // コンタクトのラベルごとのタブ：メンバーとのチャット（トークは全メール。tabEmailFilter は null）
    const contactRef = parseContactTab(chatTab);
    if (contactRef) return byTabLatest(contactRoomsOf(contactRef, rooms));
    // グループチャットは 2026-12-20 に廃止し、チャットはすべてメインのタブ（"individual"）に出る
    return chatTab === "individual" ? rooms.filter(r => !hiddenMainRooms.has(r)) : [];
  };
  // そのチャットが、その種類のタブに出るか（開いたチャットに合わせてタブを切り替えるかの判断）
  function chatTabContains(chatTab: string, room: RoomKeyStr): boolean {
    const marked = markedListOf(chatTab);
    if (marked) return marked.includes(room);
    const customId = customTabIdOf(chatTab);
    if (customId) return !!customRoomSets[customId]?.has(room);
    const contactRef = parseContactTab(chatTab);
    if (contactRef) return contactRoomsOf(contactRef, [room]).length > 0;
    return chatTab === "individual" && !hiddenMainRooms.has(room);
  }

  // 追加したタブを開いていて、その条件が本文を要するとき（本文の設定が省略・非表示でも取る）：本文をまだ取っていないメール（画面に出す場所のもの。新しい順に最大 CUSTOM_TAB_BODY_LIMIT 通）の本文を取る
  // （取るまでは条件に合うか判定できない〔messageMatchesFilter〕。取れたぶん順にタブに出る。README §11.1・§14.3）
  const customTabPendingOf = (chatTab: string) => {
    const tab = customTabs.find(t => customTabValue(t.id) === chatTab);
    return tab
      ? emailsNeedingBodyForTab(tab, allUniqueEmails.filter(e => isAccountVisible(e.accountId)), e => isShownEmail(e, visibleBoxes, new Set(revealedCrossPrompts)), CUSTOM_TAB_BODY_LIMIT)
      : [];
  };
  const customTabPending = customTabPendingOf(activeChatTab);
  const customTabPendingKey = customTabPending.map(e => e.id).join(",");
  useEffect(() => {
    if (customTabPending.length > 0) void loadBodies(customTabPending);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 取る対象のメールが変わったときだけ（loadBodies は取れたメールを一覧に反映し、取れなかったものは30秒あけて取り直す）
  }, [customTabPendingKey]);

  // タブの追加・編集・削除（共通設定として D1 に保存される。useConfigs.ts）。上限や条件が空のときは何もせず false を返す
  const addTab = (conditions: TabConditions): boolean => {
    const next = addCustomTab(customTabs, conditions);
    if (!next) return false;
    setCustomTabs(next);
    return true;
  };
  const editTab = (id: string, conditions: TabConditions): boolean => {
    const next = updateCustomTab(customTabs, id, conditions);
    if (!next) return false;
    setCustomTabs(next);
    return true;
  };
  const deleteTab = (id: string) => setCustomTabs(prev => removeCustomTab(prev, id));
  // スター・重要タブの表示／非表示（削除ではない）。非表示にしたタブを選んでいたら個人タブへ
  const setBuiltinTabHidden = (tab: HideableTab, hide: boolean) => {
    setHiddenTabs(prev => setTabHidden(prev, tab, hide));
    if (hide && rawChatTab === tab) setActiveChatTab("individual");
  };

  // 開いているチャットが今のタブに出ていなければ、チャット一覧のタブをメインに合わせる（一覧から今開いているチャットが消えないように）。
  // 合わせるのは、開いているチャットが変わったときだけ（手で切り替えたタブを引き戻さない）
  const selectedChatTab: ChatListTab | null = selectedSender ? "individual" : null;
  useEffect(() => {
    if (!selectedSender || !selectedChatTab) return;
    // スター付き・追加したタブを見ているときは、そのタブにそのチャットが出ていれば、タブを変えない
    if (chatTabContains(activeChatTab, selectedSender)) return;
    changeChatTab(selectedChatTab);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 手で切り替えたタブ（activeChatTab）は上書きしないので入れない
  }, [selectedSender, selectedChatTab]);

  // アカウントを1つだけログアウトする・連携を外すは useAccounts.ts
  // 新着通知（この端末で通知するアカウント。PWA の Service Worker の登録も。useNotifications.ts）
  const notify = useNotifications({ session, loggedInAccounts: allAccountsForFilters, ready: linkedAccountsLoaded });
  const { logoutAccount, logoutAll, unlinkAccount } = useAccounts({
    session, updateSession, linkedAccountsRef, setLinkedAccounts, reauthNeededAccounts, setReauthNeededAccounts, setLinkedAccountProfiles,
    setEmails, setCurrentNextPageTokens, selectedSender, setSelectedSender, showErrorToast, disableNotificationsOnDevice: notify.disableNotificationsOnDevice,
  });

  // チャットを開く・作る・戻る・差出人のアドレスの切り替えは useChatNavigation.ts
  const { safeBack, backToChatList, exitChat, closeChat, exitAfterAction, openChat, resolveDirectRoom, createOrOpenChat, switchSendAccount } = useChatNavigation({
    session, isMobile, setEmails, emailsRef, selectedSender, setSelectedSender, groupedEmails, chatConfigs: roomConfigs, chatConfigsRef, activeChatTab, getRoomAddress, updateChatConfig,
    setModal, setSelectionMode, setSelectedIds, hasPushedSelectRef, setFindBarOpen, setFindBarKeyword, setFindBarMatchIndex, hasPushedFindBarRef, chatCacheRef, chatCacheLimitRef, chatNextPageTokenRef, setChatNextPageToken, groupMemberTokensRef,
    setMsgStatusMessage, fetchCrossboxForRoom, fetchChatCrossbox, addDraftChat, presetRecipients, carryDraftRef, currentCompose, insertedSignatureRef,
    replyAttachments, replyToMessage, setReplyToMessage, replySubject, setReplySubject, recipients,
  });

  // 入力欄まわり（添付・宛先・返信元と引用・差出人と署名）は useCompose.ts
  const {
    MAX_TOTAL_ATTACHMENT_BYTES, addReplyAttachments, removeReplyAttachment, partnerRecipient, partnerAddressOf, defaultRecipientsFor, effectiveRecipients, recipientsCustomized,
    askMoveForRecipients, addComposeRecipients, setComposeRecipients, removeComposeRecipient, setComposeRecipientRole, clearReplyTarget, chooseReplyTarget, getSendFrom, fetchOriginalFull,
    replyOptions, replyScreenRequest, setReplyScreenRequest,
  } = useCompose({
    session, accountNameOf, selectedSender, selectedSenderRef, chatConfigs: roomConfigs, groupedEmails, getRoomPartner, getGroupMembers, roomAccountEmail, resolveDirectRoom, openChat, ownBookFor,
    replyAttachments, setReplyAttachments, setAttachError, replyToMessage, setReplyToMessage, replyToMessageRef, recipients, setRecipients, recipientsBase, setRecipientsBase,
    replySubject, setReplySubject, setComposeDialog, currentCompose, loadCompose, insertedSignatureRef, editorLoad, carryDraftRef, addDraftChat, draftReadyRoom,
    sendAsByAccount, setSendAsByAccount, getSendAs, showInfoToast, showErrorToast, keepSignatureRef,
  });

  // 下書きの宛先が既定と同じなら「変えた」とみなさない（lib/drafts.ts の hasDraftText）。登録後に、端末の下書きから一覧を作り直す
  const defaultRecipientsRef = useRef(defaultRecipientsFor);
  defaultRecipientsRef.current = defaultRecipientsFor;
  useEffect(() => {
    setDefaultRecipientsResolver(room => defaultRecipientsRef.current(room as RoomKeyStr));
    void scanDraftContent();
    return () => setDefaultRecipientsResolver(null);
  }, []);

  // Gmail の下書きとの同期（書きかけを Gmail の下書きに保存する）は useGmailDraftSync.ts。共通設定で切れる（既定はオン）
  const gmailDrafts = useGmailDraftSync({
    selectedSender, draftReadyRoom, replySubject, composeHtml, composeImages, replyToMessage, replyAttachments, recipients, recipientsBase,
    insertedSignatureRef, currentCompose, linkRef: draftLinkRef, carryDraftRef, chatConfigsRef, partnerRecipient, prepareRef: prepareOutgoingRef,
    isEnabled: (_account: string) => commonMailSettings.gmailDraftSync !== false,
    settingsReady: accountSettingsLoaded,
    accounts: sendAsAccountsKey ? sendAsAccountsKey.split(",") : [],
    // 保存が 401：セッションを取り直し（トークンの更新もここで行われる）、ログインが本当に切れていれば読み込み直してログイン画面へ移る
    // （HomePage はセッションが無い・RefreshAccessTokenError ならログイン画面を出すので、開くたびにログイン画面になる。2026-12-27 本人指示）。
    // 端末の下書きは消さない（ログインし直すと Gmail に保存する）。一時的・確かめられないときは false（保存の失敗として取り直す）
    onUnauthorized: () => requestRelogin(session?.user?.email || "", "expired", { background: true }),
  });
  useEffect(() => {
    onCarriedRef.current = gmailDrafts.onCarried;
    // Gmail から読み込んだ下書きなら、署名を入れ替えずにそのまま残す（印は1度見たら外す）
    keepSignatureRef.current = (room: string) => {
      const link = gmailDrafts.core.linkOf(room);
      if (!link.keepSignature) return false;
      gmailDrafts.core.setLink(room, { ...link, keepSignature: undefined });
      return true;
    };
  });

  // 端末のファイルの添付・ドライブへのアップロード・送る前の共有の確認は useDriveAttach.ts。
  // アップロードを待つあいだに添付が変わっても最新の添付に足すよう、添付の追加は最新のものを呼ぶ
  const addReplyAttachmentsRef = useRef(addReplyAttachments);
  useEffect(() => { addReplyAttachmentsRef.current = addReplyAttachments; });
  const { addLocalFiles, addLargeImages, confirmDriveShares } = useDriveAttach({
    session, selectedSenderRef, editorApiRef, currentCompose, loadCompose,
    addReplyAttachments: (files) => addReplyAttachmentsRef.current(files),
    requestRelogin: (a, r) => { void requestRelogin(a, r); }, showErrorToast, setComposeDialog,
  });

  // 送る（送信 API・送る前の確認・返信・転送）は useSend.ts
  const { handleSend, prepareOutgoing } = useSend({
    session, accountNameOf, selectedSender, selectedSenderRef, chatConfigs: roomConfigs, roomAccountEmail, setEmails,
    currentCompose, loadCompose, insertedSignatureRef, effectiveRecipients, partnerAddressOf, askMoveForRecipients, fetchOriginalFull, MAX_TOTAL_ATTACHMENT_BYTES,
    replyToMessage, setReplyToMessage, replySubject, setReplySubject, replyAttachments, setReplyAttachments, setAttachError, setRecipients, setRecipientsBase,
    setIsSending, setSendConfirm, getSendAs, draftChatsRef, removeDraftChat, showInfoToast, setInfoToast, showErrorToast, gmailDrafts,
    sendUndoSeconds, setPendingSend, pendingSendRef, requestRelogin, confirmDriveShares,
  });
  useEffect(() => { prepareOutgoingRef.current = prepareOutgoing; });
  // 転送（相手のチャットを開いて入力欄に引用・件名・添付を入れる。送るのは handleSend）は useForward.ts
  const skipGateRef = useRef<((room: string) => void) | null>(null);
  const { startForward } = useForward({
    session, loadBodies, getSendAs, fetchOriginalFull, resolveDirectRoom, carryDraftRef, addDraftChat, openChat, selectedSenderRef, gmailDrafts, stashInput: draftStash.stashInput, skipGateRef,
    showInfoToast, showErrorToast, setReplySubject, insertedSignatureRef, loadCompose, setReplyToMessage, setReplyAttachments, setRecipients, setRecipientsBase, setAttachError,
  });

  // Gmail → Re:Mail（純正の下書きを入力欄に出す・両方で書き換えたら聞く・純正で送られたら戻す）は useGmailDraftInbound.ts
  // Gmail の下書きを出す自分のアドレス：From が自分のアドレスならそれ。From が主アドレス（や一覧に無いアドレス）で、
  // 同じスレッドの受け取ったメールが受信専用アドレスのチャットにあれば、その受信専用アドレス（メールの振り分けと同じ例外）
  const draftOwnAddress = (account: string, from: string | undefined, threadId: string | undefined): string => {
    const book = ownBookFor(account);
    const fromAddr = parseAddress(from || "").address.trim().toLowerCase();
    if (fromAddr && fromAddr !== book.primary && ownAddressList(book).includes(fromAddr)) return fromAddr;
    if (threadId) {
      const myEmail = session?.user?.email || "";
      const hit = allUniqueEmails.find(e => e.threadId === threadId && (e.accountId || myEmail) === account && book.receiveOnly.includes(ownAddressOfEmail(e)));
      if (hit) return ownAddressOfEmail(hit);
    }
    return book.primary;
  };
  // 差出人に指定した主アドレスのプラスエイリアスを、そのアカウントの自分のアドレス（受信専用アドレスの登録）に足せるか（もう自分のアドレスなら足さずに使える）。
  // 足せなければ（上限など）画面は決定・追加のボタンを押せなくする（押してからの文は出さない。2026-12-28 本人指示）
  const canRegisterPlusAlias = (account: string, address: string): boolean => {
    const book = ownBookFor(account);
    return ownAddressList(book).includes(address.trim().toLowerCase()) || checkReceiveOnlyAddress(address, book).ok;
  };
  // 差出人に指定した主アドレスのプラスエイリアスを、そのアカウントの自分のアドレス（受信専用アドレスの登録）に足す。
  // 返信がそのアドレスのチャットに入り、タブにも出るようにするため。もう自分のアドレスなら何もしない。足せなければ false（画面が先にボタンを押せなくする）
  const registerPlusAlias = (account: string, address: string): boolean => {
    const book = ownBookFor(account);
    if (ownAddressList(book).includes(address.trim().toLowerCase())) return true;
    const r = checkReceiveOnlyAddress(address, book);
    if (!r.ok) return false;
    setAccountSetting(account, {
      receiveOnlyAddresses: [...(accountSettings[account]?.receiveOnlyAddresses || []), r.address],
    });
    return true;
  };
  const gmailInbound = useGmailDraftInbound({
    gmailDrafts, settingsReady: accountSettingsLoaded, selectedSender, draftReadyRoom, emailsRef, resolveDirectRoom, addDraftChat, partnerRecipient, draftOwnAddress,
    setReplySubject, setReplyToMessage, setReplyAttachments, setRecipients, setRecipientsBase, setAttachError, loadCompose, insertedSignatureRef,
    setComposeDialog, showInfoToast, showErrorToast, isMailReady: () => hasLoadedOnceRef.current, isEditorReady: () => !!editorApiRef.current,
    composeActive, composeDialogOpen: !!composeDialog, stash: draftStash,
  });
  useEffect(() => { draftSyncResultRef.current = gmailInbound.onSyncResult; skipGateRef.current = gmailInbound.skipGate; });

  // 返信元に自分と相手以外の人がいるときは、宛先画面を開いて「返信」「全員に返信」を選んでもらう（2026-12-24 本人指示）。
  // 返信元の画面・選択モードから選んだときはそれを閉じる（履歴を戻す）ので、閉じ終わってから開く（先に積むと、戻るでこちらが閉じる）。
  // 待つあいだにチャット・返信元が変わったら開かない
  useEffect(() => {
    const req = replyScreenRequest;
    if (!req) return;
    if (selectedSender !== req.room || replyToMessage?.id !== req.messageId) { setReplyScreenRequest(null); return; }
    if (modal || selectionMode !== "none" || composeDialog) return;
    setReplyScreenRequest(null);
    setModal({ type: "select_recipients", targetMode: "current_chat", targets: [], initialRecipients: req.initial });
    window.history.pushState({ action: "modal" }, "", window.location.href);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 頼み・チャット・返信元・モーダル・選択モードが変わったときだけ（関数は描画ごとに作り直される）
  }, [replyScreenRequest, selectedSender, replyToMessage, modal, selectionMode, composeDialog]);

  // 検索結果で選んだメール1件への「返信」：そのチャットを開いてから返信先に決める（返信は開いているチャットの入力欄で行うため）。
  // チャットが開き、そのチャットの下書きの読み戻し（useDrafts.ts。返信先を上書きする）が終わった（draftReadyRoom が合った）ところで一度だけ実行する
  const [pendingReply, setPendingReply] = useState<{ room: RoomKeyStr; msg: Email } | null>(null);
  useEffect(() => {
    if (!pendingReply || selectedSender !== pendingReply.room || draftReadyRoom !== pendingReply.room) return;
    setPendingReply(null);
    void chooseReplyTarget(pendingReply.msg);
    setComposeActive(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたチャットが返信を待っているものに変わったときだけ（関数は描画ごとに作り直される）
  }, [pendingReply, selectedSender, draftReadyRoom]);


  // チャット単位の操作の対象（表示範囲のそのチャットのメール全体）を集める（useChatCollect.ts・lib/chatCollect.ts）。
  // 一覧・トークで始めた操作は、アーカイブ・迷惑メール・ゴミ箱のタブならその場所も表示範囲に入れる
  const chatScopeExtra = extraBoxesOf([activeChatTab]);
  const { collectRooms, collectionFor, collectedMail, startCollection, resetCollection } = useChatCollect({
    session, groupedEmails, allUniqueEmails, chatConfigsRef, getRoomAddress, getGroupMembers, ownBookFor, visibleBoxes, revealedCrossPrompts,
    normalizeMail: (e, account) => normalizeAliasReceived(e, account, ownAddressesFor(account), receivingAddresses(ownBookFor(account))),
  });

  // 選択したチャット・メールへの操作と、開いたら既読にする は useMailboxActions.ts
  const {
    applyArchiveToIds, applyStarToIds, applyLabelsToIds, applyChatLabelOp, executeResetSelection, renameChat, getActionableEmails, applyReadToIds, applyDeleteToIds, runConfirmedAction, executeConfirmedAction, applyMoveToIds, moveOnScreen, executeBatchMove, messageCopy,
    enterSelectionMode, exitSelectionMode, handleMenuBarClick, runChatAction, runMessageSwipeAction, handleBackgroundClick, toggleSelection,
  } = useMailboxActions({
    session, selectedSender, setSelectedSender, groupedEmails, emailRoomMap, allUniqueEmails, setEmails, labelOverridesRef,
    chatConfigsRef, updateChatConfigByRoomKey,
    resolveMessageAccountEmail, modal, exitAfterAction, visibleBoxes, revealedCrossPrompts, setRevealedCrossPrompts,
    showErrorToast, commonMailSettings, emailModal,
    selectionMode, setSelectionMode, selectedIds, setSelectedIds, setModal, hasPushedSelectRef, emailsRef, fetchChatCrossbox, safeBack,
    requestRelogin: (a, r) => { void requestRelogin(a, r); },
    chatScopeExtra, collectRooms, resetCollection,
  });

  // チャットのアーカイブ／解除（Gmail のアーカイブ＋Gmail のフィルター）は useChatArchive.ts
  const { isArchivedRoom, archiveChats, unarchiveChats } = useChatArchive({
    session, archivedRooms, chatConfigsRef, getRoomAddress, getGroupMembers,
    deleteChatConfigByRoomKey, moveOnScreen, showErrorToast, filtersByAccount, createFilters, deleteFilter,
    requestRelogin: (a, r) => { void requestRelogin(a, r); },
  });

  // 以前の Re:Mail のフィルター・チャットのアーカイブの継続ルール（D1 の行）を、Gmail のフィルターへ一回だけ移す（README §13.11）。
  // アカウントごと、Gmail のフィルターの一覧を読めた（権限が揃った）アカウントから行う。作れたものだけ D1 の行を消し、失敗したら残して次の読み込みで試す。
  // 同じ条件・同じ実行のものがもう Gmail にあれば作らない（filtersToCreate。二重にしない）。表せない条件のものは D1 に残し、画面には出さない（実行はされない。2026-12-31 に表示を廃止）
  const migratingRef = useRef(new Set<string>());
  const legacyFilterRows = useMemo(() => keysOf(roomConfigs).filter(k => !!roomConfigs[k]?.filterAction && !roomConfigs[k]?.isGroup), [roomConfigs]);
  const migrateAccount = async (account: string, rows: RoomKeyStr[], initial: GmailFilter[]) => {
    let existing: NewGmailFilter[] = initial;
    for (const rowKey of rows) {
      const cfg = roomConfigs[rowKey];
      let wanted: NewGmailFilter[] | null = null;
      if (isChatArchiveRule(cfg)) {
        const room = encodeRoomKey(account, cfg.filterArchiveRoom as LocalKey);
        const addresses = roomAddressesOf(room);
        const { ownAddress } = decodeRoomKey(room);
        // 相手のアドレスがまだ分からない（メールを読み込む前）ときは、次の読み込みで試す
        const f = addresses.length > 0 ? chatArchiveFilter(addresses, ownAddress && ownAddress.toLowerCase() !== account.toLowerCase() ? ownAddress : null) : null;
        if (f) wanted = [f];
      } else {
        const conv = legacyFilterToGmail(cfg);
        if (conv.ok) wanted = conv.filters;
      }
      if (!wanted) continue;
      const toCreate = filtersToCreate(wanted, existing);
      const r = toCreate.length > 0 ? await createFilters(account, toCreate) : { created: 0, failed: 0, scope: false };
      // 作れなかったら D1 の行を残して止める（次の読み込みで、もうある分は作らずに続きから試す）
      if (r.failed > 0) { logWarn("filters.migrate", { count: r.failed }); return; }
      existing = [...existing, ...toCreate];
      await deleteChatConfigByRoomKey(rowKey);
    }
    // 最後まで進めた（失敗で止まっていない）ときだけ、相手のアドレスがまだ分からず飛ばした行を次の一覧の変化で試せるようにする
    migratingRef.current.delete(account.toLowerCase());
  };
  useEffect(() => {
    if (!hasLoadedOnceRef.current || legacyFilterRows.length === 0) return;
    for (const [account, st] of Object.entries(filtersByAccount)) {
      if (st.status !== "ok" || migratingRef.current.has(account.toLowerCase())) continue;
      const rows = legacyFilterRows.filter(k => roomAccountEmail(k).toLowerCase() === account.toLowerCase());
      if (rows.length === 0) continue;
      migratingRef.current.add(account.toLowerCase());
      void migrateAccount(account, rows, st.filters);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- フィルターの一覧・以前の行が変わったときだけ（関数は描画ごとに作り直されるため入れない）
  }, [filtersByAccount, legacyFilterRows]);
  // 検索バーと、検索結果・返信元へのジャンプは useFindBar.ts
  const {
    findBarMatches, findBarBodyStatus, retryFindBarBodies, goToNextFindMatch, goToPrevFindMatch, applyFindBar, findBarDirection, closeFindBar, openFindBar,
    jumpToSearchResult, openReplyTarget,
  } = useFindBar({
    session, emailsRef, setEmails, selectedSender, groupedEmails, isMobile, openChat,
    findBarOpen, setFindBarOpen, findBarKeyword, setFindBarKeyword, findBarMatchIndex, setFindBarMatchIndex, findBarSearchSubject, setFindBarSearchSubjectState,
    findBarSearchBody, setFindBarSearchBodyState, findBarBoxFilter, setFindBarBoxFilter, hasPushedFindBarRef, skipFindBarAutoCloseRef,
    checkInbox, checkArchive, checkSpam, checkTrash, checkSent, setRevealedCrossPrompts, setModal, setSelectionMode, setSelectedIds,
    openEmailModal, isJumpingToReplyRef, loadBodies, showMailBody,
  });

  // さらに読み込む（チャット一覧・メッセージ。スクロールバーが出るまで自動で続ける）は useLoadMore.ts
  const bodiesPending = showMailBody && !!selectedSender && (groupedEmails[selectedSender] || []).some(e => e.partial);
  const { handleLoadMoreChats, retryLoadMoreChats, handleLoadMoreMessage, chatAutoStopped, hasMoreChatsToLoad } = useLoadMore({
    session, linkedAccounts, setEmails, isLoading, selectedSender, groupedEmails, senderList, chatConfigsRef, isAccountVisible, accountTabKey: activeAccountTab, bodiesPending,
    checkInbox, checkArchive, checkSpam, checkTrash, checkSent,
    currentNextPageTokens, setCurrentNextPageTokens, currentNextPageTokensRef, loadingMoreChatsRef, setIsLoadingMoreChats, chatStatusMessage, setChatStatusMessage,
    loadingMoreMsgRef, setIsLoadingMore, chatNextPageToken, msgStatusMessage, setMsgStatusMessage, fetchChatCrossbox, fetchGroupLoadMore,
  });

  // 検索結果のタップ（設定「検索結果をタップしたとき」。README §14.7）。本文が省略・非表示でも、開いたメールの本文は出す
  const openSearchResult = (email: Email, room: RoomKeyStr | null, keyword: string, field: "subject" | "body", keepModal = false, forced?: SearchTapAction) => {
    const action = room ? (forced ?? searchTapActionOf(commonMailSettings)) : "modal";
    setShownBodyIds(prev => prev.includes(email.id) ? prev : [...prev, email.id].slice(-SHOWN_BODY_IDS_MAX));
    if (action !== "modal" && room) {
      jumpToSearchResult(room, email.id, keyword, field, keepModal);
      if (email.partial && !email.id.startsWith("fake-")) void loadBodies([email], { force: true });
    }
    if (action !== "chat") void openEmailModal(email);
  };

  // トーク画面のスター付きメールの帯（開いているチャットのスター付きメール。ゴミ箱・迷惑メールのものは出さない。lib/starred.ts）
  const starredMsgsInChat = selectedSender ? (groupedEmails[selectedSender] || []).filter(e => isListedStarred(e) && isAccountVisible(e.accountId)) : [];
  // 重要マーク・ラベルの帯（設定で出すときだけ使う。lib/talkBands.ts）。ラベルは作成済みのユーザーのラベルだけ
  const importantMsgsInChat = uiPrefs.importantBand && selectedSender ? (groupedEmails[selectedSender] || []).filter(e => isListedImportant(e) && isAccountVisible(e.accountId)) : [];
  const labelBandInChat = uiPrefs.labelBand && selectedSender ? labelBandItems((groupedEmails[selectedSender] || []).filter(e => isAccountVisible(e.accountId)),
    (account) => labelsByAccount[account || session?.user?.email || ""]?.labels, uiPrefs.hiddenBandLabels, session?.user?.email || "") : [];

  return {
    auth: { session, status },
    state: {
      appRestoring: !uiRestored || !startupResolved, emails, isLoading, selectedSender, chatConfigs: roomConfigs, customTabs, hiddenTabs, labelTabs, contactTabs, sendUndoSeconds, pendingSend,
      notifyStatus: notify.notifyStatus, notifyAccounts: notify.notifyAccounts, notifyEnabled: notify.notifyEnabled, notifyPermission: notify.notifyPermission, notifySubscribed: notify.notifySubscribed, notifyBusy: notify.notifyBusy, notifyError: notify.notifyError,
      isLoadingMore, checkInbox, checkArchive, checkSpam, checkTrash, checkSent, uiPrefs, resolvedTheme, accountSettings, commonMailSettings,
      currentNextPageTokens, chatStatusMessage, msgStatusMessage, isLoadingMoreChats, linkedAccounts, reauthNeededAccounts, linkedAccountProfiles,
      replySubject, composeHtml, composeBodyEmpty, composeSendEmpty, editorLoad, isSending, replyToMessage, replyAttachments, attachError, gmailDraftNotice: gmailDrafts.notice, gmailOtherDrafts: gmailInbound.others,
      hasMouse, isMobile, selectionMode, selectedIds, modal, renameInput,
      revealedCrossPrompts, visibleBoxes, archivedRooms, filtersByAccount, vacationByAccount: gmailSettings.vacationByAccount, labelsByAccount,
      contactGroupsByAccount: contactGroups.contactGroupsByAccount, contactMembers: contactGroups.contactMembers,
      inviteStates: calendarInvites.inviteStates, fileInvites: calendarInvites.fileInvites,
      chatCacheLimit, chatAutoStopped, hasMoreChatsToLoad,
      shownBodyIds, emailModal, attachmentModal,
      errorToast, errorToastRetry: !!errorToastRetry, infoToast, sendConfirm, unloadedCount, isRetryingUnloaded, unloadedAutoRetry, draftChats, draftContentRooms, activeChatTab, activeAccountTab, accountTabs, barAccountTabs, activeTabAccount, activeActionTab,
      recipients: effectiveRecipients, recipientsCustomized, replyOptions, composeDialog, composeActive, sendAsByAccount, senderChoiceList, allSenderChoiceList, sendAsStatus,
      isDraftReady: draftReadyRoom === selectedSender,
      draftPickerPending: gmailInbound.pickerPending,
      findBarOpen, findBarKeyword, findBarMatchIndex, findBarSearchSubject, findBarSearchBody, findBarBoxFilter, findBarDirection,
      relogin: reloginQueue[0] || null,
    },
    actions: {
      requestRelogin: (account: string, reason: ReloginReason) => { void requestRelogin(account, reason); }, closeRelogin, retryFindBarBodies,
      setUiPrefs, setAccountSetting, alwaysLoadImagesFor, neverLoadImagesFor, setCommonMailSetting, changeChatTab, changeAccountTab, accountTabScrollTop, chatTabScrollTop, rememberChatListScroll,
      ownAddressesFor, ownBookFor, roomOwnAddress, ownAddressOfEmail, ownContextOf,
      setReplySubject, onEditorChange, clearReplyTarget, openDraftPicker: gmailInbound.openPickerFromInput, setReplyToMessage, setSelectionMode, setSelectedIds, setModal, setRenameInput,
      setRevealedCrossPrompts, updateChatConfig, setSelectedSender,
      handleMenuBarClick, runChatAction, runMessageSwipeAction, exitSelectionMode, handleBackgroundClick, toggleSelection,
      jumpToSearchResult, applyFindBar, goToNextFindMatch, goToPrevFindMatch, closeFindBar, openFindBar,
      addTab, editTab, deleteTab, setBuiltinTabHidden, setSendUndoSeconds, cancelPendingSend,
      loadVacation: gmailSettings.loadVacation, saveVacation: gmailSettings.saveVacation, saveSendAs: gmailSettings.saveSendAs,
      setAccountNotify: notify.setAccountNotify, setNotifyEnabled: notify.setNotifyEnabled, disableNotificationsOnDevice: notify.disableNotificationsOnDevice, loadFilters, createFilters, deleteFilter, searchExistingMail, applyToExistingMail, loadLabels, createLabel, renameLabel, deleteLabel, applyLabelsToIds, applyChatLabelOp, chatScopeExtra, collectionFor, collectedMail, startCollection, resetCollection,
      ensureContactTabMembers,
      loadInviteState: calendarInvites.loadInviteState, respondInvite: calendarInvites.respondInvite, replyInvite: calendarInvites.replyInvite, addInviteToCalendar: calendarInvites.addInviteToCalendar, applyProposal: calendarInvites.applyProposal, declineProposal: calendarInvites.declineProposal, inviteGuests: calendarInvites.inviteGuests,
      contactMemberKey: contactGroups.contactMemberKey, loadContactGroups: contactGroups.loadContactGroups, loadContactMembers: contactGroups.loadContactMembers, searchContacts: contactGroups.searchContacts, loadContactCandidates: contactGroups.loadContactCandidates,
      createContactGroup: contactGroups.createContactGroup, renameContactGroup: contactGroups.renameContactGroup, deleteContactGroup: contactGroups.deleteContactGroup, modifyContactMembers: contactGroups.modifyContactMembers,
      handleSend, addReplyAttachments, addLocalFiles, addLargeImages, removeReplyAttachment, searchServerSide, runConfirmedAction, executeConfirmedAction, executeResetSelection, renameChat, applyStarToIds, applyDeleteToIds, applyMoveToIds, applyArchiveToIds, messageCopy,
      // トーストの「再試行」：トーストを消して、失敗した読み込みをもう一度行う
      retryErrorToast: () => {
        const retry = errorToastRetry;
        if (errorToastTimerRef.current) clearTimeout(errorToastTimerRef.current);
        setErrorToast(null); setErrorToastRetry(null);
        retry?.();
      },
      openChat, handleLoadMoreChats, retryLoadMoreChats, handleLoadMoreMessage, safeBack, backToChatList, exitChat, closeChat, exitAfterAction, enterSelectionMode, executeBatchMove,

      setChatCacheLimit,
      openEmailModal, printEmail, closeEmailModal, applyReadToIds, getActionableEmails,
      openAttachmentModal, retryAttachmentModal, closeAttachmentModal, retryEmailModal,
      openSearchResult, openReplyTarget, createOrOpenChat, deleteChatConfig, startForward,
      updateChatConfigByRoomKey, deleteChatConfigByRoomKey, roomLocalKey, roomDisplayName, roomAccountEmail, switchSendAccount, logoutAccount, logoutAll,
      unlinkAccount, isAccountVisible, ensureSendAs, setSendConfirm, retryUnloaded, isArchivedRoom, archiveChats, unarchiveChats,
      loadBodies,
      addComposeRecipients, setComposeRecipients, removeComposeRecipient, setComposeRecipientRole, registerPlusAlias, canRegisterPlusAlias, chooseReplyTarget, setPendingReply, setComposeDialog, setComposeActive, myAddressesFor, partnerRecipient, showErrorToast, showInfoToast, getRoomAddress, getGroupMembers,
      recipientForRoom: (room: RoomKeyStr): ComposeRecipient | null => partnerRecipient(room),
    },
    computed: { sendFrom: getSendFrom(selectedSender), allUniqueEmails, groupedEmails, senderList, senderListForTab: (tab: string) => allTabsSenderList.filter(r => isRoomVisibleIn(tab, r)), starredSenderList: starredSenderList.filter(isRoomVisible), listForChatTab, tabEmailFilter, customTabPendingCount: customTabPending.length, customTabPendingCountFor: (chatTab: string) => customTabPendingOf(chatTab).length, pinnedChats, nameChangedChats, starredMsgsInChat, importantMsgsInChat, labelBandInChat, contactDirectory, groupReplyPools, findBarMatches, findBarBodyStatus, emailRoomMap, roomOfEmail, resolveRoomOfEmail },
    refs: { hasPushedSelectRef, activeLoadRef, searchTimeoutRef, editorApiRef }
  };
}

export type MailAppHook = ReturnType<typeof useMailApp>;