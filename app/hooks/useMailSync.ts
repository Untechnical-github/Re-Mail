// 一覧の取得と差分同期：全アカウントの一覧の取得・サーバー検索・最初の読み込み・チャットごとの取得（場所をまたぐ）・
// 場所の切り替え・読み込めなかったメールの再試行・裏からの差分同期（Gmail の history）。useMailApp.ts から分けた（動きは変えない）
import { RELOGIN_FLAG_KEY } from "../lib/relogin";
import { accountsForMarks, hasSearchMarks, marksLabelIds, type SearchMarks } from "../lib/searchMarks";
import { useState, useEffect, useRef, type MutableRefObject } from "react";
import { signOut, type useSession } from "next-auth/react";
import type { Session } from "next-auth";
import type { SelectionMode, ModalState } from "../types/mail";
import type { Email } from "../types/email";
import { clearDeviceData, DEVICE_OWNER_KEY } from "../lib/deviceData";
import { pruneBodyCaches, removeBodies } from "../lib/mailBodyCache";
import { readMailListCaches, pruneMailListCaches, saveMailListCache, type MailListCacheEntry } from "../lib/mailListCache";
import type { ChatListTab } from "../lib/filterMatch";
import { type LocalKey, type RoomKeyStr, asLocalKey, decodeRoomKey, splitLocalKey } from "../lib/roomKey";
import { pendingMembers, aggregateGroupPagingState } from "../lib/groupPaging";
import { isAutoGroupKey, autoGroupAddressesFromKey } from "../lib/groupEmails";
import { applySyncResult, idsToFetchForLabelChanges, mergeEmails, stillUnloaded, type BoxFlags, type SyncResult } from "../lib/historySync";
import { boxSearchTerms, type BoxesResolver } from "../lib/visibleBoxes";
import { syncedSettingsKey, pickCommonSettings, type SyncedSettings } from "../lib/syncedSettings";
import { logError, logWarn } from "../lib/safeLog";
import { gatedFetch, chargeUnits } from "../lib/requestGate";
import { UNITS } from "../lib/gmailQuota";
import { SYNC_INTERVAL_MS, LINKED_STATUS_INTERVAL_MS } from "../lib/syncTiming";
import { mapWithConcurrency, reconcileFakeSentEmails, restorableSelectionMode } from "../lib/mailAppHelpers";
import type { ChatConfig } from "../types/mail";
import type { useEmailModals } from "./useEmailModals";
import type { SetState, ConfigsApi } from "./mailAppTypes";
import { CHAT_LIST_SCROLL_SELECTOR } from "../lib/accountTabs";
import { setScrollTopOf } from "../lib/scrollPosition";

// /api/accounts が返す linked_accounts の行
type LinkedAccountRow = { account_email: string; needs_reauth: number | null; name: string | null; picture: string | null };
type EmailModalsApi = ReturnType<typeof useEmailModals>;
// 一覧の取得（fetchEmails）を端末のキャッシュから始めるときの指定（README §13.1）
type FetchListOptions = {
  // この中のアカウントだけを取る（ほかのアカウントの続きの位置・読み込めなかった分はそのまま）
  accounts?: string[];
  // アカウントごとの、詳細を取り直さなくてよい ID（端末のキャッシュに差分を当て終えたもの）
  knownIds?: Record<string, string[]>;
  // 差分の起点を取り直さない（端末のキャッシュの起点を使い続ける）アカウント
  keepHistoryFor?: string[];
  // 一覧に無ければ外す、端末のキャッシュから出したメールの ID（起点が古すぎて差分を取れなかったアカウント）
  dropStaleFor?: Record<string, Set<string>>;
};

