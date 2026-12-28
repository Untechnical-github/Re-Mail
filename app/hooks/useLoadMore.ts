// さらに読み込む：チャット一覧（全アカウントの次のページ）とメッセージ（開いているチャットの古いもの）。
// スクロールバーが出るまで自動で続けて読み込む。useMailApp.ts から分けた（動きは変えない）
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Session } from "next-auth";
import type { ChatConfig } from "../types/mail";
import type { Email } from "../types/email";
import { type RoomKeyStr, decodeRoomKey } from "../lib/roomKey";
import { reconcileFakeSentEmails, mapWithConcurrency } from "../lib/mailAppHelpers";
import { planLoadMore, recordFailure, limitAutoAccounts, FAILURE_RESET_MS, type LoadFailure } from "../lib/loadMorePlan";
import { gatedFetch } from "../lib/requestGate";
import { mergeEmails } from "../lib/historySync";
import type { useMailSync } from "./useMailSync";
import type { SetState } from "./mailAppTypes";
import { CHAT_LIST_SCROLL_SELECTOR } from "../lib/accountTabs";
import { scrollMetricsOf } from "../lib/scrollPosition";
import { boxSearchTerms } from "../lib/visibleBoxes";

type MailSyncApi = ReturnType<typeof useMailSync>;

const ALL_LOADED = "すべてのメールを読み込みました";
import { loadFailed } from "../lib/loadRetry";
export const LOAD_FAILED = loadFailed("メール");

