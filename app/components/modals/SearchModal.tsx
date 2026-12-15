import { useState, useRef, useEffect, useMemo } from "react";
import { HighlightText, ActionBarButton, ACTION_BAR_MSG_CONTAINER, SelectAllIcon, CloseIcon, ReadIcon, StarIcon, LabelIcon, FolderIcon, ArchiveIcon, TrashIcon } from "../ui";
import { searchBoxDefaults } from "../../lib/visibleBoxes";
import { keysOf, type RoomKeyStr } from "../../lib/roomKey";
import { mailIdentity } from "../../lib/historySync";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { Email } from "../../types/email";
import { type BoxKey, SEARCH_BOX_LABELS, getSearchBoxInfo, LabelChoiceList } from "./shared";
import { EMPTY_SEARCH_MARKS, emailMatchesMarks, hasSearchMarks, toggleSearchLabel, searchAddressOptions, accountsForAddresses, matchesSelectedAddress, type SearchMarks } from "../../lib/searchMarks";
import { selectableLabels } from "../../lib/gmailLabels";
import { getFindBarBoxKey } from "../../lib/filterMatch";
import { EMPTY_ADVANCED, emailMatchesAdvanced, emailsNeedingBodyForAdvanced, hasAdvanced, matchesBoxes, sameBoxes, searchAdvanced, summarizeAdvancedSet, type AdvancedCriteria, type AdvancedSet } from "../../lib/advancedConditions";
import { allRead, allStarred, bulkCount, bulkTargets, selectedEmails, toggleAllKeys, toggleKey, type MoveTarget, type SearchBulkAction } from "../../lib/searchSelection";
import { ConditionSetForm, TextRulesEditor } from "./AdvancedConditionsEditor";
import { planServerSearch } from "../../lib/searchQuery";
import { LabelEditor } from "./LabelEditModal";
import { Button, CheckMark, Chip, FIELD_INPUT, Sheet, SheetFooter, SheetHeader, SheetNavContext, SubSheet } from "../kit";
import { menuHistory } from "../../lib/menuHistory";
import type { TextRule } from "../../lib/filterMatch";

type SearchTab = "all" | "recipient" | "address" | "subject" | "body";
type SearchSort = "newest" | "oldest" | "kana";
// 詳細条件の判定のために一度に本文を取るメールの数
const SEARCH_BODY_LIMIT = 30;