export function useMailSync({
  session, updateSession, emailsRef, setEmails, setIsLoading, selectedSender, signingOutRef, unloadedIds, setUnloadedIds,
  chatConfigsRef, loadD1Configs, applySyncedSettings, savedSyncedKeyRef, setSyncedSettingsReady,
  linkedAccountsRef, setLinkedAccounts, setLinkedAccountsLoaded, setReauthNeededAccounts, setLinkedAccountProfiles, draftSyncResultRef,
  visibleBoxes, checkInbox, checkArchive, checkSpam, checkTrash, checkSent, filterKeyRef, isInitialFilterRun, emailsFilterKeyRef, filterCacheRef, activeChatTab,
  setCurrentNextPageTokens, currentNextPageTokensRef, groupMemberTokensRef, setChatNextPageToken, chatNextPageTokenRef, setChatStatusMessage,
  setSelectionMode, setSelectedIds, setModal, setStartupResolved, setRenameInput, openEmailModal, openAttachmentModal, setRevealedCrossPrompts, activeLoadRef, searchTimeoutRef,
}: {
  session: Session | null;
  updateSession: ReturnType<typeof useSession>["update"];
  emailsRef: MutableRefObject<Email[]>;
  setEmails: SetState<Email[]>;
  setIsLoading: SetState<boolean>;
  selectedSender: RoomKeyStr | null;
  signingOutRef: MutableRefObject<boolean>;
  unloadedIds: Record<string, string[]>;
  setUnloadedIds: SetState<Record<string, string[]>>;
  chatConfigsRef: MutableRefObject<Record<RoomKeyStr, ChatConfig>>;
  loadD1Configs: ConfigsApi["loadD1Configs"];
  applySyncedSettings: ConfigsApi["applySyncedSettings"];
  savedSyncedKeyRef: ConfigsApi["savedSyncedKeyRef"];
  setSyncedSettingsReady: ConfigsApi["setSyncedSettingsReady"];
  linkedAccountsRef: MutableRefObject<string[]>;
  setLinkedAccounts: SetState<string[]>;
  setLinkedAccountsLoaded: SetState<boolean>;
  setReauthNeededAccounts: SetState<string[]>;
  setLinkedAccountProfiles: SetState<Record<string, { name?: string; picture?: string }>>;
  // 差分同期で下書きが変わったとき（Gmail の下書きとの同期。useGmailDraftInbound.ts）
  draftSyncResultRef: MutableRefObject<((account: string, draftChanged: boolean, deleted: string[]) => void) | null>;
  visibleBoxes: BoxesResolver;
  checkInbox: boolean;
  checkArchive: boolean;
  checkSpam: boolean;
  checkTrash: boolean;
  checkSent: boolean;
  filterKeyRef: MutableRefObject<string>;
  isInitialFilterRun: MutableRefObject<boolean>;
  emailsFilterKeyRef: MutableRefObject<string>;
  filterCacheRef: MutableRefObject<Map<string, { emails: Email[]; currentNextPageTokens: Record<string, string | null> }>>;
  activeChatTab: ChatListTab;
  setCurrentNextPageTokens: SetState<Record<string, string | null>>;
  currentNextPageTokensRef: MutableRefObject<Record<string, string | null>>;
  groupMemberTokensRef: MutableRefObject<Record<string, string>>;
  setChatNextPageToken: SetState<string | null>;
  chatNextPageTokenRef: MutableRefObject<string | null>;
  setChatStatusMessage: SetState<string | null>;
  setSelectionMode: SetState<SelectionMode>;
  setSelectedIds: SetState<string[]>;
  setModal: SetState<ModalState>;
  setStartupResolved: SetState<boolean>;
  setRenameInput: SetState<string>;
  openEmailModal: EmailModalsApi["openEmailModal"];
  openAttachmentModal: EmailModalsApi["openAttachmentModal"];
  setRevealedCrossPrompts: SetState<string[]>;
  activeLoadRef: MutableRefObject<number>;
  searchTimeoutRef: MutableRefObject<NodeJS.Timeout | null>;
}) {
  // メイン+連携済みの全アカウント分を並行して取得し、1つの配列にマージする。
  // pageToken は常にnull（先頭ページ取得専用。追加読み込みはhandleLoadMoreChatsが個別に担う）のため
  // 実質未使用。limitはアカウント数で按分し、合算でおおよそtargetLimit件になるようにする
  // 各アカウントの「ここから後の変化を取る」起点（Gmail の historyId）。一覧を取り直すたびに更新する
  const historyIdsRef = useRef<Record<string, string>>({});
  const syncingRef = useRef(false);
  // 取得の途中（非同期）でも最新のアカウントごとの表示設定を使う
  const boxesRef = useRef<BoxesResolver>(visibleBoxes);
  useEffect(() => { boxesRef.current = visibleBoxes; }, [visibleBoxes]);

  const captureHistoryBaselines = async (accounts: string[]): Promise<Record<string, string>> => {
    const myEmail = session?.user?.email || "";
    const out: Record<string, string> = {};
    await mapWithConcurrency(accounts, 3, async (account) => {
      try {
        const params = new URLSearchParams({ sync: "1" });
        if (account !== myEmail) params.append("accountEmail", account);
        const res = await gatedFetch(`/api/emails?${params.toString()}`, { cache: "no-store" }, "normal");
        if (!res.ok) return;
        const data = (await res.json()) as { historyId?: string | null };
        if (data.historyId) out[account] = data.historyId;
      } catch { /* 起点が取れなければ、次の更新で一覧を取り直す */ }
    });
    return out;
  };

  // 読み込めなかったメールだけを ID で取り直す（一覧ごと取り直すと Gmail の利用上限にすぐ触れるため）。
  // 取り直せたものは一覧に足し、まだ読み込めないものだけを残して知らせ続ける
  const [isRetryingUnloaded, setIsRetryingUnloaded] = useState(false);
  const retryingUnloadedRef = useRef(false);
  // 押した「再試行」（auto なし）と、裏での自動の取り直し（auto。知らせのトーストは出さない）。target を渡さなければ今の読み込めなかった分
  const retryUnloaded = async (opts: { auto?: boolean; target?: Record<string, string[]> } = {}): Promise<Record<string, string[]>> => {
    // いまの一覧にもう入っているメール（ほかの取得で読み込めたもの）は取り直さない
    const target = stillUnloaded(opts.target || unloadedIds, emailsRef.current, session?.user?.email || "");
    if (retryingUnloadedRef.current) return target;
    retryingUnloadedRef.current = true;
    setIsRetryingUnloaded(true);    const myEmail = session?.user?.email || "";
    const flags: BoxFlags = { inbox: checkInbox, archive: checkArchive, spam: checkSpam, trash: checkTrash, sent: checkSent };
    const stillFailed: Record<string, string[]> = {};
    const fetched: Email[] = [];
    try {
      for (const [account, ids] of Object.entries(target)) {
        for (let i = 0; i < ids.length; i += 50) {
          const chunk = ids.slice(i, i + 50);
          try {
            const params = new URLSearchParams({ ids: chunk.join(","), lite: "1" });
            if (account !== myEmail) params.append("accountEmail", account);
            const res = await gatedFetch(`/api/emails?${params.toString()}`, { cache: "no-store" }, opts.auto ? "low" : "normal");
            if (!res.ok) { (stillFailed[account] ||= []).push(...chunk); continue; }
            const data = (await res.json()) as { messages?: Email[]; failedIds?: string[] };
            fetched.push(...(data.messages || []).map(m => ({ ...m, accountId: account })));
            if (data.failedIds?.length) (stillFailed[account] ||= []).push(...data.failedIds);
          } catch {
            (stillFailed[account] ||= []).push(...chunk);
          }
        }
      }
      if (fetched.length > 0) {
        const applyFetched = (list: Email[]) => reconcileFakeSentEmails(applySyncResult(list, { messages: fetched, labelUpdates: [], deleted: [] }, flags, undefined, myEmail)).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
        setEmails(prev => applyFetched(prev));
      }
      setUnloadedIds(stillFailed);
      // 取れなかった分は一覧の上の「メールの読み込みに失敗しました」と「再試行」のまま（文のトーストは出さない。2026-12-27 本人指示）
      return stillFailed;
    } finally {
      retryingUnloadedRef.current = false;
      setIsRetryingUnloaded(false);
    }
  };
  // 読み込めなかったメールを裏で取り直す（取れた分を先に出し、残りはあとで。README §11.1）。
  // 利用上限は十数秒で戻ることが多いので、5秒・15秒・30秒・1分・2分・3分・5分・5分あとに取り直す（取れたものはバナーから消える）。
  // それでも残れば「再試行」ボタンのまま知らせ続ける
  const UNLOADED_RETRY_DELAYS = [5_000, 15_000, 30_000, 60_000, 120_000, 180_000, 300_000, 300_000];
  const unloadedRetryTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // まだ取り直していない分（アカウントを絞った取得が並んで走ったときも、両方の分をまとめて取り直す）
  const pendingUnloadedRef = useRef<Record<string, string[]>>({});
  // 自動の取り直しが残っているか（バナーに「自動で取り直しています」と出す）
  const [unloadedAutoRetry, setUnloadedAutoRetry] = useState(false);
  const scheduleUnloadedRetry = (target: Record<string, string[]>, attempt: number) => {
    if (attempt === 0) Object.assign(pendingUnloadedRef.current, target);
    else pendingUnloadedRef.current = { ...target };
    if (unloadedRetryTimerRef.current) clearTimeout(unloadedRetryTimerRef.current);
    unloadedRetryTimerRef.current = null;
    if (Object.keys(pendingUnloadedRef.current).length === 0 || attempt >= UNLOADED_RETRY_DELAYS.length) { setUnloadedAutoRetry(false); return; }
    setUnloadedAutoRetry(true);
    unloadedRetryTimerRef.current = setTimeout(async () => {
      unloadedRetryTimerRef.current = null;
      const pending = pendingUnloadedRef.current;
      pendingUnloadedRef.current = {};
      const still = await retryUnloaded({ auto: true, target: pending });
      scheduleUnloadedRetry(still, attempt + 1);
    }, UNLOADED_RETRY_DELAYS[attempt]);
  };

  // ログインが一時的に Gmail に断られたときの自動の取り直し（3秒・10秒・30秒あと。断られずに取れたら数え直す）
  const TRANSIENT_RETRY_DELAYS = [3_000, 10_000, 30_000];
  const transientRetryRef = useRef<{ attempt: number; timer: ReturnType<typeof setTimeout> | null }>({ attempt: 0, timer: null });
  useEffect(() => () => { if (transientRetryRef.current.timer) clearTimeout(transientRetryRef.current.timer); }, []);

  const fetchEmails = async (limit = 100, query = "", flags = { inbox: true, archive: true, spam: false, trash: false, sent: false }, _pageToken: string | null = null, _isLoadMore = false, isSilent = false, currentEmailsState = emailsRef.current, getIsCancelled = () => false, _isInitLoad = false, opts: FetchListOptions = {}) => {
    // ★修正: flags.sent も判定に含めることで、「送信済みのみ」チェック時にAPIが空振りするのを防ぐ
    if (!flags.inbox && !flags.archive && !flags.spam && !flags.trash && !flags.sent) {
      setEmails([]); if (!isSilent) setIsLoading(false); return { success: false, emails: [] };
    }
    if (!isSilent) setIsLoading(true);
    const targetLimit = limit;

    try {
      const myEmail = session?.user?.email || "";
      // 取る場所はアカウントごとに絞る（flags は全アカウントの合計。そのアカウントが「普通に表示」にしていない
      // アーカイブ・迷惑メール・ゴミ箱は、そのアカウントでは取らない。app/lib/visibleBoxes.ts）
      const queryFor = (account: string): { q: string; includeTrash: string } => {
        const boxes = boxesRef.current(account);
        const f = { ...flags, archive: flags.archive && boxes.archive, spam: flags.spam && boxes.spam, trash: flags.trash && boxes.trash };
        const qParts: string[] = [];
        // 送信済みはGmailの「送信済みフォルダ」だけでなく全場所の送信メールを対象とする
        const includeTrash = f.trash || f.spam || f.sent ? "true" : "false";
        if (f.archive) {
          if (!f.inbox) qParts.push("-in:inbox");
        } else {
          const orLabels = boxSearchTerms(f);
          if (orLabels.length > 0) qParts.push(`(${orLabels.join(" OR ")})`);
        }
        if (query) qParts.push(query);
        return { q: qParts.join(" ").trim(), includeTrash };
      };
      const allAccounts = [myEmail, ...linkedAccountsRef.current];
      const accounts = opts.accounts ? allAccounts.filter(a => opts.accounts!.includes(a)) : allAccounts;
      // 1回に取る数は、取るアカウントを絞っても全アカウントで分けた数にする（アカウントごとの1ページの大きさを変えない）
      const perAccountLimit = Math.max(1, Math.ceil(targetLimit / allAccounts.length));
      const keepHistory = new Set(opts.keepHistoryFor || []);

      // アカウント数が多い場合にGmail APIのレート制限へ一斉に触れないよう、同時フェッチ数の
      // 上限を設ける（1〜3アカウントなら実質そのまま全並列、それ以上は3アカウントずつ処理する）
      // 差分の起点（historyId）は一覧より先に取る（間に届いたメールを取りこぼさないため。重なった分は ID で同じものになる）
      const baselinePromise = captureHistoryBaselines(accounts.filter(a => !keepHistory.has(a)));
      // アカウントごとに、取れたらすぐ一覧へ出す（全アカウントを待たない。README §13.1）。
      // 画面の一覧（prev）に重ねるので、待っている間にほかの取得（チャットを開いたときの取得・本文）で足したメールも消さない
      const newMessages: Email[] = [];
      const nextTokens: Record<string, string | null> = {};
      let anyOk = false;
      const failedByAccount: Record<string, string[]> = {};
      const mainUnauthorized = (accountEmail: string, res: Response | null) => accountEmail === myEmail && !!res && (res.status === 401 || res.status === 403);
      const applyAccount = async (accountEmail: string, res: Response | null) => {
        if (!res || !res.ok || getIsCancelled()) return;
        const data = await res.json();
        // res.json() 待機中に新しいフィルターへ切り替えられている可能性があるため再チェック。
        // ここで弾かないと、古いフィルターの結果が新しいフィルターの結果を上書きしてしまう
        if (getIsCancelled()) return;
        anyOk = true;
        const accountMessages = ((data.messages || []) as Email[]).map((m) => ({ ...m, accountId: accountEmail }));
        newMessages.push(...accountMessages);
        nextTokens[accountEmail] = data.nextPageToken || null;
        if (Array.isArray(data.failedIds) && data.failedIds.length > 0) failedByAccount[accountEmail] = data.failedIds as string[];
        // 起点が古すぎて差分を取れなかったアカウントは、端末のキャッシュから出したメールのうち、取り直した一覧に無く本文も取っていないものを外す
        // （消えた・ほかの場所へ移ったかを確かめられないので、古い表示を残さない）
        const stale = opts.dropStaleFor?.[accountEmail];
        const topIds = new Set(Array.isArray(data.topIds) ? (data.topIds as string[]) : []);
        const isStale = (e: Email) => !!stale && e.partial === true && stale.has(e.id) && !topIds.has(e.id) && (e.accountId || myEmail) === accountEmail;
        if (accountMessages.length > 0 || stale) {
          setEmails(prev => reconcileFakeSentEmails(mergeEmails(prev, accountMessages, myEmail).filter(e => !isStale(e))).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()));
        }
      };
      const results = await mapWithConcurrency(accounts, 3, async (accountEmail) => {
        // 一覧は本文なしの軽い取得（lite=1）。本文はチャットを開いたときなどに取る（useBodyLoader.ts。README §11.1）
        const { q, includeTrash } = queryFor(accountEmail);
        const params = new URLSearchParams({ maxResults: perAccountLimit.toString(), q, includeTrash, lite: "1" });
        if (accountEmail !== myEmail) params.append("accountEmail", accountEmail);
        // 端末のキャッシュに差分を当て終えたメールは、詳細を取り直さない（新しく届いたものだけ取る）
        const known = opts.knownIds?.[accountEmail];
        if (known?.length) params.append("knownIds", known.slice(0, 300).join(","));
        params.append("_t", Date.now().toString());
        try {
          const res = await gatedFetch(`/api/emails?${params.toString()}`, undefined, "normal");
          if (!mainUnauthorized(accountEmail, res)) await applyAccount(accountEmail, res).catch((e) => logWarn("emails.applyAccount", {}, e));
          return { accountEmail, res };
        } catch {
          return { accountEmail, res: null as Response | null };
        }
      });

      // 認証切れの強制サインアウトはメインアカウントの失効時のみ行う。連携アカウントのトークン
      // 失効はそのアカウント分だけ黙って読み込めない扱いにし、メインアカウントの利用は継続させる
      const mainResult = results.find(r => r.accountEmail === myEmail);
      if (!(mainResult?.res && (mainResult.res.status === 401 || mainResult.res.status === 403))) transientRetryRef.current.attempt = 0;
      if (mainResult?.res && (mainResult.res.status === 401 || mainResult.res.status === 403)) {
        // 401 は「ログインが本当に切れた」とは限らない。トークンの更新が一時的に失敗して古いトークンのまま
        // Gmail に断られただけのこともある（実機テストで、これで勝手にログアウトされ下書きも消えた）。
        // セッションを取り直して（ここでトークンの更新とログイン情報の保存も行われる）、
        // Google がログインを無効と言っている場合だけログアウトする
        let loginInvalid = true;
        try {
          const s = (await (await fetch("/api/auth/session", { cache: "no-store" })).json()) as { user?: unknown; error?: string } | null;
          loginInvalid = !s?.user || s.error === "RefreshAccessTokenError";
        } catch {
          // 通信できないときはログイン状態を判断できないので、ログアウトはしない
          loginInvalid = false;
        }
        if (!loginInvalid) {
          logWarn("emails.unauthorizedTransient", { status: mainResult.res.status });
          // 知らせずに、少しあけて同じ条件の一覧を自動で取り直す（「Gmail との接続が一時的に切れました」の通知は 2026-12-28 本人指示で廃止）。
          // 3回までで、それでもだめなら次の自動更新に任せる
          const attempt = transientRetryRef.current.attempt;
          if (attempt < TRANSIENT_RETRY_DELAYS.length) {
            transientRetryRef.current.attempt = attempt + 1;
            if (transientRetryRef.current.timer) clearTimeout(transientRetryRef.current.timer);
            transientRetryRef.current.timer = setTimeout(() => {
              transientRetryRef.current.timer = null;
              void fetchEmailsRef.current?.(limit, query, flags, null, false, isSilent, emailsRef.current, () => false, _isInitLoad, opts);
            }, TRANSIENT_RETRY_DELAYS[attempt]);
          }
          return { success: false, emails: currentEmailsState };
        }
        if (!signingOutRef.current) {
          signingOutRef.current = true;
          // 認証切れでログアウトするときも、端末に残したメールの中身・下書きを消す
          await clearDeviceData();
          // signOut のサーバー側処理（セッションCookie破棄）が終わる前に遷移すると、
          // 古いセッションが残ったままリロードされ無限ループになるため必ず完了を待つ
          await signOut({ redirect: false });
          // ログイン画面で「再ログインが必要です」と案内する（HomePage。理由だけを残す）
          try { sessionStorage.setItem(RELOGIN_FLAG_KEY, "expired"); } catch { /* 残せなくてもログイン画面には移る */ }
          // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- ログアウト後は画面の状態を残さないよう、ページを読み込み直す必要がある
          window.location.href = "/";
        }
        return { success: false, emails: currentEmailsState };
      }

      if (getIsCancelled()) return { success: false, emails: currentEmailsState };

      if (!anyOk) return { success: false, emails: currentEmailsState };
      // 読み込めなかったメールがあれば、黙って欠けさせずに画面で知らせる（取り直せたら消す）。裏で少し待って自動でも取り直す
      if (opts.accounts) {
        // 絞って取ったときは、ほかのアカウントの読み込めなかった分はそのまま
        setUnloadedIds(prev => {
          const next = { ...prev };
          for (const a of accounts) delete next[a];
          return { ...next, ...failedByAccount };
        });
      } else {
        setUnloadedIds(failedByAccount);
      }
      scheduleUnloadedRetry(failedByAccount, 0);
      // 一覧を取れたアカウントだけ、差分の起点を更新する
      const baselines = await baselinePromise;
      for (const { accountEmail, res } of results) {
        if (res?.ok && baselines[accountEmail] && !keepHistory.has(accountEmail)) historyIdsRef.current[accountEmail] = baselines[accountEmail];
      }

      // 呼び出し元（チャットを開いたときの取得の knownEmails など）に返す一覧。画面にはアカウントごとに出し終えている
      const updatedEmails = reconcileFakeSentEmails(mergeEmails(currentEmailsState, newMessages, myEmail)).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());


      // 絞って取ったときは、そのアカウントの続きの位置だけを入れる
      if (opts.accounts) setCurrentNextPageTokens(prev => ({ ...prev, ...nextTokens }));
      else if (!isSilent || updatedEmails.length <= targetLimit) setCurrentNextPageTokens(nextTokens);
      // 裏での取り直しでは、追加読み込みで進めた続きの位置を1ページ目に戻さない。ただし続きの位置をまだ知らない
      // アカウントの分だけは入れる（入れないと「続きが無い」と見なされ、「すべてのメールを読み込みました」と出て追加読み込みが止まる）
      else setCurrentNextPageTokens(prev => {
        const missing = Object.keys(nextTokens).filter(a => !(a in prev));
        if (missing.length === 0) return prev;
        const next = { ...prev };
        missing.forEach(a => { next[a] = nextTokens[a]; });
        return next;
      });
      return { success: true, emails: updatedEmails };
    } catch {
      return { success: false, emails: currentEmailsState };
    } finally {
      if (!isSilent && !getIsCancelled()) setIsLoading(false);
    }
  };

  // 検索モーダル用フォールバック: クライアント側に既に読み込み済みのメールだけでなく、
  // Gmail本体を対象にサーバー検索する。ローカルの検索結果が0件のときだけ呼ばれる想定
  // （数千通あるような実アカウントで、読み込み範囲外の過去メールが検索に一切引っかからない
  // 問題への対応）。メイン＋連携アカウントをまたいで検索し、見つかったメールはそのまま
  // emails stateへマージする（クリックしてチャットを開いた際に即座に反映されるように）
  // onlyAccount を渡すと、そのアカウントだけを探す（返信元を選ぶ画面は差出人のアカウントのメールしか選べないため、ほかは撃たない）
  // marks を渡すと、スター付き・重要・ラベルの条件も付けて探す（検索モーダル。語が空でも条件だけで探す。ラベルを選んだアカウントだけ）
  // onlyAccount は1つのアカウント、または探すアカウントの一覧（検索のアドレスの選択で決まったアカウント）
  // terms は検索モーダルの詳細条件・場所の検索式（lib/searchQuery.ts）。渡したときは、語も印も無くても探す
  // opts.limit：1アカウントにつき取り込む上限（ページングする）。opts.lite：本文なしの軽い取得（metadata）。
  // 検索モーダルは lite で広く取り込み、判定に要る本文だけあとで取る（full は1件60ユニット、metadata は20ユニット。
  // 200件でも metadata なら約4,000ユニットで、毎分6,000の枠と予算4,500に収まる。2026-12-16）
  // ログインが一時的に断られたときの自動の取り直しで、同じ条件の一覧をもう一度取る（そのときの最新の fetchEmails で）
  const fetchEmailsRef = useRef<typeof fetchEmails | null>(null);
  useEffect(() => { fetchEmailsRef.current = fetchEmails; });

  const searchServerSide = async (keyword: string, field: "subject" | "body", onlyAccount?: string | string[], marks?: SearchMarks, terms?: string, opts?: { limit?: number; lite?: boolean }): Promise<Email[]> => {
    const trimmed = keyword.trim();
    const withMarks = !!marks && hasSearchMarks(marks);
    if (!trimmed && !withMarks && terms === undefined) return [];
    const myEmail = session?.user?.email || "";
    const baseAccounts = Array.isArray(onlyAccount) ? onlyAccount : onlyAccount ? [onlyAccount] : [myEmail, ...linkedAccountsRef.current];
    const accounts = withMarks ? accountsForMarks(marks, baseAccounts) : baseAccounts;
    const escaped = trimmed.replace(/"/g, '\\"');
    // 「含む」の候補を広げる：引用符のフレーズに加え、引用符なしの形も OR で足す（部分文字列の取りこぼしを減らし、手元で絞る）
    const bare = trimmed.replace(/["(){}]/g, " ").replace(/\s+/g, " ").trim();
    const variants = [...new Set([`"${escaped}"`, ...(bare && bare !== trimmed ? [bare] : bare ? [bare] : [])])];
    const word = !trimmed ? "" : field === "subject" ? `(${variants.map(v => `subject:${v}`).join(" OR ")})` : `(${variants.join(" OR ")})`;
    const q = [word, terms].filter(Boolean).join(" ");

    const limit = Math.max(1, Math.min(500, opts?.limit ?? 50));
    const results = await mapWithConcurrency(accounts, 3, async (accountEmail) => {
      const out: Email[] = [];
      const seen = new Set<string>();
      let pageToken = "";
      try {
        while (out.length < limit) {
          const params = new URLSearchParams({ maxResults: String(Math.min(50, limit - out.length)), q, includeTrash: "true" });
          if (opts?.lite) params.append("lite", "1");
          if (pageToken) params.append("pageToken", pageToken);
          if (withMarks) params.append("labelIds", marksLabelIds(marks, accountEmail).join(","));
          if (accountEmail !== myEmail) params.append("accountEmail", accountEmail);
          params.append("_t", Date.now().toString());
          const res = await gatedFetch(`/api/emails?${params.toString()}`, undefined, "normal");
          if (!res.ok) break;
          const data = await res.json();
          for (const m of (data.messages || []) as Email[]) {
            if (seen.has(m.id)) continue;
            seen.add(m.id);
            out.push({ ...m, accountId: accountEmail });
          }
          pageToken = typeof data.nextPageToken === "string" ? data.nextPageToken : "";
          if (!pageToken || (data.messages || []).length === 0) break;
        }
      } catch { /* 取れた分だけ使う */ }
      return out;
    });

    const merged = results.flat();
    if (merged.length > 0) {
      setEmails(prev => reconcileFakeSentEmails(mergeEmails(prev, merged, myEmail)));
    }
    return merged;
  };

  // 端末のキャッシュを出したあとの取り直し（README §13.1）。キャッシュのあるアカウントは、キャッシュの起点からの差分（history）を当ててから、
  // 1ページ目を新しく届いた分だけ取る（続きの位置もここで分かる）。起点が古すぎた（reset）アカウントは1ページ目を取り直し、
  // 確かめられなかったキャッシュのメールを外す。差分を取れなかった（通信・利用上限）アカウントは1ページ目を取り直し、起点はキャッシュのまま残して
  // 次の自動更新でもう一度差分を取る（古いキャッシュの表示を残し続けない）。キャッシュの無いアカウントは同時にいつもどおり取る
  const refreshFromCache = async (allAccounts: string[], cached: Record<string, MailListCacheEntry>, flags: BoxFlags) => {
    const cachedAccounts = allAccounts.filter(a => cached[a]);
    const others = allAccounts.filter(a => !cached[a]);
    const othersPromise = others.length > 0
      ? fetchEmails(100, "", flags, null, false, true, emailsRef.current, () => false, true, { accounts: others })
      : Promise.resolve(null);
    let reset: string[] = [];
    let failed: string[] = [];
    syncingRef.current = true;
    try {
      ({ reset, failed } = await syncAccounts(cachedAccounts));
    } finally {
      syncingRef.current = false;
    }
    const knownIds: Record<string, string[]> = {};
    const dropStaleFor: Record<string, Set<string>> = {};
    for (const a of cachedAccounts) {
      if (reset.includes(a)) dropStaleFor[a] = new Set(cached[a].emails.map(e => e.id));
      else if (!failed.includes(a)) knownIds[a] = cached[a].emails.map(e => e.id);
    }
    await fetchEmails(100, "", flags, null, false, true, emailsRef.current, () => false, true, {
      accounts: cachedAccounts, knownIds, dropStaleFor, keepHistoryFor: cachedAccounts.filter(a => !reset.includes(a)),
    });
    await othersPromise;
  };

  const initLoadDoneRef = useRef(false);
  // 初回のメール取得が完了するまでは senderList が空のまま（未取得なだけ）なので、
  // 「フィルターでチャットが消えた」判定を初回取得完了まで抑止するためのフラグ
  const hasLoadedOnceRef = useRef(false);

  // グループのメンバー（Gmail を検索する語）。グループでなければ null。自動のグループ（auto:）は、設定がまだ無い（起動直後）ときも
  // キーに並んでいるアドレスで探す（ハッシュのキーはメールを読んでから useRooms.ts が設定を重ねる）
  const groupMembersOf = (room: RoomKeyStr, cfg: ChatConfig | undefined): LocalKey[] | null => {
    if (cfg?.isGroup) return (cfg.groupMembers || []) as LocalKey[];
    let partnerKey = "";
    try { partnerKey = decodeRoomKey(room).partnerKey; } catch { return null; }
    return isAutoGroupKey(partnerKey) ? autoGroupAddressesFromKey(partnerKey).map(a => asLocalKey(a)) : null;
  };

  // eslint-disable-next-line react-hooks/immutability -- isInitialFilterRun は useMailApp.ts の useRef。effect の中で current を書き換えるだけ（useMailApp.ts にあったときと同じ）
  useEffect(() => {
    if (session && !initLoadDoneRef.current) {
      initLoadDoneRef.current = true;
      const initLoad = async () => {
        try {
          setIsLoading(true);
          const [{ formatted: loadedConfigs, globalSettings }, linkedAccountsRes] = await Promise.all([
            loadD1Configs(),
            fetch("/api/accounts").then(r => r.ok ? r.json() : { accounts: [], failed: true }).catch(() => ({ accounts: [], failed: true })),
          ]);
          // どの端末でも共通の設定を反映する。D1 に無い設定（初めて同期する端末の値）は、このあと D1 に保存される
          const remoteSettings: SyncedSettings = globalSettings || {};
          applySyncedSettings(remoteSettings);
          // updatedAt は画面が持たないので、比べるときは外す
          savedSyncedKeyRef.current = syncedSettingsKey(pickCommonSettings(remoteSettings));
          setSyncedSettingsReady(true);
          // fetchEmails等が読む前に、ref側は同期的に確定させておく（state更新の再レンダリングを待たない）
          // サーバーでも外しているが、ログイン中のアカウント自身と大文字小文字だけ違う同じアドレスは、ここでも1件にする
          const seenAccounts = new Set([(session?.user?.email || "").toLowerCase()]);
          const linkedAccountRows = ((linkedAccountsRes.accounts || []) as LinkedAccountRow[]).filter(a => {
            const k = (a.account_email || "").toLowerCase();
            if (!k || seenAccounts.has(k)) return false;
            seenAccounts.add(k);
            return true;
          });
          // 自分自身を連携し直した跡があれば、そのトークン（新しい権限に同意したもの）をログインのセッションに引き取り、行は消す
          if ((linkedAccountsRes as { ownLinked?: boolean }).ownLinked) void updateSession({ adoptOwn: true }).catch(() => undefined);
          const linkedEmails: string[] = linkedAccountRows.map((a) => a.account_email).filter(Boolean);
          linkedAccountsRef.current = linkedEmails;
          setLinkedAccounts(linkedEmails);
          // 一覧を読めなかったときは「読み終えた」にしない（連携アカウントが分からないまま、sendAs の別名を受け取るアドレスにしない）
          if (!(linkedAccountsRes as { failed?: boolean }).failed) setLinkedAccountsLoaded(true);
          setReauthNeededAccounts(linkedAccountRows.filter((a) => a.needs_reauth === 1).map((a) => a.account_email).filter(Boolean));
          const profiles: Record<string, { name?: string; picture?: string }> = {};
          linkedAccountRows.forEach((a) => {
            if (a.account_email) profiles[a.account_email] = { name: a.name || undefined, picture: a.picture || undefined };
          });
          setLinkedAccountProfiles(profiles);
          // 連携アカウントと共通設定（起動時のタブ）が揃った。ここから最初の画面を出せる
          setStartupResolved(true);

          // 表示中の場所は受信箱＋送信済みで固定（場所のチェックボックスは廃止した。README §13.2）
          const initInbox = checkInbox;
          const initArchive = checkArchive;
          const initSpam = checkSpam;
          const initTrash = checkTrash;
          const initSent = checkSent;
          filterKeyRef.current = `${initInbox}-${initArchive}-${initSpam}-${initTrash}-${initSent}`;
          // eslint-disable-next-line react-hooks/immutability -- isInitialFilterRun は useMailApp.ts の useRef。effect の中で current を書き換えるだけ（useMailApp.ts にあったときと同じ）
          isInitialFilterRun.current = false;

          const initFlags = { inbox: initInbox, archive: initArchive, spam: initSpam, trash: initTrash, sent: initSent };
          // 開いていたチャットのメールを取る（場所をまたぐ取得）
          const restoreSelectedChat = async (knownEmails: Email[]) => {
            if (!selectedSender) return;
            // await せずに進むと、復元したチャットのメッセージがまだ senderList に
            // 反映される前に hasLoadedOnceRef が立ってしまい、「チャットが消えた」と
            // 誤判定されて selectedSender がクリアされてしまう（＝復元直後に一瞬だけ
            // 「チャットを選択してください」画面に戻ってしまう不具合の原因だった）
            const restoredConfig = loadedConfigs[selectedSender];
            const { accountEmail: restoredAccountEmail, localKey: restoredLocalKey } = decodeRoomKey(selectedSender);
            const restoredMembersAll = groupMembersOf(selectedSender, restoredConfig);
            if (restoredMembersAll) {
              // グループのルームキーはGmail検索語にならないため、メンバーごとに個別取得する。
              // 「追加読み込み」で使うメンバーごとのページングトークンもここで正しく初期化しておく
              // （しないと復元直後の「追加読み込み」が常に1ページ目を取り直すだけになる）
              groupMemberTokensRef.current = {};
              const restoredMembers = restoredMembersAll;
              await Promise.all(restoredMembers.map(async m => {
                const result = await fetchChatCrossbox(asLocalKey(m), restoredAccountEmail, false, knownEmails, true).catch(() => ({ nextToken: "END_ALL" }));
                groupMemberTokensRef.current[m] = result.nextToken || "END_ALL";
              }));
              const aggState = aggregateGroupPagingState(restoredMembers, groupMemberTokensRef.current);
              const nextToken = aggState === "MORE" ? `GROUP_MORE_${Date.now()}` : aggState;
              setChatNextPageToken(nextToken); chatNextPageTokenRef.current = nextToken;
            } else {
              await fetchChatCrossbox(restoredLocalKey, restoredAccountEmail, false, knownEmails);
            }
          };

          // 前回の一覧の端末キャッシュ（本文なし。mailListCache.ts）があれば、それをすぐ出し、裏で差分だけを取る（README §13.1）。
          // この端末の持ち主が今の人でなければ使わない（前の人のデータは useMailApp.ts が消す）
          const me = session?.user?.email || "";
          const allAccounts = [me, ...linkedEmails].filter(Boolean);
          let ownerOk = false;
          try { ownerOk = localStorage.getItem(DEVICE_OWNER_KEY) === me; } catch { /* 読めなければ使わない */ }
          const cached = ownerOk ? await readMailListCaches(me, allAccounts) : {};
          // ログインしていないアカウント（ほかの端末で連携を解除したなど）の分は消す
          if (ownerOk) { void pruneMailListCaches(allAccounts); void pruneBodyCaches(me, allAccounts); }
          const cachedAccounts = Object.keys(cached);

          if (cachedAccounts.length > 0) {
            const fromCache = reconcileFakeSentEmails(cachedAccounts.flatMap(a => cached[a].emails)).sort((x, y) => new Date(y.date).getTime() - new Date(x.date).getTime());
            emailsRef.current = fromCache;
            setEmails(fromCache);
            for (const a of cachedAccounts) historyIdsRef.current[a] = cached[a].historyId;
            emailsFilterKeyRef.current = filterKeyRef.current;
            // 開いていたチャットは、一覧の差分を待たずに取りにいく
            const restorePromise = restoreSelectedChat(fromCache).catch((e) => logWarn("initialLoad.restoreChat", {}, e));
            await refreshFromCache(allAccounts, cached, initFlags);
            await restorePromise;
          } else {
            setEmails([]);

            let res = await fetchEmails(100, "", initFlags, null, false, false, [], () => false, true);
            if (!res.success) {
              // デプロイ直後の再起動やネットワーク瞬断でここが失敗すると、全体一覧が空のまま
              // fetchChatCrossbox（開いていたチャットだけの取得）が成功してしまい、
              // 「そのチャットしか表示されない」ように見える不具合になるため1回だけ再試行する
              await new Promise(r => setTimeout(r, 1500));
              res = await fetchEmails(100, "", initFlags, null, false, false, [], () => false, true);
            }
            emailsFilterKeyRef.current = filterKeyRef.current;

            if (res.success) await restoreSelectedChat(res.emails);
          }

          // 表示中のモーダル・選択中の内容・作成中の返信を復元する。
          // 表示に必要な内容そのものを保存してあるため、データの再取得完了を待たずに復元できる
          try {
            const savedUiState = localStorage.getItem("remail_ui_state");
            if (savedUiState) {
              const ui = JSON.parse(savedUiState);
              // 選択モードは有効な値だけ（消した値・知らない値は復元しない）
              const restoredMode = restorableSelectionMode(ui.selectionMode);
              if (restoredMode && Array.isArray(ui.selectedIds) && ui.selectedIds.length > 0) {
                setSelectionMode(restoredMode);
                setSelectedIds(ui.selectedIds);
              }
              if (ui.renameInput) setRenameInput(ui.renameInput);
              // リロード前に開いたときの履歴の記録が残っていれば、それを使う（積み足すと戻るが1回空振りする）
              if (ui.emailModalEmail) openEmailModal(ui.emailModalEmail, true);
              if (ui.attachmentModal) openAttachmentModal(ui.attachmentModal, undefined, true);
              // モーダルは読み込みの前（useMailApp.ts の起動時の復元）に復元済み
            }
          } catch (e) { logError("uiState.restore", {}, e); }

          setTimeout(() => {
            const asideScroll = localStorage.getItem(`remail_scroll_aside_${activeChatTab}`);
            const mainScroll = localStorage.getItem("remail_scroll_main");
            const asideEl = document.querySelector(CHAT_LIST_SCROLL_SELECTOR);
            const mainEl = document.querySelector("[data-talk-scroll]");
            if (asideScroll && asideEl) setScrollTopOf(asideEl as HTMLElement, parseInt(asideScroll, 10));
            if (mainScroll && mainEl) setScrollTopOf(mainEl as HTMLElement, parseInt(mainScroll, 10));
          }, 150);

        } catch (err) { logError("initialLoad", {}, err); } finally { setStartupResolved(true); setIsLoading(false); hasLoadedOnceRef.current = true; }
      };
      initLoad();
    }
  }, [session]);

  // sender は必ず生のローカルキー（相手の表示名/アドレス）。Gmail検索クエリに直接埋め込むため、
  // 複合roomKeyを渡すと壊れる（"from:\"account name\"" のような無意味な検索になる）。
  // accountEmail はこの相手が所属するアカウント（roomKeyのアカウント部分）で、どの連携アカウントの
  // Gmailから取得するかを決める
  // overrideToken: グループの各メンバーなど、共有の chatNextPageTokenRef とは別に
  // メンバーごとのページングトークンを明示的に渡したい場合に使う（指定時は skipToken も併用し、
  // 単一チャット用の共有トークンを巻き込まないようにする）
  const fetchChatCrossbox = async (sender: LocalKey, accountEmail: string, isLoadMore = false, knownEmails = emailsRef.current, skipToken = false, overrideToken?: string) => {
    const currentToken = overrideToken !== undefined ? overrideToken : chatNextPageTokenRef.current;
    try {
      // ref を使う: state(chatNextPageToken)は連続でループ呼び出しした場合に
      // 再レンダリング前の古い値を参照し続けてしまう（同じページを取得し続ける）ことがあるため
      if (isLoadMore && currentToken?.startsWith("END")) {
        return { found: false, nextToken: currentToken, messages: [] };
      }

      // ローカルキーに自分のアドレスが入っているチャット（主アドレス以外）は、相手の部分（partnerKey）で検索する。
      // どの自分のアドレスのチャットに入るかは、取ってきたあとのチャットへの分け方（groupEmailsByOwnAddress）で決まる
      const partner = splitLocalKey(sender, accountEmail || session?.user?.email || "").partnerKey;
      const addrSet = new Set<string>();
      knownEmails.forEach(e => {
        if (e.from.includes(partner) || (e.to && e.to.includes(partner)) || e.senderRoom === sender) {
          if (!e.isMe) {
            const match = e.from.match(/<([^>]+)>/);
            if (match) addrSet.add(match[1].trim());
          }
        }
      });
      let q = `(from:"${partner}" OR to:"${partner}")`;
      if (addrSet.size > 0) {
         const addrs = Array.from(addrSet).map(a => `from:${a} OR to:${a}`).join(" OR ");
         q = `(${q} OR ${addrs})`;
      }

      // 本文は取らない（lite=1）。チャットを開いている間の本文は useBodyLoader が新しいメールから先に取る（README §13.5）
      const params = new URLSearchParams({ maxResults: "100", q, includeTrash: "true", lite: "1" });
      if (accountEmail && accountEmail !== (session?.user?.email || "")) params.append("accountEmail", accountEmail);
      // すでに読み込んであるメールの詳細は取り直さない（Gmail の利用上限を使い切らないため。実機テストで、
      // 開いた直後の一覧取得とこの取得が同じ約70件の詳細を二重に取り、上限に触れていた）
      const myEmail = session?.user?.email || "";
      const knownMap = new Map(knownEmails
        .filter(e => !e.id.startsWith("fake-") && (e.accountId || myEmail) === (accountEmail || myEmail))
        .map(e => [e.id, e] as const));
      const knownIdsParam = Array.from(knownMap.keys()).slice(0, 300).join(",");
      if (knownIdsParam) params.append("knownIds", knownIdsParam);
      const tokenToUse = isLoadMore ? (currentToken === "FIRST_PAGE" ? null : currentToken) : null;
      if (tokenToUse) params.append("pageToken", tokenToUse);
      params.append("_t", Date.now().toString());

      const res = await gatedFetch(`/api/emails?${params.toString()}`, undefined, "high");
      if (res.ok) {
        const data = await res.json();
        const fetchedMessages = ((data.messages || []) as Email[]).map((m) => ({ ...m, accountId: accountEmail }));
        // 詳細を省いたメール（取得済みのもの）は、手元のものでこのページの結果を補う
        const fetchedIds = new Set(fetchedMessages.map(m => m.id));
        const knownInPage = ((data.topIds || []) as string[]).filter(id => !fetchedIds.has(id)).map(id => knownMap.get(id)).filter((m): m is Email => !!m);
        const validMessages = [...fetchedMessages, ...knownInPage];
        const nextToken = data.nextPageToken || "END_ALL";
        if (!skipToken) { setChatNextPageToken(nextToken); chatNextPageTokenRef.current = nextToken; }

        if (fetchedMessages.length > 0) {
          setEmails(prev => reconcileFakeSentEmails(mergeEmails(prev, fetchedMessages, myEmail)));
        }

        return { found: validMessages.length > 0, nextToken, messages: validMessages };
      }
    } catch(e) { logError("chat.fetchPage", {}, e); }
    return { found: false, nextToken: isLoadMore ? currentToken : "FIRST_PAGE", messages: [] };
  };

  // ルームの履歴を取得する。グループチャットの場合はルームキー自体がGmail検索語にならないため、
  // メンバーそれぞれのアドレスで個別に取得する
  const fetchCrossboxForRoom = async (room: RoomKeyStr, knownEmails = emailsRef.current) => {
    const cfg = chatConfigsRef.current[room];
    const { accountEmail, localKey } = decodeRoomKey(room);
    const groupMembers = groupMembersOf(room, cfg);
    if (groupMembers) {
      // グループの「追加読み込み」はメンバーごとに独立したページングトークンが必要なため、
      // ここでは共有の chatNextPageToken を汚さず（skipToken: true）、メンバーごとの
      // トークンを groupMemberTokensRef に記録する。全メンバー分そろってから、
      // 追加読み込みが可能かどうかを共有の chatNextPageToken に反映する
      groupMemberTokensRef.current = {};
      const members = groupMembers;
      await Promise.all(members.map(async m => {
        const result = await fetchChatCrossbox(asLocalKey(m), accountEmail, false, knownEmails, true).catch(() => ({ nextToken: "END_ALL" }));
        groupMemberTokensRef.current[m] = result.nextToken || "END_ALL";
      }));
      const aggState = aggregateGroupPagingState(members, groupMemberTokensRef.current);
      const nextToken = aggState === "MORE" ? `GROUP_MORE_${Date.now()}` : aggState;
      setChatNextPageToken(nextToken); chatNextPageTokenRef.current = nextToken;
    } else {
      await fetchChatCrossbox(localKey, accountEmail, false, knownEmails);
    }
  };

  // グループチャットの「追加読み込み」: まだ読み終えていないメンバーだけ、そのメンバー自身の
  // ページングトークンを使って次のページを取得する。全メンバーが読み終わったら
  // END_ALL を共有の chatNextPageToken に反映し、自動読み込みのトリガーを止める
  const fetchGroupLoadMore = async (room: RoomKeyStr) => {
    const cfg = chatConfigsRef.current[room];
    const { accountEmail } = decodeRoomKey(room);
    const members = groupMembersOf(room, cfg) || [];
    const pending = pendingMembers(members, groupMemberTokensRef.current);

    if (pending.length > 0) {
      await Promise.all(pending.map(async m => {
        const tokenForMember = groupMemberTokensRef.current[m] ?? "FIRST_PAGE";
        const result = await fetchChatCrossbox(asLocalKey(m), accountEmail, true, emailsRef.current, true, tokenForMember).catch(() => ({ nextToken: "END_ALL" }));
        groupMemberTokensRef.current[m] = result.nextToken || "END_ALL";
      }));
    }

    const aggState = aggregateGroupPagingState(members, groupMemberTokensRef.current);
    const nextToken = aggState === "MORE" ? `GROUP_MORE_${Date.now()}` : aggState;
    setChatNextPageToken(nextToken); chatNextPageTokenRef.current = nextToken;
    return { nextToken };
  };

  // eslint-disable-next-line react-hooks/immutability -- isInitialFilterRun は useMailApp.ts の useRef。effect の中で current を書き換えるだけ（useMailApp.ts にあったときと同じ）
  useEffect(() => {
    if (!session) return;

    if (isInitialFilterRun.current) {
      // eslint-disable-next-line react-hooks/immutability -- isInitialFilterRun は useMailApp.ts の useRef。effect の中で current を書き換えるだけ（useMailApp.ts にあったときと同じ）
      isInitialFilterRun.current = false;
      return;
    }

    const newFilterKey = `${checkInbox}-${checkArchive}-${checkSpam}-${checkTrash}-${checkSent}`;
    const isFilterChange = filterKeyRef.current !== newFilterKey;

    if (isFilterChange) {
      // 旧フィルターの状態をキャッシュに保存する。ただし emails が本当に「旧フィルターの取得結果」を
      // 反映している場合に限る（連続切り替えで直前の取得がキャンセルされていた場合、emails は
      // さらに古いフィルターのデータのままなので、それを誤って旧フィルター名義でキャッシュしない）
      if (emailsFilterKeyRef.current === filterKeyRef.current) {
        filterCacheRef.current.set(filterKeyRef.current, {
          emails: emailsRef.current,
          currentNextPageTokens: currentNextPageTokensRef.current,
        });
      }
      filterKeyRef.current = newFilterKey;
      // 他場所の表示リセット
      setRevealedCrossPrompts([]);
    }

    let isCancelled = false;
    activeLoadRef.current += 1;

    const handleFilterChange = async () => {
      if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current);
      searchTimeoutRef.current = setTimeout(async () => {
        // フィルター切り替えでキャッシュあり → 即復元
        const cached = isFilterChange ? filterCacheRef.current.get(newFilterKey) : null;
        if (cached) {
          if (!isCancelled) {
            setEmails(cached.emails);
            setCurrentNextPageTokens(cached.currentNextPageTokens);
            currentNextPageTokensRef.current = cached.currentNextPageTokens;
            setChatStatusMessage(null);
            setIsLoading(false);
            emailsFilterKeyRef.current = newFilterKey;
          }
          if (selectedSender && !isCancelled) {
            fetchCrossboxForRoom(selectedSender, cached.emails);
          }
        } else {
          if (!isCancelled) { setEmails([]); setChatStatusMessage(null); }
          const res = await fetchEmails(100, "", { inbox: checkInbox, archive: checkArchive, spam: checkSpam, trash: checkTrash, sent: checkSent }, null, false, false, [], () => isCancelled, true);
          if (!isCancelled) { setChatStatusMessage(null); emailsFilterKeyRef.current = newFilterKey; }
          if (selectedSender && !isCancelled && res.success) {
            fetchCrossboxForRoom(selectedSender, res.emails);
          }
        }
      }, 0);
    };
    handleFilterChange();
    return () => { isCancelled = true; if (searchTimeoutRef.current) clearTimeout(searchTimeoutRef.current); };
  }, [checkInbox, checkArchive, checkSpam, checkTrash, checkSent]);

  // 連携アカウントの再連携要求状態（needs_reauth）を再取得する。トークンのリフレッシュ失敗は
  // メール取得のポーリング中に裏側で起きるため、定期的にここで再チェックしてUIに反映する
  const refreshLinkedAccountsStatus = async () => {
    if (linkedAccountsRef.current.length === 0) return;
    try {
      const res = await fetch("/api/accounts");
      if (!res.ok) return;
      const data = await res.json();
      const rows = (data.accounts || []) as LinkedAccountRow[];
      setReauthNeededAccounts(rows.filter((a) => a.needs_reauth === 1).map((a) => a.account_email).filter(Boolean));
    } catch { /* 一時的な取得失敗は無視し、次回のポーリングに任せる */ }
  };


  // 指定したアカウントの差分（Gmail の history）を取り、画面の一覧に当てる。起点が古すぎる（reset）・取れなかった（failed）アカウントを返す。
  // 起点（historyIdsRef）は一覧に当て終えてから進める（端末のキャッシュに「当てていない変化の先の起点」を保存しないため）
  const syncAccounts = async (accounts: string[]): Promise<{ reset: string[]; failed: string[] }> => {
    const flags: BoxFlags = { inbox: checkInbox, archive: checkArchive, spam: checkSpam, trash: checkTrash, sent: checkSent };
    const myEmail = session?.user?.email || "";
    const reset: string[] = [];
    const failed: string[] = [];
    const nextHistoryIds: Record<string, string> = {};
    const results: { account: string; result: SyncResult }[] = [];
    await mapWithConcurrency(accounts, 3, async (account) => {
      try {
        const params = new URLSearchParams({ sync: "1", historyId: historyIdsRef.current[account], lite: "1" });
        if (account !== myEmail) params.append("accountEmail", account);
        const res = await gatedFetch(`/api/emails?${params.toString()}`, { cache: "no-store" }, "normal");
        if (!res.ok) { logWarn("sync.client", { status: res.status }); failed.push(account); return; }
        const data = (await res.json()) as { reset?: boolean; historyId?: string; messages?: Email[]; labelUpdates?: { id: string; labelIds: string[] }[]; deleted?: string[]; draftChanged?: boolean };
        if (data.reset) { delete historyIdsRef.current[account]; reset.push(account); return; }
        // 削除を知ったメールは、端末に置いた本文からも消す（復活しないように）
        if (data.deleted?.length) void removeBodies(account, data.deleted);
        // 新着の詳細で使った分を、利用上限の見積もりに足す（応答を見るまで分からないため。requestGate.ts）
        if (data.messages?.length) chargeUnits(account === myEmail ? "" : account, data.messages.length * UNITS.getMetadata);
        if (data.historyId) nextHistoryIds[account] = data.historyId;
        // 下書きが変わった・知っている下書きが消えたら、Gmail の下書きを読み直す（useGmailDraftInbound.ts）
        draftSyncResultRef.current?.(account, !!data.draftChanged, data.deleted || []);
        results.push({ account, result: { messages: (data.messages || []).map(m => ({ ...m, accountId: account })), labelUpdates: data.labelUpdates || [], deleted: data.deleted || [] } });
      } catch (e) {
        // 1つのアカウントの失敗で、ほかのアカウントの更新は止めない
        logWarn("sync.client", {}, e);
        failed.push(account);
      }
    });
    // ゴミ箱から戻した・受信箱に戻したなど、まだ画面に無いメールが今の場所に入るようになったら、その詳細を取って足す
    await Promise.all(results.map(async ({ account, result }) => {
      // 知っているかどうかはアカウントごとに見る（ほかのアカウントに同じ ID のメールがあっても、このアカウントには無いことがある）
      const knownIds = new Set(emailsRef.current.filter(e => (e.accountId || myEmail) === account).map(e => e.id));
      const ids = idsToFetchForLabelChanges(knownIds, result.labelUpdates, flags).slice(0, 50);
      if (ids.length === 0) return;
      try {
        const params = new URLSearchParams({ ids: ids.join(","), lite: "1" });
        if (account !== myEmail) params.append("accountEmail", account);
        const res = await gatedFetch(`/api/emails?${params.toString()}`, { cache: "no-store" }, "normal");
        if (!res.ok) { logWarn("sync.fetchMovedIn", { status: res.status }); return; }
        const data = (await res.json()) as { messages?: Email[] };
        result.messages.push(...(data.messages || []).map(m => ({ ...m, accountId: account })));
      } catch (e) {
        logWarn("sync.fetchMovedIn", {}, e);
      }
    }));
    const changed = results.some(r => r.result.messages.length || r.result.labelUpdates.length || r.result.deleted.length);
    if (changed) {
      const applyAll = (list: Email[]) => {
        let updated = list;
        for (const { account, result } of results) updated = applySyncResult(updated, result, flags, account, myEmail);
        return reconcileFakeSentEmails(updated).sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      };
      // 画面の一覧に重ねる（ref は描画のあとで入れ替わるので、そこから作った一覧で置き換えると、その間に取れた本文などを戻してしまう）。
      // 端末のキャッシュの保存（saveListCaches）が新しい起点と古い一覧を組み合わせないよう、ref も先に入れ替える
      emailsRef.current = applyAll(emailsRef.current);
      setEmails(prev => applyAll(prev));
    }
    Object.assign(historyIdsRef.current, nextHistoryIds);
    return { reset, failed };
  };

  // 自動更新。前回からの変化（新着・削除・ラベルの変化）だけを取り、新着メールの詳細だけを取りにいく。
  // 起点が無い・古すぎるアカウントがあれば、これまでどおり一覧を取り直す（そのとき起点も取り直す）
  const syncOrRefetch = async () => {
    // 最初の読み込み（端末のキャッシュからの取り直しを含む）が終わるまでは重ねて取らない
    if (syncingRef.current || !hasLoadedOnceRef.current) return;
    const myEmail = session?.user?.email || "";
    const accounts = [myEmail, ...linkedAccountsRef.current].filter(Boolean);
    const refetch = () => fetchEmails(100, "", { inbox: checkInbox, archive: checkArchive, spam: checkSpam, trash: checkTrash, sent: checkSent }, null, false, true, emailsRef.current, () => false, false);
    // 一覧の取り直しも終わるまで次の確認を始めない（15秒間隔で重ねて走らせない）
    syncingRef.current = true;
    try {
      if (accounts.some(a => !historyIdsRef.current[a])) { await refetch(); return; }
      const { reset } = await syncAccounts(accounts);
      if (reset.length > 0) await refetch();
    } finally {
      syncingRef.current = false;
    }
  };

  useEffect(() => {
    if (!session) return;
    // 差分確認は15秒ごと（前回が終わっていなければ重ねない。syncOrRefetch の syncingRef）。連携アカウントの状態確認は60秒のまま
    const interval = setInterval(() => {
      if (document.visibilityState === 'visible') void syncOrRefetch();
    }, SYNC_INTERVAL_MS);
    const linkedInterval = setInterval(() => {
      if (document.visibilityState === 'visible') refreshLinkedAccountsStatus();
    }, LINKED_STATUS_INTERVAL_MS);

    const handleVisibilityChange = () => {
      if (document.visibilityState === 'visible') {
        if (emailsRef.current.length === 0) {
          fetchEmails(100, "", { inbox: checkInbox, archive: checkArchive, spam: checkSpam, trash: checkTrash, sent: checkSent }, null, false, false, [], () => false, true);
        } else {
          void syncOrRefetch();
        }
      }
    };
    const handleOnline = () => {
      void syncOrRefetch();
    };

    document.addEventListener("visibilitychange", handleVisibilityChange);
    window.addEventListener("online", handleOnline);

    return () => {
      clearInterval(interval);
      clearInterval(linkedInterval);
      document.removeEventListener("visibilitychange", handleVisibilityChange);
      window.removeEventListener("online", handleOnline);
    };
  }, [session, checkInbox, checkArchive, checkSpam, checkTrash, checkSent]);

  // 一覧の端末キャッシュを保存する（README §8.7。本文を除いたメタデータだけ。mailListCache.ts）。
  // 差分を当てている途中・最初の読み込みの途中・ログアウトの途中・この端末の持ち主が今の人でないときは保存しない。
  // 起点（historyId）と一覧は、一覧に当て終えた起点だけを組み合わせる（syncAccounts が一覧に当ててから起点を進める）
  const saveListCaches = () => {
    const me = session?.user?.email || "";
    if (!me || signingOutRef.current || syncingRef.current || !hasLoadedOnceRef.current) return;
    try { if (localStorage.getItem(DEVICE_OWNER_KEY) !== me) return; } catch { return; }
    for (const account of [me, ...linkedAccountsRef.current]) {
      const historyId = historyIdsRef.current[account];
      if (historyId) void saveMailListCache(me, account, historyId, emailsRef.current, me);
    }
  };
  const cacheSaveTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 一覧が変わったら、2秒止まってから保存する（続けて変わるたびには書かない）
  const scheduleListCacheSave = () => {
    if (cacheSaveTimerRef.current) clearTimeout(cacheSaveTimerRef.current);
    cacheSaveTimerRef.current = setTimeout(() => {
      cacheSaveTimerRef.current = null;
      if (syncingRef.current) { scheduleListCacheSave(); return; }
      saveListCaches();
    }, 2000);
  };
  // タブを離れる・閉じるときは、待たずに保存する
  useEffect(() => {
    if (!session) return;
    const onVisibility = () => { if (document.visibilityState === "hidden") saveListCaches(); };
    const onPageHide = () => saveListCaches();
    document.addEventListener("visibilitychange", onVisibility);
    window.addEventListener("pagehide", onPageHide);
    return () => {
      document.removeEventListener("visibilitychange", onVisibility);
      window.removeEventListener("pagehide", onPageHide);
      if (cacheSaveTimerRef.current) clearTimeout(cacheSaveTimerRef.current);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- ログインが変わったときだけ付け直す（中で使う値は ref）
  }, [session]);

  return { searchServerSide, hasLoadedOnceRef, scheduleListCacheSave, fetchChatCrossbox, fetchCrossboxForRoom, fetchGroupLoadMore, isRetryingUnloaded, unloadedAutoRetry, retryUnloaded };
}