export function useLoadMore({
  session, linkedAccounts, setEmails, isLoading, selectedSender, groupedEmails, senderList, chatConfigsRef, isAccountVisible, accountTabKey, bodiesPending,
  checkInbox, checkArchive, checkSpam, checkTrash, checkSent,
  currentNextPageTokens, setCurrentNextPageTokens, currentNextPageTokensRef, loadingMoreChatsRef, setIsLoadingMoreChats, chatStatusMessage, setChatStatusMessage,
  loadingMoreMsgRef, setIsLoadingMore, chatNextPageToken, msgStatusMessage, setMsgStatusMessage, fetchChatCrossbox, fetchGroupLoadMore,
}: {
  session: Session | null;
  linkedAccounts: string[];
  setEmails: SetState<Email[]>;
  isLoading: boolean;
  selectedSender: RoomKeyStr | null;
  groupedEmails: Record<RoomKeyStr, Email[]>;
  senderList: RoomKeyStr[];
  // いま見ているタブのアカウントか（一覧を埋めるために読むのは、このタブのアカウントだけ）と、タブが変わったことを知らせるキー
  isAccountVisible: (account?: string) => boolean;
  accountTabKey: string;
  // 開いているチャットに、本文をまだ取っていないメールがある（本文を先に取るため、追加読み込みを待たせる）
  bodiesPending: boolean;
  chatConfigsRef: MutableRefObject<Record<RoomKeyStr, ChatConfig>>;
  checkInbox: boolean;
  checkArchive: boolean;
  checkSpam: boolean;
  checkTrash: boolean;
  checkSent: boolean;
  currentNextPageTokens: Record<string, string | null>;
  setCurrentNextPageTokens: SetState<Record<string, string | null>>;
  currentNextPageTokensRef: MutableRefObject<Record<string, string | null>>;
  loadingMoreChatsRef: MutableRefObject<boolean>;
  setIsLoadingMoreChats: SetState<boolean>;
  chatStatusMessage: string | null;
  setChatStatusMessage: SetState<string | null>;
  loadingMoreMsgRef: MutableRefObject<boolean>;
  setIsLoadingMore: SetState<boolean>;
  chatNextPageToken: string | null;
  msgStatusMessage: string | null;
  setMsgStatusMessage: SetState<string | null>;
  fetchChatCrossbox: MailSyncApi["fetchChatCrossbox"];
  fetchGroupLoadMore: MailSyncApi["fetchGroupLoadMore"];
}) {
  // アカウントごとの連続の失敗（待ってから取り直す。app/lib/loadMorePlan.ts）と、取り直しを呼び起こす時計
  const failuresRef = useRef<Record<string, LoadFailure | undefined>>({});
  const retryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const resetTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [retryTick, setRetryTick] = useState(0);
  useEffect(() => () => {
    if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
    if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
  }, []);

  const tabAccountsNow = () => [session?.user?.email || "", ...linkedAccounts].filter(Boolean).filter(a => isAccountVisible(a));

  // 待っているアカウントがあれば、その時刻に自動で取り直す。回数を使い切ったら知らせ、しばらくあとにやり直す（知らせたまま止めない）
  const settleFailures = () => {
    const plan = planLoadMore({ tokens: currentNextPageTokensRef.current, tabAccounts: tabAccountsNow(), failures: failuresRef.current, now: Date.now() });
    if (plan.due.length === 0 && plan.waitMs !== null) {
      if (retryTimerRef.current) clearTimeout(retryTimerRef.current);
      retryTimerRef.current = setTimeout(() => { retryTimerRef.current = null; setRetryTick(t => t + 1); }, plan.waitMs);
    }
    if (plan.gaveUp) {
      setChatStatusMessage(LOAD_FAILED);
      if (resetTimerRef.current) clearTimeout(resetTimerRef.current);
      resetTimerRef.current = setTimeout(() => {
        resetTimerRef.current = null;
        failuresRef.current = {};
        setChatStatusMessage(prev => (prev === LOAD_FAILED ? null : prev));
        setRetryTick(t => t + 1);
      }, FAILURE_RESET_MS);
    }
  };

  // 自動で読んだページ数（アカウントごと）。画面を埋めるために自動で読むのは AUTO_PAGES_PER_ACCOUNT ページまで
  const autoPagesRef = useRef<Record<string, number>>({});
  // 自動の読み込みを止めた（続きはあるが、画面は埋まっていない）。「さらに読み込む」を出す
  const [autoStoppedTab, setAutoStoppedTab] = useState<string | null>(null);

  // manual：スクロール・「さらに読み込む」から（自動の上限を数えず、チャットを開いていても読む）
  const handleLoadMoreChats = async (manual = true) => {
    const liveTokens = currentNextPageTokensRef.current;
    const myEmail = session?.user?.email || "";
    // 読むのは、いま見ているタブのアカウントだけ（ほかのタブのアカウントを読んでも、このタブの一覧は埋まらない。
    // 以前は全アカウントを同時に読み、一覧が短いと全アカウントの全ページを読み切るまで続いていた）
    const tabAccounts = tabAccountsNow();
    const plan = planLoadMore({ tokens: liveTokens, tabAccounts, failures: failuresRef.current, now: Date.now() });
    const accountsToLoad = limitAutoAccounts(plan.due, autoPagesRef.current, manual);
    if (!manual && plan.due.length > 0 && accountsToLoad.length === 0) { setAutoStoppedTab(accountTabKey); return; }
    // 最初の読み込みが終わる前・まだ続きの位置を知らないアカウントがあるうちは、「すべて読み込んだ」とは言わない
    // （以前は読み込み中から「すべてのメールを読み込みました」と出し、そのあと追加読み込みも止まっていた）
    const allAccountsKnown = tabAccounts.every(a => a in liveTokens);
    if (isLoading || loadingMoreChatsRef.current || accountsToLoad.length === 0) {
        const waiting = plan.waitMs !== null || plan.gaveUp;
        if (!isLoading && accountsToLoad.length === 0 && allAccountsKnown && !chatStatusMessage && !waiting) setChatStatusMessage(ALL_LOADED);
        if (!isLoading && !loadingMoreChatsRef.current && waiting) settleFailures();
        return;
    }
    loadingMoreChatsRef.current = true;
    setIsLoadingMoreChats(true);
    setChatStatusMessage(null);
    setAutoStoppedTab(null);
    if (!manual) for (const a of accountsToLoad) autoPagesRef.current[a] = (autoPagesRef.current[a] || 0) + 1;

    try {
      const qParts = [];
      let useIncludeTrash = "false";

      if (checkTrash || checkSpam) { useIncludeTrash = "true"; }
      if (checkSent) { useIncludeTrash = "true"; }
      if (checkArchive) {
        if (!checkInbox) qParts.push("-in:inbox");
      } else {
        const orLabels = boxSearchTerms({ inbox: checkInbox, sent: checkSent, spam: checkSpam, trash: checkTrash });
        if (orLabels.length > 0) qParts.push(`(${orLabels.join(" OR ")})`);
      }
      const baseQuery = qParts.join(" ").trim();

      // アカウントごとに独立したページトークンで、まだ続きがあるアカウント分を1ページずつ取る（同時は3アカウントまで）。
      // 取れたアカウントからすぐ一覧に出す
      const results = await mapWithConcurrency(accountsToLoad, 3, async (accountEmail) => {
        const params = new URLSearchParams({ maxResults: "100", q: baseQuery, includeTrash: useIncludeTrash, pageToken: liveTokens[accountEmail]!, lite: "1" });
        if (accountEmail !== myEmail) params.append("accountEmail", accountEmail);
        params.append("_t", Date.now().toString());
        try {
          // 裏の追加読み込みは、本文・一覧の差分より後（requestGate.ts）
          const res: Response = await gatedFetch(`/api/emails?${params.toString()}`, undefined, manual ? "normal" : "low");
          if (!res.ok) return { accountEmail, ok: false, messages: [] as Email[], nextToken: liveTokens[accountEmail] };
          const data = (await res.json()) as { messages?: Email[]; nextPageToken?: string | null };
          const messages = ((data.messages || []) as Email[]).map((m) => ({ ...m, accountId: accountEmail }));
          if (messages.length > 0) setEmails(prev => reconcileFakeSentEmails(mergeEmails(prev, messages, myEmail)));
          return { accountEmail, ok: true, messages, nextToken: data.nextPageToken || null };
        } catch {
          return { accountEmail, ok: false, messages: [] as Email[], nextToken: liveTokens[accountEmail] };
        }
      });

      // 続きの位置は、いま保持している値に重ねる（読んでいる間にほかの取得で変わった分を戻さない）
      const nextTokens: Record<string, string | null> = { ...currentNextPageTokensRef.current };
      const now = Date.now();
      results.forEach(r => {
        if (r.ok) { nextTokens[r.accountEmail] = r.nextToken; delete failuresRef.current[r.accountEmail]; }
        else failuresRef.current[r.accountEmail] = recordFailure(failuresRef.current[r.accountEmail], now);
      });

      // tokenを更新→currentNextPageTokens変化→useEffectが次ページを判断
      if (results.some(r => r.ok)) {
        setCurrentNextPageTokens(nextTokens);
        currentNextPageTokensRef.current = nextTokens;
      }
      if (!tabAccounts.some(a => nextTokens[a]) && tabAccounts.every(a => a in nextTokens)) setChatStatusMessage(ALL_LOADED);
      // 失敗したアカウントは、待ってから自動で取り直す（全部失敗したときも止めない）
      if (results.some(r => !r.ok)) settleFailures();

    } catch {
      for (const a of accountsToLoad) failuresRef.current[a] = recordFailure(failuresRef.current[a], Date.now());
      settleFailures();
    } finally {
      setIsLoadingMoreChats(false);
      loadingMoreChatsRef.current = false;
    }
  };

  const handleLoadMoreMessage = async () => {
    if (loadingMoreMsgRef.current || chatNextPageToken?.startsWith("END")) {
        if (chatNextPageToken === "END_LIMIT") setMsgStatusMessage("re:mailの読み込み上限に達しました");
        else if (chatNextPageToken === "END_ALL") setMsgStatusMessage("すべてのメールを読み込みました");
        return;
    }
    loadingMoreMsgRef.current = true;
    setIsLoadingMore(true);
    setMsgStatusMessage(null);

    const { localKey: loadMoreLocalKey } = decodeRoomKey(selectedSender!);
    // グループのローカルキー（group:xxxx）はGmail検索語にならないため、通常のfetchChatCrossboxではなく
    // メンバーごとに独立したページングを行うfetchGroupLoadMoreを使う
    const isGroupRoom = chatConfigsRef.current[selectedSender!]?.isGroup;
    const result = isGroupRoom
      ? await fetchGroupLoadMore(selectedSender!)
      : await fetchChatCrossbox(loadMoreLocalKey, decodeRoomKey(selectedSender!).accountEmail, true);

    if (result.nextToken === "END_LIMIT") {
        setMsgStatusMessage("re:mailの読み込み上限に達しました");
    } else if (result.nextToken === "END_ALL") {
        setMsgStatusMessage("すべてのメールを読み込みました");
    }
    
    setIsLoadingMore(false);
    loadingMoreMsgRef.current = false;
  };
  // サイドバー: senderList や currentNextPageTokens が変化するたびに即座にチェック
  // → スクロールバーが出るまで（または全件読み込みまで）自動でチャットを追加読み込みする
  // 続きがあるか（いま見ているタブのアカウントだけ。ほかのタブのアカウントに続きがあっても、このタブの一覧は埋まらない）
  const hasMoreChatsToLoad = tabAccountsNow().some(a => !!currentNextPageTokens[a]);
  // タブを切り替えたら、前のタブの知らせ（「すべて読み込みました」・読み込めなかった）は消して、そのタブの続きを読み直す
  useEffect(() => {
    setChatStatusMessage(prev => (prev === ALL_LOADED || prev === LOAD_FAILED ? null : prev));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- タブが変わったときだけ
  }, [accountTabKey]);
  useEffect(() => {
    // 「すべて読み込んだ」と出したあとでも、続きが見つかったら（アカウントを足した・裏で取り直した など）また読み込む
    if (isLoading || loadingMoreChatsRef.current || (chatStatusMessage && !(hasMoreChatsToLoad && chatStatusMessage === ALL_LOADED))) return;
    if (!hasMoreChatsToLoad && senderList.length === 0) return;
    // チャットを開いている間は、一覧の自動の追加読み込みをしない（本文を先に取る。スクロール・ボタンでは読める）
    if (selectedSender) return;
    const asideEl = document.querySelector(CHAT_LIST_SCROLL_SELECTOR);
    if (!asideEl) return;
    const { scrollHeight, clientHeight, scrollTop } = scrollMetricsOf(asideEl as HTMLElement);
    if (scrollHeight - Math.abs(scrollTop) - clientHeight < 100) {
      handleLoadMoreChats(false);
    }
  }, [isLoading, senderList, chatStatusMessage, hasMoreChatsToLoad, retryTick, accountTabKey, selectedSender, checkInbox, checkArchive, checkSpam, checkTrash, checkSent]);

  // メッセージスレッド: chatNextPageToken やメッセージ件数が変化するたびに即座にチェック
  // → スクロールバーが出るまで（または全件読み込みまで）自動でメッセージを追加読み込みする
  const currentChatLength = selectedSender ? (groupedEmails[selectedSender] || []).length : 0;
  useEffect(() => {
    // 開いているチャットの本文を取っている間は、古いメールの追加読み込みを待つ（本文が先）
    if (bodiesPending) return;
    if (loadingMoreMsgRef.current || msgStatusMessage || !chatNextPageToken || chatNextPageToken === "FIRST_PAGE" || chatNextPageToken.startsWith("END")) return;
    const mainEl = document.querySelector("[data-talk-scroll]");
    if (!mainEl) return;
    const { scrollHeight, clientHeight, scrollTop } = scrollMetricsOf(mainEl as HTMLElement);
    // メッセージ一覧は新しいものが下の逆向きの枠（scrollTop は下端で0、上へ行くほど負）。古いほうの端に近いときに読み込む
    const nearOlder = scrollHeight - Math.abs(scrollTop) - clientHeight < 100;
    if (nearOlder) {
      handleLoadMoreMessage();
    }
  }, [chatNextPageToken, msgStatusMessage, currentChatLength, selectedSender, bodiesPending]);

  // 「再試行」：読めなかった知らせを消し、失敗の待ちも捨てて、すぐ読み直す
  const retryLoadMoreChats = () => {
    if (retryTimerRef.current) { clearTimeout(retryTimerRef.current); retryTimerRef.current = null; }
    if (resetTimerRef.current) { clearTimeout(resetTimerRef.current); resetTimerRef.current = null; }
    failuresRef.current = {};
    setChatStatusMessage(prev => (prev === LOAD_FAILED ? null : prev));
    setRetryTick(t => t + 1);
  };
  // 続きがあるか（タブのアカウント）と、自動を止めたか。「さらに読み込む」を出すのに使う
  return { handleLoadMoreChats, retryLoadMoreChats, handleLoadMoreMessage, chatAutoStopped: autoStoppedTab === accountTabKey, hasMoreChatsToLoad };
}
