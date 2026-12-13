import { useState, useRef, useEffect, useMemo } from "react";
import { HighlightText } from "../ui";
import { shouldTriggerServerSearch, markServerSearched } from "../../lib/searchFallback";
import { searchBoxDefaults } from "../../lib/visibleBoxes";
import { keysOf, type RoomKeyStr } from "../../lib/roomKey";
import { mailIdentity } from "../../lib/historySync";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { Email } from "../../types/email";
import { type BoxKey, SEARCH_BOX_LABELS, getSearchBoxInfo, LabelChoiceList } from "./shared";
import { EMPTY_SEARCH_MARKS, emailMatchesMarks, hasSearchMarks, marksKey, toggleSearchLabel, type SearchMarks } from "../../lib/searchMarks";
import { selectableLabels } from "../../lib/gmailLabels";
import { EMPTY_ADVANCED, emailMatchesAdvanced, emailsNeedingBodyForAdvanced, hasAdvanced, summarizeAdvanced, type AdvancedCriteria } from "../../lib/advancedConditions";
import { allRead, allStarred, bulkCount, bulkTargets, selectedEmails, toggleAllKeys, toggleKey, type MoveTarget, type SearchBulkAction } from "../../lib/searchSelection";
import { AdvancedConditionsEditor } from "./AdvancedConditionsEditor";
import { LabelEditor } from "./LabelEditModal";

type SearchTab = "all" | "recipient" | "address" | "subject" | "body";
type SearchSort = "newest" | "oldest" | "kana";
// 詳細条件の判定のために一度に本文を取るメールの数
const SEARCH_BODY_LIMIT = 30;

