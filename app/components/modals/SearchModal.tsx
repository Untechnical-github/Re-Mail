import { useState, useRef, useEffect, useMemo } from "react";
import { HighlightText, ActionBarButton, SelectedCountLabel, ACTION_BAR_COVER, ACTION_BAR_ICON, SelectAllIcon, ReadIcon, StarIcon, LabelIcon, FolderIcon, ArchiveIcon, TrashIcon, PinIcon, EditIcon, SpamIcon, ForwardArrowIcon, ReplyArrowIcon } from "../ui";
import { searchBoxDefaults } from "../../lib/visibleBoxes";
import { keysOf, type RoomKeyStr } from "../../lib/roomKey";
import { mailIdentity } from "../../lib/historySync";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { Email } from "../../types/email";
import { type BoxKey, SEARCH_BOX_LABELS, getSearchBoxInfo, LabelChoiceList } from "./shared";
import { EMPTY_SEARCH_MARKS, emailMatchesMarks, hasSearchMarks, toggleSearchLabel, searchAddressOptions, accountsForAddresses, matchesSelectedAddress, type SearchMarks } from "../../lib/searchMarks";
import { selectableLabels } from "../../lib/gmailLabels";
import { getFindBarBoxKey } from "../../lib/filterMatch";
import { EMPTY_ADVANCED, MAX_KEYWORD_CHARS, searchBoxesWithSent, emailMatchesAdvanced, emailsNeedingBodyForAdvanced, hasAdvanced, matchesBoxes, sameBoxes, searchAdvanced, summarizeAdvancedSet, type AdvancedCriteria, type AdvancedSet } from "../../lib/advancedConditions";
import { allRead, allStarred, bulkCount, bulkTargets, selectedEmails, toggleAllKeys, toggleKey, selectionKind, canToggleKind, singleMail, singleRoom, type MoveTarget, type SearchBulkAction } from "../../lib/searchSelection";
import { ConditionSetForm, DetailConditions, KeywordFields } from "./AdvancedConditionsEditor";
import { planServerSearch, targetQueryTerm } from "../../lib/searchQuery";
import { SEARCH_TARGETS, SEARCH_TARGET_LABELS, SEARCH_MODE_LABELS, isRoomSection, sectionTitle, searchSections, roomMatchesSection, emailMatchesSection, pressSearch, backToConditions, type AppliedSearch, type SearchMode, type SearchTarget, type SearchView } from "../../lib/searchRun";
import { BlockOptions, DEFAULT_BLOCK_CHOICE, type BlockChoice } from "./shared";
import { BLOCK_DESTINATION_LABELS } from "../../lib/gmailSettings";
import { LabelEditor } from "./LabelEditModal";
import { Button, CheckMark, Chip, FIELD_INPUT, Select, Sheet, SheetFooter, SheetHeader, SheetNavContext, SubSheet } from "../kit";
import { ComposeNewChatModal } from "./ComposeNewChatModal";
import { menuHistory } from "../../lib/menuHistory";
import { blockableAddress, canBlockAny } from "../../lib/chatBlock";

type SearchSort = "newest" | "oldest" | "kana";
// 詳細条件の判定のために一度に本文を取るメールの数
const SEARCH_BODY_LIMIT = 30;

