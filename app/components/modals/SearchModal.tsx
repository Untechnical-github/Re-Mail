import { useState, useRef, useEffect, useLayoutEffect, useMemo, type TouchEvent } from "react";
import { flushSync } from "react-dom";
import { UnsubscribeButton } from "../Unsubscribe";
import { HighlightText, ActionBarButton, ActionBarShell, ACTION_BAR_COVER, ACTION_BAR_ICON, SelectAllIcon, CloseIcon, ReadIcon, StarIcon, ImportantIcon, LabelIcon, FolderIcon, ArchiveIcon, TrashIcon, PinIcon, RenameIcon, ForwardArrowIcon, ReplyArrowIcon } from "../ui";
import { IMPORTANT_LABEL_ID } from "../../lib/gmailLabels";
import { searchTapActionOf } from "../../lib/syncedSettings";
import { isReadSyncOn } from "../../lib/readSync";
import { searchBoxDefaults } from "../../lib/visibleBoxes";
import { decodeRoomKey, keysOf, type RoomKeyStr } from "../../lib/roomKey";
import { mailIdentity } from "../../lib/historySync";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { Email } from "../../types/email";
import { type BoxKey, SEARCH_BOX_LABELS, getSearchBoxInfo } from "./shared";
import { EMPTY_SEARCH_MARKS, searchAddressOptions, accountsForAddresses, matchesSelectedAddress } from "../../lib/searchMarks";
import { EMPTY_ADVANCED, MAX_SEARCH_RECIPIENTS, searchBoxesWithSent, emailMatchesAdvanced, emailsNeedingBodyForAdvanced, hasAdvanced, matchesBoxes, rangeInverted, searchAdvanced, type AdvancedCriteria, type AdvancedSet } from "../../lib/advancedConditions";
import { emailInSearchTabs, roomInSearchTabs, searchTabChoices } from "../../lib/searchTab";
import { pickFilter, pickSummary, pickedOf, togglePick } from "../../lib/searchPick";
import { customTabName, customTabValue } from "../../lib/customTabs";
import { labelTabDisplayName } from "../../lib/labelTabs";
import { contactTabDisplayName } from "../../lib/contactTabs";
import { ALL_ACCOUNT_TAB } from "../../lib/accountTabs";
import { allRead, allStarred, allImportant, bulkCount, bulkTargets, selectedEmails, selectAllKeys, toggleKey, selectionKind, canToggleKind, singleMail, singleRoom, type SearchBulkAction } from "../../lib/searchSelection";
import { SearchConditionForm, SearchKeywordBlock } from "./AdvancedConditionsEditor";
import { extraKeywordsQuery, planServerSearch, targetQuery } from "../../lib/searchQuery";
import { searchTargetChoices, canAddSearchKeyword, emptySearchKeyword, extraKeywordsOf, searchKeywordTerms, emailMatchesKeywords, roomMatchesKeywords, isRoomSection, sectionTitle, searchSections, roomMatchesSection, emailMatchesSection, canRunSearch, pressSearch, backToConditions, type AppliedSearch, type SearchKeywordInput, type SearchMode, type SearchTarget, type SearchView } from "../../lib/searchRun";
import { PaneResizer } from "../PaneResizer";
import { usePaneWidth } from "../../hooks/usePaneWidth";
import { useNavSwipe } from "../../hooks/useNavSwipe";
import { useWheelSlide } from "../../hooks/useWheelSlide";
import { effectiveSwipeMode } from "../../lib/uiPrefs";
import { LabelEditor } from "./LabelEditModal";
import { extraBoxesOf, withArchive } from "../../lib/chatCollect";
import type { FindBarBoxKey } from "../../lib/filterMatch";
import { STARRED_LABEL_ID } from "../../lib/gmailLabels";
import { AddPillButton, Avatar, Button, CHOICE_HIT, CheckList, CheckMark, FIELD_INPUT, PickField, Sheet, SheetFooter, SheetHeader, SheetNavContext, StepSheet, SubSheet } from "../kit";
import { ComposeNewChatModal } from "./ComposeNewChatModal";
import { CategorizedActionSelect } from "./CategorizedActionSelect";
import { ConfirmArchiveModal, ConfirmDeleteModal, ConfirmUnarchiveModal } from "./ConfirmModals";
import type { ActionFlow, ActionStep } from "./actionFlow";
import { menuHistory } from "../../lib/menuHistory";
import { searchResume } from "../../lib/searchResume";
import { navPageMemory } from "../../lib/navPageMemory";
import { afterPaint } from "../../lib/navTabHistory";
import { LONG_PRESS_MS, movedBeyondSlop } from "../../lib/chatListUi";
import { selectionInput } from "../../lib/selectionInput";
import { canForward } from "../../lib/replyCompose";

// 詳細条件の判定のために一度に本文を取るメールの数
const SEARCH_BODY_LIMIT = 100;

// 検索結果一覧: チャット画面の検索ボタンから開かれる。設定と同じシート（Sheet。スマホは下から、PC は中央）で、
// 右上の × で検索全体を閉じる（README §14.7）。「キーワード」の見出しの下に欄と∨[対象]・∨[含む／含まない]、その下に条件（アドレス・タブ・場所・方向など）を
// 見出しの下に∨[値] の形で枠で分けずに並べる（2026-12-16。∨はモーダルの上のモーダルで選び、その × では検索は閉じない）。
// 検索ボタンは固定表示のまま中央に置く（ほかの画面の「保存」と同じ SheetFooter。2026-12-16）。
// 結果は検索ボタン（か Enter）を押した時点の条件だけで出す（lib/searchRun.ts）。フィルターの入口は設定だけ（2026-12-15 に検索のフィルターボタンを無くした）。
// メッセージ画面の検索は、このモーダルを経由せずメッセージ画面上部の検索バー（Ctrl+F風）で直接行う。
// 結果は読み込み済みのデータ(allUniqueEmails/groupedEmails)から出す。検索ボタンを押したときだけ Gmail 本体も探して
// 取り込み（相手の名前・アドレスは差出人・宛先を探してチャットを作る）、手元の判定で絞り直す。
// 場所の選択・確認の段の名前（シートの読み上げ用。見出しは中の画面が出す）
const STEP_LABEL: Partial<Record<ActionStep["type"], string>> = {
  categorized_action_select: "場所の選択", confirm_delete: "メールを削除", confirm_archive: "メールをアーカイブ", confirm_unarchive: "アーカイブを解除",
};