// 検索結果一覧: チャット画面の検索ボタンから開かれる（すべて/宛先名/アドレス/件名/本文の5タブ）。設定と同じシート（Sheet。スマホは下から、PC は中央）で、
// 右上の × で検索全体を閉じる（README §14.7）。キーワードの欄の下にテキスト条件、その下に「詳細条件」（アドレス・ラベル・場所・方向など）をその場で展開する。
// フィルターの入口は設定だけ（2026-12-15 に検索のフィルターボタンを無くした）。
// メッセージ画面の検索は、このモーダルを経由せずメッセージ画面上部の検索バー（Ctrl+F風）で直接行う。
// 既に読み込み済みのデータ(allUniqueEmails/groupedEmails)のみを対象にしたクライアント側検索で、
// Gmailへの再取得は行わない。
export function SearchModal({ app }: { app: MailAppHook }) {
  const { modal, chatConfigs, checkInbox, checkArchive, checkSpam, checkTrash, checkSent, linkedAccounts } = app.state;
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
  // 場所は「詳細条件」の中で選ぶ（何も選ばなければすべての場所）。初期値から変えたら、語が無くてもそれだけで探せる
  const defaultBoxes = (): BoxKey[] => {
    const d = searchBoxDefaults({ inbox: checkInbox, archive: checkArchive, sent: checkSent, spam: checkSpam, trash: checkTrash });
    return (Object.keys(SEARCH_BOX_LABELS) as BoxKey[]).filter(k => d[k]);
  };
  const [boxes, setBoxes] = useState<BoxKey[]>(defaultBoxes);
  const boxesChanged = !sameBoxes(boxes, defaultBoxes());
  // タブごとに独立させず、検索モーダル内で共有するアカウント別の絞り込み（検索条件。宛先名/アドレス/件名/本文いずれの
  // 絞り込みにも同じ集合を使う）。開くたびに全アカウント表示（空）から始める
  // 自分のアドレスの選択（README §14.7。アカウントのチェックの代わり。主アドレス・sendAs・受信専用をアカウントをまたいで並べる）。
  // 選んだアドレスでメールを絞り、選んだアドレスのアカウントだけを探す。何も選ばなければすべて（lib/searchMarks.ts）
  const [addrFilter, setAddrFilter] = useState<string[]>([]);
  const addressOptions = searchAddressOptions(searchAccountList, (a) => app.actions.ownAddressesFor(a) as string[]);
  const activeAccounts = accountsForAddresses(addrFilter, addressOptions, searchAccountList);
  const accountFilter = activeAccounts.join(",");
  const isAccountFilterVisible = (acct?: string) => activeAccounts.some(a => a.toLowerCase() === (acct || mainEmail).toLowerCase());
  const addrOk = (e: Email) => addrFilter.length === 0 || matchesSelectedAddress(app.actions.ownContextOf(e).ownAddress, addrFilter);
  // すべてタブで各カテゴリー6件目以降を折りたたむかどうか（カテゴリーキーごと）
  const [expandedAllSections, setExpandedAllSections] = useState<Record<string, boolean>>({});
  // スター付き・重要・ラベルの条件（README §14.7。lib/searchMarks.ts）。件名・本文のメールの検索に効く。語が空でも条件だけで探せる
  const [marks, setMarks] = useState<SearchMarks>(EMPTY_SEARCH_MARKS);
  // 詳細条件の中のアドレス・ラベルの展開（押して開く）
  const [showAddrPicker, setShowAddrPicker] = useState(false);
  const [showLabelPicker, setShowLabelPicker] = useState(false);
  const marksOn = hasSearchMarks(marks);
  // 詳細条件（README §14.7。以前の Re:Mail 独自フィルターの条件。タブと共通の部品）。件名・本文のメールの検索に効く
  // テキスト条件（キーワードの欄の下）も、この条件セット1つの textRules（詳細条件として AND で効く。意味は以前の詳細条件の中のテキスト条件と同じ）
  const [advanced, setAdvanced] = useState<AdvancedCriteria>(EMPTY_ADVANCED);
  // 詳細条件の展開（検索の画面の中で開く）
  const [showAdvanced, setShowAdvanced] = useState(false);
  const set0: AdvancedSet = advanced.conditionSets[0] || {};
  const putSet0 = (next: AdvancedSet) => setAdvanced({ conditionSets: Object.keys(next).length > 0 ? [next] : [] });
  const textRules: TextRule[] = set0.textRules || [];
  const setTextRules = (r: TextRule[]) => { const next = { ...set0 }; if (r.length > 0) next.textRules = r; else delete next.textRules; putSet0(next); };
  // 検索は条件セット1つだけ（OR を使わない）。入力中の空の語は落として当てる
  const matchAdvanced = searchAdvanced(advanced);
  const advOn = hasAdvanced(matchAdvanced);
  // Gmail 本体で探すときの印（ラベルは上の「ラベル」、スター付き・重要は詳細条件の方。重複させない）
  const setForServer = matchAdvanced.conditionSets[0];
  const serverMarks: SearchMarks = { ...marks, starred: setForServer?.isStarred === true, important: setForServer?.isImportant === true };
  // 検索結果のメールの選択（アカウント＋ID。lib/searchSelection.ts）と、まとめて操作するときの画面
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
    setAddrFilter([]);
    setMarks(EMPTY_SEARCH_MARKS);
    setShowAddrPicker(false);
    setShowLabelPicker(false);
    setAdvanced(EMPTY_ADVANCED);
    setBoxes(defaultBoxes());
    setShowAdvanced(false);
    setSelected(new Set());
    setBulkPanel("none");
    searchedServerKeywordsRef.current.clear();
    const t = setTimeout(() => inputRef.current?.focus(), 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!active]);

  const kwLower = keyword.trim().toLowerCase();
  // 何かで探しているか（語か、スター付き・重要・ラベルの条件）
  // 「検索」を押せるかと、Gmail で探す式（同じ入力から決める。lib/searchQuery.ts）
  const serverPlan = planServerSearch({ keyword: kwLower, marks: serverMarks, set: setForServer, boxes, defaultBoxes: defaultBoxes() });
  const searching = serverPlan.enabled;
  // 詳細条件に合うか（そのメールの自分のアドレス・送ったメールかは、チャットへの分け方と同じ判定）
  const advOk = (e: Email) => addrOk(e) && (!advOn || emailMatchesAdvanced(e, matchAdvanced, mainEmail, app.actions.ownContextOf(e)));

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
    if (!kwLower && !marksOn && !advOn && !boxesChanged) return [];
    return allUniqueEmails.filter((e) => {
      if (kwLower && !(e.subject || "").toLowerCase().includes(kwLower)) return false;
      if (marksOn && !emailMatchesMarks(e, marks, mainEmail)) return false;
      if (!isAccountFilterVisible(e.accountId)) return false;
      return matchesBoxes(getSearchBoxInfo(e).key, boxes) && advOk(e);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allUniqueEmails, kwLower, boxes, accountFilter, emailRoomMap, chatConfigs, marks, advanced, addrFilter]);

  const bodyMatches = useMemo(() => {
    if (!kwLower) return [];
    return allUniqueEmails.filter((e) => {
      if (!(e.body || "").toLowerCase().includes(kwLower)) return false;
      if (marksOn && !emailMatchesMarks(e, marks, mainEmail)) return false;
      if (!isAccountFilterVisible(e.accountId)) return false;
      return matchesBoxes(getSearchBoxInfo(e).key, boxes) && advOk(e);
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allUniqueEmails, kwLower, boxes, accountFilter, emailRoomMap, chatConfigs, marks, advanced, addrFilter]);

  // 本文が要る詳細条件（本文の語・添付・返信・転送・形式）では、本文を取っていないメールは一致させない（README §11.1）。
  // ほかの絞り込み（語・印・アカウント・場所）に合う、本文を取っていないメールを新しい順に上限まで取りにいく（取れたら次の描画で判定される）
  const advBodyPending = useMemo(() => {
    if (!advOn) return [];
    const candidates = allUniqueEmails.filter(e => isAccountFilterVisible(e.accountId) && addrOk(e) && matchesBoxes(getSearchBoxInfo(e).key, boxes)
      && (!marksOn || emailMatchesMarks(e, marks, mainEmail))
      && (!kwLower || (e.subject || "").toLowerCase().includes(kwLower) || (e.snippet || "").toLowerCase().includes(kwLower) || !!e.partial));
    return emailsNeedingBodyForAdvanced(matchAdvanced, candidates, SEARCH_BODY_LIMIT);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allUniqueEmails, advanced, kwLower, boxes, accountFilter, marks, addrFilter]);

  // Gmail への検索と本文の取得は「検索」ボタン（か Enter）を押したときだけ行う（README §14.7。入力中は読み込み済みのメールを手元で絞るだけで、API は呼ばない）。
  // 探すのは選んだアドレスのアカウントだけ。語は件名と本文の検索式、ラベル・スター付き・重要は labelIds、詳細条件と場所はできるものを検索式に足す（serverPlan）。
  // 取り込んだメールには手元の判定をもう一度当てる。
  // 本文が要る詳細条件のときは、ほかの絞り込みに合う本文を取っていないメールを上限まで取る
  const [isServerSearching, setIsServerSearching] = useState(false);
  const runGmailSearch = async () => {
    if (isServerSearching) return;
    if (!serverPlan.enabled) return;
    const withMarks = hasSearchMarks(serverMarks);
    const search = (field: "subject" | "body") => app.actions.searchServerSide(keyword, field, activeAccounts, withMarks ? serverMarks : undefined, serverPlan.terms);
    setIsServerSearching(true);
    try {
      const jobs: Promise<unknown>[] = [];
      // 語があれば件名と本文の2回（ラベル・スター付き・重要があるときは本文の1回）、語が無ければ条件の式だけで1回
      if (kwLower && !withMarks) jobs.push(search("subject"), search("body"));
      else jobs.push(search("body"));
      if (advBodyPending.length > 0) jobs.push(app.actions.loadBodies(advBodyPending));
      await Promise.all(jobs);
    } finally {
      setIsServerSearching(false);
    }
  };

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

  // × ・外側・Esc：検索全体を閉じる（開いている選択シートの履歴も含めて一度に戻る）
  const handleClose = () => {
    const extra = menuHistory.discardAll();
    if (extra > 0) window.history.go(-(1 + extra)); else safeBack();
  };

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

  const renderRoomRow = (info: { room: RoomKeyStr; label: string; address: string | null }, primary: "label" | "address") => (
    <button
      key={info.room}
      onClick={() => handleOpenChat(info.room)}
      className="w-full text-left px-3 py-2.5 rounded hover:bg-hover transition border-b border-line last:border-0 flex items-center justify-between gap-2"
    >
      {primary === "label" ? (
        <>
          <span className="font-bold text-sm text-fg truncate"><HighlightText text={info.label} highlight={keyword} /></span>
          {info.address && <span className="text-xs text-faint truncate flex-shrink-0">{info.address}</span>}
        </>
      ) : (
        <>
          <span className="font-bold text-sm text-fg truncate"><HighlightText text={info.address || ""} highlight={keyword} /></span>
          <span className="text-xs text-faint truncate flex-shrink-0">{info.label}</span>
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
      <div key={key} className={`flex items-start gap-2 px-3 py-2.5 rounded hover:bg-hover transition border-b border-line last:border-0 ${isSel ? "bg-primary/20" : ""}`}>
      {/* 左端のチェック：付けたらアクションバーを出す（行を押すと今までどおりトークへ飛ぶ） */}
      <button type="button" role="checkbox" aria-checked={isSel} aria-label="このメールを選ぶ" onClick={() => { setSelected(prev => toggleKey(prev, key)); setBulkPanel("none"); }}
        className="flex-shrink-0 -my-1.5 -ml-2 w-11 h-11 flex items-center justify-center"><CheckMark state={isSel} /></button>
      <button
        onClick={() => { if (room) handleJumpToMessage(room, email.id, field); }}
        className="flex-1 min-w-0 text-left"
      >
        <div className="font-bold text-sm text-fg truncate">
          <HighlightText text={email.subject || "(件名なし)"} highlight={keyword} />
        </div>
        {email.body && (
          <div className="text-xs text-muted truncate mt-0.5">
            <HighlightText text={getBodySnippet(email.body)} highlight={keyword} />
          </div>
        )}
        <div className="flex flex-wrap gap-x-3 gap-y-0.5 mt-1 text-[11px] text-faint">
          <span className="truncate max-w-[150px]">{info?.label || (room ? app.actions.roomDisplayName(room) : "")}</span>
          {info?.address && <span className="truncate max-w-[150px]">{info.address}</span>}
          <span>{dateStr}</span>
          <span>{boxName}</span>
        </div>
      </button>
      </div>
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
        <div className="text-xs font-bold text-muted px-1 mb-1">{title} ({items.length}件)</div>
        <div className="bg-surface-2 rounded">
          {visibleItems.map(renderItem)}
          {hiddenCount > 0 && (
            <button
              onClick={() => setExpandedAllSections(prev => ({ ...prev, [key]: !isExpanded }))}
              className="w-full text-center py-2 text-xs font-bold text-primary hover:bg-surface transition border-t border-line"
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
    // ボタンは常にアイコン（文字／アイコンの切り替えは 2026-12-14 に廃止）
    const iconMode = true;
    const n = chosen.length;
    return (
      <div className="flex-shrink-0">
        <div className={`${ACTION_BAR_MSG_CONTAINER} border-t border-b-0 pb-2`}>
          <div className="w-full text-center text-[10px] text-primary font-bold py-0.5">{n}件選択中</div>
          <ActionBarButton label="全選択" icon={<SelectAllIcon className="w-4 h-4" />} iconMode={iconMode} disabled={keys.length === 0} onClick={() => setSelected(prev => toggleAllKeys(prev, keys))} />
          <ActionBarButton label="キャンセル" icon={<CloseIcon className="w-4 h-4" />} iconMode={iconMode} onClick={() => { setSelected(new Set()); setBulkPanel("none"); }} />
          <ActionBarButton label={allRead(chosen) ? "未読" : "既読"} icon={<ReadIcon className="w-4 h-4" />} count={n} iconMode={iconMode} onClick={() => runBulk(allRead(chosen) ? "unread" : "read")} />
          <ActionBarButton label={allStarred(chosen) ? "スター解除" : "スター"} icon={<StarIcon className="w-4 h-4" filled={allStarred(chosen)} />} count={n} iconMode={iconMode} onClick={() => runBulk(allStarred(chosen) ? "unstar" : "star")} />
          <ActionBarButton label="ラベル" icon={<LabelIcon className="w-4 h-4" />} count={n} iconMode={iconMode} onClick={() => setBulkPanel("labels")} />
          <ActionBarButton label="移動" icon={<FolderIcon className="w-4 h-4" />} count={n} iconMode={iconMode} onClick={() => setBulkPanel(p => (p === "move" ? "none" : "move"))} />
          <ActionBarButton label="アーカイブ" icon={<ArchiveIcon className="w-4 h-4" />} count={n} iconMode={iconMode} onClick={() => runBulk("archive")} />
          <ActionBarButton label="削除" icon={<TrashIcon className="w-4 h-4" />} count={n} iconMode={iconMode} danger onClick={() => setBulkPanel(p => (p === "delete" ? "none" : "delete"))} />
        </div>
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

  // 詳細条件の「指定あり」：アドレス・ラベル・場所（初期値から変えたとき）・テキスト条件以外の条件（テキスト条件はキーワードの下に出ている）
  const detailSet: AdvancedSet = { ...(matchAdvanced.conditionSets[0] || {}) };
  delete detailSet.textRules;
  const labelCount = Object.values(marks.labels).reduce((n, l) => n + l.length, 0);
  const detailOn = Object.keys(detailSet).length > 0 || boxesChanged || addrFilter.length > 0 || labelCount > 0;
  const detailSummary = [
    addrFilter.length > 0 ? `アドレス: ${addrFilter.join("・")}` : "",
    labelCount > 0 ? `ラベル${labelCount}件` : "",
    boxes.length === 0 ? "場所: すべて" : "",
    summarizeAdvancedSet({ ...detailSet, boxes }),
  ].filter(Boolean).join("、");
  const clearDetail = () => {
    putSet0(textRules.length > 0 ? { textRules } : {});
    setBoxes(defaultBoxes());
    setAddrFilter([]);
    setMarks(EMPTY_SEARCH_MARKS);
  };
  const expandRow = (label: string, value: string, open: boolean, onToggle: () => void) => (
    <button type="button" aria-expanded={open} onClick={onToggle}
      className="w-full flex items-center justify-between gap-2 min-h-tap px-3 rounded-xl bg-surface-2 text-sm text-fg-2 hover:bg-hover transition">
      <span className="font-bold">{label}</span>
      <span className="flex items-center gap-2 min-w-0 text-xs text-muted">
        <span className="truncate">{value}</span>
        <svg aria-hidden="true" viewBox="0 0 16 16" className={`w-4 h-4 flex-shrink-0 transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6l4 4 4-4" /></svg>
      </span>
    </button>
  );

  return (
    <SheetNavContext.Provider value={{ closeAll: handleClose }}>
    <Sheet page onClose={handleClose} label="検索" className="sm:max-w-2xl min-h-[60dvh]">
        <SheetHeader title="検索" />
        <div className="px-3 pb-2 border-b border-line flex items-center gap-2 flex-shrink-0">
          <input
            ref={inputRef}
            type="text"
            value={keyword}
            onChange={(e) => setKeyword(e.target.value)}
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void runGmailSearch(); } }}
            placeholder="キーワードを入力..."
            aria-label="キーワード"
            className={`${FIELD_INPUT} flex-1`}
          />
          {/* Gmail 本体への検索・本文の取得はこのボタン（か Enter）のときだけ。入力中は読み込み済みのメールを手元で絞るだけ */}
          <button type="button" onClick={() => { void runGmailSearch(); }} disabled={isServerSearching || !serverPlan.enabled}
            className="px-5 min-h-12 bg-primary text-white rounded-full text-sm font-bold hover:bg-primary-strong disabled:bg-active disabled:text-faint flex-shrink-0">
            {isServerSearching ? "検索中…" : "検索"}
          </button>
        </div>

        <div
          className="flex-1 overflow-y-auto overscroll-contain min-h-0"
          onScroll={(e) => {
            // 宛先・アドレス・件名・本文いずれも、まだ読み込んでいないチャットが残っていると
            // 検索対象に含まれないため、下までスクロールしたら追加読み込みする
            const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
            if (scrollHeight - Math.abs(scrollTop) - clientHeight < 50 && !app.state.isLoadingMoreChats && !app.state.chatStatusMessage) {
              app.actions.handleLoadMoreChats();
            }
          }}
        >
          {/* テキスト条件（キーワードの欄の下に常に置く。対象・含む／含まない・キーワード。詳細条件として AND で効く） */}
          <div className="px-3 pt-2">
            <TextRulesEditor rules={textRules} onChange={setTextRules} title="テキスト条件（件名・本文のメールの検索に AND でかかります）" />
          </div>

          {serverPlan.enabled && !serverPlan.narrowed && (
            <div className="px-4 pt-1.5 text-[11px] text-faint">この条件は Gmail の検索式にできません。「検索」は新しいメール（アカウントごとに50件まで）を取り込み、読み込み済みのメールと合わせて探します</div>
          )}

          {/* 詳細条件（その場で展開。アドレス・ラベル・場所・方向など。タブと共通の部品） */}
          <div className="px-3 py-2 border-b border-line">
            <div className="flex flex-wrap items-center gap-1.5">
              <Chip selected={detailOn} aria-expanded={showAdvanced} onClick={() => setShowAdvanced(v => !v)}>
                詳細条件（アドレス・ラベル・場所など）{detailOn && "・指定あり"} {showAdvanced ? "▲" : "▼"}
              </Chip>
              {!showAdvanced && <span className="text-faint text-[11px] truncate max-w-[60%]">{detailSummary}</span>}
            </div>
            {showAdvanced && (
              <div className="mt-3 space-y-3">
                {addressOptions.length > 1 && (
                  <div>
                    {expandRow("アドレス", addrFilter.length === 0 ? "すべて" : addrFilter.join("・"), showAddrPicker, () => setShowAddrPicker(v => !v))}
                    {showAddrPicker && (
                      <div className="mt-2 px-1">
                        <div className="flex flex-wrap gap-1.5">
                          <Chip selected={addrFilter.length === 0} onClick={() => setAddrFilter([])}>すべて</Chip>
                          {addressOptions.map(o => (
                            <Chip key={o.address} title={`${o.address}（${o.account}）`} selected={addrFilter.includes(o.address)}
                              onClick={() => setAddrFilter(prev => (prev.includes(o.address) ? prev.filter(a => a !== o.address) : [...prev, o.address]))}
                              className="truncate max-w-[220px]">{o.address}</Chip>
                          ))}
                        </div>
                        <div className="text-[11px] text-faint mt-1">選んだアドレスで受け取った・送ったメールだけを、そのアドレスのアカウントで探します</div>
                      </div>
                    )}
                  </div>
                )}
                {/* ラベル（アカウントごと。選んだアドレスのアカウントのラベルを出す。件名・本文のメールの検索に効く。スター付き・重要は下の条件の方） */}
                <div>
                  {expandRow("ラベル", labelCount > 0 ? `${labelCount}件` : "指定しない", showLabelPicker, () => setShowLabelPicker(v => !v))}
                  {showLabelPicker && (
                    <div className="mt-2 px-1 space-y-2 max-h-60 overflow-y-auto">
                      {searchAccountList.filter(a => isAccountFilterVisible(a)).map(acct => {
                        const st = app.state.labelsByAccount[acct];
                        const list = selectableLabels(st?.labels || []);
                        const picked = Object.entries(marks.labels).find(([k]) => k.toLowerCase() === acct.toLowerCase())?.[1] || [];
                        return (
                          <div key={acct}>
                            {searchAccountList.length > 1 && <div className="text-[11px] text-faint mb-0.5 truncate">{acct}</div>}
                            {st?.status === "loading" && list.length === 0 ? <div className="text-[11px] text-faint">ラベルを読み込んでいます…</div>
                              : (st?.status === "error" || st?.status === "reauth") && list.length === 0 ? <div className="text-[11px] text-danger-fg">ラベルを読み込めませんでした</div>
                              : <LabelChoiceList labels={list} stateOf={(id) => (picked.includes(id) ? "all" : "none")} onToggle={(id) => setMarks(m => toggleSearchLabel(m, acct, id))} />}
                          </div>
                        );
                      })}
                      <div className="text-[11px] text-faint">選んだラベルがすべて付いたメールを探します。ラベルを選んだアカウントのメールだけが対象です（アドレスを選ぶと、そのアカウントのラベルだけを出します）。</div>
                    </div>
                  )}
                </div>
                {/* 条件セット1つ（場所も中。OR は出さない。テキスト条件は上のキーワードの下、受け取ったアドレスは上のアドレスで選ぶ） */}
                <ConditionSetForm value={{ ...set0, boxes }} showText={false} placesNote="選ばなければすべての場所。初めは一覧に出している場所とアーカイブ"
                  onChange={({ boxes: b, ...rest }) => { setBoxes((b || []) as BoxKey[]); putSet0(rest); }} />
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="text-[11px] text-faint flex-1 min-w-[12rem]">詳細条件は件名・本文のメールの検索にかかります（宛先名・アドレスのチャットの検索にはかかりません）</div>
                  {detailOn && <Button variant="secondary" size="sm" onClick={clearDetail}>詳細条件を消す</Button>}
                </div>
              </div>
            )}
          </div>

          <div className="sticky top-0 z-10 bg-app border-b border-line">
            <div className="flex gap-1.5 px-3 pt-2 overflow-x-auto scrollbar-none">
              {TABS.map(([tab, label]) => (
                <Chip key={tab} selected={activeTab === tab} onClick={() => setActiveTab(tab)} className="mb-2">{label}</Chip>
              ))}
            </div>
            <div className="flex flex-wrap gap-1.5 px-3 pb-2">
              <Chip selected={sortOrder === "newest"} onClick={() => setSortOrder("newest")}>新しい順</Chip>
              <Chip selected={sortOrder === "oldest"} onClick={() => setSortOrder("oldest")}>古い順</Chip>
              {showKanaSort && <Chip selected={sortOrder === "kana"} onClick={() => setSortOrder("kana")}>あいうえお順</Chip>}
            </div>
          </div>

          <div className="p-3">
          {!searching && (
            <div className="text-center text-sm text-faint py-10">キーワード・テキスト条件を入れるか、詳細条件（アドレス・ラベル・場所など）を選んでください</div>
          )}
          {searching && isServerSearching && (
            <div className="text-center text-xs text-primary font-bold pt-2 pb-1 animate-pulse">Gmail全体から検索中...</div>
          )}
          {searching && noResults && !isServerSearching && (
            <div className="text-center text-sm text-faint py-10">見つかりませんでした</div>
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
            <div className="bg-surface-2 rounded">{sortedRecipients.map(r => renderRoomRow(r, "label"))}</div>
          )}
          {searching && activeTab === "address" && (
            <div className="bg-surface-2 rounded">{sortedAddresses.map(r => renderRoomRow(r, "address"))}</div>
          )}
          {searching && activeTab === "subject" && (
            <div className="bg-surface-2 rounded">{sortedSubjects.map(e => renderEmailRow(e, "subject"))}</div>
          )}
          {searching && activeTab === "body" && (
            <div className="bg-surface-2 rounded">{sortedBodies.map(e => renderEmailRow(e, "body"))}</div>
          )}
          {searching && app.state.isLoadingMoreChats && (
            <div className="flex justify-center py-2">
              <span className="text-xs text-primary animate-pulse">読み込み中...</span>
            </div>
          )}
          {searching && !app.state.isLoadingMoreChats && app.state.chatStatusMessage && (
            <div className="flex justify-center py-2">
              <span className="text-xs text-faint">{app.state.chatStatusMessage}</span>
            </div>
          )}
          </div>
        </div>
        {/* 選んだメールがあるときだけ、下部のアクションバー */}
        {chosen.length > 0 && renderBulkBar()}
      {/* 移動先（選ぶとそのまま移す。主ボタンが無いので、フッターのボタンは置かない。← で検索に戻る） */}
      <SubSheet open={bulkPanel === "move" && chosen.length > 0} onClose={() => setBulkPanel("none")} label="移動先">
          {([["INBOX", "受信箱"], ["ARCHIVE", "アーカイブ"], ["SPAM", "迷惑メール"], ["TRASH", "ゴミ箱"]] as const).map(([d, label]) => (
            <button key={d} type="button" onClick={() => runBulk("move", d)}
              className="w-full flex items-center justify-between min-h-tap px-3 rounded-xl text-left text-sm text-fg-2 hover:bg-hover">
              <span>{label}</span><span className="text-xs text-faint">{bulkCount(bulkTargets("move", chosen, mainEmail, d))}件</span>
            </button>
          ))}
          {/* 送信済みのメールは移動できない（isActionBoxRestricted。アーカイブ・削除はできる）。すべて0件で理由が分からなかったため書く（2026-12-15） */}
          {chosen.some(e => getFindBarBoxKey(e) === "sent") && <div className="px-3 pt-1 text-xs text-muted">送信済みのメールは移動できないため、件数に入りません（アーカイブ・削除はできます）。</div>}
      </SubSheet>
      {/* 削除の確認（キャンセルは左下、削除するは右下） */}
      <SubSheet open={bulkPanel === "delete" && chosen.length > 0} onClose={() => setBulkPanel("none")} label="削除の確認"
        footer={<SheetFooter onCancel={() => setBulkPanel("none")}><Button variant="danger" onClick={() => runBulk("delete")}>削除する</Button></SheetFooter>}>
          {/* 送信済みのメールも 2026-12-14 から削除できる（isActionBoxRestricted）。対象外はゴミ箱のメールだけ */}
          <div className="text-sm text-fg-2">{bulkCount(bulkTargets("delete", chosen, mainEmail))}件をゴミ箱へ移します（ゴミ箱のメールは対象外）。よろしいですか？</div>
      </SubSheet>
      {/* 選んだメールのラベル（トークの「ラベル」と同じ中身。LabelEditor。キャンセルは左下、適用は右下） */}
      <SubSheet open={bulkPanel === "labels" && chosen.length > 0} onClose={() => setBulkPanel("none")} label="ラベル" bare>
        <LabelEditor app={app} emails={chosen.filter(e => !e.id.startsWith("fake-"))} inSheet onApplied={() => { setBulkPanel("none"); setSelected(new Set()); }} onCancel={() => setBulkPanel("none")} />
      </SubSheet>
    </Sheet>
    </SheetNavContext.Provider>
  );
}
