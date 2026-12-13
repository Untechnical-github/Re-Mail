import { useState, useEffect, useMemo } from "react";
import { FilterCriteria, ConditionSet, TextField, TextRule, DateDirection, FindBarBoxKey, messageMatchesFilter, criteriaNeedsContent, missingOwnAddresses, isEmptyFilterCriteria, getFindBarBoxKey, isActionBoxRestricted, getConditionSets } from "../../lib/filterMatch";
import { keysOf, asLocalKey, encodeRoomKey, type RoomKeyStr } from "../../lib/roomKey";
import { isChatArchiveRule } from "../../lib/chatArchive";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { ChatConfig } from "../../types/mail";
import type { Email } from "../../types/email";
import { mergeEmails } from "../../lib/historySync";
import { ModalTabs, accountTabLabel } from "./shared";
import { customTabName, MAX_CUSTOM_TABS, type CustomTab } from "../../lib/customTabs";
import { TEXT_FIELD_LABELS, summarizeConditionSet } from "../../lib/filterSummary";

type FilterToolAction = "archive" | "star" | "move" | "delete" | "read" | "unread";
type FilterToolScreen = "list" | "conditions" | "orList" | "action" | "confirm";
type ThreeWay = "any" | "yes" | "no";

const FILTER_BOX_LABELS: Record<FindBarBoxKey, string> = {
  inbox: "受信箱", archive: "アーカイブ", sent: "送信済み", spam: "迷惑メール", trash: "ゴミ箱",
};
const FILTER_ACTIONS: [FilterToolAction, string][] = [
  ["archive", "アーカイブ"], ["star", "スターを付ける"], ["move", "移動"], ["delete", "削除"], ["read", "既読"], ["unread", "未読"],
];
const MOVE_DEST_LABELS: Record<string, string> = { INBOX: "受信箱", ARCHIVE: "アーカイブ", SPAM: "迷惑メール", TRASH: "ゴミ箱" };
// legacy_hide は廃止した「非表示」の継続フィルター（どのメールにも効かない。消せるように一覧には出す）
const FILTER_KIND_LABELS: Record<string, string> = { archive: "アーカイブ", chat_archive: "チャットのアーカイブ・継続", legacy_hide: "非表示（廃止したため動作しません）", star: "スターを付ける", move: "移動", delete: "削除", read: "既読", unread: "未読" };
const FILTER_ACTION_VERB: Record<string, string> = { archive: "アーカイブする", star: "スターを付ける", move: "移動する", delete: "削除する", read: "既読にする", unread: "未読にする" };

// chatConfigs の1行が継続フィルターか（どのアクションか）を判定する。以前の条件で集めるフィルターチャット（isGroup かつ filterCriteria）は
// 2026-12-11 に廃止し、設定の読み込み時に消している（filterMatch.ts の isLegacyFilterChat）ので、ここには来ない
function filterKindOf(cfg: ChatConfig | undefined): FilterToolAction | "legacy_hide" | "chat_archive" | null {
  if (!cfg || cfg.isGroup) return null;
  if (cfg.filterAction === "hide") return "legacy_hide";
  // チャットのアーカイブの継続ルール（チャットのアクションバーの「アーカイブ」で作る。編集はできず、削除＝アーカイブの解除）
  if (isChatArchiveRule(cfg)) return "chat_archive";
  if (cfg.filterAction) return cfg.filterAction;
  return null;
}

// アクションを選んだときの保存場所の初期値（そのアクションで対象にできる場所すべて）
function defaultActionBoxes(a: FilterToolAction): FindBarBoxKey[] {
  return (Object.keys(FILTER_BOX_LABELS) as FindBarBoxKey[]).filter(b => !isActionBoxRestricted(a, b));
}

function ThreeWayToggle({ label, value, onChange, yesLabel, noLabel }: {
  label: string; value: ThreeWay; onChange: (v: ThreeWay) => void; yesLabel: string; noLabel: string;
}) {
  return (
    <div>
      <div className="text-xs font-bold text-gray-400 mb-1">{label}</div>
      <div className="flex gap-1 text-[11px] font-bold">
        <button onClick={() => onChange("any")} className={`px-2.5 py-1 rounded ${value === "any" ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#2f3136]"}`}>問わない</button>
        <button onClick={() => onChange("yes")} className={`px-2.5 py-1 rounded ${value === "yes" ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#2f3136]"}`}>{yesLabel}</button>
        <button onClick={() => onChange("no")} className={`px-2.5 py-1 rounded ${value === "no" ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#2f3136]"}`}>{noLabel}</button>
      </div>
    </div>
  );
}