// 検索結果一覧: チャット画面の検索ボタンから開かれる。設定と同じシート（Sheet。スマホは下から、PC は中央）で、
// 右上の × で検索全体を閉じる（README §14.7）。キーワードの欄1つ、その下に対象と含む／含まないの選択1つ、その下に「詳細条件」（アドレス・ラベル・場所・方向など）。
// 結果は検索ボタン（か Enter）を押した時点の条件だけで出す（lib/searchRun.ts）。フィルターの入口は設定だけ（2026-12-15 に検索のフィルターボタンを無くした）。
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
  // 対象（すべて／相手の名前／…）と含む／含まない。キーワードが空のときは効かない（詳細条件だけで探す）
  const [target, setTarget] = useState<SearchTarget>("all");
  const [mode, setMode] = useState<SearchMode>("contains");
  // 検索ボタン（か Enter）を押した時点の条件。結果はこれだけで決まり、押すまで（開いた直後も）出さない。押した後に入力を変えても、次に押すまで変わらない
  const [applied, setApplied] = useState<AppliedSearch | null>(null);
  const [sortOrder, setSortOrder] = useState<SearchSort>("newest");
  // 場所の絞り込みの初期値は、表示中の場所にアーカイブを足したもの（アーカイブしたチャットは検索から開くため。visibleBoxes.ts の searchBoxDefaults）
  // 場所は「詳細条件」の中で選ぶ（何も選ばなければすべての場所）。初期値から変えたら、語が無くてもそれだけで探せる
  // 場所の選択肢に送信済みは無い（方向で選ぶ）。初期値のまま探すときだけ、一覧に出している送信済みも含める（searchBoxesWithSent）
  const defaultBoxesAll = (): BoxKey[] => {
    const d = searchBoxDefaults({ inbox: checkInbox, archive: checkArchive, sent: checkSent, spam: checkSpam, trash: checkTrash });
    return (Object.keys(SEARCH_BOX_LABELS) as BoxKey[]).filter(k => d[k]);
  };
  const defaultBoxes = (): BoxKey[] => defaultBoxesAll().filter(k => k !== "sent");
  const [boxes, setBoxes] = useState<BoxKey[]>(defaultBoxes);
  const boxesChanged = !sameBoxes(boxes, defaultBoxes());
  const searchBoxes = searchBoxesWithSent(boxes, defaultBoxes(), checkSent) as BoxKey[];
  // 自分のアドレスの選択（README §14.7。アカウントのチェックの代わり。主アドレス・sendAs・受信専用をアカウントをまたいで並べる）。
  // 選んだアドレスでメールを絞り、選んだアドレスのアカウントだけを探す。何も選ばなければすべて（lib/searchMarks.ts）。開くたびに空から始める
  const [addrFilter, setAddrFilter] = useState<string[]>([]);
  const addressOptions = searchAddressOptions(searchAccountList, (a) => app.actions.ownAddressesFor(a) as string[]);
  // 各区分で6件目以降を折りたたむかどうか（区分ごと）
  const [expandedAllSections, setExpandedAllSections] = useState<Record<string, boolean>>({});
  // ラベルの条件（README §14.7。lib/searchMarks.ts）。件名・本文のメールの検索に効く。語が空でも条件だけで探せる
  const [marks, setMarks] = useState<SearchMarks>(EMPTY_SEARCH_MARKS);
  // 詳細条件の中のアドレス・ラベルの展開（押して開く）
  const [showAddrPicker, setShowAddrPicker] = useState(false);
  const [showLabelPicker, setShowLabelPicker] = useState(false);
  // 詳細条件（README §14.7。以前の Re:Mail 独自フィルターの条件。タブと共通の部品）。テキスト条件は無い（キーワードの欄と対象の選択が代わり）
  const [advanced, setAdvanced] = useState<AdvancedCriteria>(EMPTY_ADVANCED);
  // 画面は条件（キーワード・対象・詳細条件。詳細条件も常に表示）と結果専用画面の2つ。検索ボタンで結果へ、← とブラウザバックで条件へ、× で閉じる（lib/searchRun.ts）
  const [view, setView] = useState<SearchView>("conditions");
  const set0: AdvancedSet = advanced.conditionSets[0] || {};
  const putSet0 = (next: AdvancedSet) => setAdvanced({ conditionSets: Object.keys(next).length > 0 ? [next] : [] });
  // 検索は条件セット1つだけ（OR を使わない）
  const matchAdvanced = searchAdvanced(advanced);
  // Gmail 本体で探すときの印（ラベルは上の「ラベル」、スター付き・重要は詳細条件の方。重複させない）
  const setForServer = matchAdvanced.conditionSets[0];
  const serverMarks: SearchMarks = { ...marks, starred: setForServer?.isStarred === true, important: setForServer?.isImportant === true };
  // 検索結果のメールの選択（アカウント＋ID。lib/searchSelection.ts）と、まとめて操作するときの画面
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkPanel, setBulkPanel] = useState<"none" | "move" | "delete" | "labels" | "rename" | "archive" | "block">("none");
  // 選んだチャット（アドレス・名前の結果。RoomKeyStr）。メールと混ぜて選ばない（最初に選んだ種類で固定。lib/searchSelection.ts の selectionKind）
  const [selectedRooms, setSelectedRooms] = useState<Set<string>>(new Set());
  const [renameValue, setRenameValue] = useState("");
  // ブロックの行き先・これまでのメールも対象にするか（確認を開くたびに既定へ戻す）
  const [blockChoice, setBlockChoice] = useState<BlockChoice>(DEFAULT_BLOCK_CHOICE);

  const inputRef = useRef<HTMLInputElement>(null);

  // 転送の宛先選択（検索のシートの上に重ねる画面。開いている間は履歴を1つ積み、ブラウザバックは ← と同じ）
  const [forwardMsg, setForwardMsg] = useState<Email | null>(null);
  useEffect(() => {
    if (!forwardMsg) return;
    return menuHistory.enter(() => setForwardMsg(null));
  }, [!!forwardMsg]);
  // 検索を閉じたら転送の画面も閉じる
  useEffect(() => { if (!active) setForwardMsg(null); }, [!!active]);

  // 条件の画面へ戻る（← とブラウザバック共通）。結果の選択は外す（アクションバーは結果専用画面にだけある）
  const leaveResults = () => {
    setView(v => backToConditions({ view: v }).view);
    setSelected(new Set());
    setSelectedRooms(new Set());
    setBulkPanel("none");
  };
  // 結果専用画面にいる間は履歴を1つ積む（ブラウザバックは ← と同じ＝条件の画面へ。app/lib/menuHistory.ts）
  useEffect(() => {
    if (view !== "results") return;
    return menuHistory.enter(() => leaveResults());
  }, [view]);

  // モーダルが開いた瞬間に入力を初期化し（結果は出さない）、入力欄にフォーカスする
  useEffect(() => {
    if (!active) return;
    setKeyword("");
    setTarget("all");
    setMode("contains");
    setApplied(null);
    setView("conditions");
    setSortOrder("newest");
    setExpandedAllSections({});
    setAddrFilter([]);
    setMarks(EMPTY_SEARCH_MARKS);
    setShowAddrPicker(false);
    setShowLabelPicker(false);
    setAdvanced(EMPTY_ADVANCED);
    setBoxes(defaultBoxes());
    setSelected(new Set());
    setSelectedRooms(new Set());
    setBulkPanel("none");
    const t = setTimeout(() => inputRef.current?.focus({ preventScroll: true }), 50);
    return () => clearTimeout(t);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [!!active]);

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

  // 条件1つ分の見方（探すアカウント・自分のアドレス・詳細条件）。入力中の条件（draft）にも、押した時点の条件（applied）にも使う
  const makeScope = (c: Pick<AppliedSearch, "addrFilter" | "advanced">) => {
    const accounts = accountsForAddresses(c.addrFilter, addressOptions, searchAccountList);
    const visible = (acct?: string) => accounts.some(a => a.toLowerCase() === (acct || mainEmail).toLowerCase());
    const addrOk = (e: Email) => c.addrFilter.length === 0 || matchesSelectedAddress(app.actions.ownContextOf(e).ownAddress, c.addrFilter);
    const on = hasAdvanced(c.advanced);
    // 詳細条件に合うか（そのメールの自分のアドレス・送ったメールかは、チャットへの分け方と同じ判定）
    const advOk = (e: Email) => addrOk(e) && (!on || emailMatchesAdvanced(e, c.advanced, mainEmail, app.actions.ownContextOf(e)));
    return { accounts, visible, addrOk, advOk };
  };
  const kwLower = keyword.trim().toLowerCase();
  // 入力中の条件（検索ボタンを押したときに結果の条件になる。ボタンを押せるかと Gmail で探す式もここから決める）
  const draft: AppliedSearch = { keyword: keyword.trim(), target, mode, advanced: matchAdvanced, marks, addrFilter, boxes: searchBoxes };
  const draftScope = makeScope(draft);
  const activeAccounts = draftScope.accounts;
  const isAccountFilterVisible = draftScope.visible;
  // Gmail の検索式（lib/searchQuery.ts）。語を件名・本文の検索に使うのは「含む」で対象がすべて・件名・本文のときだけ。
  // 差出人・宛先は from:/to: の式にし、相手の名前・アドレスと「含まない」は語を Gmail に送らない（手元の判定だけ）
  const serverKeyword = mode === "contains" && (target === "all" || target === "subject" || target === "body") ? keyword.trim() : "";
  const targetTerm = targetQueryTerm(target, mode, keyword);
  const basePlan = planServerSearch({ keyword: serverKeyword, marks: serverMarks, set: setForServer, boxes: searchBoxes, defaultBoxes: defaultBoxesAll() });
  const serverPlan = { enabled: basePlan.enabled || !!targetTerm, terms: [basePlan.terms, targetTerm].filter(Boolean).join(" "), narrowed: basePlan.narrowed || !!targetTerm };
  // 「検索」を押せるか：語があるか、詳細条件（ラベル・場所・方向など）がある
  const canSearch = !!kwLower || serverPlan.enabled;

  // 押した時点の条件から出す結果（押すまで null）。区分ごとのチャット／メール
  const results = useMemo(() => {
    if (!applied) return null;
    const kw = applied.keyword.toLowerCase();
    const sc = makeScope(applied);
    const marksOn = hasSearchMarks(applied.marks);
    const sections = searchSections(applied.target, applied.mode, kw !== "");
    return sections.map(sec => ({
      key: sec,
      title: sectionTitle(sec, kw !== ""),
      rooms: isRoomSection(sec) ? roomInfos.filter(r => roomMatchesSection(r, sec, applied.mode, kw) && sc.visible(r.accountEmail)) : [],
      emails: isRoomSection(sec) ? [] : allUniqueEmails.filter((e) => {
        if (!emailMatchesSection(e, sec, applied.mode, kw)) return false;
        if (marksOn && !emailMatchesMarks(e, applied.marks, mainEmail)) return false;
        if (!sc.visible(e.accountId)) return false;
        return matchesBoxes(getSearchBoxInfo(e).key, applied.boxes) && sc.advOk(e);
      }),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied, allUniqueEmails, roomInfos, emailRoomMap, chatConfigs]);

  // 本文が要る詳細条件（本文の語・添付・返信・転送・形式）では、本文を取っていないメールは一致させない（README §11.1）。
  // 検索ボタンを押したとき、ほかの絞り込みに合う本文を取っていないメールを新しい順に上限まで取りにいく（取れたら次の描画で判定される）
  const pendingBodiesFor = (c: AppliedSearch): Email[] => {
    if (!hasAdvanced(c.advanced)) return [];
    const sc = makeScope(c);
    const kw = c.keyword.toLowerCase();
    const candidates = allUniqueEmails.filter(e => sc.visible(e.accountId) && sc.addrOk(e) && matchesBoxes(getSearchBoxInfo(e).key, c.boxes)
      && (!hasSearchMarks(c.marks) || emailMatchesMarks(e, c.marks, mainEmail))
      && (!kw || c.mode === "not_contains" || (e.subject || "").toLowerCase().includes(kw) || (e.snippet || "").toLowerCase().includes(kw) || (e.from || "").toLowerCase().includes(kw) || (e.to || "").toLowerCase().includes(kw) || !!e.partial));
    return emailsNeedingBodyForAdvanced(c.advanced, candidates, SEARCH_BODY_LIMIT);
  };

  // 検索ボタン（か Enter）：押した時点の条件を結果にし、結果専用画面へ進む（lib/searchRun.ts の pressSearch）。入力中・対象や詳細条件を変えている間は結果を更新しない。
  // Gmail への検索と本文の取得もここだけ（README §14.7。API は入力中に呼ばない）。探すのは選んだアドレスのアカウントだけ。
  // 語は件名と本文の検索式、ラベル・スター付き・重要は labelIds、詳細条件と場所はできるものを検索式に足す（serverPlan）。取り込んだメールには手元の判定をもう一度当てる
  const [isServerSearching, setIsServerSearching] = useState(false);
  const runSearch = async () => {
    if (isServerSearching || !canSearch) return;
    const next = pressSearch({ applied, view }, draft, canSearch);
    setApplied(next.applied);
    setView(next.view);
    setExpandedAllSections({});
    const pending = pendingBodiesFor(draft);
    if (!serverPlan.enabled && pending.length === 0) return;
    const withMarks = hasSearchMarks(serverMarks);
    const search = (field: "subject" | "body") => app.actions.searchServerSide(serverKeyword, field, activeAccounts, withMarks ? serverMarks : undefined, serverPlan.terms);
    setIsServerSearching(true);
    try {
      const jobs: Promise<unknown>[] = [];
      // 語があれば件名と本文の2回（ラベル・スター付き・重要があるときは本文の1回）、語が無ければ条件の式だけで1回
      if (serverPlan.enabled) {
        if (serverKeyword && !withMarks) jobs.push(search("subject"), search("body"));
        else jobs.push(search("body"));
      }
      if (pending.length > 0) jobs.push(app.actions.loadBodies(pending));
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

  // あいうえお順はチャットの一覧のときだけ（メールの一覧では新しい順として扱う）
  const showKanaSort = !!results && results.length > 0 && results.every(r => isRoomSection(r.key));
  const emailSortOrder: "newest" | "oldest" = sortOrder === "kana" ? "newest" : sortOrder;
  const shownSections = (results || []).map(r => ({
    ...r,
    rooms: sortRooms(r.rooms, showKanaSort ? sortOrder : emailSortOrder),
    emails: sortEmailsByDate(r.emails, emailSortOrder),
  }));
  // 結果の強調・抜粋に使う語（押した時点の語。「含まない」では強調しない）
  const hlWord = applied && applied.mode === "contains" ? applied.keyword : "";
  const hlLower = hlWord.toLowerCase();

  const getBodySnippet = (body: string) => {
    const idx = hlLower ? body.toLowerCase().indexOf(hlLower) : -1;
    if (idx === -1) return body.slice(0, 60).replace(/\s+/g, " ");
    const start = Math.max(0, idx - 20);
    const end = Math.min(body.length, idx + hlLower.length + 40);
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
    jumpToSearchResult(room, msgId, hlWord, field);
  };

  // 選んだものの種類（チャットかメール。最初に選んだ種類で固定し、もう一方のチェックは押せない）
  const kind = selectionKind(selectedRooms.size, selected.size);
  const renderRoomRow = (info: { room: RoomKeyStr; label: string; address: string | null }, primary: "label" | "address") => {
    const isSel = selectedRooms.has(info.room);
    const canCheck = canToggleKind(kind, "room");
    return (
    <div key={info.room} className={`flex items-center gap-2 pl-3 border-b border-line last:border-0 hover:bg-hover transition ${isSel ? "bg-primary/20" : ""}`}>
    {/* 左端のチェック：付けたらチャットのアクションバーを出す（行を押すと今までどおりそのチャットを開く）。メールを選んでいる間は押せない */}
    <button type="button" role="checkbox" aria-checked={isSel} aria-disabled={!canCheck} disabled={!canCheck} aria-label="このチャットを選ぶ"
      title={canCheck ? undefined : "メールを選んでいる間はチャットを選べません"}
      onClick={() => { setSelectedRooms(prev => toggleKey(prev, info.room)); setBulkPanel("none"); }}
      className={`flex-shrink-0 -ml-2 w-11 h-11 flex items-center justify-center ${canCheck ? "" : "opacity-30"}`}><CheckMark state={isSel} /></button>
    <button
      onClick={() => handleOpenChat(info.room)}
      className="flex-1 min-w-0 text-left py-2.5 pr-3 rounded flex items-center justify-between gap-2"
    >
      {primary === "label" ? (
        <>
          <span className="font-bold text-sm text-fg truncate"><HighlightText text={info.label} highlight={hlWord} /></span>
          {info.address && <span className="text-xs text-faint truncate flex-shrink-0">{info.address}</span>}
        </>
      ) : (
        <>
          <span className="font-bold text-sm text-fg truncate"><HighlightText text={info.address || ""} highlight={hlWord} /></span>
          <span className="text-xs text-faint truncate flex-shrink-0">{info.label}</span>
        </>
      )}
    </button>
    </div>
    );
  };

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
      <button type="button" role="checkbox" aria-checked={isSel} aria-disabled={!canToggleKind(kind, "mail")} disabled={!canToggleKind(kind, "mail")} aria-label="このメールを選ぶ"
        title={canToggleKind(kind, "mail") ? undefined : "チャットを選んでいる間はメールを選べません"}
        onClick={() => { setSelected(prev => toggleKey(prev, key)); setBulkPanel("none"); }}
        className={`flex-shrink-0 -my-1.5 -ml-2 w-11 h-11 flex items-center justify-center ${canToggleKind(kind, "mail") ? "" : "opacity-30"}`}><CheckMark state={isSel} /></button>
      <button
        onClick={() => { if (room) handleJumpToMessage(room, email.id, field); }}
        className="flex-1 min-w-0 text-left"
      >
        <div className="font-bold text-sm text-fg truncate">
          <HighlightText text={email.subject || "(件名なし)"} highlight={hlWord} />
        </div>
        {email.body && (
          <div className="text-xs text-muted truncate mt-0.5">
            <HighlightText text={getBodySnippet(email.body)} highlight={hlWord} />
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

  // 区分が複数あるとき: 各区分5件までは表示し、6件目以降は「もっと見る」で折りたたむ
  const ALL_TAB_COLLAPSE_LIMIT = 5;
  const renderSection = <T,>(key: string, title: string, items: T[], renderItem: (item: T) => React.ReactNode, collapse: boolean) => {
    if (items.length === 0) return null;
    const isExpanded = !collapse || !!expandedAllSections[key];
    const visibleItems = isExpanded ? items : items.slice(0, ALL_TAB_COLLAPSE_LIMIT);
    const hiddenCount = collapse ? items.length - ALL_TAB_COLLAPSE_LIMIT : 0;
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

  // 表示中のメール（いまの結果の全区分。重なりは1つ）
  const visibleEmails: Email[] = (() => {
    const list = shownSections.flatMap(r => r.emails);
    const seen = new Set<string>();
    return list.filter(e => { const k = mailIdentity(e, mainEmail); if (seen.has(k)) return false; seen.add(k); return true; });
  })();
  const chosenMails = selectedEmails(selected, allUniqueEmails, mainEmail);
  // 選んだチャット（まだ結果にあるもの）と、そのチャットに表示されているメール（チャットの操作の対象。一覧のアクションバーと同じ getActionableEmails）
  const chosenRooms = [...selectedRooms] as RoomKeyStr[];
  const roomEmails: Email[] = kind === "room" ? app.actions.getActionableEmails(chosenRooms, "chat") : [];
  // 移動・削除・既読の対象のメール（チャットを選んだときはそのチャットのメール）
  const chosen: Email[] = kind === "room" ? roomEmails : chosenMails;
  const isGroupRoom = (r: RoomKeyStr) => !!chatConfigs[r]?.isGroup;
  const allGroups = chosenRooms.length > 0 && chosenRooms.every(isGroupRoom);
  const allPinned = chosenRooms.length > 0 && chosenRooms.every(r => !!chatConfigs[r]?.isPinned);
  const allArchived = chosenRooms.length > 0 && chosenRooms.every(r => app.actions.isArchivedRoom(r));
  const oneMail = singleMail(kind, chosenMails);
  const oneRoom = singleRoom(kind, chosenRooms);
  const clearSelection = () => { setSelected(new Set()); setSelectedRooms(new Set()); setBulkPanel("none"); };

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
    clearSelection();
  };

  // チャットへの操作（一覧のアクションバーと同じ意味。確認が要るものは下のシート。検索結果を閉じずに行う）
  const runRoomAction = (act: "pin" | "unpin" | "archive" | "unarchive" | "block" | "deleteGroups") => {
    if (act === "pin" || act === "unpin") chosenRooms.forEach(r => app.actions.updateChatConfigByRoomKey(r, { isPinned: act === "pin" }));
    else if (act === "archive") void app.actions.archiveChats(chosenRooms);
    else if (act === "unarchive") void app.actions.unarchiveChats(chosenRooms);
    else if (act === "block") void app.actions.blockChats(chosenRooms.filter(r => blockableAddress(r, isGroupRoom(r), app.actions.getRoomAddress(r)) !== null), blockChoice);
    else chosenRooms.forEach(r => app.actions.deleteChatConfigByRoomKey(r));
    clearSelection();
  };
  const runRoomRead = () => {
    const read = !allRead(roomEmails);
    // アカウントごとに送る（bulkTargets が既にその状態のメールを外す）
    bulkTargets(read ? "read" : "unread", roomEmails, mainEmail).forEach((ids, account) => app.actions.applyReadToIds(ids, read, account));
    clearSelection();
  };
  // 返信・転送：メール1件のときだけ。転送は宛先選択の画面（トークのアクションバーと同じ）、返信はそのメールのチャットを開いて返信先に決める
  // 検索のシートの上に重ねる（検索の条件・結果はそのまま。← で検索へ、× で検索ごと閉じる）
  const forwardOne = () => { if (oneMail) setForwardMsg(oneMail); };
  const replyOne = () => {
    if (!oneMail) return;
    const room = emailRoomMap.get(mailIdentity(oneMail, mainEmail));
    if (!room) { app.actions.showErrorToast("このメールのチャットが見つかりません。検索し直してから、もう一度返信してください。"); return; }
    app.actions.setPendingReply({ room, msg: oneMail });
    handleJumpToMessage(room, oneMail.id, "subject");
  };

  // 一覧・トークと同じ部品のアクションバー。並び順の行の上にぴったり重ねて出す（結果の位置は動かない。はみ出す分は横にスクロール）
  const renderBulkBar = () => {
    const isRoom = kind === "room";
    // 全選択は選んでいる種類の、表示中のものすべて
    const keys = isRoom ? shownSections.flatMap(r => r.rooms.map(i => i.room as string)) : visibleEmails.map(e => mailIdentity(e, mainEmail));
    const uniqueKeys = [...new Set(keys)];
    const n = isRoom ? chosenRooms.length : chosenMails.length;
    const roomEmailsN = chosen.length;
    return (
      <div className={ACTION_BAR_COVER}>
          <SelectedCountLabel n={n} />
          <ActionBarButton plain label="全選択" icon={<SelectAllIcon className={ACTION_BAR_ICON} />} disabled={uniqueKeys.length === 0}
            onClick={() => (isRoom ? setSelectedRooms(prev => toggleAllKeys(prev, uniqueKeys)) : setSelected(prev => toggleAllKeys(prev, uniqueKeys)))} />
          {isRoom ? (
            <>
              {/* チャット：一覧のアクションバーと同じ並び（名前変更は1件、ブロックは個人チャット） */}
              <ActionBarButton plain label="名前変更" icon={<EditIcon className={ACTION_BAR_ICON} />} disabled={!oneRoom} onClick={() => { if (oneRoom) { setRenameValue(app.actions.roomDisplayName(oneRoom as RoomKeyStr)); setBulkPanel("rename"); } }} />
              <ActionBarButton label={allRead(roomEmails) ? "未読" : "既読"} icon={<ReadIcon className={ACTION_BAR_ICON} />} count={n} disabled={roomEmailsN === 0} onClick={runRoomRead} />
              <ActionBarButton label={allPinned ? "ピン解除" : "ピン留め"} icon={<PinIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => runRoomAction(allPinned ? "unpin" : "pin")} />
              <ActionBarButton label="移動" icon={<FolderIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => setBulkPanel(p => (p === "move" ? "none" : "move"))} />
              <ActionBarButton label={allArchived ? "アーカイブ解除" : "アーカイブ"} icon={<ArchiveIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => setBulkPanel("archive")} />
              <ActionBarButton label="ブロック" icon={<SpamIcon className={ACTION_BAR_ICON} />} count={n} danger
                disabled={!canBlockAny(chosenRooms, isGroupRoom, app.actions.getRoomAddress)} onClick={() => { setBlockChoice(DEFAULT_BLOCK_CHOICE); setBulkPanel("block"); }} />
              <ActionBarButton label="削除" icon={<TrashIcon className={ACTION_BAR_ICON} />} count={n} danger onClick={() => setBulkPanel(p => (p === "delete" ? "none" : "delete"))} />
            </>
          ) : (
            <>
              {/* メール：トークのアクションバーと同じ（転送・リプライは1件のとき） */}
              <ActionBarButton plain label="転送" icon={<ForwardArrowIcon className={ACTION_BAR_ICON} />} disabled={!oneMail} onClick={forwardOne} />
              <ActionBarButton plain label="リプライ" icon={<ReplyArrowIcon className={ACTION_BAR_ICON} />} disabled={!oneMail} onClick={replyOne} />
              <ActionBarButton label={allRead(chosen) ? "未読" : "既読"} icon={<ReadIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => runBulk(allRead(chosen) ? "unread" : "read")} />
              <ActionBarButton label={allStarred(chosen) ? "スター解除" : "スター"} icon={<StarIcon className={ACTION_BAR_ICON} filled={allStarred(chosen)} />} count={n} onClick={() => runBulk(allStarred(chosen) ? "unstar" : "star")} />
              <ActionBarButton label="ラベル" icon={<LabelIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => setBulkPanel("labels")} />
              <ActionBarButton label="移動" icon={<FolderIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => setBulkPanel(p => (p === "move" ? "none" : "move"))} />
              <ActionBarButton label="アーカイブ" icon={<ArchiveIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => runBulk("archive")} />
              <ActionBarButton label="削除" icon={<TrashIcon className={ACTION_BAR_ICON} />} count={n} danger onClick={() => setBulkPanel(p => (p === "delete" ? "none" : "delete"))} />
            </>
          )}
      </div>
    );
  };

  if (!active) return null;

  const resultCount = shownSections.reduce((n, r) => n + r.rooms.length + r.emails.length, 0);
  const noResults = !!applied && resultCount === 0;

  // 詳細条件の「指定あり」：アドレス・ラベル・場所（初期値から変えたとき）・そのほかの条件
  const detailSet: AdvancedSet = { ...(matchAdvanced.conditionSets[0] || {}) };
  const labelCount = Object.values(marks.labels).reduce((n, l) => n + l.length, 0);
  const detailOn = Object.keys(detailSet).length > 0 || boxesChanged || addrFilter.length > 0 || labelCount > 0;
  const detailSummary = [
    addrFilter.length > 0 ? `アドレス: ${addrFilter.join("・")}` : "",
    labelCount > 0 ? `ラベル${labelCount}件` : "",
    boxes.length === 0 ? "場所: すべて" : "",
    summarizeAdvancedSet({ ...detailSet, boxes }),
  ].filter(Boolean).join("、");
  const clearDetail = () => {
    putSet0({});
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

  const inResults = view === "results" && !!applied;
  return (
    <SheetNavContext.Provider value={{ closeAll: handleClose }}>
    <Sheet page onClose={handleClose} label="検索" className="sm:max-w-2xl min-h-[60dvh]">
      {!inResults ? (
        <>
        <SheetHeader title="検索" />
        <div className="flex-1 overflow-y-auto overscroll-contain min-h-0">
          {/* キーワードと対象・含む／含まない（タブの条件セットと同じ部品 KeywordFields）。上に余白を取り、フォーカスの輪がスクロール領域の上端で見切れないようにする */}
          <div className="px-3 pt-2 pb-2 border-b border-line">
            <KeywordFields inputRef={inputRef} keyword={keyword} onKeyword={setKeyword} field={target} onField={setTarget}
              fieldOptions={SEARCH_TARGETS.map(t => ({ value: t, label: SEARCH_TARGET_LABELS[t] }))} mode={mode} onMode={setMode}
              onEnter={() => { void runSearch(); }}
              // 結果を出すのも、Gmail 本体への検索・本文の取得も、このボタン（か Enter）を押したときだけ。押すと結果専用画面へ進む
              trailing={
                <button type="button" onClick={() => { void runSearch(); }} disabled={isServerSearching || !canSearch}
                  className="px-5 min-h-12 bg-primary text-white rounded-full text-sm font-bold hover:bg-primary-strong disabled:bg-active disabled:text-faint flex-shrink-0">
                  {isServerSearching ? "検索中…" : "検索"}
                </button>} />
          </div>

          {canSearch && serverPlan.enabled && !serverPlan.narrowed && (
            <div className="px-4 pt-1.5 text-[11px] text-faint">この条件は Gmail の検索式にできません。「検索」は新しいメール（アカウントごとに50件まで）を取り込み、読み込み済みのメールと合わせて探します</div>
          )}

          {/* 詳細条件（常に表示。アドレス・ラベル・場所・方向など。タブと共通の部品） */}
          <DetailConditions on={detailOn} summary={detailSummary} onClear={clearDetail}>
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
                {/* 条件セット1つ（場所も中。OR は出さない。テキスト条件は上のキーワードの欄と対象の選択、受け取ったアドレスは上のアドレスで選ぶ） */}
                <ConditionSetForm value={{ ...set0, boxes }} showText={false} placesNote="選ばなければすべての場所。初めは一覧に出している場所とアーカイブ"
                  onChange={({ boxes: b, ...rest }) => { setBoxes((b || []) as BoxKey[]); putSet0(rest); }} />
                <div className="text-[11px] text-faint">詳細条件は件名・本文のメールの検索にかかります（宛先名・アドレスのチャットの検索にはかかりません）</div>
          </DetailConditions>

          <div className="text-center text-sm text-faint py-6 px-3">キーワードを入れるか、詳細条件（アドレス・ラベル・場所など）を選んで「検索」を押してください</div>
        </div>
        </>
      ) : (
        <>
        {/* 検索結果専用画面：左上 ← で条件へ、右上 × で検索全体を閉じる（入力欄などの条件の項目は出さない） */}
        <SheetHeader title="検索結果" onBack={leaveResults} />
        <div className="flex-1 overflow-y-auto overscroll-contain min-h-0"
          onScroll={(e) => {
            // 宛先・アドレス・件名・本文いずれも、まだ読み込んでいないチャットが残っていると
            // 検索対象に含まれないため、下までスクロールしたら追加読み込みする
            const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
            if (scrollHeight - Math.abs(scrollTop) - clientHeight < 50 && !app.state.isLoadingMoreChats && !app.state.chatStatusMessage) {
              app.actions.handleLoadMoreChats();
            }
          }}
        >
          {applied && (
            <div className="sticky top-0 z-10 bg-app border-b border-line">
              <div className="relative flex flex-wrap items-center content-center gap-1.5 px-3 py-2 min-h-[5rem]">
                {kind !== null && renderBulkBar()}
                <Chip selected={sortOrder === "newest"} onClick={() => setSortOrder("newest")}>新しい順</Chip>
                <Chip selected={sortOrder === "oldest"} onClick={() => setSortOrder("oldest")}>古い順</Chip>
                {showKanaSort && <Chip selected={sortOrder === "kana"} onClick={() => setSortOrder("kana")}>あいうえお順</Chip>}
              </div>
            </div>
          )}

          <div className="p-3">
          {applied && isServerSearching && (
            <div className="text-center text-xs text-primary font-bold pt-2 pb-1 animate-pulse">Gmail全体から検索中...</div>
          )}
          {applied && noResults && !isServerSearching && (
            <div className="text-center text-sm text-faint py-10">見つかりませんでした</div>
          )}
          {shownSections.map(r => isRoomSection(r.key)
            ? renderSection(r.key, r.title, r.rooms, (info) => renderRoomRow(info, r.key === "address" ? "address" : "label"), shownSections.length > 1)
            : renderSection(r.key, r.title, r.emails, (e) => renderEmailRow(e, r.key === "body" ? "body" : "subject"), shownSections.length > 1))}
          {applied && app.state.isLoadingMoreChats && (
            <div className="flex justify-center py-2">
              <span className="text-xs text-primary animate-pulse">読み込み中...</span>
            </div>
          )}
          {applied && !app.state.isLoadingMoreChats && app.state.chatStatusMessage && (
            <div className="flex justify-center py-2">
              <span className="text-xs text-faint">{app.state.chatStatusMessage}</span>
            </div>
          )}
          </div>
        </div>
        </>
      )}
      {/* 移動先（選ぶとそのまま移す。主ボタンが無いので、フッターのボタンは置かない。← で検索に戻る） */}
      <SubSheet open={bulkPanel === "move" && kind !== null} onClose={() => setBulkPanel("none")} label="移動先">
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
      <SubSheet open={bulkPanel === "delete" && kind !== null} onClose={() => setBulkPanel("none")} label="削除の確認"
        footer={<SheetFooter onCancel={() => setBulkPanel("none")}><Button variant="danger" onClick={() => (kind === "room" && allGroups ? runRoomAction("deleteGroups") : runBulk("delete"))}>削除する</Button></SheetFooter>}>
          {/* 送信済みのメールも 2026-12-14 から削除できる（isActionBoxRestricted）。対象外はゴミ箱のメールだけ */}
          {kind === "room" && allGroups
            ? <div className="text-sm text-fg-2">選んだ{chosenRooms.length}件のグループを一覧から消します（グループの設定だけを消し、メールは動かしません）。よろしいですか？</div>
            : <div className="text-sm text-fg-2">{kind === "room" ? `選んだ${chosenRooms.length}件のチャットの` : ""}{bulkCount(bulkTargets("delete", chosen, mainEmail))}件をゴミ箱へ移します（ゴミ箱のメールは対象外）。よろしいですか？</div>}
      </SubSheet>
      {/* チャットの名前の変更（1件のとき。空にすると元の名前に戻る） */}
      <SubSheet open={bulkPanel === "rename" && !!oneRoom} onClose={() => setBulkPanel("none")} label="名前の変更"
        footer={<SheetFooter onCancel={() => setBulkPanel("none")}><Button variant="primary" onClick={() => { if (oneRoom) app.actions.renameChat(oneRoom as RoomKeyStr, renameValue); clearSelection(); }}>変更する</Button></SheetFooter>}>
        <input type="text" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} placeholder="カスタム名を入力..." aria-label="チャットの名前" className={FIELD_INPUT}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && oneRoom) { e.preventDefault(); app.actions.renameChat(oneRoom as RoomKeyStr, renameValue); clearSelection(); } }} />
      </SubSheet>
      {/* チャットのアーカイブ／解除の確認（一覧のアクションバーと同じ操作。Gmail のフィルターも作る・消す） */}
      <SubSheet open={bulkPanel === "archive" && kind === "room"} onClose={() => setBulkPanel("none")} label={allArchived ? "アーカイブを解除" : "チャットをアーカイブ"}
        footer={<SheetFooter onCancel={() => setBulkPanel("none")}><Button variant="primary" onClick={() => runRoomAction(allArchived ? "unarchive" : "archive")}>{allArchived ? "解除する" : "アーカイブする"}</Button></SheetFooter>}>
        <div className="text-sm text-fg-2 leading-relaxed">
          {allArchived
            ? `選んだ${chosenRooms.length}件のチャットの自動のアーカイブをやめ、アーカイブ済みのメールをすべて Gmail の受信箱に戻します。`
            : `選んだ${chosenRooms.length}件のチャットの受信箱のメールを Gmail でアーカイブし、これから届くメールも Gmail のフィルターでアーカイブします（迷惑メール・ゴミ箱のメールは動かしません）。`}
        </div>
      </SubSheet>
      {/* チャットのブロックの確認（設定のブロックと同じ Gmail のフィルター） */}
      <SubSheet open={bulkPanel === "block" && kind === "room"} onClose={() => setBulkPanel("none")} label="チャットをブロック"
        footer={<SheetFooter onCancel={() => setBulkPanel("none")}><Button variant="danger" onClick={() => runRoomAction("block")}>ブロックする</Button></SheetFooter>}>
        <div className="text-sm text-fg-2 leading-relaxed mb-3">
          選んだチャットの相手からこれから届くメールを、Gmail のフィルターで{BLOCK_DESTINATION_LABELS[blockChoice.destination]}へ移します（グループなどブロックできないチャットは対象外です）。解除は設定のアカウントの「ブロック」からできます。
        </div>
        <BlockOptions value={blockChoice} onChange={setBlockChoice} />
      </SubSheet>
      {/* 選んだメールのラベル（トークの「ラベル」と同じ中身。LabelEditor。キャンセルは左下、適用は右下） */}
      <SubSheet open={bulkPanel === "labels" && kind === "mail" && chosen.length > 0} onClose={() => setBulkPanel("none")} label="ラベル" bare>
        <LabelEditor app={app} emails={chosen.filter(e => !e.id.startsWith("fake-"))} inSheet onApplied={() => { setBulkPanel("none"); setSelected(new Set()); }} onCancel={() => setBulkPanel("none")} />
      </SubSheet>
      {/* 選んだメールの転送：宛先を選ぶ（見出しの ←／×、下のキャンセル・転送が常に見える） */}
      {forwardMsg && (
        <Sheet page onClose={() => setForwardMsg(null)} label="メールを転送" z="z-[60]">
          <ComposeNewChatModal app={app} modal={{ type: "compose_new_chat", targetMode: "current_chat", targets: [], composeMode: "forward", forwardMessage: forwardMsg }}
            nav={{ onBack: () => setForwardMsg(null), onCloseAll: handleClose, onForwarded: () => { handleClose(); } }} />
        </Sheet>
      )}
    </Sheet>
    </SheetNavContext.Provider>
  );
}