export function SearchModal({ app, page = false, navHidden = false, onOpenChat, talkOpen = false, legacy = false, onShowBars }: { app: MailAppHook; page?: boolean; legacy?: boolean; navHidden?: boolean; onOpenChat?: (room: RoomKeyStr) => void; talkOpen?: boolean; onShowBars?: () => void }) {
  const { modal, chatConfigs, checkInbox, checkArchive, checkSpam, checkTrash, checkSent, linkedAccounts } = app.state;
  const { setModal, safeBack, openChat, jumpToSearchResult } = app.actions;
  const { allUniqueEmails, groupedEmails, contactDirectory } = app.computed;
  const { session } = app.auth;
  // 設定の「横スライドの動作」でナビゲーションバーを選んだとき、横スライドでホーム・検索・設定を行き来する（新しいUIだけ。2026-12-19）
  const navSwipeOn = page && !legacy && effectiveSwipeMode(app.state.uiPrefs.swipeTabs, true) === "nav";
  const navSwipe = useNavSwipe(app, navSwipeOn);
  // PC でマウスがあれば、ヘッダーの無い最初の画面の上でのトラックパッドの2本指の横スライドでも行き来する（ほかの画面の上ではブラウザのジェスチャー。useWheelSlide.ts。2026-12-21）
  const firstPaneRef = useWheelSlide(navSwipeOn && !app.state.isMobile && app.state.hasMouse, navSwipe.slide);
  const navSwipeHandlers = { onTouchStart: navSwipe.onTouchStart, onTouchMove: navSwipe.onTouchMove, onTouchEnd: () => { navSwipe.onTouchEnd(); }, onTouchCancel: navSwipe.onTouchCancel };

  const active = modal?.type === "search" ? modal : null;
  const mainEmail = session?.user?.email || "";
  const searchAccountList: string[] = [mainEmail, ...linkedAccounts];

  // 新しいUIでナビバーから検索へ戻ったときは、離れたときの条件・結果・画面から出す（lib/navPageMemory.ts。2026-12-19 本人指示）
  const [navInit] = useState(() => (page && !legacy ? navPageMemory.search() : null));
  const [keyword, setKeyword] = useState(navInit?.keyword ?? "");
  // 対象（相手の名前／…をチェックボックスで複数。null は全部＝既定。lib/searchPick.ts）と含む／含まない。キーワードが空のときは効かない（詳細条件だけで探す）
  const [targetPick, setTargetPick] = useState<SearchTarget[] | null>(navInit ? navInit.targetPick : null);
  const [advanced, setAdvanced] = useState<AdvancedCriteria>(navInit?.advanced ?? EMPTY_ADVANCED);
  // 添付ファイル名は添付ファイルを「あり」にしなくても選べる。既定は全部選択
  const targetChoices = searchTargetChoices();
  const targets = pickedOf(targetPick, targetChoices);
  const [mode, setMode] = useState<SearchMode>(navInit?.mode ?? "contains");
  // ＋で足した2つ目からのキーワードの欄（2027-01-02。それぞれ対象・含む／含まないを選ぶ。すべてに当てはまるもの＝AND）。
  // 空の欄は検索に含めず、入力のある最初の欄を今までの1つのキーワードと同じに使う（区分・Gmail の検索式）。2つ目からは結果を手元で絞る（lib/searchRun.ts）
  const [extraKeywords, setExtraKeywords] = useState<SearchKeywordInput[]>(() => extraKeywordsOf(navInit?.extraKeywords));
  const keywordInputs: SearchKeywordInput[] = [{ keyword, targetPick, mode }, ...extraKeywords];
  const keywordTerms = searchKeywordTerms(keywordInputs);
  const lead = keywordTerms[0];
  const leadKeyword = lead?.keyword ?? "";
  const leadTargets = lead?.targets ?? targets;
  const leadMode = lead?.mode ?? mode;
  const patchExtraKeyword = (i: number, u: Partial<SearchKeywordInput>) => setExtraKeywords(list => list.map((k, j) => (j === i ? { ...k, ...u } : k)));
  // 検索ボタン（か Enter）を押した時点の条件。結果はこれだけで決まり、押すまで（開いた直後も）出さない。押した後に入力を変えても、次に押すまで変わらない
  const [applied, setApplied] = useState<AppliedSearch | null>(navInit?.applied ?? null);
  // 場所の絞り込みの初期値は、表示中の場所にアーカイブを足したもの（アーカイブしたチャットは検索から開くため。visibleBoxes.ts の searchBoxDefaults）
  // 場所は「詳細条件」の中で選ぶ（何も選ばなければすべての場所）。初期値から変えただけでも探せる（下の canSearch）
  // 場所の選択肢に送信済みは無い（方向で選ぶ）。初期値のまま探すときだけ、一覧に出している送信済みも含める（searchBoxesWithSent）
  const defaultBoxesAll = (): BoxKey[] => {
    const d = searchBoxDefaults({ inbox: checkInbox, archive: checkArchive, sent: checkSent, spam: checkSpam, trash: checkTrash });
    return (Object.keys(SEARCH_BOX_LABELS) as BoxKey[]).filter(k => d[k]);
  };
  const defaultBoxes = (): BoxKey[] => defaultBoxesAll().filter(k => k !== "sent");
  const [boxes, setBoxes] = useState<BoxKey[]>(() => (navInit ? navInit.boxes as BoxKey[] : defaultBoxes()));
  const searchBoxes = searchBoxesWithSent(boxes, defaultBoxes(), checkSent) as BoxKey[];
  // 自分のアドレスの選択（README §14.7。アカウントのチェックの代わり。主アドレス・sendAs・受信専用をアカウントをまたいで並べる）。
  // 選んだアドレスでメールを絞り、選んだアドレスのアカウントだけを探す。チェックボックスで複数選び、全部（null。既定・開くたび）なら絞らない（lib/searchMarks.ts・searchPick.ts）
  const [addrPick, setAddrPick] = useState<string[] | null>(navInit ? navInit.addrPick : null);
  const addressOptions = searchAddressOptions(searchAccountList, (a) => app.actions.ownAddressesFor(a) as string[]);
  const addressValues = addressOptions.map(o => o.address);
  const addrFilter = pickFilter(addrPick, addressValues);
  // 各区分で6件目以降を折りたたむかどうか（区分ごと）
  const [expandedAllSections, setExpandedAllSections] = useState<Record<string, boolean>>(navInit?.expandedAllSections ?? {});
  // タブの条件（README §14.7。lib/searchTab.ts。2026-12-16 にカテゴリ・スター・重要マーク・ラベルの条件の代わりに置いた）。チェックボックスで複数、null は全部（既定。絞らない）。
  // 非表示にしたタブも選べる。選んだタブのどれかに出るチャットと、どれかのタブで見えるメールだけを結果に出す
  const [tabPick, setTabPick] = useState<string[] | null>(navInit ? navInit.tabPick : null);
  const tabChoices = searchTabChoices(
    app.state.customTabs.map(t => ({ value: customTabValue(t.id), label: customTabName(t) })),
    [
      ...app.state.labelTabs.map(t => ({ value: t.value, label: labelTabDisplayName(t, app.state.labelTabs) })),
      ...app.state.contactTabs.map(t => ({ value: t.value, label: contactTabDisplayName(t, app.state.contactTabs, app.state.labelTabs.map(l => l.name)) })),
    ],
  );
  const tabValues = tabChoices.map(c => c.value);
  const pickedTabs = pickFilter(tabPick, tabValues);
  // コンタクトのラベルのタブを選んだら、そのメンバーを（まだなら）読む（読むまではそのタブのチャットが分からない）
  const pickedTabsKey = pickedTabs.join("\n");
  useEffect(() => {
    if (pickedTabs.length > 0) app.actions.ensureContactTabMembers(pickedTabs);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 選んだタブが変わったときだけ
  }, [pickedTabsKey]);
  // 詳細条件（README §14.7。以前の Re:Mail 独自フィルターの条件。タブと共通の部品）。テキスト条件は無い（キーワードの欄と対象の選択が代わり）
  // 画面は条件（キーワード・対象・詳細条件。詳細条件も常に表示）と結果専用画面の2つ。検索ボタンで結果へ、← とブラウザバックで条件へ、× で閉じる（lib/searchRun.ts）
  // 結果専用画面へ戻すときは、条件の画面を描き終えてから進む（下の resultsPending。lib/navTabHistory.ts。2026-12-20）
  const resultsPending = !!active?.searchResultsPending && navInit?.view === "results";
  const [view, setView] = useState<SearchView>(resultsPending ? "conditions" : navInit?.view ?? "conditions");
  const set0: AdvancedSet = advanced.conditionSets[0] || {};
  const putSet0 = (next: AdvancedSet) => setAdvanced({ conditionSets: Object.keys(next).length > 0 ? [next] : [] });
  // 検索は条件セット1つだけ（OR を使わない）
  const matchAdvanced = searchAdvanced(advanced);
  const setForServer = matchAdvanced.conditionSets[0];
  // 検索結果のメールの選択（アカウント＋ID。lib/searchSelection.ts）と、まとめて操作するときの画面
  const [selected, setSelected] = useState<Set<string>>(new Set());
  const [bulkPanel, setBulkPanel] = useState<"none" | "labels" | "rename">("none");
  // 選んだチャット（アドレス・名前の結果。RoomKeyStr）。メールと混ぜて選ばない（最初に選んだ種類で固定。lib/searchSelection.ts の selectionKind）
  const [selectedRooms, setSelectedRooms] = useState<Set<string>>(new Set());
  const [renameValue, setRenameValue] = useState("");
  const inputRef = useRef<HTMLInputElement>(null);
  // スマホの検索の画面（新しいUI・もともとのUIとも）は、見出し・検索ボタンを枠に浮かせ、中身は枠の中でスクロールしてその裏に潜り込む
  // （floatBars。2026-12-22 本人指示で文書スクロールをやめた）。検索ボタンの上下は HomePage の --rm-nav-progress と globals.css の .rm-sticky-footer で行う
  // legacy はもともとのUI：独立した画面だがナビバーは無いので、1列で × を出し、カラムにしない（2026-12-19）
  const navPage = page && !legacy;
  const floatBars = page && app.state.isMobile;
  // PCの新しいUIの境界ドラッグで変える横幅（この端末だけ。2026-12-18）
  const [condWidth, setCondWidth] = usePaneWidth("list");
  const [resultsWidth, setResultsWidth] = usePaneWidth("searchResults");
  void navHidden;
  const searchLoadRef = useRef({ isLoadingMoreChats: app.state.isLoadingMoreChats, chatStatusMessage: app.state.chatStatusMessage, actions: app.actions });
  useEffect(() => { searchLoadRef.current = { isLoadingMoreChats: app.state.isLoadingMoreChats, chatStatusMessage: app.state.chatStatusMessage, actions: app.actions }; });
  // 条件⇄結果を切り替えたら、隠したヘッダー・ナビバーを出し直す（新しい枠は上端から出るのでスクロールで出せない。隠れたヘッダーの「＜」を押せなくしない）
  useEffect(() => {
    if (floatBars) onShowBars?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 条件⇄結果を切り替えたときだけ
  }, [view]);
  // 画面を閉じるとき（ナビバーでホーム・設定へ移る・チャットを開くなど）、条件・結果・画面とスクロール位置を覚える。
  // 閉じる前の DOM が残っているうちに読むため layout effect の後始末で（新しいUIだけ。lib/navPageMemory.ts）
  const navSaveRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    navSaveRef.current = navPage ? () => {
      navPageMemory.saveSearch({ keyword, targetPick, advanced, mode, extraKeywords, applied, boxes, addrPick, tabPick, expandedAllSections, view: resultsPending ? "results" : view });
      navPageMemory.captureScroll("search", false);
    } : null;
  });
  useLayoutEffect(() => () => { navSaveRef.current?.(); }, []);

  // 転送の宛先選択（検索のシートの上に重ねる画面。開いている間は履歴を1つ積み、ブラウザバックは ← と同じ）
  const [forwardMsg, setForwardMsg] = useState<Email | null>(null);
  useEffect(() => {
    if (!forwardMsg) return;
    return menuHistory.enter(() => setForwardMsg(null));
  }, [!!forwardMsg]);
  // 検索を閉じたら転送の画面も閉じる
  useEffect(() => { if (!active) setForwardMsg(null); }, [!!active]);

  // 条件の画面へ戻る（← とブラウザバック共通）。結果の選択は外す（アクションバーは結果専用画面にだけある）
  const adoptResultsEntryRef = useRef(false);
  // 戻ってきて結果を作り直したとき、結果のままでも履歴の登録をやり直す印
  const [resumeEpoch, setResumeEpoch] = useState(0);
  const leaveResults = () => {
    setView(v => backToConditions({ view: v }).view);
    setSelected(new Set());
    setSelectedRooms(new Set());
    setBulkPanel("none");
  };
  // 結果専用画面にいる間は履歴を1つ積む（ブラウザバックは ← と同じ＝条件の画面へ。app/lib/menuHistory.ts）
  useEffect(() => {
    // チャットから戻って結果を作り直したときは、履歴に結果画面の記録がまだある（積み足さない）
    const adopt = adoptResultsEntryRef.current;
    adoptResultsEntryRef.current = false;
    if (view !== "results") return;
    return menuHistory.enter(() => leaveResults(), { adopt });
  }, [view, resumeEpoch]);
  // ナビバーで結果専用画面から出し直すときは、条件の画面を描き終えてから結果へ進み、上の effect で結果の記録を積む。
  // 描く前に積むと、Safari の戻るスワイプの途中に出る絵が条件の画面にならない（ホーム・設定が見える。lib/navTabHistory.ts）
  useEffect(() => {
    if (!active?.searchResultsPending) return;
    return afterPaint(() => {
      // 位置の復元（HomePage）と結果の記録を描く前に済ませる（同期の描画では effect も描く前に走る）
      flushSync(() => {
        if (resultsPending) setView("results");
        setModal(m => (m?.type === "search" && m.searchResultsPending ? { ...m, searchResultsPending: undefined } : m));
      });
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 印が付いている間だけ
  }, [!!active?.searchResultsPending]);

  // モーダルが開いた瞬間に入力を初期化し（結果は出さない）、入力欄にフォーカスする
  useEffect(() => {
    if (!active) return;
    // 検索結果からチャット・メールを開いて戻ってきたときは、離れたときの条件と結果を戻す（README §14.7）
    const resumed = searchResume.take();
    if (resumed) {
      const f = resumed.fields;
      setKeyword(f.keyword); setTargetPick(f.targetPick); setMode(f.mode); setExtraKeywords(extraKeywordsOf(f.extraKeywords)); setApplied(f.applied); setView(f.view);
      setExpandedAllSections(f.expandedAllSections); setAddrPick(f.addrPick); setTabPick(f.tabPick);
      setAdvanced(f.advanced); setBoxes(f.boxes as BoxKey[]);
      setSelected(new Set()); setSelectedRooms(new Set()); setBulkPanel("none");
      const hasEntry = window.history.state?.action === "menu";
      adoptResultsEntryRef.current = f.view === "results" && hasEntry;
      setResumeEpoch(n => n + 1);
      // スクロール位置は従来どおり戻さない（ナビバーで戻したときだけ戻す）
      navPageMemory.forgetScroll("search");
      return;
    }
    // ナビバーで戻ってきたときは、最初に描いたときに戻した条件・結果をそのまま使う（入力欄にもフォーカスしない）。
    // 新しいUIの検索は検索の間だけ置く画面なので、この effect は開くたびに作り直した画面で動く
    if (navInit) return;
    setKeyword("");
    setTargetPick(null);
    setMode("contains");
    setExtraKeywords([]);
    setApplied(null);
    setView("conditions");
    setExpandedAllSections({});
    setAddrPick(null);
    setTabPick(null);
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
    const seen = new Set(infos.map(i => i.room));
    keysOf(chatConfigs).forEach(room => {
      const cfg = chatConfigs[room];
      // グループと、名前変更したチャットは、メールが読み込まれていなくても候補に入れる。
      // 名前変更した名前・手動グループ名はメールヘッダーに無く Gmail で探せないため、手元の判定で漏らさない（2026-12-16）
      if (seen.has(room) || !(cfg?.isGroup || cfg?.customName)) return;
      const label = app.actions.roomDisplayName(room);
      let originalName = label;
      try { originalName = decodeRoomKey(room).partnerKey; } catch { /* 複合キーでない古い設定は表示名だけ */ }
      infos.push({
        room,
        label,
        // グループ名は作成時に必須入力のため「変更前の名前」という概念が無く、labelと同一でよい。
        // 名前変更した個人チャットは、変更前の名前（相手の名前）でも当たるよう分ける
        originalName: cfg?.isGroup ? label : originalName,
        address: cfg?.isGroup ? null : (app.actions.getRoomAddress(room) || null),
        isGroup: !!cfg?.isGroup,
        latestDate: groupedEmails[room]?.[0]?.date ? new Date(groupedEmails[room][0].date).getTime() : 0,
        accountEmail: app.actions.roomAccountEmail(room),
      });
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
  // 入力中の条件（検索ボタンを押したときに結果の条件になる。ボタンを押せるかと Gmail で探す式もここから決める）
  const draft: AppliedSearch = { keyword: leadKeyword, targets: leadTargets, mode: leadMode, advanced: matchAdvanced, tabs: pickedTabs, addrFilter, boxes: searchBoxes, extra: keywordTerms.slice(1) };
  const draftScope = makeScope(draft);
  const activeAccounts = draftScope.accounts;
  // Gmail の検索式（lib/searchQuery.ts の targetQuery）。語を件名・本文の検索に使うのは「含む」で対象に件名か本文があるときだけ。
  // 「含まない」はメール側の対象を Gmail の除外検索にし、本文を選んだときは branchTerms の2つ目も合わせて探す（2026-12-16）。
  // 相手の名前・アドレスは roomTerm で差出人・宛先を探し、取り込んだメールからチャットを作る（2026-12-16）。
  // 詳細条件・場所はチャットの検索にかからないので、roomTerm には付けずに別に探す
  const { keyword: serverKeyword, term: targetTerm, branchTerms, roomTerm } = targetQuery(leadTargets, leadMode, leadKeyword);
  const basePlan = planServerSearch({ keyword: serverKeyword, marks: EMPTY_SEARCH_MARKS, set: setForServer, boxes: searchBoxes, defaultBoxes: defaultBoxesAll() });
  // アドレス・タブだけを選んだときも、Gmail から取り込んで手元で絞る（式にはできないので narrowed は付けない）
  // 2つ目からのキーワードは、メールを探す式にすべて足す（lib/searchQuery.ts の extraKeywordsQuery。式にできない語は手元の判定だけ）。
  // チャットを探す roomTerm には足さない（チャットは名前か、読み込み済みのメールのどれかで当たるので、メール1通の条件にすると落とす）
  const extraTerm = extraKeywordsQuery(keywordTerms.slice(1), roomInfos);
  const serverPlan = { enabled: basePlan.enabled || !!targetTerm || !!roomTerm || addrFilter.length > 0 || pickedTabs.length > 0, terms: [basePlan.terms, targetTerm, extraTerm].filter(Boolean).join(" "), narrowed: basePlan.narrowed || !!targetTerm || !!roomTerm };
  // 下限が上限を超えた数字の範囲（宛先の人数）があるときは押せない（欄を離れると直るので、知らせは出さない）
  const rangeError = rangeInverted(set0.recipientCount, MAX_SEARCH_RECIPIENTS);
  // 「検索」を押せるかは lib/searchRun.ts の canRunSearch：キーワードか条件を1つでも選んでいれば押せる。
  // アドレス・タブ・場所・方向を変えただけでも、対象が多い条件だけでも押せる（2026-12-17 本人指示で制限を全部外した）。
  // キーワードも条件も何も無い初期状態と、数字の範囲が逆のときだけ押せない
  const canSearch = canRunSearch({ keyword: leadKeyword, set: setForServer, boxes, defaultBoxes: defaultBoxes(), addrFilter, tabs: pickedTabs, rangeError });
  // 選んだタブに出るチャットと、タブの対象メールの判定（一覧と同じ useMailApp の listForChatTab・tabEmailFilter。アドレスのタブは「すべて」で見る）。
  // タブごとのチャットの集合は1回の判定の中で使い回す
  const tabRoomsCache = () => {
    const cache = new Map<string, Set<string>>();
    return (tab: string): Set<string> => {
      let rooms = cache.get(tab);
      if (!rooms) { rooms = new Set(app.computed.listForChatTab(tab, ALL_ACCOUNT_TAB)); cache.set(tab, rooms); }
      return rooms;
    };
  };

  // 押した時点の条件から出す結果（押すまで null）。区分ごとのチャット／メール
  const results = useMemo(() => {
    if (!applied) return null;
    const kw = applied.keyword.toLowerCase();
    const sc = makeScope(applied);
    const roomsOf = tabRoomsCache();
    const filterOf = (tab: string) => app.computed.tabEmailFilter(tab);
    const sections = searchSections(applied.targets, kw !== "");
    return sections.map(sec => ({
      key: sec,
      title: sectionTitle(sec, kw !== ""),
      rooms: isRoomSection(sec) ? roomInfos.filter(r => roomMatchesSection(r, sec, applied.mode, kw) && roomMatchesKeywords(r, groupedEmails[r.room] || [], applied.extra) && sc.visible(r.accountEmail) && roomInSearchTabs(applied.tabs, r.room, roomsOf)) : [],
      emails: isRoomSection(sec) ? [] : allUniqueEmails.filter((e) => {
        if (!emailMatchesSection(e, sec, applied.mode, kw, applied.targets)) return false;
        const room = emailRoomMap.get(mailIdentity(e, mainEmail));
        if (!emailMatchesKeywords(e, room ? roomInfoMap.get(room) : undefined, applied.extra)) return false;
        if (!emailInSearchTabs(applied.tabs, room, e, roomsOf, filterOf)) return false;
        if (!sc.visible(e.accountId)) return false;
        const boxKey = getSearchBoxInfo(e).key;
        // アーカイブ・迷惑メール・ゴミ箱タブを選んだときは、その場所のメールを場所の条件で落とさない
        return (matchesBoxes(boxKey, applied.boxes) || (applied.tabs || []).includes(boxKey)) && sc.advOk(e);
      }),
    }));
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [applied, allUniqueEmails, roomInfos, emailRoomMap, chatConfigs]);

  // 本文が要る詳細条件（本文の語・添付・返信・転送・形式）では、本文を取っていないメールは一致させない（README §11.1）。
  // 検索ボタンを押したとき、ほかの絞り込みに合う本文を取っていないメールを新しい順に上限まで取りにいく（取れたら次の描画で判定される）
  const pendingBodiesFor = (c: AppliedSearch): Email[] => {
    // 「含まない」で本文・添付ファイル名を選んだときも、本文を取っていないメールは判定できないので取りにいく（2026-12-16）
    // 2つ目からのキーワードは、含む・含まないのどちらでも本文・添付ファイル名を選んでいれば取りにいく（本文を取っていないメールは一致させないため）
    const keywordNeedsBody = (!!c.keyword && c.mode === "not_contains" && (c.targets.includes("body") || c.targets.includes("attachmentName")))
      || (c.extra || []).some(t => t.targets.includes("body") || t.targets.includes("attachmentName"));
    if (!hasAdvanced(c.advanced) && !keywordNeedsBody) return [];
    const sc = makeScope(c);
    const kw = c.keyword.toLowerCase();
    const roomsOf = tabRoomsCache();
    const candidates = allUniqueEmails.filter(e => sc.visible(e.accountId) && sc.addrOk(e) && matchesBoxes(getSearchBoxInfo(e).key, c.boxes)
      && roomInSearchTabs(c.tabs, emailRoomMap.get(mailIdentity(e, mainEmail)) || "", roomsOf)
      && (!kw || c.mode === "not_contains" || (e.subject || "").toLowerCase().includes(kw) || (e.snippet || "").toLowerCase().includes(kw) || (e.from || "").toLowerCase().includes(kw) || (e.to || "").toLowerCase().includes(kw) || !!e.partial));
    const forAdvanced = hasAdvanced(c.advanced) ? emailsNeedingBodyForAdvanced(c.advanced, candidates, SEARCH_BODY_LIMIT) : [];
    if (!keywordNeedsBody) return forAdvanced;
    const seen = new Set(forAdvanced.map(e => mailIdentity(e, mainEmail)));
    const forKeyword = candidates.filter(e => e.partial && !seen.has(mailIdentity(e, mainEmail)))
      .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime())
      .slice(0, Math.max(0, SEARCH_BODY_LIMIT - forAdvanced.length));
    return [...forAdvanced, ...forKeyword];
  };

  // 検索ボタン（か Enter）：押した時点の条件を結果にし、結果専用画面へ進む（lib/searchRun.ts の pressSearch）。入力中・対象や詳細条件を変えている間は結果を更新しない。
  // Gmail への検索と本文の取得もここだけ（README §14.7。API は入力中に呼ばない）。探すのは選んだアドレスのアカウントだけ。
  // 語は件名と本文の検索式、詳細条件と場所はできるものを検索式に足す（serverPlan）。タブは手元の判定だけ（一覧と同じ仕組み）。取り込んだメールには手元の判定をもう一度当てる
  const [isServerSearching, setIsServerSearching] = useState(false);
  const runSearch = async () => {
    if (isServerSearching || !canSearch) return;
    const next = pressSearch({ applied, view }, draft, canSearch);
    setApplied(next.applied);
    setView(next.view);
    setExpandedAllSections({});
    const pending = pendingBodiesFor(draft);
    if (!serverPlan.enabled && pending.length === 0) return;
    // 軽い取得（本文なし）で広く取り込む：「含まない」と相手側は母集団を広げるため200件、それ以外は100件（1アカウント・1検索式）。
    // 判定に要る本文は、取り込んだあとで必要な分だけ取る
    const importOpts = { lite: true, limit: leadMode === "not_contains" || roomTerm ? 200 : 100 };
    const search = (field: "subject" | "body") => app.actions.searchServerSide(serverKeyword, field, activeAccounts, undefined, serverPlan.terms, importOpts);
    setIsServerSearching(true);
    try {
      const jobs: Promise<Email[]>[] = [];
      // メール側の検索が要るか（相手の名前・アドレスだけのときは、詳細条件・場所の式だけの検索はしない）
      const mailSearch = !leadKeyword || leadTargets.some(t => t !== "recipientName" && t !== "recipientAddress");
      if (serverPlan.enabled && mailSearch) {
        // 語があれば件名と本文の2回、語が無ければ条件の式だけで1回
        if (serverKeyword) jobs.push(search("subject"), search("body"));
        else jobs.push(search("body"));
        // 追加の検索（本文の「含まない」の2つ目、添付ファイル名の「含む」など。本文込みで取り込み、手元で判定し直す）
        for (const branch of branchTerms) {
          jobs.push(app.actions.searchServerSide("", "body", activeAccounts, undefined, [basePlan.terms, branch, extraTerm].filter(Boolean).join(" "), importOpts));
        }
      }
      // 相手の名前・アドレス：差出人・宛先（Cc・Bcc も）を Gmail で探して取り込み、既存の振り分けでチャットを作る。
      // 詳細条件・場所の式は付けない（チャットの検索にはかからない）。結果は手元の判定（roomMatchesSection）で絞り直す
      if (roomTerm) jobs.push(app.actions.searchServerSide("", "body", activeAccounts, undefined, roomTerm, importOpts));
      const imported = (await Promise.all(jobs)).flat();
      // 取り込んだ軽い取得のうち、本文・添付ファイル名の判定や詳細条件に本文が要るものは、新しい順に上限まで本文を取る
      const needsBody = keywordTerms.some(t => t.targets.includes("body") || t.targets.includes("attachmentName"));
      const partialImported = imported.filter(e => e.partial && !e.id.startsWith("fake-"))
        .sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime());
      const bodyTargets = [...pending, ...(needsBody || hasAdvanced(draft.advanced) ? partialImported : [])]
        .filter((e, i, arr) => arr.findIndex(x => mailIdentity(x, mainEmail) === mailIdentity(e, mainEmail)) === i)
        .slice(0, SEARCH_BODY_LIMIT);
      // 本文の設定が省略・非表示でも、判定に要る本文は取る（検索結果の正確さを落とさない。上限は SEARCH_BODY_LIMIT。README §14.4）
      if (bodyTargets.length > 0) await app.actions.loadBodies(bodyTargets);
    } finally {
      setIsServerSearching(false);
    }
  };

  // 検索結果は常に新しい順（並び順の選択は無い）
  const shownSections = (results || []).map(r => ({
    ...r,
    rooms: [...r.rooms].sort((a, b) => b.latestDate - a.latestDate),
    emails: [...r.emails].sort((a, b) => new Date(b.date).getTime() - new Date(a.date).getTime()),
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
    if (extra > 0) { setModal(null); window.history.go(-(1 + extra)); }
    // 履歴に検索モーダルの分が無い（復元直後等）ときは、履歴任せにせず直接閉じる
    else if (window.history.state?.action === "modal") safeBack();
    else setModal(null);
  };

  // 注意: ここでは exitAfterAction()（内部で history.go(-N) を使う）を使わない。
  // go()/back() は非同期に処理されるため、直後に openChat 側の pushState が同期的に走ると
  // 履歴の位置がずれ、意図しないタイミングでポップされてチャットが開いた直後に閉じてしまう。
  // そのため、検索モーダルの履歴エントリは openChat 側で同期的に replaceState して片付ける
  // （jumpToSearchResult も同様の仕組みで検索バー用エントリを扱う）
  // 検索結果から別の画面（チャット）へ移る前に、条件と結果を残す。戻る操作（ブラウザバック・「＜」）でそのまま検索結果へ戻す。
  // 結果画面の履歴の記録（menuHistory）は残したまま手放す（積んだ分を戻すと、移った先の履歴を巻き戻してしまう）
  const rememberSearch = () => {
    searchResume.save({
      modal: app.state.modal,
      fields: { keyword, targetPick, advanced, mode, extraKeywords, applied, boxes, addrPick, tabPick, expandedAllSections, view },
    });
    menuHistory.discardAll();
  };
  const handleOpenChat = (room: RoomKeyStr) => {
    if (navPage && !app.state.isMobile) { onOpenChat?.(room); openChat(room); return; }
    rememberSearch();
    setModal(null);
    const cameFromModal = typeof window !== "undefined" && window.history.state?.action === "modal";
    // 検索を開いた記録は残す（戻る先）。チャットの記録は積み足す
    openChat(room, { replaceHistory: false, fromSearch: true });
  };

  // 設定「検索結果をタップしたとき」に従う（チャットへ移動／その場でモーダル／移動してモーダル）。本文が省略・非表示でも本文を出す
  const handleJumpToMessage = (room: RoomKeyStr, email: Email, field: "subject" | "body", forceChat = false) => {
    const action = forceChat ? "chat" : searchTapActionOf(app.state.commonMailSettings);
    const jumps = action !== "modal" && !!room;
    if (navPage && !app.state.isMobile && action !== "modal") onOpenChat?.(room);
    // チャットへ移るとき（検索の画面が閉じるとき）は、戻る操作で検索結果へ戻せるよう残す。モーダルだけのときの戻るは useEmailModals が数える
    if (jumps && !(navPage && !app.state.isMobile)) rememberSearch();
    app.actions.openSearchResult(email, room, hlWord, field, navPage && !app.state.isMobile, action);
  };

  // メールの結果のタップ。読み込み済みのチャットに無いメール（検索で見つけた古いメールなど）も、チャットへの分け方と同じ判定で
  // 相手のチャットを決めて開く（useRooms の resolveRoomOfEmail）。決まらない（どのアカウントのメールでもない）ときはメールだけ開く
  const openEmailResult = (room: RoomKeyStr | undefined, email: Email, field: "subject" | "body") => {
    const target = room ?? app.computed.resolveRoomOfEmail(email);
    if (target) handleJumpToMessage(target, email, field);
    else app.actions.openSearchResult(email, null, hlWord, field, navPage && !app.state.isMobile);
  };

  // 選んだものの種類（チャットかメール。最初に選んだ種類で固定し、もう一方のチェックは押せない）
  const kind = selectionKind(selectedRooms.size, selected.size);
  // 選択の仕組みは一覧・トークと同じ（selectionInput.ts。画面の幅ではなくマウスの有無で決める。2026-12-21）。
  // チェックはマウスのある端末だけ左に出す（押すと選択モードに入る）。マウスの無い端末（スマホ・タブレット）は左にボタンを足さず、
  // 行のアバター自体をチェックに変える（選択前後で行の位置・幅が変わらない。2026-12-17）。長押しで選択モードに入る
  const selectInput = selectionInput(app.state.hasMouse);
  const showCheck = selectInput.checkbox;
  const longPressRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const touchStartRef = useRef<{ x: number; y: number } | null>(null);
  // 長押しのあとに来るクリックで、チャット・メールを開かない
  const suppressClickRef = useRef(false);
  const clearLongPress = () => {
    if (longPressRef.current) { clearTimeout(longPressRef.current); longPressRef.current = null; }
  };
  // 結果の行の長押し（マウスの無い端末だけ）。選択モードに入り、長押しした行は選ばれた状態。選択モード中は選ぶ／外す
  const rowTouchHandlers = (toggle: () => void, canToggle: boolean) => ({
    onTouchStart: (e: TouchEvent) => {
      suppressClickRef.current = false;
      clearLongPress();
      touchStartRef.current = null;
      if (e.touches.length !== 1 || !selectInput.longPress || !canToggle) return;
      const t = e.touches[0];
      touchStartRef.current = { x: t.clientX, y: t.clientY };
      longPressRef.current = setTimeout(() => {
        longPressRef.current = null;
        suppressClickRef.current = true;
        toggle();
      }, LONG_PRESS_MS);
    },
    onTouchMove: (e: TouchEvent) => {
      const s = touchStartRef.current;
      if (!s || e.touches.length !== 1) { clearLongPress(); return; }
      const t = e.touches[0];
      if (movedBeyondSlop(t.clientX - s.x, t.clientY - s.y)) clearLongPress();
    },
    onTouchEnd: clearLongPress,
    onTouchCancel: clearLongPress,
    // 長押しの標準メニューは出さない（一覧・トークと同じ）
    onContextMenu: (e: { preventDefault: () => void }) => e.preventDefault(),
  });
  // 行を押したとき。長押し直後のクリックは捨てる。選択モード中は開かずに選ぶ／外す（一覧・トークと同じ）
  const rowClick = (toggle: () => void, open: () => void) => () => {
    if (suppressClickRef.current) { suppressClickRef.current = false; return; }
    if (kind !== null) toggle();
    else open();
  };
  const renderRoomRow = (info: { room: RoomKeyStr; label: string; address: string | null }, primary: "label" | "address") => {
    const isSel = selectedRooms.has(info.room);
    const canCheck = canToggleKind(kind, "room");
    const toggle = () => { if (canCheck) { setSelectedRooms(prev => toggleKey(prev, info.room)); setBulkPanel("none"); } };
    return (
    <div key={info.room} {...rowTouchHandlers(toggle, canCheck)}
      className={`flex items-center gap-2 pl-3 border-b border-line last:border-0 hover:bg-hover transition select-none [-webkit-touch-callout:none] ${isSel ? "bg-primary/20" : ""} ${canCheck ? "" : "opacity-30"}`}>
    {/* 左端のチェックはマウスのある端末だけ。無い端末はアバターがチェックに変わる（2026-12-17。判定は selectionInput.ts） */}
    {showCheck && (
    <button type="button" role="checkbox" aria-checked={isSel} aria-disabled={!canCheck} disabled={!canCheck} aria-label="このチャットを選ぶ"
      onClick={() => { if (suppressClickRef.current) { suppressClickRef.current = false; return; } toggle(); }}
      className={`${CHOICE_HIT} -ml-2`}><CheckMark state={isSel} /></button>
    )}
    {selectInput.avatarCheck && <Avatar name={info.label} selected={isSel} className="w-10 h-10 text-sm" />}
    <button
      aria-pressed={kind !== null ? isSel : undefined}
      onClick={rowClick(toggle, () => handleOpenChat(info.room))}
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
    const canCheck = canToggleKind(kind, "mail");
    const toggle = () => { if (canCheck) { setSelected(prev => toggleKey(prev, key)); setBulkPanel("none"); } };
    return (
      <div key={key} {...rowTouchHandlers(toggle, canCheck)}
        className={`flex items-start gap-2 px-3 py-2.5 rounded hover:bg-hover transition border-b border-line last:border-0 select-none [-webkit-touch-callout:none] ${isSel ? "bg-primary/20" : ""} ${canCheck ? "" : "opacity-30"}`}>
      {/* 左端のチェックはマウスのある端末だけ。無い端末はアバターがチェックに変わる（2026-12-17。判定は selectionInput.ts） */}
      {showCheck && (
      <button type="button" role="checkbox" aria-checked={isSel} aria-disabled={!canCheck} disabled={!canCheck} aria-label="このメールを選ぶ"
        onClick={() => { if (suppressClickRef.current) { suppressClickRef.current = false; return; } toggle(); }}
        className={`${CHOICE_HIT} -my-1.5 -ml-2`}><CheckMark state={isSel} /></button>
      )}
      {selectInput.avatarCheck && <Avatar name={info?.label || email.from.split("<")[0].replace(/"/g, "").trim() || "Unknown"} selected={isSel} className="w-10 h-10 text-sm" />}
      <button
        aria-pressed={kind !== null ? isSel : undefined}
        onClick={rowClick(toggle, () => openEmailResult(room, email, field))}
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
        <div className="text-xs font-bold text-muted px-1 mb-1">{title}</div>
        <div className="bg-surface-2 rounded">
          {visibleItems.map(renderItem)}
          {hiddenCount > 0 && (
            <button
              onClick={() => setExpandedAllSections(prev => ({ ...prev, [key]: !isExpanded }))}
              className="w-full text-center py-2 text-xs font-bold text-primary hover:bg-surface transition border-t border-line"
            >
              {isExpanded ? "折りたたむ" : "もっと見る"}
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
  // 検索で場所（条件の場所・場所のタブ）を指定していれば、その場所もチャットの操作の表示範囲に入れる（lib/chatCollect.ts。2026-12-29 本人指示）
  const searchExtra = extraBoxesOf([...(applied?.boxes || []), ...(applied?.tabs || [])]);
  const roomEmails: Email[] = kind === "room" ? app.actions.getActionableEmails(chosenRooms, "chat", searchExtra) : [];
  // 移動・削除・既読の対象のメール（チャットを選んだときはそのチャットのメール）
  const chosen: Email[] = kind === "room" ? roomEmails : chosenMails;
  const allPinned = chosenRooms.length > 0 && chosenRooms.every(r => !!chatConfigs[r]?.isPinned);
  const allArchived = chosenRooms.length > 0 && chosenRooms.every(r => app.actions.isArchivedRoom(r));
  const oneMail = singleMail(kind, chosenMails);
  const oneRoom = singleRoom(kind, chosenRooms);
  const clearSelection = () => { setSelected(new Set()); setSelectedRooms(new Set()); setBulkPanel("none"); };

  // 削除・アーカイブ・アーカイブの解除・移動は、一覧・トークと同じ場所の選択・確認の画面と流れ（modals/actionFlow.ts。2026-12-25 本人指示で専用の確認を廃止）。
  // 画面ごとに1段ずつ重ね（端末の「戻る」・← で1段戻る）、見せるのはいちばん上だけ。メールの対象はアカウント入りの印（mailIdentity）で持つ
  const [flowSteps, setFlowSteps] = useState<ActionStep[]>([]);
  const mailByKey = new Map(chosenMails.map(e => [mailIdentity(e, mainEmail), e] as const));
  const flowMails = (targets: string[]) => targets.map(t => mailByKey.get(t)).filter((e): e is Email => !!e);
  const finishFlow = () => { setFlowSteps([]); clearSelection(); };
  const startFlow = (step: ActionStep) => { setBulkPanel("none"); setFlowSteps([step]); };
  const startMailFlow = (action: "archive" | "delete" | "move") =>
    startFlow({ type: "categorized_action_select", targetMode: "msg", targets: [...mailByKey.keys()], action });
  // チャットは集めた表示範囲のそのチャットのメール全体（検索で指定した場所も入れる。集め終えるまでは表示されているメール）
  // アーカイブの解除だけは、検索の場所の指定によらずアーカイブ済みのメール全体（withArchive）
  const extraOf = (step: ActionStep) => (step.type === "confirm_unarchive" ? withArchive(searchExtra) : searchExtra);
  const flowEmails = (targets: string[], targetMode: string, extra: FindBarBoxKey[] = searchExtra) => (targetMode === "msg" ? flowMails(targets)
    : app.actions.collectedMail(targets as RoomKeyStr[], extra) ?? app.actions.getActionableEmails(targets, targetMode, extra));
  const flowOf = (step: ActionStep, depth: number, nav: ActionFlow["nav"]): ActionFlow => ({
    modal: step,
    go: (next) => setFlowSteps(prev => [...prev.slice(0, depth + 1), next]),
    nav,
    emails: (targets, targetMode) => flowEmails(targets, targetMode, extraOf(step)),
    extra: extraOf(step),
    msgCopy: (id) => mailByKey.get(id),
    setTargets: () => {},
    run: () => { app.actions.runConfirmedAction(step, step.targetMode === "msg" ? flowMails(step.targets) : undefined, step.targetMode === "chat" ? flowEmails(step.targets, "chat", extraOf(step)) : undefined); finishFlow(); },
    move: (groups) => { app.actions.applyMoveToIds(groups); finishFlow(); },
    finish: finishFlow,
  });

  // 選んだメールにまとめて操作する（既読・スター・重要。アカウントごとに Gmail へ送る。すでにその状態のものは除く。lib/searchSelection.ts）
  const runBulk = (action: Exclude<SearchBulkAction, "archive" | "delete" | "move">) => {
    const targets = bulkTargets(action, chosen, mainEmail);
    const n = bulkCount(targets);
    if (n === 0) return;
    targets.forEach((ids, account) => {
      if (action === "star" || action === "unstar") app.actions.applyStarToIds(ids, action === "star", account);
      else if (action === "important" || action === "unimportant") app.actions.applyLabelsToIds(ids, { [IMPORTANT_LABEL_ID]: action === "important" }, account);
      else app.actions.applyReadToIds(ids, action === "read", account);
    });
    clearSelection();
  };

  // チャットへの操作（一覧のアクションバーと同じ意味。確認が要るものは一覧と同じ流れ。検索結果を閉じずに行う）
  const runRoomAction = (act: "pin" | "unpin") => {
    chosenRooms.forEach(r => app.actions.updateChatConfigByRoomKey(r, { isPinned: act === "pin" }));
    clearSelection();
  };
  const startRoomFlow = (action: "archive" | "unarchive" | "delete" | "move") => {
    // 件数は場所の選択・解除の確認の画面で、表示範囲のそのチャットのメール全体を集めて数える（前の操作の収集は使わない）
    app.actions.resetCollection();
    startFlow(action === "unarchive" ? { type: "confirm_unarchive", targetMode: "chat", targets: chosenRooms }
      : { type: "categorized_action_select", targetMode: "chat", targets: chosenRooms, action });
  };
  const readSyncOn = isReadSyncOn(app.state.commonMailSettings);
  // チャットの既読・スター・重要：向きは表示中の読み込み済みのメールで決め、表示範囲のそのチャットのメールすべてに当てる（applyChatLabelOp。一覧のアクションバーと同じ）
  const runRoomRead = () => {
    app.actions.applyChatLabelOp(chosenRooms, { kind: "read", read: !allRead(roomEmails) }, searchExtra);
    clearSelection();
  };
  const roomMails = roomEmails.filter(e => !e.id.startsWith("fake-"));
  const runRoomLabel = (label: string, on: boolean) => {
    app.actions.applyChatLabelOp(chosenRooms, { kind: "labels", selection: { [label]: on } }, searchExtra);
    clearSelection();
  };
  // 返信・転送：メール1件のときだけ。転送は宛先選択の画面（トークのアクションバーと同じ）、返信はそのメールのチャットを開いて返信先に決める
  // 検索のシートの上に重ねる（検索の条件・結果はそのまま。← で検索へ、× で検索ごと閉じる）
  const forwardOne = () => { if (oneMail) setForwardMsg(oneMail); };
  const replyOne = () => {
    if (!oneMail) return;
    // 読み込み済みのチャットに無いメール（検索で見つけた古いメールなど）も、チャットへの分け方と同じ判定で相手のチャットを決める。
    // 決まらないのはどのアカウントのメールでもないときだけ（検索はアカウントのメールしか出さない）
    const room = app.computed.resolveRoomOfEmail(oneMail);
    if (!room) return;
    app.actions.setPendingReply({ room, msg: oneMail });
    handleJumpToMessage(room, oneMail, "subject", true); // 返信はチャットの入力欄で書くので、設定に関わらずチャットへ移動する
  };

  // 一覧・トークと同じ部品のアクションバー。並び順の行の上にぴったり重ねて出す（並び順の行はスクロール領域の外に固定し、結果をスクロールしても上下に動かない。はみ出す分は横にスクロールし、「n件選択中」は中央固定。2026-12-16）
  const renderBulkBar = () => {
    const isRoom = kind === "room";
    // 全選択は選んでいる種類の、表示中のものすべて
    const keys = isRoom ? shownSections.flatMap(r => r.rooms.map(i => i.room as string)) : visibleEmails.map(e => mailIdentity(e, mainEmail));
    const uniqueKeys = [...new Set(keys)];
    const n = isRoom ? chosenRooms.length : chosenMails.length;
    // すでにその状態（送信直後の仮 ID だけなど）で対象が0件の操作はグレーアウトする
    const noTarget = (action: Exclude<SearchBulkAction, "archive" | "delete" | "move">) => bulkCount(bulkTargets(action, chosen, mainEmail)) === 0;
    return (
      <ActionBarShell className={ACTION_BAR_COVER} count={n}>
          {/* キャンセル（選択をすべて解除。全選択の左。2026-12-18） */}
          <ActionBarButton plain label="キャンセル" icon={<CloseIcon className={ACTION_BAR_ICON} />}
            onClick={() => { setSelectedRooms(new Set()); setSelected(new Set()); setBulkPanel("none"); }} />
          {/* 全選択は選択するだけ（解除はキャンセル） */}
          <ActionBarButton plain label="全選択" icon={<SelectAllIcon className={ACTION_BAR_ICON} />} disabled={uniqueKeys.length === 0}
            onClick={() => (isRoom ? setSelectedRooms(prev => selectAllKeys(prev, uniqueKeys)) : setSelected(prev => selectAllKeys(prev, uniqueKeys)))} />
          {isRoom ? (
            <>
              {/* チャット：一覧のアクションバーと同じ並び（名前変更は1件） */}
              <ActionBarButton plain label="名前の変更" icon={<RenameIcon className={ACTION_BAR_ICON} />} disabled={!oneRoom} onClick={() => { if (oneRoom) { setRenameValue(app.actions.roomDisplayName(oneRoom as RoomKeyStr)); setBulkPanel("rename"); } }} />
              {/* 既読・未読は Gmail と既読を同期しているときだけ（一覧のアクションバーと同じ。lib/readSync.ts） */}
              {readSyncOn && <ActionBarButton label={allRead(roomEmails) ? "未読" : "既読"} icon={<ReadIcon className={ACTION_BAR_ICON} />} count={n} onClick={runRoomRead} />}
              <ActionBarButton label={allPinned ? "ピン解除" : "ピン留め"} icon={<PinIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => runRoomAction(allPinned ? "unpin" : "pin")} />
              {/* スター・重要・ラベル（メールの選択と同じ並び。表示範囲のそのチャットのメールすべてに当てる。2026-12-29 本人指示） */}
              <ActionBarButton label={allStarred(roomMails) ? "スター解除" : "スター"} icon={<StarIcon className={ACTION_BAR_ICON} filled={allStarred(roomMails)} />} count={n} onClick={() => runRoomLabel(STARRED_LABEL_ID, !allStarred(roomMails))} />
              <ActionBarButton label={allImportant(roomMails) ? "重要解除" : "重要"} icon={<ImportantIcon className={ACTION_BAR_ICON} filled={allImportant(roomMails)} />} count={n} onClick={() => runRoomLabel(IMPORTANT_LABEL_ID, !allImportant(roomMails))} />
              <ActionBarButton label="ラベル" icon={<LabelIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => setBulkPanel("labels")} />
              <ActionBarButton label="移動" icon={<FolderIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => startRoomFlow("move")} />
              <ActionBarButton label={allArchived ? "アーカイブ解除" : "アーカイブ"} icon={<ArchiveIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => startRoomFlow(allArchived ? "unarchive" : "archive")} />
              <ActionBarButton label="削除" icon={<TrashIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => startRoomFlow("delete")} />
            </>
          ) : (
            <>
              {/* メール：トークのアクションバーと同じ（転送・リプライは1件のとき） */}
              <ActionBarButton plain label="転送" icon={<ForwardArrowIcon className={ACTION_BAR_ICON} />} disabled={!oneMail || !canForward(oneMail)} onClick={forwardOne} />
              <ActionBarButton plain label="リプライ" icon={<ReplyArrowIcon className={ACTION_BAR_ICON} />} disabled={!oneMail} onClick={replyOne} />
              <UnsubscribeButton app={app} emails={chosenMails} />
              {readSyncOn && <ActionBarButton label={allRead(chosen) ? "未読" : "既読"} icon={<ReadIcon className={ACTION_BAR_ICON} />} count={n} disabled={noTarget(allRead(chosen) ? "unread" : "read")} onClick={() => runBulk(allRead(chosen) ? "unread" : "read")} />}
              <ActionBarButton label={allStarred(chosen) ? "スター解除" : "スター"} icon={<StarIcon className={ACTION_BAR_ICON} filled={allStarred(chosen)} />} count={n} disabled={noTarget(allStarred(chosen) ? "unstar" : "star")} onClick={() => runBulk(allStarred(chosen) ? "unstar" : "star")} />
              {/* 重要マーク（2026-12-20 にラベルの画面から独立させた。スターと同じく確認なし） */}
              <ActionBarButton label={allImportant(chosen) ? "重要解除" : "重要"} icon={<ImportantIcon className={ACTION_BAR_ICON} filled={allImportant(chosen)} />} count={n} disabled={noTarget(allImportant(chosen) ? "unimportant" : "important")} onClick={() => runBulk(allImportant(chosen) ? "unimportant" : "important")} />
              <ActionBarButton label="ラベル" icon={<LabelIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => setBulkPanel("labels")} />
              <ActionBarButton label="移動" icon={<FolderIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => startMailFlow("move")} />
              <ActionBarButton label="アーカイブ" icon={<ArchiveIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => startMailFlow("archive")} />
              <ActionBarButton label="削除" icon={<TrashIcon className={ACTION_BAR_ICON} />} count={n} onClick={() => startMailFlow("delete")} />
            </>
          )}
      </ActionBarShell>
    );
  };

  if (!active) return null;

  const resultCount = shownSections.reduce((n, r) => n + r.rooms.length + r.emails.length, 0);
  const noResults = !!applied && resultCount === 0;

  const inResults = view === "results" && !!applied;
  const conditionContent = (<>
        <SheetHeader title="検索" />
        <div className={`flex-1 overflow-y-auto overscroll-contain min-h-0 ${floatBars ? "rm-float-scroll [--rm-float-gap:0px] [--rm-nav-room:6.5rem]" : ""}`} data-nav-scroll={navPage ? "conditions" : undefined}>
          {/* 「キーワード」の見出しの下に欄、その下に∨[対象]・∨[含む／含まない]。上に余白を取り、フォーカスの輪がスクロール領域の上端で見切れないようにする。
              その下に条件を見出し＋∨[値] で並べる（2026-12-16） */}
          <div className="px-3 pt-2 pb-4 space-y-4">
            <SearchKeywordBlock keyword={keyword} onKeyword={setKeyword} targetPick={targetPick} onTargetPick={setTargetPick} mode={mode} onMode={setMode} inputRef={inputRef} onEnter={() => { void runSearch(); }}
              onDelete={extraKeywords.length > 0 ? () => { const [next, ...rest] = extraKeywords; setKeyword(next.keyword); setTargetPick(next.targetPick); setMode(next.mode); setExtraKeywords(rest); } : undefined} />
            {extraKeywords.map((k, i) => (
              <SearchKeywordBlock key={i} keyword={k.keyword} onKeyword={(v) => patchExtraKeyword(i, { keyword: v })} targetPick={k.targetPick} onTargetPick={(v) => patchExtraKeyword(i, { targetPick: v })}
                mode={k.mode} onMode={(v) => patchExtraKeyword(i, { mode: v })} onEnter={() => { void runSearch(); }}
                onDelete={() => setExtraKeywords(list => list.filter((_, j) => j !== i))} />
            ))}
            {/* キーワードとアドレスの間の＋（フィルター・タブと同じ kit の AddPillButton。前の欄に入力があるときだけ押せる。2027-01-02） */}
            <AddPillButton label="キーワードを追加" disabled={!canAddSearchKeyword(keywordInputs)} onClick={() => setExtraKeywords(list => [...list, emptySearchKeyword()])} />
            <div className="border-t border-line" />
            {addressOptions.length > 1 && (
              <PickField label="アドレス" value={pickSummary(addrPick, addressValues, a => a)}>
                {/* 長いアドレスも読めるよう、1行に1つ・折り返して出す（2026-12-16） */}
                <CheckList label="アドレス" picked={pickedOf(addrPick, addressValues)} onToggle={(a) => setAddrPick(togglePick(addrPick, addressValues, a))}
                  options={addressOptions.map(o => ({ value: o.address, label: <>{o.address}{o.account && o.account.toLowerCase() !== o.address.toLowerCase() && <span className="block text-[11px] text-faint break-all">{o.account}</span>}</> }))} />
              </PickField>
            )}
            {/* タブ（一覧の種類のタブ。非表示にしたタブも選べる。既定は全部＝絞らない） */}
            <PickField label="タブ" value={pickSummary(tabPick, tabValues, v => tabChoices.find(c => c.value === v)?.label ?? v)}>
              <CheckList label="タブ" picked={pickedOf(tabPick, tabValues)} onToggle={(v) => setTabPick(togglePick(tabPick, tabValues, v))} options={tabChoices} />
            </PickField>
            {/* 条件セット1つ（場所も中。OR は出さない。テキスト条件は上のキーワードの欄と対象の選択、受け取ったアドレスは上のアドレスで選ぶ） */}
            <SearchConditionForm value={{ ...set0, boxes }} onChange={({ boxes: b, ...rest }) => { setBoxes((b || []) as BoxKey[]); putSet0(rest); }} />
          </div>
        </div>
        {/* 検索ボタンは固定表示のまま中央に置く（スクロールしても見える。ほかの画面の「保存」と同じ）。結果を出すのも、Gmail 本体への検索・本文の取得も、このボタン（か Enter）を押したときだけ */}
        <SheetFooter>
          <Button onClick={() => { void runSearch(); }} disabled={isServerSearching || !canSearch}>{isServerSearching ? "検索中" : "検索"}</Button>
        </SheetFooter>
  </>);
  const resultsContent = (<>
        {/* 検索結果専用画面：左上 ← で条件へ、右上 × で検索全体を閉じる（入力欄などの条件の項目は出さない） */}
        <SheetHeader title="検索結果" onBack={leaveResults} />
        {/* 選択時のアクションバーは、結果の上端に重ねる（高さ0の固定枠。結果をスクロールしても上下に動かない）。
            ヘッダーをスクロールで隠すときは一緒に上へずらす（globals.css の .rm-follow-header） */}
        <div className={`${floatBars ? "absolute inset-x-0 top-[var(--rm-inset-top,0px)] rm-follow-header" : "relative"} z-10 flex-shrink-0 h-0`}>
          {kind !== null && <div className="absolute inset-x-0 top-0 h-[5rem] bg-app border-b border-line">{renderBulkBar()}</div>}
        </div>
        <div data-search-results className={`flex-1 overflow-y-auto overscroll-contain min-h-0 ${floatBars ? "rm-float-scroll [--rm-float-gap:0px] [--rm-nav-room:6.5rem]" : ""}`} data-nav-scroll={navPage ? "results" : undefined}
          onScroll={(e) => {
            // 宛先・アドレス・件名・本文いずれも、まだ読み込んでいないチャットが残っていると
            // 検索対象に含まれないため、下までスクロールしたら追加読み込みする
            const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
            if (scrollHeight - Math.abs(scrollTop) - clientHeight < 50 && !app.state.isLoadingMoreChats && !app.state.chatStatusMessage) {
              app.actions.handleLoadMoreChats();
            }
          }}
        >

          <div className="p-3">
          {applied && isServerSearching && (
            <div className="text-center text-xs text-primary font-bold pt-2 pb-1 animate-pulse">検索中</div>
          )}
          {applied && noResults && !isServerSearching && (
            <div className="text-center text-sm text-faint py-10">見つかりませんでした</div>
          )}
          {shownSections.map(r => isRoomSection(r.key)
            ? renderSection(r.key, r.title, r.rooms, (info) => renderRoomRow(info, r.key === "address" ? "address" : "label"), shownSections.length > 1)
            : renderSection(r.key, r.title, r.emails, (e) => renderEmailRow(e, r.key === "body" ? "body" : "subject"), shownSections.length > 1))}
          {applied && app.state.isLoadingMoreChats && (
            <div className="flex justify-center py-2">
              <span className="text-xs text-primary animate-pulse">読み込み中</span>
            </div>
          )}
          {applied && !app.state.isLoadingMoreChats && app.state.chatStatusMessage && (
            <div className="flex justify-center py-2">
              <span className="text-xs text-faint">{app.state.chatStatusMessage}</span>
            </div>
          )}
          </div>
        </div>
  </>);
  const overlays = (<>
      {/* 削除・アーカイブ・アーカイブの解除・移動：一覧・トークと同じ場所の選択・確認の画面（いちばん上の段だけを見せる） */}
      {flowSteps.map((step, i) => (
        <StepSheet key={i} label={STEP_LABEL[step.type] ?? "確認"} hidden={i < flowSteps.length - 1}
          onBack={() => setFlowSteps(prev => prev.slice(0, i))}>
          {(nav) => {
            const flow = flowOf(step, i, nav);
            return step.type === "categorized_action_select" ? <CategorizedActionSelect app={app} flow={flow} />
              : step.type === "confirm_delete" ? <ConfirmDeleteModal app={app} flow={flow} />
              : step.type === "confirm_archive" ? <ConfirmArchiveModal app={app} flow={flow} />
              : <ConfirmUnarchiveModal app={app} flow={flow} />;
          }}
        </StepSheet>
      ))}
      {/* チャットの名前の変更（1件のとき。空にすると元の名前に戻る） */}
      <SubSheet open={bulkPanel === "rename" && !!oneRoom} onClose={() => setBulkPanel("none")} label="名前の変更"
        footer={<SheetFooter><Button variant="primary" onClick={() => { if (oneRoom) app.actions.renameChat(oneRoom as RoomKeyStr, renameValue); clearSelection(); }}>変更する</Button></SheetFooter>}>
        <input type="text" value={renameValue} onChange={(e) => setRenameValue(e.target.value)} aria-label="チャットの名前" className={FIELD_INPUT}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing && oneRoom) { e.preventDefault(); app.actions.renameChat(oneRoom as RoomKeyStr, renameValue); clearSelection(); } }} />
      </SubSheet>
      {/* 選んだメールのラベル（トークの「ラベル」と同じ中身。LabelEditor。適用は右下） */}
      <SubSheet open={bulkPanel === "labels" && kind === "mail" && chosen.length > 0} onClose={() => setBulkPanel("none")} label="ラベル" bare>
        <LabelEditor app={app} emails={chosen.filter(e => !e.id.startsWith("fake-"))} inSheet onApplied={() => { setBulkPanel("none"); setSelected(new Set()); }} onCancel={() => setBulkPanel("none")} />
      </SubSheet>
      {/* 選んだチャットのラベル（同じ LabelEditor。初期の状態は表示中の読み込み済みのメール、適用は表示範囲のそのチャットのメールすべて） */}
      <SubSheet open={bulkPanel === "labels" && kind === "room" && chosenRooms.length > 0} onClose={() => setBulkPanel("none")} label="ラベル" bare>
        <LabelEditor app={app} emails={roomMails} rooms={chosenRooms} extra={searchExtra} inSheet onApplied={clearSelection} onCancel={() => setBulkPanel("none")} />
      </SubSheet>
      {/* 選んだメールの転送：宛先を選ぶ（見出しの ←／×、下の転送が常に見える） */}
      {forwardMsg && (
        <Sheet page onClose={() => setForwardMsg(null)} label="メールを転送" z="z-[60]">
          <ComposeNewChatModal app={app} modal={{ type: "compose_new_chat", targetMode: "current_chat", targets: [], composeMode: "forward", forwardMessage: forwardMsg }}
            nav={{ onBack: () => setForwardMsg(null), onCloseAll: navPage ? undefined : handleClose, onForwarded: () => { handleClose(); } }} />
        </Sheet>
      )}
  </>);
  const content = (<>{!inResults ? conditionContent : resultsContent}{overlays}</>);
  // PCの新しいUI：条件はナビゲーションバーの右隣（ヘッダーも「＜」も出さない）、
  // 結果はその右側に開いて右端まで広げる（ヘッダーと「＜」を出し、「＜」で結果のカラム自体を閉じて条件へ戻る）。
  // 条件は結果が閉じている間も380pxのまま。結果からメッセージ画面を開いている間だけ、
  // 結果も380pxにしてメッセージ画面を右端まで広げる（2026-12-18）
  const column = navPage && !app.state.isMobile;

  return (
    <SheetNavContext.Provider value={{ closeAll: handleClose, page: navPage, legacyPage: page && legacy, appHeader: floatBars, floatBars }}>
      {column ? (
        <div className={`flex h-full min-w-0 bg-app ${talkOpen ? "" : "flex-1"}`} onClick={(e) => e.stopPropagation()} {...navSwipeHandlers}>
          <section ref={firstPaneRef} aria-label="検索" style={{ width: condWidth }} className="flex-shrink-0 border-r border-line h-full min-h-0 flex flex-col relative bg-surface">
            <SheetNavContext.Provider value={{ closeAll: handleClose, page: navPage, columnHeader: "none" }}>{conditionContent}</SheetNavContext.Provider>
            {inResults && <PaneResizer width={condWidth} onChange={setCondWidth} label="検索条件と検索結果の境界" />}
          </section>
          {inResults && (
            <section aria-label="検索結果" style={talkOpen ? { width: resultsWidth } : undefined} className={`${talkOpen ? "flex-shrink-0 border-r border-line" : "flex-1 min-w-0"} h-full min-h-0 flex flex-col relative`}>
              <SheetNavContext.Provider value={{ closeAll: handleClose, page: navPage, columnHeader: "back" }}>
                {resultsContent}
              </SheetNavContext.Provider>
              {talkOpen && <PaneResizer width={resultsWidth} onChange={setResultsWidth} label="検索結果とメッセージの境界" leftOffset={condWidth} />}
            </section>
          )}
          {overlays}
        </div>
      ) : page ? (
        // 新しいUI：モーダルではなく普通の画面（× は無く、ナビバーと ← で行き来する。2026-12-18）。
        // スマホはナビゲーションバーとブラウザの下部バーの分のスペースを下に確保する
        <div className="flex-1 min-w-0 flex justify-center bg-app h-full" onClick={(e) => e.stopPropagation()} {...navSwipeHandlers}>
          <div className="w-full max-w-3xl flex flex-col relative h-full min-h-0">{content}</div>
        </div>
      ) : (
        <Sheet page onClose={handleClose} label="検索" className="min-h-[60dvh]">{content}</Sheet>
      )}
    </SheetNavContext.Provider>
  );
}