// フィルターツール: 条件（受信/送信・宛先名/アドレス/件名/本文のキーワード・期間・添付有無・
// 返信/転送・HTML/テキスト）を組み合わせた「条件セット」をいくつでも追加でき（OR結合）、
// それとは別に保存場所（AND結合）で絞り込んだ上で、アーカイブ/スターを付ける/移動/削除/既読/未読を行う。
// フィルターはすべて継続（Gmailのフィルターと同様に、保存した時点で一致しているメールにその場で適用し、
// その後も新着メールに自動で1回だけ適用し続ける）。一回限りの実行と「これまでのメールを含めない」は 2026-12-11 に廃止した。
// クリックすると、まず保存済みフィルター（継続アクション）の一覧画面が開き、
// 「作成」または各行の「編集」から、条件→OR一覧→アクション選択→確認、の4画面を進む。
// mode="tab" は「タブを編集」：種類タブの右端のボタンから開く。条件の画面（条件・OR一覧）はフィルターと同じ部品で、
// アクション・確認の画面は無く、保存すると表示専用のタブになる（app/lib/customTabs.ts。フィルターではないのでフィルター一覧には出ない）。
// タブの名前は条件から自動で付く。アカウント・受け取ったアドレスの指定は無い（アカウントをまたぐタブ。アドレスの絞り込みは上のアドレスのタブで行う）
export function FilterToolModal({ app, mode = "filter" }: { app: MailAppHook; mode?: "filter" | "tab" }) {
  const tabMode = mode === "tab";
  const { modal, chatConfigs } = app.state;
  const active = modal?.type === (tabMode ? "tab_edit" : "filter_tool") ? modal : null;

  const [screen, setScreen] = useState<FilterToolScreen>("list");
  const [editingId, setEditingId] = useState<RoomKeyStr | null>(null);
  // タブの編集中のタブ（null は新しく追加）
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [tabFull, setTabFull] = useState(false);
  const [deleteConfirmTabId, setDeleteConfirmTabId] = useState<string | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<RoomKeyStr | null>(null);

  const [filterName, setFilterName] = useState("");
  const [action, setAction] = useState<FilterToolAction>("archive");

  // OR結合される条件セット一覧（確定済み）と、今まさに編集中の1セット分のドラフト
  const [conditionSets, setConditionSets] = useState<ConditionSet[]>([]);
  const [editingSetIndex, setEditingSetIndex] = useState<number | null>(null);
  const [draftDirection, setDraftDirection] = useState<"any" | DateDirection>("any");
  const [textRules, setTextRules] = useState<TextRule[]>([]);
  const [dateEnabled, setDateEnabled] = useState(false);
  const [dateFrom, setDateFrom] = useState("");
  const [dateTo, setDateTo] = useState("");
  const [attachmentChoice, setAttachmentChoice] = useState<ThreeWay>("any");
  const [replyChoice, setReplyChoice] = useState<ThreeWay>("any");
  const [forwardChoice, setForwardChoice] = useState<ThreeWay>("any");
  const [formatChoice, setFormatChoice] = useState<"any" | "html" | "text">("any");
  // 未読（yes）か既読（no）か。問わないなら any
  const [unreadChoice, setUnreadChoice] = useState<ThreeWay>("any");

  const [actionBoxes, setActionBoxes] = useState<FindBarBoxKey[]>(() => defaultActionBoxes("archive"));
  const [destination, setDestination] = useState<string>("INBOX");
  // このフィルターのアカウント。フィルターはアカウントごとに分けて保存し、そのアカウントのメールにだけ効く
  const [filterAccountEmail, setFilterAccountEmail] = useState("");
  // 受け取ったアドレスの条件（そのアカウントの自分のアドレスから複数選ぶ。空＝全アドレス。README §7.7）
  const [ownAddrFilter, setOwnAddrFilter] = useState<string[]>([]);
  // フィルターの一覧で開いているアカウントのタブ（空なら最初のアカウント）
  const [filterTab, setFilterTab] = useState("");

  const myEmail = app.auth?.session?.user?.email || "";
  // メールごとの自分のアドレス（受け取ったアドレスの条件・送受信の判定に使う）
  const ownContextOf = app.actions.ownContextOf;
  const linkedAccounts: string[] = app.state.linkedAccounts || [];

  const existingFilters = useMemo(() => {
    return keysOf(chatConfigs)
      .map(id => ({ id, cfg: chatConfigs[id], kind: filterKindOf(chatConfigs[id]) }))
      .filter(f => f.kind !== null);
  }, [chatConfigs]);

  const clearDraft = () => {
    setDraftDirection("any");
    setTextRules([]);
    setDateEnabled(false); setDateFrom(""); setDateTo("");
    setAttachmentChoice("any"); setReplyChoice("any"); setForwardChoice("any"); setFormatChoice("any"); setUnreadChoice("any");
  };

  const loadDraftFromSet = (set: ConditionSet) => {
    setDraftDirection(set.direction || "any");
    setTextRules(set.textRules ? set.textRules.map(r => ({ ...r })) : []);
    if (set.dateRange) {
      setDateEnabled(true); setDateFrom(set.dateRange.from || ""); setDateTo(set.dateRange.to || "");
    } else {
      setDateEnabled(false); setDateFrom(""); setDateTo("");
    }
    setAttachmentChoice(set.hasAttachment === undefined ? "any" : set.hasAttachment ? "yes" : "no");
    setReplyChoice(set.isReply === undefined ? "any" : set.isReply ? "yes" : "no");
    setForwardChoice(set.isForward === undefined ? "any" : set.isForward ? "yes" : "no");
    setFormatChoice(set.format || "any");
    setUnreadChoice(set.isUnread === undefined ? "any" : set.isUnread ? "yes" : "no");
  };

  const draftToConditionSet = (): ConditionSet => {
    const s: ConditionSet = {};
    if (draftDirection !== "any") s.direction = draftDirection;
    const validRules = textRules.filter(r => r.keyword.trim().length > 0);
    if (validRules.length > 0) s.textRules = validRules;
    if (dateEnabled && (dateFrom || dateTo)) s.dateRange = { from: dateFrom || undefined, to: dateTo || undefined };
    if (attachmentChoice !== "any") s.hasAttachment = attachmentChoice === "yes";
    if (replyChoice !== "any") s.isReply = replyChoice === "yes";
    if (forwardChoice !== "any") s.isForward = forwardChoice === "yes";
    if (formatChoice !== "any") s.format = formatChoice;
    if (unreadChoice !== "any") s.isUnread = unreadChoice === "yes";
    return s;
  };
  const isDraftEmpty = () => {
    const s = draftToConditionSet();
    return !s.direction && !s.textRules && !s.dateRange && s.hasAttachment === undefined && s.isReply === undefined && s.isForward === undefined && s.format === undefined && s.isUnread === undefined;
  };

  const resetBuilderFields = () => {
    setFilterName(`フィルター${existingFilters.length + 1}`);
    setAction("archive");
    setConditionSets([]);
    setEditingSetIndex(null);
    clearDraft();
    setActionBoxes(defaultActionBoxes("archive"));
    setDestination("INBOX");
    setFilterAccountEmail("");
    setOwnAddrFilter([]);
  };

  useEffect(() => {
    if (!active) return;
    setScreen("list");
    setEditingId(null);
    setDeleteConfirmId(null);
    setDeleteConfirmTabId(null);
    setEditingTabId(null);
    // 選んでいるタブのアカウントのフィルターを開く（「すべて」タブなら先頭のアドレスのタブのアカウント）
    setFilterTab(app.state.activeTabAccount);
  }, [!!active]);
  // 「受け取ったアドレス」の選択肢にエイリアス（sendAs）を含めるため、開いたとき・対象のアカウントを切り替えたときに、
  // まだ読めていないアカウントの sendAs を読みにいく（読めたら選択肢に足される）
  const sendAsTarget = filterAccountEmail || filterTab || app.state.activeTabAccount || myEmail;
  useEffect(() => {
    if (!active || tabMode) return;
    app.actions.ensureSendAs(sendAsTarget);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき・対象のアカウントが変わったときだけ読みにいく（関数は描画ごとに作り直されるため入れない）
  }, [!!active, sendAsTarget]);

  // account：このフィルターを作るアカウント（フィルターの一覧で、どのアカウントの欄から作ったか）
  const openCreate = (account: string) => {
    setEditingId(null);
    resetBuilderFields();
    setFilterAccountEmail(account);
    setScreen("conditions");
  };

  // タブ：追加・編集（条件の画面はフィルターと同じ）・保存・削除
  const openTabCreate = () => {
    setEditingTabId(null);
    setTabFull(false);
    resetBuilderFields();
    setScreen("conditions");
  };
  const openTabEdit = (tab: CustomTab) => {
    setEditingTabId(tab.id);
    setTabFull(false);
    resetBuilderFields();
    setConditionSets(tab.conditionSets.map(s => ({ ...s })));
    setScreen("orList");
  };
  const saveTab = () => {
    const ok = editingTabId ? app.actions.editTab(editingTabId, conditionSets) : app.actions.addTab(conditionSets);
    if (ok) { setScreen("list"); setEditingTabId(null); } else setTabFull(true);
  };

  const openEdit = (id: RoomKeyStr) => {
    const cfg = chatConfigs[id];
    if (!cfg) return;
    const kind = filterKindOf(cfg);
    if (!kind || kind === "legacy_hide" || kind === "chat_archive") return;
    setEditingId(id);
    setFilterName(cfg.customName || "");
    setAction(kind);
    const crit: FilterCriteria = cfg.filterCriteria || {};
    const sets = getConditionSets(crit);
    setConditionSets(sets.map(s => ({ ...s })));
    setEditingSetIndex(null);
    clearDraft();
    setActionBoxes(crit.boxes ? [...crit.boxes] : []);
    setDestination(cfg.filterDestination || "INBOX");
    // フィルターは、それを保存しているアカウント（チャットのキーのアカウント）のもの
    setFilterAccountEmail(app.actions.roomAccountEmail(id));
    setOwnAddrFilter(Array.isArray(crit.ownAddresses) ? crit.ownAddresses.filter((a): a is string => typeof a === "string") : []);
    setScreen("orList");
  };

  const handleSelectAction = (a: FilterToolAction) => {
    setAction(a);
    setActionBoxes(defaultActionBoxes(a));
  };

  // 「条件」画面の「次へ」: 編集中のドラフトを確定してOR一覧画面へ
  const commitDraftAndGoToOrList = () => {
    const set = draftToConditionSet();
    const empty = isDraftEmpty();
    setConditionSets(prev => {
      const next = [...prev];
      if (editingSetIndex !== null) {
        if (empty) next.splice(editingSetIndex, 1);
        else next[editingSetIndex] = set;
      } else if (!empty) {
        next.push(set);
      }
      return next;
    });
    setEditingSetIndex(null);
    setScreen("orList");
  };

  const openAddConditionSet = () => {
    clearDraft();
    setEditingSetIndex(null);
    setScreen("conditions");
  };
  const openEditConditionSet = (index: number) => {
    loadDraftFromSet(conditionSets[index]);
    setEditingSetIndex(index);
    setScreen("conditions");
  };
  const deleteConditionSet = (index: number) => {
    setConditionSets(prev => prev.filter((_, i) => i !== index));
  };

  const updateRule = (index: number, updates: Partial<TextRule>) => {
    setTextRules(prev => prev.map((r, i) => (i === index ? { ...r, ...updates } : r)));
  };
  const removeRule = (index: number) => setTextRules(prev => prev.filter((_, i) => i !== index));

  // 保存場所を含まない、内容条件（OR結合された条件セット）＋対象アカウントのみのFilterCriteria。
  // アクションの保存場所チェックボックスの件数集計に、保存場所以外の条件だけを適用するために使う
  const criteriaWithoutBoxes: FilterCriteria = useMemo(
    () => ({ conditionSets, accountEmail: filterAccountEmail || undefined, ownAddresses: ownAddrFilter.length > 0 ? ownAddrFilter : undefined }),
    [conditionSets, filterAccountEmail, ownAddrFilter]
  );

  const boxCounts = useMemo(() => {
    const counts: Record<string, number> = { inbox: 0, archive: 0, sent: 0, spam: 0, trash: 0 };
    app.computed.allUniqueEmails.forEach(e => {
      if (!messageMatchesFilter(e, criteriaWithoutBoxes, myEmail, ownContextOf(e))) return;
      const box = getFindBarBoxKey(e);
      counts[box] = (counts[box] || 0) + 1;
    });
    return counts;
  }, [criteriaWithoutBoxes, app.computed.allUniqueEmails, myEmail, ownContextOf]);

  const criteria: FilterCriteria = useMemo(() => {
    const c: FilterCriteria = { conditionSets };
    if (filterAccountEmail) c.accountEmail = filterAccountEmail;
    if (ownAddrFilter.length > 0) c.ownAddresses = ownAddrFilter;
    if (actionBoxes.length > 0) c.boxes = actionBoxes;
    return c;
  }, [conditionSets, actionBoxes, filterAccountEmail, ownAddrFilter]);

  // 本文が要る条件（本文の語・転送・HTML・添付・返信）のときは、このアカウントの本文をまだ取っていないメールの本文を取る
  // （一覧は本文なしで取るため。取るまでは件数に入らない〔messageMatchesFilter〕。README §11.1）
  const needsContent = criteriaNeedsContent(criteria);
  const partialOfAccount = (list: Email[]) => list.filter(e => e.partial && (e.accountId || myEmail).toLowerCase() === (filterAccountEmail || myEmail).toLowerCase());
  useEffect(() => {
    if (!active || !needsContent || tabMode) return;
    const partial = partialOfAccount(app.computed.allUniqueEmails);
    if (partial.length > 0) void app.actions.loadBodies(partial);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 条件・アカウントが変わったときだけ（読み込みで一覧が変わるたびに取り直さない）
  }, [active, needsContent, filterAccountEmail]);

  const isActionBoxesEmpty = actionBoxes.length === 0;
  const isCriteriaEmpty = isEmptyFilterCriteria(criteria);
  const canExecute = !!filterName.trim() && !isCriteriaEmpty && !isActionBoxesEmpty;

  // 保存したとき、今あるメール（読み込み済み）のうち何件にその場で効くか（プレビュー）。削除は送信済み・自分が送ったメール・ゴミ箱のメールを
  // 対象にしない（applyDeleteToIds と同じ）ので、その分を除いて数える
  const affectedNowCount = useMemo(() => {
    if (isCriteriaEmpty) return 0;
    return app.computed.allUniqueEmails.filter(e => {
      if (!messageMatchesFilter(e, criteria, myEmail, ownContextOf(e))) return false;
      if (action === "delete" && (e.labelIds?.includes("TRASH") || e.labelIds?.includes("SENT") || e.isMe)) return false;
      // 既読・未読にするは、いまと違う状態のメールだけを数える（すでに既読のメールは「既読にする」の対象に入れない）
      if (action === "read" && !e.labelIds?.includes("UNREAD")) return false;
      if (action === "unread" && e.labelIds?.includes("UNREAD")) return false;
      return true;
    }).length;
  }, [isCriteriaEmpty, action, criteria, app.computed.allUniqueEmails, myEmail, ownContextOf]);

  const handleClose = () => app.actions.safeBack();

  // 対象はフィルターのアカウントのメールだけなので、そのアカウントとして操作する（同じ ID のほかのアカウントのメールに当てない）
  const applyAction = (ids: string[]) => {
    if (ids.length === 0) return;
    const account = filterAccountEmail || undefined;
    if (action === "archive") app.actions.applyArchiveToIds(ids, account);
    else if (action === "star") app.actions.applyStarToIds(ids, true, account);
    else if (action === "move") app.actions.applyMoveToIds([{ ids, destination, account }]);
    else if (action === "delete") app.actions.applyDeleteToIds(ids, account);
    else if (action === "read" || action === "unread") app.actions.applyReadToIds(ids, action === "read", account);
  };

  const [isSaving, setIsSaving] = useState(false);
  const handlePrimary = async () => {
    if (!canExecute || isSaving) return;
    // 本文が要る条件なら、本文をまだ取っていないメールの本文を取ってから一致を数える（取らずに保存すると、そのメールに効かないまま適用の時刻が進む）
    let candidates = app.computed.allUniqueEmails;
    if (needsContent) {
      const partial = partialOfAccount(candidates);
      if (partial.length > 0) {
        setIsSaving(true);
        try {
          const { loaded, failed } = await app.actions.loadBodies(partial, { force: true });
          candidates = mergeEmails(candidates, loaded, myEmail);
          if (failed.length > 0) {
            app.actions.showErrorToast(`${failed.length}件のメールの本文を読み込めなかったため、今回の適用から外しました。少し待ってからフィルターを保存し直すと、そのメールにも効きます。`);
          }
        } finally {
          setIsSaving(false);
        }
      }
    }
    const name = filterName.trim();
    const existingKind = editingId ? filterKindOf(chatConfigs[editingId]) : null;
    // 対象アカウントを変えたら、保存する置き場所（そのアカウント）が変わるので、作り直す
    const accountChanged = !!editingId && (chatConfigs[editingId]?.filterCriteria?.accountEmail || "") !== (filterAccountEmail || "");

    const matchedIds = candidates.filter(e => messageMatchesFilter(e, criteria, myEmail, ownContextOf(e))).map(e => e.id);

    // フィルターはすべて継続で保存する
    const reuseId = !!editingId && existingKind === action && !accountChanged;
    if (editingId && !reuseId) app.actions.deleteChatConfigByRoomKey(editingId);
    const now = new Date().toISOString();
    const createdAt = reuseId ? (chatConfigs[editingId!]?.filterCreatedAt || now) : now;
    const updates = {
      customName: name, filterCriteria: criteria, filterAction: action, filterContinuous: true,
      filterDestination: action === "move" ? destination : undefined,
      filterCreatedAt: createdAt, filterLastAppliedAt: now,
    };
    if (reuseId) {
      // 既存フィルターの編集: chatConfigs のキーと同じ複合キー（editingId）をそのまま使う
      app.actions.updateChatConfigByRoomKey(editingId!, updates);
    } else {
      // 新規のローカルキーで、対象のアカウントの名義で作る（そのアカウントだけでログインしても使える。
      // 既存の複合キーではないため直接updateChatConfigを使う）
      const localId = `filter:${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
      app.actions.updateChatConfig(asLocalKey(localId), updates, filterAccountEmail || myEmail);
    }
    // 保存した時点で一致しているメール（読み込み済み）にもその場で適用する。以降に届く新着メールは
    // 自動適用エンジン（filterLastAppliedAt=now）の対象になる
    applyAction(matchedIds);
    app.actions.exitAfterAction();
  };

  if (!active) return null;

  if (tabMode && screen === "list") {
    return (
      <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4" onClick={handleClose}>
        <div className="bg-[#313338] rounded-lg shadow-2xl w-full max-w-md flex flex-col border border-[#1E1F22]" style={{ maxHeight: "85dvh" }} onClick={(e) => e.stopPropagation()}>
          <div className="p-4 border-b border-[#1E1F22] flex-shrink-0">
            <h2 className="text-lg font-bold text-white">タブを編集</h2>
            <p className="text-[11px] text-gray-500 mt-1">条件に合うメールを含むチャットだけを出す、表示専用のタブです（フィルターのようにメールを動かしません）。名前は条件から自動で付きます</p>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            <button
              onClick={openTabCreate}
              disabled={app.state.customTabs.length >= MAX_CUSTOM_TABS}
              className="w-full text-left px-3 py-2.5 rounded bg-[#2B2D31] text-sm text-white hover:bg-[#35373C] transition font-bold disabled:opacity-40 disabled:pointer-events-none"
            >
              ＋ 新しいタブを追加{app.state.customTabs.length >= MAX_CUSTOM_TABS ? `（${MAX_CUSTOM_TABS}個まで）` : ""}
            </button>
            {app.state.customTabs.length === 0 && <div className="text-xs text-gray-500 text-center py-6">追加したタブはありません</div>}
            {app.state.customTabs.map(tab => (
              <div key={tab.id} className="flex items-center justify-between gap-2 bg-[#232428] rounded p-2.5">
                {deleteConfirmTabId === tab.id ? (
                  <>
                    <span className="text-xs text-gray-300 flex-1">このタブを削除しますか？（メールは変わりません）</span>
                    <button onClick={() => { app.actions.deleteTab(tab.id); setDeleteConfirmTabId(null); }} className="text-xs font-bold text-red-400 hover:text-red-300 px-2 flex-shrink-0">はい</button>
                    <button onClick={() => setDeleteConfirmTabId(null)} className="text-xs font-bold text-gray-400 hover:text-white px-2 flex-shrink-0">いいえ</button>
                  </>
                ) : (
                  <>
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-bold text-white truncate">{customTabName(tab)}</div>
                      <div className="text-[11px] text-gray-500 truncate">{tab.conditionSets.map(summarizeConditionSet).join(" ／ ")}</div>
                    </div>
                    <button onClick={() => openTabEdit(tab)} className="text-xs font-bold text-[#5865F2] hover:text-white px-2 flex-shrink-0">編集</button>
                    <button onClick={() => setDeleteConfirmTabId(tab.id)} className="text-xs font-bold text-red-400 hover:text-red-300 px-2 flex-shrink-0">削除</button>
                  </>
                )}
              </div>
            ))}
          </div>
          <div className="p-4 border-t border-[#1E1F22] flex justify-end flex-shrink-0">
            <button onClick={handleClose} className="px-4 py-2 hover:underline text-gray-300 text-sm">閉じる</button>
          </div>
        </div>
      </div>
    );
  }

  if (screen === "list") {
    return (
      <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4" onClick={handleClose}>
        <div className="bg-[#313338] rounded-lg shadow-2xl w-full max-w-md flex flex-col border border-[#1E1F22]" style={{ maxHeight: "85dvh" }} onClick={(e) => e.stopPropagation()}>
          <div className="p-4 border-b border-[#1E1F22] flex-shrink-0">
            <h2 className="text-lg font-bold text-white">フィルター</h2>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {/* ログインしているアカウントごとにタブで分ける。フィルターはアカウントごとに別々に保存し、そのアカウントのメールにだけ効く */}
            {(() => {
              const accounts = [myEmail, ...linkedAccounts].filter(Boolean);
              const sameAcc = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
              const acc = accounts.find(a => sameAcc(a, filterTab)) || accounts[0] || "";
              const filters = existingFilters.filter(f => sameAcc(app.actions.roomAccountEmail(f.id), acc));
              // ログアウトしたアカウントなどに残っているフィルターは、最初のアカウントのタブに出す（消せるように）
              if (acc === accounts[0]) filters.push(...existingFilters.filter(f => !accounts.some(a => sameAcc(app.actions.roomAccountEmail(f.id), a))));
              const profiles = app.state.linkedAccountProfiles as Record<string, { name?: string }>;
              const nameOf = (a: string) => a === myEmail ? (app.auth?.session?.user?.name || undefined) : profiles?.[a]?.name;
              return (
                <>
                  {accounts.length > 1 && (
                    <>
                      <ModalTabs tabs={accounts.map(a => ({ key: a, label: accountTabLabel(a, nameOf(a)), title: a }))} active={acc} onChange={setFilterTab} />
                      <div className="text-[11px] text-gray-500 truncate">{acc} のフィルター（このアカウントのメールにだけ効きます）</div>
                    </>
                  )}
                  <button
                    onClick={() => openCreate(acc)}
                    className="w-full text-left px-3 py-2.5 rounded bg-[#2B2D31] text-sm text-white hover:bg-[#35373C] transition font-bold"
                  >
                    ＋ 新しいフィルターを作成
                  </button>
                  {filters.length === 0 && (
                    <div className="text-xs text-gray-500 text-center py-6">保存されたフィルターはありません</div>
                  )}
                  {filters.map(({ id, cfg, kind }) => (
                    <div key={id} className="flex items-center justify-between gap-2 bg-[#232428] rounded p-2.5">
                      {deleteConfirmId === id ? (
                        <>
                          <span className="text-xs text-gray-300 flex-1">{kind === "chat_archive" ? "アーカイブを解除し、アーカイブ済みのメールを受信箱に戻しますか？" : "本当に削除しますか？"}</span>
                          <button
                            onClick={() => {
                              // チャットのアーカイブのルールを消すときは、アーカイブの解除（ルールを消して、アーカイブ済みのメールを受信箱に戻す）
                              if (kind === "chat_archive" && cfg.filterArchiveRoom) void app.actions.unarchiveChats([encodeRoomKey(app.actions.roomAccountEmail(id), cfg.filterArchiveRoom)]);
                              else app.actions.deleteChatConfigByRoomKey(id);
                              setDeleteConfirmId(null);
                            }}
                            className="text-xs font-bold text-red-400 hover:text-red-300 px-2 flex-shrink-0"
                          >はい</button>
                          <button onClick={() => setDeleteConfirmId(null)} className="text-xs font-bold text-gray-400 hover:text-white px-2 flex-shrink-0">いいえ</button>
                        </>
                      ) : (
                        <>
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-bold text-white truncate">{cfg.customName || app.actions.roomLocalKey(id)}</div>
                            <div className="text-[11px] text-gray-500">{kind === "legacy_hide" || kind === "chat_archive" ? FILTER_KIND_LABELS[kind] : `${FILTER_KIND_LABELS[kind!]}・継続`}</div>
                          </div>
                          {kind !== "legacy_hide" && kind !== "chat_archive" && <button onClick={() => openEdit(id)} className="text-xs font-bold text-[#5865F2] hover:text-white px-2 flex-shrink-0">編集</button>}
                          <button onClick={() => setDeleteConfirmId(id)} className="text-xs font-bold text-red-400 hover:text-red-300 px-2 flex-shrink-0">{kind === "chat_archive" ? "解除" : "削除"}</button>
                        </>
                      )}
                    </div>
                  ))}
                </>
              );
            })()}
          </div>
          <div className="p-4 border-t border-[#1E1F22] flex justify-end flex-shrink-0">
            <button onClick={handleClose} className="px-4 py-2 hover:underline text-gray-300 text-sm">キャンセル</button>
          </div>
        </div>
      </div>
    );
  }

  if (screen === "orList") {
    return (
      <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4" onClick={handleClose}>
        <div className="bg-[#313338] rounded-lg shadow-2xl w-full max-w-md flex flex-col border border-[#1E1F22]" style={{ maxHeight: "85dvh" }} onClick={(e) => e.stopPropagation()}>
          <div className="p-4 border-b border-[#1E1F22] flex items-center gap-3 flex-shrink-0">
            <button onClick={() => setScreen("list")} className="text-gray-400 hover:text-white font-bold text-lg transition">←</button>
            <h2 className="text-lg font-bold text-white flex-1">条件（OR）</h2>
          </div>

          {tabMode ? (
            <div className="px-4 pt-3 flex-shrink-0">
              <label className="text-xs font-bold text-gray-400 mb-1 block">タブの名前（条件から自動で付きます）</label>
              <div className="w-full bg-[#1E1F22] text-sm text-white px-3 py-2 rounded truncate">{customTabName({ conditionSets })}</div>
            </div>
          ) : (
          <div className="px-4 pt-3 flex-shrink-0">
            <label className="text-xs font-bold text-gray-400 mb-1 block">名前</label>
            <input
              type="text"
              value={filterName}
              onChange={(e) => setFilterName(e.target.value)}
              placeholder="フィルター名を入力"
              className="w-full bg-[#1E1F22] text-sm text-white px-3 py-2 rounded focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
            />
          </div>
          )}

          {/* フィルターはアカウントごと。どのアカウントのフィルターかを出す（アカウントが2つ以上のときだけ） */}
          {!tabMode && linkedAccounts.length > 0 && (
            <div className="px-4 pt-3 flex-shrink-0 text-[11px] text-gray-500 truncate">{filterAccountEmail} のフィルター（このアカウントのメールにだけ効きます）</div>
          )}
          {/* 受け取ったアドレス：アドレスが2つ以上あるアカウント（か、もう指定してあるとき）だけ出す。
              Gmail 側で消えた・受信専用から外れたアドレスは「見つからないアドレス」と出し、そのアドレスには効かない */}
          {!tabMode && (() => {
            const known = app.actions.ownAddressesFor(filterAccountEmail || myEmail);
            const missing = missingOwnAddresses({ ownAddresses: ownAddrFilter }, known);
            if (known.length < 2 && ownAddrFilter.length === 0) return null;
            const toggle = (addr: string) => setOwnAddrFilter(prev => prev.includes(addr) ? prev.filter(a => a !== addr) : [...prev, addr]);
            return (
              <div className="px-4 pt-3 flex-shrink-0">
                <div className="text-xs font-bold text-gray-400 mb-1">受け取ったアドレス（選ばなければすべてのアドレス）</div>
                <div className="flex flex-wrap gap-1 text-[11px] font-bold">
                  {known.map(addr => (
                    <button
                      key={addr}
                      onClick={() => toggle(addr)}
                      title={addr}
                      className={`px-2 py-1 rounded border transition truncate max-w-[220px] ${ownAddrFilter.includes(addr) ? "bg-[#2B2D31] border-[#4752C4] text-[#5865F2]" : "bg-[#1E1F22] border-[#1E1F22] text-gray-500 hover:text-gray-300"}`}
                    >
                      {addr}
                    </button>
                  ))}
                  {missing.map(addr => (
                    <button
                      key={addr}
                      onClick={() => toggle(addr)}
                      title={`${addr}（見つからないアドレス。押すと条件から外します）`}
                      className="px-2 py-1 rounded border border-red-500/40 bg-red-500/10 text-red-400 truncate max-w-[260px]"
                    >
                      {addr}（見つからないアドレス）
                    </button>
                  ))}
                </div>
              </div>
            );
          })()}

          <div className="flex-1 overflow-y-auto p-4 space-y-2">
            <div className="text-xs font-bold text-gray-400 mb-1">いずれか1つに一致すれば対象になります（OR）</div>
            {conditionSets.length === 0 && (
              <div className="text-xs text-gray-500 text-center py-4">条件がありません（保存場所の条件だけで絞り込む場合はそのままでも構いません）</div>
            )}
            {conditionSets.map((set, i) => (
              <div key={i} className="flex items-start justify-between gap-2 bg-[#232428] rounded p-2.5">
                <div className="text-xs text-gray-300 flex-1 min-w-0">{summarizeConditionSet(set)}</div>
                <div className="flex gap-2 flex-shrink-0">
                  <button onClick={() => openEditConditionSet(i)} className="text-xs font-bold text-[#5865F2] hover:text-white px-1">編集</button>
                  <button onClick={() => deleteConditionSet(i)} className="text-xs font-bold text-red-400 hover:text-red-300 px-1">削除</button>
                </div>
              </div>
            ))}
            <button
              onClick={openAddConditionSet}
              className="w-full text-left px-3 py-2 rounded bg-[#2B2D31] text-xs text-[#5865F2] hover:bg-[#35373C] transition font-bold"
            >
              ＋ 別の条件をOR追加
            </button>
          </div>

          <div className="p-4 border-t border-[#1E1F22] flex justify-end gap-3 flex-shrink-0">
            <button onClick={handleClose} className="px-4 py-2 hover:underline text-gray-300 text-sm">キャンセル</button>
            {tabMode && tabFull && <span className="text-[11px] text-red-400 self-center">保存できませんでした（条件を1つ以上入れ、タブは{MAX_CUSTOM_TABS}個までです）</span>}
            <button
              disabled={tabMode ? conditionSets.length === 0 : !filterName.trim()}
              onClick={() => (tabMode ? saveTab() : setScreen("action"))}
              className="px-4 py-2 bg-[#5865F2] text-white rounded text-sm font-bold hover:bg-[#4752C4] disabled:bg-[#3f4147] disabled:text-gray-500 transition"
            >
              {tabMode ? "保存" : "次へ"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (screen === "action") {
    return (
      <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4" onClick={handleClose}>
        <div className="bg-[#313338] rounded-lg shadow-2xl w-full max-w-md flex flex-col border border-[#1E1F22]" style={{ maxHeight: "85dvh" }} onClick={(e) => e.stopPropagation()}>
          <div className="p-4 border-b border-[#1E1F22] flex items-center gap-3 flex-shrink-0">
            <button onClick={() => setScreen("orList")} className="text-gray-400 hover:text-white font-bold text-lg transition">←</button>
            <h2 className="text-lg font-bold text-white flex-1">アクションを選択</h2>
          </div>
          <div className="flex-1 overflow-y-auto p-4">
            <div className="flex flex-wrap gap-1.5">
              {FILTER_ACTIONS.map(([a, label]) => (
                <button
                  key={a}
                  onClick={() => handleSelectAction(a)}
                  className={`px-3 py-2 rounded text-sm font-bold transition ${action === a ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#2f3136]"}`}
                >
                  {label}
                </button>
              ))}
            </div>
          </div>
          <div className="p-4 border-t border-[#1E1F22] flex justify-end gap-3 flex-shrink-0">
            <button onClick={handleClose} className="px-4 py-2 hover:underline text-gray-300 text-sm">キャンセル</button>
            <button
              onClick={() => setScreen("confirm")}
              className="px-4 py-2 bg-[#5865F2] text-white rounded text-sm font-bold hover:bg-[#4752C4] transition"
            >
              次へ
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (screen === "confirm") {
    const primaryLabel = FILTER_ACTION_VERB[action];
    return (
      <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4" onClick={handleClose}>
        <div className="bg-[#313338] rounded-lg shadow-2xl w-full max-w-md flex flex-col border border-[#1E1F22]" style={{ maxHeight: "85dvh" }} onClick={(e) => e.stopPropagation()}>
          <div className="p-4 border-b border-[#1E1F22] flex items-center gap-3 flex-shrink-0">
            <button onClick={() => setScreen("action")} className="text-gray-400 hover:text-white font-bold text-lg transition">←</button>
            <h2 className="text-lg font-bold text-white flex-1">確認</h2>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-5">
            <>
                <div>
                  <div className="text-xs font-bold text-gray-400 mb-1.5">保存場所（対象）</div>
                  <div className="space-y-1">
                    {(Object.keys(FILTER_BOX_LABELS) as FindBarBoxKey[]).map(box => {
                      const restricted = isActionBoxRestricted(action, box);
                      const checked = actionBoxes.includes(box);
                      const count = boxCounts[box] || 0;
                      return (
                        <label
                          key={box}
                          className={`flex items-center justify-between gap-2 p-2 rounded border ${restricted ? "opacity-40 border-transparent bg-[#1E1F22] cursor-not-allowed" : checked ? "border-[#5865F2] bg-[#5865F2]/10 cursor-pointer" : "border-[#35373C] bg-[#1E1F22] cursor-pointer"}`}
                        >
                          <span className="flex items-center gap-2">
                            <input
                              type="checkbox"
                              checked={checked}
                              disabled={restricted}
                              onChange={() => setActionBoxes(prev => prev.includes(box) ? prev.filter(b => b !== box) : [...prev, box])}
                              className="accent-[#5865F2] w-4 h-4"
                            />
                            <span className={`text-xs font-bold ${restricted ? "text-gray-600" : "text-gray-200"}`}>{FILTER_BOX_LABELS[box]}</span>
                          </span>
                          <span className={`text-xs font-bold ${restricted ? "text-gray-600" : "text-[#5865F2]"}`}>{restricted ? "対象外" : `${count}件`}</span>
                        </label>
                      );
                    })}
                  </div>
                </div>

                {action === "move" && (
                  <div>
                    <label className="text-xs font-bold text-gray-400 mb-1.5 block">移動先</label>
                    <div className="flex flex-wrap gap-1.5">
                      {/* アーカイブは移動先に出さない（専用の「アーカイブ」アクションで行う。README §14.8） */}
                      {(["INBOX", "SPAM", "TRASH"] as const).map(dest => (
                        <button
                          key={dest}
                          onClick={() => setDestination(dest)}
                          className={`px-3 py-1.5 rounded text-sm font-bold ${destination === dest ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#2f3136]"}`}
                        >
                          {MOVE_DEST_LABELS[dest]}
                        </button>
                      ))}
                    </div>
                  </div>
                )}

                {/* 保存前のプレビュー。今あるメールにその場で効く件数と、これから届く新着にも効くことを書く */}
                <div className="text-xs text-gray-500 pt-1 space-y-0.5">
                  {isActionBoxesEmpty ? "保存場所を選択してください" : (
                    <>
                      <div className={affectedNowCount > 0 && action === "delete" ? "text-red-400 font-bold" : ""}>
                        {`読み込み済みのメールのうち${affectedNowCount}件を${action === "move" ? `${MOVE_DEST_LABELS[destination]}へ` : ""}${FILTER_ACTION_VERB[action]}`}
                      </div>
                      {action === "delete" && <div>削除したメールはゴミ箱へ移ります（送信済みのメールは対象外）</div>}
                      <div>フィルターとして保存され、これから届く、条件に合うメールも自動で{action === "move" ? `${MOVE_DEST_LABELS[destination]}へ` : ""}{FILTER_ACTION_VERB[action]}</div>
                    </>
                  )}
                </div>
              </>
          </div>

          <div className="p-4 border-t border-[#1E1F22] flex justify-end gap-3 flex-shrink-0">
            <button onClick={handleClose} className="px-4 py-2 hover:underline text-gray-300 text-sm">キャンセル</button>
            <button
              disabled={!canExecute || isSaving}
              onClick={() => { void handlePrimary(); }}
              className="px-4 py-2 bg-[#5865F2] text-white rounded text-sm font-bold hover:bg-[#4752C4] disabled:bg-[#3f4147] disabled:text-gray-500 transition"
            >
              {isSaving ? "本文を読み込み中…" : primaryLabel}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // screen === "conditions"
  return (
    <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4" onClick={handleClose}>
      <div
        className="bg-[#313338] rounded-lg shadow-2xl w-full max-w-2xl flex flex-col border border-[#1E1F22]"
        style={{ maxHeight: "85dvh" }}
        onClick={(e) => e.stopPropagation()}
      >
        <div className="p-4 border-b border-[#1E1F22] flex items-center gap-3 flex-shrink-0">
          <button onClick={() => setScreen((conditionSets.length > 0 || editingSetIndex !== null) ? "orList" : "list")} className="text-gray-400 hover:text-white font-bold text-lg transition">←</button>
          <h2 className="text-lg font-bold text-white flex-1">{editingSetIndex !== null ? "条件を編集" : "条件を追加"}</h2>
        </div>

        <div className="flex-1 overflow-y-auto p-4 space-y-4">
          {!tabMode && linkedAccounts.length > 0 && (
            <div className="text-[11px] text-gray-500 truncate">{filterAccountEmail} のフィルター（このアカウントのメールにだけ効きます）</div>
          )}

          {/* 方向: このセット全体を受信/送信メールに絞り込む（テキスト条件・期間などすべてに共通で適用される） */}
          <div>
            <label className="text-xs font-bold text-gray-400 mb-1.5 block">方向</label>
            <div className="flex gap-1 text-[11px] font-bold">
              <button onClick={() => setDraftDirection("any")} className={`px-2.5 py-1 rounded ${draftDirection === "any" ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#2f3136]"}`}>問わない</button>
              <button onClick={() => setDraftDirection("received")} className={`px-2.5 py-1 rounded ${draftDirection === "received" ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#2f3136]"}`}>受信</button>
              <button onClick={() => setDraftDirection("sent")} className={`px-2.5 py-1 rounded ${draftDirection === "sent" ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#2f3136]"}`}>送信</button>
            </div>
            <div className="text-[11px] text-gray-500 mt-1">受信/送信を選ぶと、下のテキスト条件・期間などすべてがそのメールだけに適用されます</div>
          </div>

          {/* テキスト条件 */}
          <div>
            <div className="flex items-center justify-between mb-1.5">
              <label className="text-xs font-bold text-gray-400">テキスト条件</label>
              <button
                onClick={() => setTextRules(prev => [...prev, { field: "subject", mode: "contains", keyword: "" }])}
                className="text-xs font-bold text-[#5865F2] hover:text-white transition"
              >
                ＋条件を追加
              </button>
            </div>
            <div className="space-y-1.5">
              {textRules.map((rule, i) => (
                <div key={i} className="flex items-center gap-1.5 bg-[#232428] rounded p-2 flex-wrap">
                  <select
                    value={rule.field}
                    onChange={(e) => updateRule(i, { field: e.target.value as TextField })}
                    className="bg-[#1E1F22] text-xs text-gray-200 rounded px-1.5 py-1.5 flex-shrink-0"
                  >
                    {(Object.keys(TEXT_FIELD_LABELS) as TextField[]).map(f => <option key={f} value={f}>{TEXT_FIELD_LABELS[f]}</option>)}
                  </select>
                  <select
                    value={rule.mode}
                    onChange={(e) => updateRule(i, { mode: e.target.value as TextRule["mode"] })}
                    className="bg-[#1E1F22] text-xs text-gray-200 rounded px-1.5 py-1.5 flex-shrink-0"
                  >
                    <option value="contains">含む</option>
                    <option value="not_contains">含まない</option>
                  </select>
                  <input
                    type="text"
                    value={rule.keyword}
                    onChange={(e) => updateRule(i, { keyword: e.target.value })}
                    placeholder="キーワード"
                    className="flex-1 min-w-0 bg-[#1E1F22] text-xs text-gray-200 rounded px-2 py-1.5 focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
                  />
                  <button onClick={() => removeRule(i)} className="text-gray-500 hover:text-white font-bold px-1 flex-shrink-0">×</button>
                </div>
              ))}
              {textRules.length === 0 && <div className="text-xs text-gray-500 px-1">条件はまだありません</div>}
            </div>
          </div>

          {/* 期間 */}
          <div>
            <label className="flex items-center gap-2 cursor-pointer mb-1.5">
              <input type="checkbox" checked={dateEnabled} onChange={(e) => setDateEnabled(e.target.checked)} className="accent-[#5865F2]" />
              <span className="text-xs font-bold text-gray-400">期間</span>
            </label>
            {dateEnabled && (
              <div className="flex flex-wrap items-center gap-2 pl-6">
                <input type="date" value={dateFrom} onChange={(e) => setDateFrom(e.target.value)} className="bg-[#1E1F22] text-xs text-gray-200 rounded px-2 py-1.5" />
                <span className="text-xs text-gray-500">〜</span>
                <input type="date" value={dateTo} onChange={(e) => setDateTo(e.target.value)} className="bg-[#1E1F22] text-xs text-gray-200 rounded px-2 py-1.5" />
              </div>
            )}
          </div>

          {/* 添付ファイル・返信・転送・HTML/テキスト */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <ThreeWayToggle label="添付ファイル" value={attachmentChoice} onChange={setAttachmentChoice} yesLabel="あり" noLabel="なし" />
            <ThreeWayToggle label="返信メール" value={replyChoice} onChange={setReplyChoice} yesLabel="はい" noLabel="いいえ" />
            <ThreeWayToggle label="転送メール" value={forwardChoice} onChange={setForwardChoice} yesLabel="はい" noLabel="いいえ" />
            <ThreeWayToggle label="未読・既読" value={unreadChoice} onChange={setUnreadChoice} yesLabel="未読" noLabel="既読" />
            <div>
              <div className="text-xs font-bold text-gray-400 mb-1">形式</div>
              <div className="flex gap-1 text-[11px] font-bold">
                <button onClick={() => setFormatChoice("any")} className={`px-2.5 py-1 rounded ${formatChoice === "any" ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#2f3136]"}`}>問わない</button>
                <button onClick={() => setFormatChoice("html")} className={`px-2.5 py-1 rounded ${formatChoice === "html" ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#2f3136]"}`}>HTML</button>
                <button onClick={() => setFormatChoice("text")} className={`px-2.5 py-1 rounded ${formatChoice === "text" ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#2f3136]"}`}>テキスト</button>
              </div>
            </div>
          </div>
        </div>

        <div className="p-4 border-t border-[#1E1F22] flex justify-end gap-3 flex-shrink-0">
          <button onClick={handleClose} className="px-4 py-2 hover:underline text-gray-300 text-sm">キャンセル</button>
          <button
            onClick={commitDraftAndGoToOrList}
            className="px-4 py-2 bg-[#5865F2] text-white rounded text-sm font-bold hover:bg-[#4752C4] transition"
          >
            次へ
          </button>
        </div>
      </div>
    </div>
  );
}