// 検索結果一覧: チャット画面の検索ボタンから開かれる（すべて/宛先名/アドレス/件名/本文の5タブ）。
// メッセージ画面の検索は、このモーダルを経由せずメッセージ画面上部の検索バー（Ctrl+F風）で直接行う。
// 既に読み込み済みのデータ(allUniqueEmails/groupedEmails)のみを対象にしたクライアント側検索で、
// Gmailへの再取得は行わない。
export function SearchModal({ app }: { app: MailAppHook }) {
  const { modal, chatConfigs, checkInbox, checkArchive, checkSpam, checkTrash, checkSent, linkedAccounts, linkedAccountProfiles, useIconLabels } = app.state;
  const { setModal, safeBack, openChat, jumpToSearchResult } = app.actions;
  const { allUniqueEmails, groupedEmails, contactDirectory } = app.computed;
  const { session } = app.auth;

  const active = modal?.type === "search" ? modal : null;
  const mainEmail = session?.user?.email || "";
  const searchAccountList: string[] = [mainEmail, ...linkedAccounts];

  const [keyword, setKeyword] = useState("");
  const [activeTab, setActiveTab] = useState<SearchTab>("all");
  const [sortOrder, setSortOrder] = useState<SearchSort>("newest");
  // 場所の絞り込みの初期値は、表示中の場所にアーカイブを足したもの（アーカイブしたチャットは検索から開くため。visibleBoxes.ts の searchBoxDefaults）
  const [boxFilter, setBoxFilter] = useState<Record<BoxKey, boolean>>(() => searchBoxDefaults({
    inbox: checkInbox, archive: checkArchive, sent: checkSent, spam: checkSpam, trash: checkTrash,
  }));
  // タブごとに独立させず、検索モーダル内で共有するアカウント別の絞り込み（検索条件。宛先名/アドレス/件名/本文いずれの
  // 絞り込みにも同じ集合を使う）。開くたびに全アカウント表示（空）から始める
  const [accountFilter, setAccountFilter] = useState<Record<string, boolean>>({});
  const isAccountFilterVisible = (acct?: string) => accountFilter[acct || mainEmail] !== false;
  // すべてタブで各カテゴリー6件目以降を折りたたむかどうか（カテゴリーキーごと）
  const [expandedAllSections, setExpandedAllSections] = useState<Record<string, boolean>>({});
  // スター付き・重要・ラベルの条件（README §14.7。lib/searchMarks.ts）。件名・本文のメールの検索に効く。語が空でも条件だけで探せる
  const [marks, setMarks] = useState<SearchMarks>(EMPTY_SEARCH_MARKS);
  const [showLabelPicker, setShowLabelPicker] = useState(false);
  const marksOn = hasSearchMarks(marks);
  // 詳細条件（README §14.7。以前の Re:Mail 独自フィルターの条件。タブと共通の部品）。件名・本文のメールの検索に効く
  const [advanced, setAdvanced] = useState<AdvancedCriteria>(EMPTY_ADVANCED);
  const [showAdvanced, setShowAdvanced] = useState(false);
  const advOn = hasAdvanced(advanced);
  // 検索結果のメールの選択（アカウント＋ID。lib/searchSelection.ts）と、まとめて操作するときの画面
  const [selectMode, setSelectMode] = useState(false);
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkPanel, setBulkPanel] = useState<"none" | "move" | "delete" | "labels">("none");

  const inputRef = useRef<HTMLInputElement>(null);
  // サーバー検索フォールバックを既に試した「キーワード::対象フィールド」の組み合わせを記録する。
  // subjectMatches/bodyMatchesは0件のままでも、allUniqueEmailsが（このサーバー検索以外の理由、例:
  // 60秒ごとのバックグラウンド再取得で）更新されるたびに新しい配列参照になり useEffect の依存配列
  // （.lengthは変わらなくても念のため）を再評価しうるため、同じキーワードに対してGmailへの
  // クォータを消費する検索を何度も撃たないよう、実行済みの組み合わせはここで確実にスキップする
  const searchedServerKeywordsRef = useRef<Set<string>>(new Set());

  // モーダルが開いた瞬間にタブとキーワードを初期化し、入力欄にフォーカスする
  useEffect(() => {
    if (!active) return;
    setKeyword("");
    setActiveTab("all");
    setSortOrder("newest");
    setExpandedAllSections({});
    setAccountFilter({});
    setMarks(EMPTY_SEARCH_MARKS);
    setShowLabelPicker(false);
    setAdvanced(EMPTY_ADVANCED);
    setShowAdvanced(false);
    setSelectMode(false);
    setSelected(new Set());
    setBulkPanel("none");
    searchedServerKeywordsRef.current.clear();
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!active]);

  const kwLower = keyword.trim().toLowerCase();
  // 何かで探しているか（語か、スター付き・重要・ラベルの条件）
  const searching = !!kwLower || marksOn || advOn;
  // 詳細条件に合うか（そのメールの自分のアドレス・送ったメールかは、チャットへの分け方と同じ判定）
  const advOk = (e: Email) => !advOn || emailMatchesAdvanced(e, advanced, mainEmail, app.actions.ownContextOf(e));

  const roomInfos = useMemo(() => {
    const infos: { room: RoomKeyStr; label: string; originalName: string; address: string | null; isGroup: boolean; latestDate: number; accountEmail: string }[] = [];

    contactDirectory.forEach(c => {
      infos.push({ room: c.room, label: c.label, originalName: c.originalName, address: c.address || null, isGroup: false, latestDate: c.latestDate, accountEmail: c.accountEmail });
    });
    keysOf(chatConfigs).forEach(room => {
      const cfg = chatConfigs[room];
      if (cfg?.isGroup && (groupedEmails[room] || []).length > 0) {
        const label = app.actions.roomDisplayName(room);
        infos.push({
          room,
          label,
          // グループ名は作成時に必須入力のため「変更前の名前」という概念が無く、labelと同一でよい
          originalName: label,
          address: null,
          isGroup: true,
          latestDate: groupedEmails[room][0]?.date ? new Date(groupedEmails[room][0].date).getTime() : 0,
          accountEmail: app.actions.roomAccountEmail(room),
        });
      }
    });
    return infos;
  }, [contactDirectory, chatConfigs, groupedEmails]);

  const roomInfoMap = useMemo(() => new Map(roomInfos.map(r => [r.room, r])), [roomInfos]);

  // アカウント＋ID で引く（連携アカウントどうしのメールは同じ ID で両方のアカウントに入ることがあるため）
  const emailRoomMap = useMemo(() => {
    const map = new Map<string, RoomKeyStr>();
    keysOf(groupedEmails).forEach(room => (groupedEmails[room] || []).forEach((e) => map.set(mailIdentity(e, mainEmail), room)));
    return map;
  }, [groupedEmails, mainEmail]);

  const recipientMatches = useMemo(() => {
    if (!kwLower) return [];
    return roomInfos.filter(r =>
      (r.label.toLowerCase().includes(kwLower) || r.originalName.toLowerCase().includes(kwLower))
      && isAccountFilterVisible(r.accountEmail)
    );
  }, [roomInfos, kwLower, accountFilter]);

  const addressMatches = useMemo(() => {
    if (!kwLower) return [];
    return roomInfos.filter(r => r.address && r.address.toLowerCase().includes(kwLower) && isAccountFilterVisible(r.accountEmail));
  }, [roomInfos, kwLower, accountFilter]);

  // 語が空でスター付き・重要・ラベルの条件だけのときは、条件に合うメールを「件名」の欄に出す
  const subjectMatches = useMemo(() => {
    if (!kwLower && !marksOn && !advOn) return [];
    return allUniqueEmails.filter((e) => {
      if (kwLower && !(e.subject || "").toLowerCase().includes(kwLower)) return false;
      if (marksOn && !emailMatchesMarks(e, marks, mainEmail)) return false;
      if (!isAccountFilterVisible(e.accountId)) return false;
      return boxFilter[getSearchBoxInfo(e).key] && advOk(e);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allUniqueEmails, kwLower, boxFilter, accountFilter, emailRoomMap, chatConfigs, marks, advanced]);

  const bodyMatches = useMemo(() => {
    if (!kwLower) return [];
    return allUniqueEmails.filter((e) => {
      if (!(e.body || "").toLowerCase().includes(kwLower)) return false;
      if (marksOn && !emailMatchesMarks(e, marks, mainEmail)) return false;
      if (!isAccountFilterVisible(e.accountId)) return false;
      return boxFilter[getSearchBoxInfo(e).key] && advOk(e);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allUniqueEmails, kwLower, boxFilter, accountFilter, emailRoomMap, chatConfigs, marks, advanced]);

  // 本文が要る詳細条件（本文の語・添付・返信・転送・形式）では、本文を取っていないメールは一致させない（README §11.1）。
  // ほかの絞り込み（語・印・アカウント・場所）に合う、本文を取っていないメールを新しい順に上限まで取りにいく（取れたら次の描画で判定される）
  const advBodyPending = useMemo(() => {
    if (!advOn) return [];
    const candidates = allUniqueEmails.filter(e => isAccountFilterVisible(e.accountId) && boxFilter[getSearchBoxInfo(e).key]
      && (!marksOn || emailMatchesMarks(e, marks, mainEmail))
      && (!kwLower || (e.subject || "").toLowerCase().includes(kwLower) || (e.snippet || "").toLowerCase().includes(kwLower) || !!e.partial));
    return emailsNeedingBodyForAdvanced(advanced, candidates, SEARCH_BODY_LIMIT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allUniqueEmails, advanced, kwLower, boxFilter, accountFilter, marks]);
  const advBodyKey = advBodyPending.map(e => mailIdentity(e, mainEmail)).join(",");
  useEffect(() => {
    if (!active || advBodyPending.length === 0) return;
    void app.actions.loadBodies(advBodyPending);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 取る対象が変わったときだけ（loadBodies は取れなかったものを30秒あけてから取り直す）
  }, [advBodyKey]);


  // クライアント側（既に読み込み済みのメールだけ）の検索結果が0件の場合、Gmail本体を対象に
  // サーバー検索するフォールバック。ヒットしたメールはsearchServerSide内でemails stateへ
  // マージされるため、上のsubjectMatches/bodyMatchesが次のレンダーで自動的に拾ってくれる
  // （このコンポーネント側で結果を別途保持・マージする必要がない）
  const [isServerSearching, setIsServerSearching] = useState(false);
  useEffect(() => {
    if (!kwLower || kwLower.length < 2) { setIsServerSearching(false); return; }
    if (activeTab !== "all" && activeTab !== "subject" && activeTab !== "body") return;
    // 「このキーワード・このフィールドは既にサーバー検索を試した」ものは、たとえローカル結果が
    // 引き続き0件でも二度と撃たない（他の理由でallUniqueEmailsが更新され、この副作用が
    // 再評価された場合の無駄なGmail API呼び出し・クォータ消費を防ぐ）。
    // 判定ロジック自体は app/lib/searchFallback.ts に切り出してユニットテストしてある
    const needSubject = shouldTriggerServerSearch(searchedServerKeywordsRef.current, kwLower, "subject", subjectMatches.length);
    // 本文をまだ取っていないメール（一覧は本文なしで取る）は冒頭でしか調べられないので、そういうメールがあれば Gmail でも探す（同じ語では一度だけ）
    const hasPartialBodies = allUniqueEmails.some(e => e.partial && isAccountFilterVisible(e.accountId));
    const needBody = shouldTriggerServerSearch(searchedServerKeywordsRef.current, kwLower, "body", hasPartialBodies ? 0 : bodyMatches.length);
    if (!needSubject && !needBody) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      if (needSubject) markServerSearched(searchedServerKeywordsRef.current, kwLower, "subject");
      if (needBody) markServerSearched(searchedServerKeywordsRef.current, kwLower, "body");
      setIsServerSearching(true);
      try {
        await Promise.all([
          needSubject ? app.actions.searchServerSide(keyword, "subject") : Promise.resolve([]),
          needBody ? app.actions.searchServerSide(keyword, "body") : Promise.resolve([]),
        ]);
      } finally {
        if (!cancelled) setIsServerSearching(false);
      }
    }, 500);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kwLower, activeTab, subjectMatches.length, bodyMatches.length]);

  // スター付き・重要・ラベルの条件があるときは、読み込み範囲の外のメールも Gmail で探す（同じ語・同じ条件では一度だけ。messages.list の labelIds）
  useEffect(() => {
    if (!marksOn) return;
    const key = `${kwLower}::marks::${marksKey(marks)}`;
    if (searchedServerKeywordsRef.current.has(key)) return;
    let cancelled = false;
    const t = setTimeout(async () => {
      searchedServerKeywordsRef.current.add(key);
      setIsServerSearching(true);
      try {
        await app.actions.searchServerSide(keyword, "body", undefined, marks);
      } finally {
        if (!cancelled) setIsServerSearching(false);
      }
    }, 500);
    return () => { cancelled = true; clearTimeout(t); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [kwLower, marks]);

  const sortRooms = (list: typeof roomInfos, order: SearchSort) => {
    const arr = [...list];
    if (order === "kana") arr.sort((a, b) => a.label.localeCompare(b.label, "ja"));
    else if (order === "oldest") arr.sort((a, b) => a.latestDate - b.latestDate);
    else arr.sort((a, b) => b.latestDate - a.latestDate);
    return arr;
  };
  const sortEmailsByDate = (list: Email[], order: "newest" | "oldest") => {
    const arr = [...list];
    arr.sort((a, b) => order === "oldest"
      ? new Date(a.date).getTime() - new Date(b.date).getTime()
      : new Date(b.date).getTime() - new Date(a.date).getTime());
    return arr;
  };

  const emailSortOrder: "newest" | "oldest" = sortOrder === "kana" ? "newest" : sortOrder;
  const sortedRecipients = sortRooms(recipientMatches, sortOrder);
  const sortedAddresses = sortRooms(addressMatches, sortOrder);
  const sortedSubjects = sortEmailsByDate(subjectMatches, emailSortOrder);
  const sortedBodies = sortEmailsByDate(bodyMatches, emailSortOrder);

  const getBodySnippet = (body: string) => {
    const idx = body.toLowerCase().indexOf(kwLower);
    if (idx === -1) return body.slice(0, 60).replace(/\s+/g, " ");
    const start = Math.max(0, idx - 20);
    const end = Math.min(body.length, idx + kwLower.length + 40);
    return (start > 0 ? "…" : "") + body.slice(start, end).replace(/\s+/g, " ") + (end < body.length ? "…" : "");
  };

  const handleClose = () => safeBack();

  // 注意: ここでは exitAfterAction()（内部で history.go(-N) を使う）を使わない。
  // go()/back() は非同期に処理されるため、直後に openChat 側の pushState が同期的に走ると
  // 履歴の位置がずれ、意図しないタイミングでポップされてチャットが開いた直後に閉じてしまう。
  // そのため、検索モーダルの履歴エントリは openChat 側で同期的に replaceState して片付ける
  // （jumpToSearchResult も同様の仕組みで検索バー用エントリを扱う）
  const handleOpenChat = (room: RoomKeyStr) => {
    setModal(null);
    const cameFromModal = typeof window !== "undefined" && window.history.state?.action === "modal";
    openChat(room, { replaceHistory: cameFromModal });
  };

  const handleJumpToMessage = (room: RoomKeyStr, msgId: string, field: "subject" | "body") => {
    jumpToSearchResult(room, msgId, keyword, field);
  };

  const TABS: [SearchTab, string][] = [["all", "すべて"], ["recipient", "宛先名"], ["address", "アドレス"], ["subject", "件名"], ["body", "本文"]];

  const showKanaSort = activeTab === "recipient" || activeTab === "address";
  const showBoxFilter = activeTab === "subject" || activeTab === "body";

  const renderRoomRow = (info: { room: RoomKeyStr; label: string; address: string | null }, primary: "label" | "address") => (
    <button
      key={info.room}
      onClick={() => handleOpenChat(info.room)}
      className="w-full text-left px-3 py-2.5 rounded hover:bg-[#35373C] transition border-b border-[#1E1F22]/50 last:border-0 flex items-center justify-between gap-2"
    >
      {primary === "label" ? (
        <>
          <span className="font-bold text-sm text-white truncate"><HighlightText text={info.label} highlight={keyword} /></span>
          {info.address && <span className="text-xs text-gray-500 truncate flex-shrink-0">{info.address}</span>}
        </>
      ) : (
        <>
          <span className="font-bold text-sm text-white truncate"><HighlightText text={info.address || ""} highlight={keyword} /></span>
          <span className="text-xs text-gray-500 truncate flex-shrink-0">{info.label}</span>
        </>
      )}
    </button>
  );

  const renderEmailRow = (email: Email, field: "subject" | "body") => {
    const room = emailRoomMap.get(mailIdentity(email, mainEmail));
    const info = room ? roomInfoMap.get(room) : undefined;
    const boxName = getSearchBoxInfo(email).name;
    const dateStr = new Date(email.date).toLocaleString("ja-JP", { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
    const key = mailIdentity(email, mainEmail);
    const isSel = selected.has(key);
    return (
      <button
        key={key}
        onClick={() => { if (selectMode) setSelected(prev => toggleKey(prev, key)); else if (room) handleJumpToMessage(room, email.id, field); }}
        className={`w-full text-left px-3 py-2.5 rounded hover:bg-[#35373C] transition border-b border-[#1E1F22]/50 last:border-0 ${isSel ? "bg-[#5865F2]/20" : ""}`}
      >
        <div className="font-bold text-sm text-white truncate flex items-center gap-2">
          {selectMode && <input type="checkbox" readOnly checked={isSel} className="accent-[#5865F2] flex-shrink-0 pointer-events-none" />}
          <HighlightText text={email.subject || "(件名なし)"} highlight={keyword} />
        </div>
        {email.body && (
          <div className="text-xs text-gray-400 truncate mt-0.5">
            <HighlightText text={getBodySnippet(email.body)} highlight={keyword} />
          </div>
        )}
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-[11px] text-gray-500">
          <span className="truncate max-w-[150px]">{info?.label || (room ? app.actions.roomDisplayName(room) : "")}</span>
          {info?.address && <span className="truncate max-w-[150px]">{info.address}</span>}
          <span>{dateStr}</span>
          <span>{boxName}</span>
        </div>
      </button>
    );
  };

  // すべてタブ用: 各カテゴリー5件までは表示し、6件目以降は「もっと見る」で折りたたむ
  const ALL_TAB_COLLAPSE_LIMIT = 5;
  const renderSection = <T,>(key: string, title: string, items: T[], renderItem: (item: T) => React.ReactNode) => {
    if (items.length === 0) return null;
    const isExpanded = !!expandedAllSections[key];
    const visibleItems = isExpanded ? items : items.slice(0, ALL_TAB_COLLAPSE_LIMIT);
    const hiddenCount = items.length - ALL_TAB_COLLAPSE_LIMIT;
    return (
      <div className="mb-4">
        <div className="text-xs font-bold text-gray-400 px-1 mb-1">{title} ({items.length}件)</div>
        <div className="bg-[#232428] rounded">
          {visibleItems.map(renderItem)}
          {hiddenCount > 0 && (
            <button
              onClick={() => setExpandedAllSections(prev => ({ ...prev, [key]: !isExpanded }))}
              className="w-full text-center py-2 text-xs font-bold text-[#5865F2] hover:bg-[#2B2D31] transition border-t border-[#1E1F22]/50"
            >
              {isExpanded ? "折りたたむ" : `もっと見る（他${hiddenCount}件）`}
            </button>
          )}
        </div>
      </div>
    );
  };

  // 表示中のメール（いまのタブの件名・本文の結果。重なりは1つ）
  const visibleEmails: Email[] = (() => {
    const list = activeTab === "all" ? [...sortedSubjects, ...sortedBodies] : activeTab === "subject" ? sortedSubjects : activeTab === "body" ? sortedBodies : [];
    const seen = new Set<string>();
    return list.filter(e => { const k = mailIdentity(e, mainEmail); if (seen.has(k)) return false; seen.add(k); return true; });
  })();
  const chosen = selectedEmails(selected, allUniqueEmails, mainEmail);

  // 選んだメールにまとめて操作する（アカウントごとに Gmail へ送る。場所で使えないもの・すでにその状態のものは除く。lib/searchSelection.ts）
  const runBulk = (action: SearchBulkAction, moveTo?: MoveTarget) => {
    const targets = bulkTargets(action, chosen, mainEmail, moveTo);
    const n = bulkCount(targets);
    if (n === 0) { app.actions.showInfoToast("対象になるメールがありません（場所で使えない操作か、すでにその状態です）", 3000); return; }
    targets.forEach((ids, account) => {
      if (action === "archive") app.actions.applyArchiveToIds(ids, account);
      else if (action === "star" || action === "unstar") app.actions.applyStarToIds(ids, action === "star", account);
      else if (action === "delete") app.actions.applyDeleteToIds(ids, account);
      else if (action === "read" || action === "unread") app.actions.applyReadToIds(ids, action === "read", account);
      else if (action === "move" && moveTo) app.actions.applyMoveToIds([{ ids, destination: moveTo, account }]);
    });
    setBulkPanel("none");
    setSelected(new Set());
  };

  const renderBulkBar = () => {
    const keys = visibleEmails.map(e => mailIdentity(e, mainEmail));
    const btn = "px-2 py-1 rounded bg-[#313338] text-gray-300 hover:bg-[#3f4147] disabled:opacity-40";
    const none = chosen.length === 0;
    return (
      <div className="mt-2 space-y-1.5">
        <div className="flex flex-wrap items-center gap-1 text-[11px] font-bold">
          <span className="text-[#5865F2] mr-1">{chosen.length}件選択中</span>
          <button type="button" onClick={() => setSelected(prev => toggleAllKeys(prev, keys))} disabled={keys.length === 0} className={btn}>表示中をすべて選ぶ／外す</button>
          <button type="button" disabled={none} onClick={() => runBulk("archive")} className={btn}>アーカイブ</button>
          <button type="button" disabled={none} onClick={() => runBulk(allStarred(chosen) ? "unstar" : "star")} className={btn}>{allStarred(chosen) ? "スター解除" : "スター"}</button>
          <button type="button" disabled={none} onClick={() => setBulkPanel("labels")} className={btn}>ラベル</button>
          <button type="button" disabled={none} onClick={() => setBulkPanel(p => (p === "move" ? "none" : "move"))} className={btn}>移動</button>
          <button type="button" disabled={none} onClick={() => setBulkPanel(p => (p === "delete" ? "none" : "delete"))} className={`${btn} text-red-400`}>削除</button>
          <button type="button" disabled={none} onClick={() => runBulk(allRead(chosen) ? "unread" : "read")} className={btn}>{allRead(chosen) ? "未読" : "既読"}</button>
        </div>
        {bulkPanel === "move" && (
          <div className="flex flex-wrap items-center gap-1 text-[11px] font-bold">
            <span className="text-gray-400 font-normal">移動先：</span>
            {([["INBOX", "受信箱"], ["ARCHIVE", "アーカイブ"], ["SPAM", "迷惑メール"], ["TRASH", "ゴミ箱"]] as const).map(([d, label]) => (
              <button key={d} type="button" onClick={() => runBulk("move", d)} className={btn}>{label}（{bulkCount(bulkTargets("move", chosen, mainEmail, d))}件）</button>
            ))}
          </div>
        )}
        {bulkPanel === "delete" && (
          <div className="flex flex-wrap items-center gap-2 text-[11px]">
            <span className="text-gray-300">{bulkCount(bulkTargets("delete", chosen, mainEmail))}件をゴミ箱へ移します（ゴミ箱・送信済みのメールは対象外）。よろしいですか？</span>
            <button type="button" onClick={() => runBulk("delete")} className="px-2 py-1 rounded bg-red-500/80 text-white font-bold">削除する</button>
            <button type="button" onClick={() => setBulkPanel("none")} className="px-2 py-1 text-gray-400 hover:underline">やめる</button>
          </div>
        )}
      </div>
    );
  };

  if (!active) return null;

  const currentTabCount = activeTab === "all"
    ? sortedRecipients.length + sortedAddresses.length + sortedSubjects.length + sortedBodies.length
    : activeTab === "recipient" ? sortedRecipients.length
    : activeTab === "address" ? sortedAddresses.length
    : activeTab === "subject" ? sortedSubjects.length
    : sortedBodies.length;
  const noResults = searching && currentTabCount === 0;

  return (
    <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4" onClick={handleClose}>
      <div
        className="bg-[#313338] rounded-lg shadow-2xl w-full max-w-2xl flex flex-col border border-[#1E1F22]"
        style={{ maxHeight: "85dvh" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-[#1E1F22] flex items-center gap-3 flex-shrink-0">
          <input
            ref={inputRef}
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            placeholder="キーワードを入力..."
            className="flex-1 bg-[#1E1F22] text-sm text-gray-200 px-3 py-2 rounded focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
          />
          <button onClick={handleClose} className="text-gray-400 hover:text-white text-lg font-bold px-1 transition">×</button>
        </div>

        <div className="flex gap-1 px-3 pt-2 border-b border-[#1E1F22] flex-shrink-0 overflow-x-auto scrollbar-none">
          {TABS.map(([tab, label]) => (
            <button
              key={tab}
              onClick={() => setActiveTab(tab)}
              className={`px-3 py-1.5 mb-2 rounded text-xs font-bold transition flex-shrink-0 ${activeTab === tab ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#3f4147]"}`}
            >
              {label}
            </button>
          ))}
        </div>

        <div className="flex flex-wrap items-center gap-3 px-3 py-2 border-b border-[#1E1F22] flex-shrink-0 bg-[#232428]">
          <div className="flex gap-1 text-[11px] font-bold">
            <button onClick={() => setSortOrder("newest")} className={`px-2 py-1 rounded ${sortOrder === "newest" ? "bg-[#5865F2] text-white" : "bg-[#313338] text-gray-400 hover:bg-[#3f4147]"}`}>新しい順</button>
            <button onClick={() => setSortOrder("oldest")} className={`px-2 py-1 rounded ${sortOrder === "oldest" ? "bg-[#5865F2] text-white" : "bg-[#313338] text-gray-400 hover:bg-[#3f4147]"}`}>古い順</button>
            {showKanaSort && (
              <button onClick={() => setSortOrder("kana")} className={`px-2 py-1 rounded ${sortOrder === "kana" ? "bg-[#5865F2] text-white" : "bg-[#313338] text-gray-400 hover:bg-[#3f4147]"}`}>あいうえお順</button>
            )}
          </div>
          {showBoxFilter && (
            <div className="flex flex-wrap gap-1 text-[11px] font-bold">
              {(Object.keys(SEARCH_BOX_LABELS) as BoxKey[]).map(key => (
                <label key={key} className="flex items-center gap-1 cursor-pointer bg-[#313338] px-2 py-1 rounded hover:bg-[#3f4147]">
                  <input type="checkbox" checked={boxFilter[key]} onChange={(e) => setBoxFilter(prev => ({ ...prev, [key]: e.target.checked }))} className="accent-[#5865F2]" />
                  {SEARCH_BOX_LABELS[key]}
                </label>
              ))}
            </div>
          )}
          {searchAccountList.length > 1 && (
            <div className="flex flex-wrap gap-1 text-[11px] font-bold">
              {searchAccountList.map(acct => {
                const isMain = acct === mainEmail;
                const profile = isMain ? undefined : (linkedAccountProfiles as Record<string, { name?: string; picture?: string }>)[acct];
                const pictureSrc = isMain ? session?.user?.image : profile?.picture;
                const displayName = isMain ? (session?.user?.name || acct) : (profile?.name || acct);
                return (
                  <label key={acct} title={acct} className="flex items-center gap-1 cursor-pointer bg-[#313338] px-2 py-1 rounded hover:bg-[#3f4147]">
                    <input type="checkbox" checked={accountFilter[acct] !== false} onChange={(e) => setAccountFilter(prev => ({ ...prev, [acct]: e.target.checked }))} className="accent-[#5865F2]" />
                    {useIconLabels ? (
                      <img src={pictureSrc || `/api/avatar?name=${encodeURIComponent(displayName)}`} alt="" referrerPolicy="no-referrer" className="w-4 h-4 rounded-full flex-shrink-0" />
                    ) : acct.split("@")[0]}
                  </label>
                );
              })}
            </div>
          )}
        </div>

        {/* スター付き・重要・ラベル（ラベルはアカウントごと。件名・本文のメールの検索に効く） */}
        <div className="px-3 py-2 border-b border-[#1E1F22] flex-shrink-0 bg-[#232428]">
          <div className="flex flex-wrap gap-1 text-[11px] font-bold">
            <label className="flex items-center gap-1 cursor-pointer bg-[#313338] px-2 py-1 rounded hover:bg-[#3f4147]">
              <input type="checkbox" checked={marks.starred} onChange={(e) => setMarks(m => ({ ...m, starred: e.target.checked }))} className="accent-[#5865F2]" />スター付き
            </label>
            <label className="flex items-center gap-1 cursor-pointer bg-[#313338] px-2 py-1 rounded hover:bg-[#3f4147]">
              <input type="checkbox" checked={marks.important} onChange={(e) => setMarks(m => ({ ...m, important: e.target.checked }))} className="accent-[#5865F2]" />重要
            </label>
            <button type="button" onClick={() => setShowLabelPicker(v => !v)}
              className={`px-2 py-1 rounded ${Object.values(marks.labels).some(l => l.length > 0) ? "bg-[#5865F2] text-white" : "bg-[#313338] text-gray-400 hover:bg-[#3f4147]"}`}>
              ラベル{Object.values(marks.labels).reduce((n, l) => n + l.length, 0) > 0 && `（${Object.values(marks.labels).reduce((n, l) => n + l.length, 0)}）`} {showLabelPicker ? "▲" : "▼"}
            </button>
          </div>
          {showLabelPicker && (
            <div className="mt-2 space-y-2 max-h-60 overflow-y-auto">
              {searchAccountList.filter(a => isAccountFilterVisible(a)).map(acct => {
                const st = app.state.labelsByAccount[acct];
                const list = selectableLabels(st?.labels || []);
                const picked = Object.entries(marks.labels).find(([k]) => k.toLowerCase() === acct.toLowerCase())?.[1] || [];
                return (
                  <div key={acct}>
                    {searchAccountList.length > 1 && <div className="text-[11px] text-gray-500 mb-0.5 truncate">{acct}</div>}
                    {st?.status === "loading" && list.length === 0 ? <div className="text-[11px] text-gray-500">ラベルを読み込んでいます…</div>
                      : (st?.status === "error" || st?.status === "reauth") && list.length === 0 ? <div className="text-[11px] text-red-400">ラベルを読み込めませんでした</div>
                      : <LabelChoiceList labels={list} stateOf={(id) => (picked.includes(id) ? "all" : "none")} onToggle={(id) => setMarks(m => toggleSearchLabel(m, acct, id))} />}
                  </div>
                );
              })}
              <div className="text-[11px] text-gray-500">選んだラベルがすべて付いたメールを探します。ラベルを選んだアカウントのメールだけが対象です。</div>
            </div>
          )}
        </div>

        {/* 詳細条件（タブと共通の部品）と、検索結果の選択 */}
        <div className="px-3 py-2 border-b border-[#1E1F22] flex-shrink-0 bg-[#232428]">
          <div className="flex flex-wrap items-center gap-1 text-[11px] font-bold">
            <button type="button" onClick={() => setShowAdvanced(v => !v)}
              className={`px-2 py-1 rounded ${advOn ? "bg-[#5865F2] text-white" : "bg-[#313338] text-gray-400 hover:bg-[#3f4147]"}`}>
              詳細条件{advOn && "（あり）"} {showAdvanced ? "▲" : "▼"}
            </button>
            {advOn && !showAdvanced && <span className="text-gray-500 font-normal truncate max-w-[60%]">{summarizeAdvanced(advanced)}</span>}
            {advOn && <button type="button" onClick={() => setAdvanced(EMPTY_ADVANCED)} className="px-2 py-1 rounded bg-[#313338] text-gray-400 hover:bg-[#3f4147]">詳細条件を消す</button>}
            <button type="button" onClick={() => { setSelectMode(v => !v); setSelected(new Set()); setBulkPanel("none"); }}
              className={`ml-auto px-2 py-1 rounded ${selectMode ? "bg-[#5865F2] text-white" : "bg-[#313338] text-gray-400 hover:bg-[#3f4147]"}`}>
              {selectMode ? "選択を終える" : "選択"}
            </button>
          </div>
          {showAdvanced && (
            <div className="mt-2 max-h-[45dvh] overflow-y-auto">
              <AdvancedConditionsEditor value={advanced} onChange={setAdvanced} showBoxes={false}
                ownAddressOptions={[...new Set(searchAccountList.flatMap(a => app.actions.ownAddressesFor(a) as string[]))]} />
              <div className="text-[11px] text-gray-500 mt-1">詳細条件は件名・本文のメールの検索にかかります（宛先名・アドレスのチャットの検索にはかかりません）。場所は上の場所の絞り込みで選びます</div>
            </div>
          )}
          {selectMode && renderBulkBar()}
        </div>

        <div
          className="flex-1 overflow-y-auto p-3 min-h-0"
          onScroll={(e) => {
            // 宛先・アドレス・件名・本文いずれも、まだ読み込んでいないチャットが残っていると
            // 検索対象に含まれないため、下までスクロールしたら追加読み込みする
            const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
            if (scrollHeight - Math.abs(scrollTop) - clientHeight < 50 && !app.state.isLoadingMoreChats && !app.state.chatStatusMessage) {
              app.actions.handleLoadMoreChats();
            }
          }}
        >
          {!searching && (
            <div className="text-center text-sm text-gray-500 py-10">キーワードを入力するか、スター付き・重要・ラベル・詳細条件を選んでください</div>
          )}
          {searching && isServerSearching && (
            <div className="text-center text-xs text-[#5865F2] font-bold pt-2 pb-1 animate-pulse">Gmail全体から検索中...</div>
          )}
          {searching && noResults && !isServerSearching && (
            <div className="text-center text-sm text-gray-500 py-10">見つかりませんでした</div>
          )}
          {searching && activeTab === "all" && (
            <>
              {renderSection("recipient", "宛先名", sortedRecipients, (r) => renderRoomRow(r, "label"))}
              {renderSection("address", "アドレス", sortedAddresses, (r) => renderRoomRow(r, "address"))}
              {renderSection("subject", kwLower ? "件名" : "条件に合うメール", sortedSubjects, (e) => renderEmailRow(e, "subject"))}
              {renderSection("body", "本文", sortedBodies, (e) => renderEmailRow(e, "body"))}
            </>
          )}
          {searching && activeTab === "recipient" && (
            <div className="bg-[#232428] rounded">{sortedRecipients.map(r => renderRoomRow(r, "label"))}</div>
          )}
          {searching && activeTab === "address" && (
            <div className="bg-[#232428] rounded">{sortedAddresses.map(r => renderRoomRow(r, "address"))}</div>
          )}
          {searching && activeTab === "subject" && (
            <div className="bg-[#232428] rounded">{sortedSubjects.map(e => renderEmailRow(e, "subject"))}</div>
          )}
          {searching && activeTab === "body" && (
            <div className="bg-[#232428] rounded">{sortedBodies.map(e => renderEmailRow(e, "body"))}</div>
          )}
          {searching && app.state.isLoadingMoreChats && (
            <div className="flex justify-center py-2">
              <span className="text-xs text-[#5865F2] animate-pulse">読み込み中...</span>
            </div>
          )}
          {searching && !app.state.isLoadingMoreChats && app.state.chatStatusMessage && (
            <div className="flex justify-center py-2">
              <span className="text-xs text-gray-500">{app.state.chatStatusMessage}</span>
            </div>
          )}
        </div>
      </div>
      {/* 選んだメールのラベル（トークの「ラベル」と同じ中身。LabelEditor） */}
      {bulkPanel === "labels" && chosen.length > 0 && (
        <div className="fixed inset-0 bg-black/60 z-[60] flex items-center justify-center p-4" onClick={(e) => { e.stopPropagation(); setBulkPanel("none"); }}>
          <div className="bg-[#313338] rounded-md shadow-2xl w-full max-w-sm border border-[#1E1F22]" onClick={(e) => e.stopPropagation()}>
            <LabelEditor app={app} emails={chosen.filter(e => !e.id.startsWith("fake-"))} onApplied={() => { setBulkPanel("none"); setSelected(new Set()); }} onCancel={() => setBulkPanel("none")} />
          </div>
        </div>
      )}
    </div>
  );
}
