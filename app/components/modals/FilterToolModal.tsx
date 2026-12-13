import { useState, useEffect } from "react";
import { SELECTABLE_TEXT_FIELDS, missingOwnAddresses, type ConditionSet, type TextField, type TextRule } from "../../lib/filterMatch";
import type { RoomKeyStr } from "../../lib/roomKey";
import type { MailAppHook } from "../../hooks/useMailApp";
import { ModalTabs, accountTabLabel, FilterAccessNotice, LabelChoiceList, NewLabelInput } from "./shared";
import { selectableLabels } from "../../lib/gmailLabels";
import { customTabName, MAX_CUSTOM_TABS, type CustomTab } from "../../lib/customTabs";
import { TEXT_FIELD_LABELS, summarizeConditionSet, conditionSetLabel } from "../../lib/filterSummary";
import {
  CATEGORY_NAMES, FILTER_CATEGORIES, actionsToGmail, bytesToSize, chatArchiveOf, conditionSetToQuery, criteriaExtras, describeFilterSize, describeGmailAction, describeGmailCriteria,
  extrasToCriteria, filtersReadable, gmailToActions, parseGmailFilter, sanitizeRawCriteria, sizeToBytes, unsupportedConditions,
  type FilterActions, type FilterCategory, type FilterExtras, type GmailFilter, type GmailFilterCriteria, type NewGmailFilter, type SizeUnit,
} from "../../lib/gmailFilters";

type FilterToolScreen = "list" | "conditions" | "orList" | "raw" | "action" | "confirm";
type ThreeWay = "any" | "yes" | "no";
// サイズの入力（純正の作成画面の「サイズ」と同じ。空なら指定しない）
type SizeInput = { comparison: "larger" | "smaller"; value: string; unit: SizeUnit };
const EMPTY_SIZE: SizeInput = { comparison: "larger", value: "", unit: "MB" };
const sizeInputBytes = (x: SizeInput): number | null => (x.value.trim() ? sizeToBytes(Number(x.value), x.unit) : null);

// サイズ・チャットを除外の入力（条件セットとは別に、フィルター全体にかかる。Gmail の形式の画面でも同じ部品）
function SizeAndChatsFields({ size, onSize, excludeChats, onExcludeChats }: { size: SizeInput; onSize: (s: SizeInput) => void; excludeChats: boolean; onExcludeChats: (v: boolean) => void }) {
  const invalid = !!size.value.trim() && sizeInputBytes(size) === null;
  return (
    <div className="space-y-2">
      <div>
        <div className="text-xs font-bold text-gray-400 mb-1">サイズ（空なら指定しない）</div>
        <div className="flex gap-1.5 items-center">
          <select value={size.comparison} onChange={(e) => onSize({ ...size, comparison: e.target.value as SizeInput["comparison"] })} className="bg-[#1E1F22] text-white text-sm px-2 py-1.5 rounded focus:outline-none">
            <option value="larger">より大きい</option>
            <option value="smaller">より小さい</option>
          </select>
          <input inputMode="decimal" value={size.value} onChange={(e) => onSize({ ...size, value: e.target.value.slice(0, 12) })} placeholder="数"
            className="w-24 bg-[#1E1F22] text-white text-sm px-2 py-1.5 rounded focus:outline-none focus:ring-1 focus:ring-[#5865F2]" />
          <select value={size.unit} onChange={(e) => onSize({ ...size, unit: e.target.value as SizeUnit })} className="bg-[#1E1F22] text-white text-sm px-2 py-1.5 rounded focus:outline-none">
            <option value="MB">MB</option>
            <option value="KB">KB</option>
            <option value="B">バイト</option>
          </select>
        </div>
        {invalid && <div className="text-[11px] text-red-400 mt-1">0より大きく、2GB未満の数を入れてください</div>}
      </div>
      <label className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer">
        <input type="checkbox" checked={excludeChats} onChange={(e) => onExcludeChats(e.target.checked)} className="accent-[#5865F2]" />チャットを除外
      </label>
    </div>
  );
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

// Gmail のフィルター1つの、一覧に出す名前（条件から自動で付ける。条件セットで表せないものは Gmail の形式の条件をそのまま）
function gmailFilterName(f: GmailFilter): string {
  const archive = chatArchiveOf(f);
  if (archive) return `チャットのアーカイブ（${archive.addresses.join("、")}）`;
  const parsed = parseGmailFilter(f);
  if (!parsed) return describeGmailCriteria(f.criteria || {});
  const label = conditionSetLabel(parsed.set);
  const size = f.criteria?.size !== undefined ? `サイズ${describeFilterSize(f.criteria)}` : "";
  return [label, ...parsed.ownAddresses.map(a => `受け取り:${a}`), size, f.criteria?.excludeChats ? "チャットを除外" : ""].filter(Boolean).join("・") || "（条件なし）";
}

// フィルターツール（README §14.8）：Gmail のフィルター（users.settings.filters）を一覧・作成・編集・削除する。フィルターの保存先は Gmail だけで、
// 実行も Gmail だけが行う（Re:Mail 独自の保存・自動適用は 2026-12-13 に廃止）。Gmail で作ったフィルターも同じ一覧に出る。
// 条件は Gmail で表せるもの（差出人・宛先・件名・本文の語〔含む／含まない〕・添付・未読・受け取ったアドレス、フィルター全体のサイズ・チャットを除外）。条件セットの OR は、
// Gmail のフィルターを条件セットごとに作って表す。条件セットで表せない Gmail のフィルター（任意の検索式など）は「Gmail の形式」（純正の作成画面と同じ欄）で編集する。
// 実行は純正と同じ項目を複数まとめて選べる（アーカイブ・既読・スター・ラベル・転送・削除・迷惑メールにしない・重要マーク・カテゴリ）。編集は削除＋作り直し（Gmail に更新が無いため）。
// 保存した時点の既存のメールへは、「一致する既存のメールにも適用する」（既定オフ）を選んだときだけ一回当てる。
// mode="tab" は「タブを編集」：同じ条件の画面で、保存すると表示専用のタブになる（app/lib/customTabs.ts。フィルターではないのでフィルター一覧には出ない）
export function FilterToolModal({ app, mode = "filter" }: { app: MailAppHook; mode?: "filter" | "tab" }) {
  const tabMode = mode === "tab";
  const { modal } = app.state;
  const active = modal?.type === (tabMode ? "tab_edit" : "filter_tool") ? modal : null;

  const [screen, setScreen] = useState<FilterToolScreen>("list");
  const [editing, setEditing] = useState<{ account: string; filter: GmailFilter } | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  // タブの編集中のタブ（null は新しく追加）
  const [editingTabId, setEditingTabId] = useState<string | null>(null);
  const [tabFull, setTabFull] = useState(false);
  const [deleteConfirmTabId, setDeleteConfirmTabId] = useState<string | null>(null);

  // 実行（複数まとめて1つのフィルターに）
  const [actions, setActions] = useState<FilterActions>({});
  // フィルター全体にかかるサイズ・チャットを除外
  const [sizeInput, setSizeInput] = useState<SizeInput>(EMPTY_SIZE);
  const [excludeChats, setExcludeChats] = useState(false);
  // Gmail の形式で編集しているか（条件セットで表せないフィルター・任意の検索式）と、その欄
  const [rawMode, setRawMode] = useState(false);
  const [rawCriteria, setRawCriteria] = useState<GmailFilterCriteria>({});
  const [applyExisting, setApplyExisting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // OR結合される条件セット一覧（確定済み）と、今まさに編集中の1セット分のドラフト
  const [conditionSets, setConditionSets] = useState<ConditionSet[]>([]);
  const [editingSetIndex, setEditingSetIndex] = useState<number | null>(null);
  // 画面に出さない以前の条件（方向・期間・返信・転送・形式。タブの以前の条件の編集で、そのまま残すため）
  const [draftHidden, setDraftHidden] = useState<ConditionSet>({});
  const [textRules, setTextRules] = useState<TextRule[]>([]);
  const [attachmentChoice, setAttachmentChoice] = useState<ThreeWay>("any");
  // 未読（yes）か既読（no）か。問わないなら any
  const [unreadChoice, setUnreadChoice] = useState<ThreeWay>("any");

  // このフィルターのアカウント。Gmail のフィルターはアカウントごと
  const [filterAccountEmail, setFilterAccountEmail] = useState("");
  // 受け取ったアドレスの条件（そのアカウントの自分のアドレスから複数選ぶ。空＝全アドレス。README §7.7）
  const [ownAddrFilter, setOwnAddrFilter] = useState<string[]>([]);
  // フィルターの一覧で開いているアカウントのタブ（空なら最初のアカウント）
  const [filterTab, setFilterTab] = useState("");

  const myEmail = app.auth?.session?.user?.email || "";
  const linkedAccounts: string[] = app.state.linkedAccounts || [];
  const accounts = [myEmail, ...linkedAccounts].filter(Boolean);

  const clearDraft = () => {
    setDraftHidden({});
    setTextRules([]);
    setAttachmentChoice("any"); setUnreadChoice("any");
  };

  const loadDraftFromSet = (set: ConditionSet) => {
    const { textRules: rules, hasAttachment, isUnread, ...hidden } = set;
    setDraftHidden(hidden);
    setTextRules(rules ? rules.map(r => ({ ...r })) : []);
    setAttachmentChoice(hasAttachment === undefined ? "any" : hasAttachment ? "yes" : "no");
    setUnreadChoice(isUnread === undefined ? "any" : isUnread ? "yes" : "no");
  };

  const draftToConditionSet = (): ConditionSet => {
    const s: ConditionSet = { ...draftHidden };
    const validRules = textRules.filter(r => r.keyword.trim().length > 0);
    if (validRules.length > 0) s.textRules = validRules;
    if (attachmentChoice !== "any") s.hasAttachment = attachmentChoice === "yes";
    if (unreadChoice !== "any") s.isUnread = unreadChoice === "yes";
    return s;
  };
  const isDraftEmpty = () => Object.keys(draftToConditionSet()).length === 0;

  const resetBuilderFields = () => {
    setActions({});
    setSizeInput(EMPTY_SIZE);
    setExcludeChats(false);
    setRawMode(false);
    setRawCriteria({});
    setApplyExisting(false);
    setSaveError(null);
    setConditionSets([]);
    setEditingSetIndex(null);
    clearDraft();
    setFilterAccountEmail("");
    setOwnAddrFilter([]);
  };

  useEffect(() => {
    if (!active) return;
    setScreen("list");
    setEditing(null);
    setDeleteConfirmId(null);
    setDeleteConfirmTabId(null);
    setEditingTabId(null);
    // 選んでいるタブのアカウントのフィルターを開く（「すべて」タブなら先頭のアドレスのタブのアカウント）
    setFilterTab(app.state.activeTabAccount);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたときだけ
  }, [!!active]);
  // 「受け取ったアドレス」の選択肢にエイリアス（sendAs）を含めるため、開いたとき・対象のアカウントを切り替えたときに、
  // まだ読めていないアカウントの sendAs を読みにいく（読めたら選択肢に足される）
  const sendAsTarget = filterAccountEmail || filterTab || app.state.activeTabAccount || myEmail;
  useEffect(() => {
    if (!active || tabMode) return;
    app.actions.ensureSendAs(sendAsTarget);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき・対象のアカウントが変わったときだけ読みにいく（関数は描画ごとに作り直されるため入れない）
  }, [!!active, sendAsTarget]);

  // 実行の画面に入ったとき、転送を選んでいれば（編集で開いたときなど）転送先を読む
  const forwardAccount = filterAccountEmail || myEmail;
  useEffect(() => {
    if (!active || tabMode || screen !== "action" || actions.forward === undefined) return;
    const st = app.state.forwardingByAccount[forwardAccount];
    if (!st || st.status === "error") void app.actions.loadForwarding(forwardAccount);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 実行の画面に入ったときだけ（関数は描画ごとに作り直されるため入れない）
  }, [!!active, screen, forwardAccount]);

  // account：このフィルターを作るアカウント（フィルターの一覧で、どのアカウントの欄から作ったか）
  const openCreate = (account: string) => {
    setEditing(null);
    resetBuilderFields();
    setFilterAccountEmail(account);
    setScreen("conditions");
  };

  // サイズ・チャットを除外を入力欄に戻す
  const loadExtras = (x: FilterExtras) => {
    if (x.size) { const { value, unit } = bytesToSize(x.size.bytes); setSizeInput({ comparison: x.size.comparison, value: String(value), unit }); }
    setExcludeChats(!!x.excludeChats);
  };
  // Gmail のフィルターの編集。条件セットで表せるものは条件の画面で、表せないもの（Gmail で任意の式で作ったものなど）は Gmail の形式の画面で開く。
  // 保存すると、元のフィルターを消して作り直す
  const openEdit = (account: string, f: GmailFilter) => {
    const run = gmailToActions(f.action || {});
    if (!run || chatArchiveOf(f)) return;
    resetBuilderFields();
    setEditing({ account, filter: f });
    setFilterAccountEmail(account);
    setActions(run);
    const parsed = parseGmailFilter(f);
    if (parsed) {
      setConditionSets([parsed.set]);
      setOwnAddrFilter(parsed.ownAddresses);
      loadExtras(parsed.extras);
      setScreen("orList");
    } else {
      const c = f.criteria || {};
      setRawMode(true);
      setRawCriteria({ from: c.from, to: c.to, subject: c.subject, query: c.query, negatedQuery: c.negatedQuery, hasAttachment: c.hasAttachment });
      loadExtras(criteriaExtras(c) || {});
      setScreen("raw");
    }
  };
  // 条件セットの画面から Gmail の形式へ（条件セットが1つなら、その検索式を「含む」に入れる）
  const switchToRaw = () => {
    const q = conditionSets.length === 1 ? conditionSetToQuery(conditionSets[0], ownAddrFilter) : null;
    setRawCriteria(q ? { query: q } : {});
    setRawMode(true);
    setScreen("raw");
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

  // 保存する Gmail のフィルター。条件セットごとに1つ（サイズ・チャットを除外はどれにも付ける）、Gmail の形式なら1つ。表せない・空の条件があれば作らない
  const gmailAction = actionsToGmail(actions);
  const queries = conditionSets.map(s => conditionSetToQuery(s, ownAddrFilter));
  const unsupported = [...new Set(conditionSets.flatMap(unsupportedConditions))];
  const sizeBytes = sizeInputBytes(sizeInput);
  const sizeInvalid = !!sizeInput.value.trim() && sizeBytes === null;
  const extrasCriteria = extrasToCriteria({ ...(sizeBytes ? { size: { comparison: sizeInput.comparison, bytes: sizeBytes } } : {}), excludeChats });
  const rawToSave = rawMode ? sanitizeRawCriteria({ ...rawCriteria, ...extrasCriteria }) : null;
  const filtersToSave: NewGmailFilter[] | null = !gmailAction || sizeInvalid ? null
    : rawMode ? (rawToSave ? [{ criteria: rawToSave, action: gmailAction }] : null)
    : conditionSets.length > 0 && queries.every(q => !!q) ? (queries as string[]).map(query => ({ criteria: { query, ...extrasCriteria }, action: gmailAction }))
    : null;
  // ラベルの名前（説明に使う）
  const labelsOf = (account: string) => app.state.labelsByAccount[account]?.labels || [];
  const labelNameIn = (account: string) => (id: string) => labelsOf(account).find(l => l.id === id)?.name;

  // 一覧からの削除。権限に同意していなければ、一覧の上に再ログインの入口が出る（useGmailFilters が "scope" にする）
  const deleteFromList = async (account: string, id: string) => {
    const r = await app.actions.deleteFilter(account, id);
    if (r.ok) return;
    app.actions.showErrorToast(r.scope
      ? "フィルターの権限に同意していないため、Gmail のフィルターを消せません。フィルターの一覧の上の「再ログイン」から同意し直してください。"
      : "Gmail のフィルターを消せませんでした。時間をおいてもう一度お試しいただくか、純正 Gmail で消してください。");
  };

  const handlePrimary = async () => {
    if (!filtersToSave || isSaving) return;
    const account = filterAccountEmail || myEmail;
    setIsSaving(true);
    setSaveError(null);
    try {
      // 編集は、元のフィルターを消してから作り直す（Gmail のフィルターに更新は無い）
      if (editing) {
        const del = await app.actions.deleteFilter(editing.account, editing.filter.id);
        if (!del.ok) { setSaveError(del.scope ? "フィルターの権限に同意していないため、Gmail のフィルターを変えられません。フィルターの一覧に戻ると出る「再ログイン」から同意し直してください（入力した条件はこのまま残ります）。" : "元のフィルターを Gmail で消せなかったため、保存していません。時間をおいてもう一度お試しください。"); return; }
      }
      const r = await app.actions.createFilters(account, filtersToSave);
      if (r.failed > 0) {
        setSaveError(r.scope ? "フィルターの権限に同意していないため、Gmail にフィルターを作れません。フィルターの一覧に戻ると出る「再ログイン」から同意し直してください（入力した条件はこのまま残ります）。"
          : `${r.failed}件のフィルターを Gmail に作れませんでした${r.created > 0 ? `（${r.created}件は作りました）` : ""}。一覧で作られたものを確かめて、時間をおいてもう一度お試しください。`);
        return;
      }
      if (applyExisting) {
        let count = 0, failed = 0, more = false;
        for (const f of filtersToSave) {
          const a = await app.actions.applyFilterToExisting(account, f.criteria, f.action);
          if (!a.ok) failed++;
          count += a.count; more = more || a.more;
        }
        if (failed > 0) app.actions.showErrorToast(`フィルターは保存しましたが、既存のメールへの適用に失敗したものがあります（${count}通には適用しました）。時間をおいて、純正 Gmail のフィルターの「一致するスレッドにも適用する」でお試しください。`);
        else app.actions.showInfoToast(`フィルターを保存し、既存のメール${count}通に適用しました${more ? "（多いため一部だけ。もう一度保存すると続きに適用します）" : ""}`, 4000);
      } else {
        app.actions.showInfoToast("フィルターを Gmail に保存しました。これから届くメールに Gmail が適用します", 3000);
      }
      setEditing(null);
      setScreen("list");
    } finally {
      setIsSaving(false);
    }
  };

  const handleClose = () => app.actions.safeBack();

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
    const sameAcc = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
    const acc = accounts.find(a => sameAcc(a, filterTab)) || accounts[0] || "";
    const state = app.state.filtersByAccount[acc];
    // 権限に同意していない（"scope"）アカウントも一覧は読めているので出す（上に再ログインの入口を出す）
    const filters: GmailFilter[] = filtersReadable(state) ? state.filters : [];
    // 以前の Re:Mail のフィルターで、表せない条件を含むため Gmail へ移せなかったもの（D1 に残っている。消せる）
    const unconvertible = (app.state.unconvertibleFilters as { room: RoomKeyStr; account: string; name: string; reasons: string[] }[]).filter(u => sameAcc(u.account, acc));
    const profiles = app.state.linkedAccountProfiles as Record<string, { name?: string }>;
    const nameOf = (a: string) => a === myEmail ? (app.auth?.session?.user?.name || undefined) : profiles?.[a]?.name;
    return (
      <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4" onClick={handleClose}>
        <div className="bg-[#313338] rounded-lg shadow-2xl w-full max-w-md flex flex-col border border-[#1E1F22]" style={{ maxHeight: "85dvh" }} onClick={(e) => e.stopPropagation()}>
          <div className="p-4 border-b border-[#1E1F22] flex-shrink-0">
            <h2 className="text-lg font-bold text-white">フィルター</h2>
            <p className="text-[11px] text-gray-500 mt-1">Gmail のフィルターです（Gmail で作ったものも出ます）。保存すると Gmail が、これから届くメールに自動で適用します</p>
          </div>
          <div className="flex-1 overflow-y-auto p-3 space-y-2">
            {accounts.length > 1 && (
              <>
                <ModalTabs tabs={accounts.map(a => ({ key: a, label: accountTabLabel(a, nameOf(a)), title: a }))} active={acc} onChange={setFilterTab} />
                <div className="text-[11px] text-gray-500 truncate">{acc} の Gmail のフィルター（このアカウントのメールにだけ効きます）</div>
              </>
            )}
            <FilterAccessNotice account={acc} status={state?.status} sessionEmail={myEmail} onRetry={() => { void app.actions.loadFilters(acc); }} />
            {filtersReadable(state) && (
              <>
                <button
                  onClick={() => openCreate(acc)}
                  className="w-full text-left px-3 py-2.5 rounded bg-[#2B2D31] text-sm text-white hover:bg-[#35373C] transition font-bold"
                >
                  ＋ 新しいフィルターを作成
                </button>
                {filters.length === 0 && <div className="text-xs text-gray-500 text-center py-6">Gmail のフィルターはありません</div>}
                {filters.map(f => {
                  // 編集できないのは、チャットのアーカイブ（「解除」で扱う）と、純正の画面にも無い付け外し（API で作られたもの）だけ
                  const editable = !chatArchiveOf(f) && !!gmailToActions(f.action || {}) && (!!parseGmailFilter(f) || !!sanitizeRawCriteria(f.criteria || {}));
                  return (
                    <div key={f.id} className="flex items-center justify-between gap-2 bg-[#232428] rounded p-2.5">
                      {deleteConfirmId === f.id ? (
                        <>
                          <span className="text-xs text-gray-300 flex-1">この Gmail のフィルターを削除しますか？（すでに動かしたメールは戻りません）</span>
                          <button onClick={() => { setDeleteConfirmId(null); void deleteFromList(acc, f.id); }} className="text-xs font-bold text-red-400 hover:text-red-300 px-2 flex-shrink-0">はい</button>
                          <button onClick={() => setDeleteConfirmId(null)} className="text-xs font-bold text-gray-400 hover:text-white px-2 flex-shrink-0">いいえ</button>
                        </>
                      ) : (
                        <>
                          <div className="flex-1 min-w-0">
                            <div className="text-sm font-bold text-white break-all">{gmailFilterName(f)}</div>
                            <div className="text-[11px] text-gray-500 break-all">{describeGmailAction(f.action || {}, labelNameIn(acc))}</div>
                            {editable && !parseGmailFilter(f) && <div className="text-[11px] text-gray-500">Gmail の形式で編集します</div>}
                            {!editable && !chatArchiveOf(f) && <div className="text-[11px] text-gray-500">純正 Gmail の画面にも無い実行・条件を含むため、ここでは削除だけできます</div>}
                          </div>
                          {editable && <button onClick={() => openEdit(acc, f)} className="text-xs font-bold text-[#5865F2] hover:text-white px-2 flex-shrink-0">編集</button>}
                          <button onClick={() => setDeleteConfirmId(f.id)} className="text-xs font-bold text-red-400 hover:text-red-300 px-2 flex-shrink-0">削除</button>
                        </>
                      )}
                    </div>
                  );
                })}
              </>
            )}
            {unconvertible.length > 0 && (
              <div className="pt-2 space-y-2">
                <div className="text-xs font-bold text-[#FEE75C]">Gmail へ移せなかった以前の Re:Mail のフィルター（動いていません）</div>
                {unconvertible.map(u => (
                  <div key={u.room} className="flex items-center justify-between gap-2 bg-[#232428] rounded p-2.5">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-bold text-white truncate">{u.name || "（名前なし）"}</div>
                      <div className="text-[11px] text-gray-500">Gmail で表せない条件があります：{u.reasons.join("、")}。条件を変えて作り直してください</div>
                    </div>
                    <button onClick={() => { void app.actions.deleteChatConfigByRoomKey(u.room); }} className="text-xs font-bold text-red-400 hover:text-red-300 px-2 flex-shrink-0">削除</button>
                  </div>
                ))}
              </div>
            )}
          </div>
          <div className="p-4 border-t border-[#1E1F22] flex justify-end flex-shrink-0">
            <button onClick={handleClose} className="px-4 py-2 hover:underline text-gray-300 text-sm">閉じる</button>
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

          <div className="px-4 pt-3 flex-shrink-0">
            <label className="text-xs font-bold text-gray-400 mb-1 block">{tabMode ? "タブの名前（条件から自動で付きます）" : "名前（条件から自動で付きます。Gmail のフィルターに名前はありません）"}</label>
            <div className="w-full bg-[#1E1F22] text-sm text-white px-3 py-2 rounded truncate">{customTabName({ conditionSets })}</div>
          </div>

          {/* フィルターはアカウントごと。どのアカウントのフィルターかを出す（アカウントが2つ以上のときだけ） */}
          {!tabMode && linkedAccounts.length > 0 && (
            <div className="px-4 pt-3 flex-shrink-0 text-[11px] text-gray-500 truncate">{filterAccountEmail} の Gmail のフィルター（このアカウントのメールにだけ効きます）</div>
          )}
          {/* 受け取ったアドレス：アドレスが2つ以上あるアカウント（か、もう指定してあるとき）だけ出す。
              Gmail 側で消えた・受信専用から外れたアドレスは「見つからないアドレス」と出し、押すと条件から外す */}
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
            {!tabMode && (
              <div className="bg-[#232428] rounded p-2.5 mb-2">
                <SizeAndChatsFields size={sizeInput} onSize={setSizeInput} excludeChats={excludeChats} onExcludeChats={setExcludeChats} />
                <div className="text-[11px] text-gray-500 mt-1">サイズ・チャットを除外は、下のどの条件にもかかります</div>
              </div>
            )}
            <div className="text-xs font-bold text-gray-400 mb-1">いずれか1つに一致すれば対象になります（OR）{!tabMode && "。Gmail には条件ごとに1つずつフィルターを作ります"}</div>
            {conditionSets.length === 0 && (
              <div className="text-xs text-gray-500 text-center py-4">条件がありません</div>
            )}
            {conditionSets.map((set, i) => (
              <div key={i} className="flex items-start justify-between gap-2 bg-[#232428] rounded p-2.5">
                <div className="text-xs text-gray-300 flex-1 min-w-0">
                  {summarizeConditionSet(set)}
                  {!tabMode && unsupportedConditions(set).length > 0 && <div className="text-[11px] text-red-400 mt-1">Gmail のフィルターで表せない条件があります：{unsupportedConditions(set).join("、")}</div>}
                </div>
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
            {!tabMode && (
              <button onClick={switchToRaw} className="w-full text-left px-3 py-2 rounded text-xs text-gray-400 hover:text-white hover:bg-[#35373C] transition">
                Gmail の形式で入力する（任意の検索式・OR・ラベルなど、純正の作成画面と同じ欄）
              </button>
            )}
          </div>

          <div className="p-4 border-t border-[#1E1F22] flex justify-end gap-3 flex-shrink-0">
            <button onClick={handleClose} className="px-4 py-2 hover:underline text-gray-300 text-sm">キャンセル</button>
            {tabMode && tabFull && <span className="text-[11px] text-red-400 self-center">保存できませんでした（条件を1つ以上入れ、タブは{MAX_CUSTOM_TABS}個までです）</span>}
            <button
              disabled={conditionSets.length === 0 || (!tabMode && (unsupported.length > 0 || sizeInvalid))}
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

  if (screen === "raw") {
    const set = (k: keyof GmailFilterCriteria, v: string) => setRawCriteria(prev => ({ ...prev, [k]: v }));
    const field = (k: "from" | "to" | "subject" | "query" | "negatedQuery", label: string, placeholder = "") => (
      <div key={k}>
        <label className="text-xs font-bold text-gray-400 mb-1 block">{label}</label>
        <input value={(rawCriteria[k] as string) || ""} onChange={(e) => set(k, e.target.value.slice(0, 1500))} placeholder={placeholder}
          className="w-full bg-[#1E1F22] text-white text-sm px-3 py-2 rounded focus:outline-none focus:ring-1 focus:ring-[#5865F2]" />
      </div>
    );
    const empty = !sanitizeRawCriteria({ ...rawCriteria, ...extrasCriteria });
    return (
      <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4" onClick={handleClose}>
        <div className="bg-[#313338] rounded-lg shadow-2xl w-full max-w-md flex flex-col border border-[#1E1F22]" style={{ maxHeight: "85dvh" }} onClick={(e) => e.stopPropagation()}>
          <div className="p-4 border-b border-[#1E1F22] flex items-center gap-3 flex-shrink-0">
            <button onClick={() => { if (editing || conditionSets.length === 0) setScreen("list"); else { setRawMode(false); setScreen("orList"); } }} className="text-gray-400 hover:text-white font-bold text-lg transition">←</button>
            <h2 className="text-lg font-bold text-white flex-1">条件（Gmail の形式）</h2>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-3">
            {linkedAccounts.length > 0 && <div className="text-[11px] text-gray-500 truncate">{filterAccountEmail} の Gmail のフィルター</div>}
            <div className="text-[11px] text-gray-500">純正 Gmail のフィルターの作成画面と同じ欄です。入れた文字は Gmail の検索式としてそのまま使われます（OR・label: なども使えます）</div>
            {field("from", "From")}
            {field("to", "To")}
            {field("subject", "件名")}
            {field("query", "含む")}
            {field("negatedQuery", "含まない")}
            <label className="flex items-center gap-2 text-sm text-gray-300 cursor-pointer">
              <input type="checkbox" checked={!!rawCriteria.hasAttachment} onChange={(e) => setRawCriteria(prev => ({ ...prev, hasAttachment: e.target.checked || undefined }))} className="accent-[#5865F2]" />添付ファイルあり
            </label>
            <SizeAndChatsFields size={sizeInput} onSize={setSizeInput} excludeChats={excludeChats} onExcludeChats={setExcludeChats} />
          </div>
          <div className="p-4 border-t border-[#1E1F22] flex justify-end gap-3 flex-shrink-0">
            <button onClick={handleClose} className="px-4 py-2 hover:underline text-gray-300 text-sm">キャンセル</button>
            <button disabled={empty || sizeInvalid} onClick={() => setScreen("action")}
              className="px-4 py-2 bg-[#5865F2] text-white rounded text-sm font-bold hover:bg-[#4752C4] disabled:bg-[#3f4147] disabled:text-gray-500 transition">次へ</button>
          </div>
        </div>
      </div>
    );
  }

  if (screen === "action") {
    const account = filterAccountEmail || myEmail;
    const userLabels = selectableLabels(labelsOf(account));
    const fwd = app.state.forwardingByAccount[account];
    const toggle = (k: "archive" | "read" | "unread" | "star" | "trash" | "neverSpam", on: boolean) => setActions(prev => {
      const next: FilterActions = { ...prev, [k]: on || undefined };
      // 既読と未読は同時に選べない
      if (on && k === "read") delete next.unread;
      if (on && k === "unread") delete next.read;
      return next;
    });
    const check = (k: "archive" | "read" | "unread" | "star" | "trash" | "neverSpam", label: string, note?: string) => (
      <label key={k} className="flex items-start gap-2 text-sm text-gray-200 cursor-pointer py-1">
        <input type="checkbox" checked={!!actions[k]} onChange={(e) => toggle(k, e.target.checked)} className="accent-[#5865F2] mt-1" />
        <span>{label}{note && <span className="block text-[11px] text-gray-500">{note}</span>}</span>
      </label>
    );
    return (
      <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4" onClick={handleClose}>
        <div className="bg-[#313338] rounded-lg shadow-2xl w-full max-w-md flex flex-col border border-[#1E1F22]" style={{ maxHeight: "85dvh" }} onClick={(e) => e.stopPropagation()}>
          <div className="p-4 border-b border-[#1E1F22] flex items-center gap-3 flex-shrink-0">
            <button onClick={() => setScreen(rawMode ? "raw" : "orList")} className="text-gray-400 hover:text-white font-bold text-lg transition">←</button>
            <h2 className="text-lg font-bold text-white flex-1">実行する処理（複数選べます）</h2>
          </div>
          <div className="flex-1 overflow-y-auto p-4 space-y-1">
            {check("archive", "受信トレイをスキップ（アーカイブする）")}
            {check("read", "既読にする")}
            {check("unread", "未読にする", "純正の画面には無い項目です（以前の Re:Mail のフィルター）")}
            {check("star", "スターを付ける")}
            <div className="py-1">
              <label className="flex items-center gap-2 text-sm text-gray-200 cursor-pointer">
                <input type="checkbox" checked={actions.label !== undefined}
                  onChange={(e) => { if (!e.target.checked) setActions(prev => ({ ...prev, label: undefined })); else { setActions(prev => ({ ...prev, label: userLabels[0]?.id ?? "" })); void app.actions.loadLabels(account); } }}
                  className="accent-[#5865F2]" />ラベルを付ける（1つまで）
              </label>
              {actions.label !== undefined && (
                <div className="ml-6 mt-1 space-y-2">
                  <LabelChoiceList labels={userLabels} stateOf={(id) => (actions.label === id ? "all" : "none")} onToggle={(id) => setActions(prev => ({ ...prev, label: prev.label === id ? "" : id }))} />
                  <NewLabelInput onCreate={async (name) => {
                    const r = await app.actions.createLabel(account, name);
                    if (!r.ok) return { ok: false, message: r.message };
                    setActions(prev => ({ ...prev, label: r.label.id }));
                    return { ok: true };
                  }} />
                </div>
              )}
            </div>
            <div className="py-1">
              <label className="flex items-center gap-2 text-sm text-gray-200 cursor-pointer">
                <input type="checkbox" checked={actions.forward !== undefined}
                  onChange={(e) => {
                    if (!e.target.checked) { setActions(prev => ({ ...prev, forward: undefined })); return; }
                    const first = fwd?.addresses.find(a => a.verified)?.email;
                    setActions(prev => ({ ...prev, forward: first || "" }));
                    if (!fwd || fwd.status !== "ok") void app.actions.loadForwarding(account);
                  }}
                  className="accent-[#5865F2]" />転送する
              </label>
              {actions.forward !== undefined && (
                <div className="ml-6 mt-1 space-y-1 text-[11px]">
                  {(!fwd || fwd.status === "loading") && <div className="text-gray-500">転送先を読み込んでいます…</div>}
                  {fwd?.status === "scope" && <div className="text-red-400">転送先を読む権限がありません。フィルターの一覧の「再ログイン」から同意し直してください。</div>}
                  {fwd?.status === "reauth" && <div className="text-red-400">ログインが切れています。プロフィールのボタンから再ログインしてください。</div>}
                  {fwd?.status === "error" && <div className="text-red-400">転送先を読み込めませんでした。<button type="button" onClick={() => { void app.actions.loadForwarding(account); }} className="font-bold text-[#5865F2] hover:underline">再読み込み</button></div>}
                  {fwd?.status === "ok" && fwd.addresses.filter(a => a.verified).length === 0 && (
                    <div className="text-[#FEE75C]">確認済みの転送先がありません。純正 Gmail の「設定 → メール転送と POP/IMAP」で転送先を追加し、確認を済ませてから選んでください（Gmail の決まりで、確認済みのアドレスにだけ転送できます）。</div>
                  )}
                  {fwd?.status === "ok" && fwd.addresses.map(a => (
                    <label key={a.email} className={`flex items-center gap-2 text-sm ${a.verified ? "text-gray-200 cursor-pointer" : "text-gray-500"}`}>
                      <input type="radio" name="forward" disabled={!a.verified} checked={actions.forward === a.email} onChange={() => setActions(prev => ({ ...prev, forward: a.email }))} className="accent-[#5865F2]" />
                      <span className="truncate">{a.email}{!a.verified && "（確認待ち）"}</span>
                    </label>
                  ))}
                </div>
              )}
            </div>
            {check("trash", "削除する（ゴミ箱へ）")}
            {check("neverSpam", "迷惑メールにしない")}
            <div className="py-1">
              <div className="text-xs font-bold text-gray-400 mb-1">重要マーク</div>
              <div className="flex flex-wrap gap-1 text-[11px] font-bold">
                {([[undefined, "指定しない"], ["always", "常に重要マークを付ける"], ["never", "重要マークを付けない"]] as const).map(([v, label]) => (
                  <button key={label} onClick={() => setActions(prev => ({ ...prev, important: v }))}
                    className={`px-2.5 py-1 rounded ${actions.important === v ? "bg-[#5865F2] text-white" : "bg-[#232428] text-gray-400 hover:bg-[#2f3136]"}`}>{label}</button>
                ))}
              </div>
            </div>
            <div className="py-1">
              <div className="text-xs font-bold text-gray-400 mb-1">カテゴリを設定</div>
              <select value={actions.category || ""} onChange={(e) => setActions(prev => ({ ...prev, category: (e.target.value || undefined) as FilterCategory | undefined }))}
                className="bg-[#1E1F22] text-white text-sm px-2 py-1.5 rounded focus:outline-none">
                <option value="">指定しない</option>
                {FILTER_CATEGORIES.map(c => <option key={c} value={c}>{CATEGORY_NAMES[c]}</option>)}
              </select>
            </div>
          </div>
          <div className="p-4 border-t border-[#1E1F22] flex justify-end gap-3 flex-shrink-0">
            <button onClick={handleClose} className="px-4 py-2 hover:underline text-gray-300 text-sm">キャンセル</button>
            <button
              disabled={!gmailAction}
              onClick={() => setScreen("confirm")}
              className="px-4 py-2 bg-[#5865F2] text-white rounded text-sm font-bold hover:bg-[#4752C4] disabled:bg-[#3f4147] disabled:text-gray-500 transition"
            >
              次へ
            </button>
          </div>
        </div>
      </div>
    );
  }

  if (screen === "confirm") {
    const verb = gmailAction ? describeGmailAction(gmailAction, labelNameIn(filterAccountEmail || myEmail)) : "";
    return (
      <div className="fixed inset-0 bg-black/70 z-50 flex items-center justify-center p-4" onClick={handleClose}>
        <div className="bg-[#313338] rounded-lg shadow-2xl w-full max-w-md flex flex-col border border-[#1E1F22]" style={{ maxHeight: "85dvh" }} onClick={(e) => e.stopPropagation()}>
          <div className="p-4 border-b border-[#1E1F22] flex items-center gap-3 flex-shrink-0">
            <button onClick={() => setScreen("action")} className="text-gray-400 hover:text-white font-bold text-lg transition">←</button>
            <h2 className="text-lg font-bold text-white flex-1">確認</h2>
          </div>

          <div className="flex-1 overflow-y-auto p-4 space-y-4 text-xs text-gray-300">
            <div>条件に合う、これから届くメールに Gmail が自動で「{verb}」を行います（Gmail のフィルターとして{filtersToSave ? `${filtersToSave.length}つ` : ""}保存します。Re:Mail を開いていなくても効きます）。</div>
            {rawMode && rawToSave && <div className="text-gray-400 break-all">条件：{describeGmailCriteria(rawToSave)}</div>}
            {actions.forward && <div className="text-[#FEE75C]">条件に合うメールは {actions.forward} にも転送されます（すでにあるメールは転送しません）。</div>}
            {editing && <div className="text-gray-400">編集は、元の Gmail のフィルターを消してから作り直します。</div>}
            {actions.trash && <div className="text-red-400">削除したメールはゴミ箱へ移ります。</div>}
            <label className="flex items-start gap-2 cursor-pointer bg-[#232428] rounded p-2.5">
              <input type="checkbox" checked={applyExisting} onChange={(e) => setApplyExisting(e.target.checked)} className="accent-[#5865F2] mt-0.5" />
              <span>一致する既存のメールにも適用する（Gmail の「一致するスレッドにも適用する」と同じ。迷惑メール・ゴミ箱のメールは含めません。一度に最大1,000通）</span>
            </label>
            {saveError && <div className="text-red-400">{saveError}</div>}
          </div>

          <div className="p-4 border-t border-[#1E1F22] flex justify-end gap-3 flex-shrink-0">
            <button onClick={handleClose} className="px-4 py-2 hover:underline text-gray-300 text-sm">キャンセル</button>
            <button
              disabled={!filtersToSave || isSaving}
              onClick={() => { void handlePrimary(); }}
              className="px-4 py-2 bg-[#5865F2] text-white rounded text-sm font-bold hover:bg-[#4752C4] disabled:bg-[#3f4147] disabled:text-gray-500 transition"
            >
              {isSaving ? "Gmail に保存しています…" : "Gmail に保存"}
            </button>
          </div>
        </div>
      </div>
    );
  }

  // screen === "conditions"（フィルターと「タブを編集」で共通。Gmail のフィルターで表せる条件だけ）
  // 以前の条件の項目（相手の名前・アドレス）のまま開いた語は、その項目も選べるようにしておく（読めなくしない）
  const fieldOptions = (current: TextField): TextField[] => (SELECTABLE_TEXT_FIELDS.includes(current) ? [...SELECTABLE_TEXT_FIELDS] : [...SELECTABLE_TEXT_FIELDS, current]);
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
            <div className="text-[11px] text-gray-500 truncate">{filterAccountEmail} の Gmail のフィルター（このアカウントのメールにだけ効きます）</div>
          )}
          {Object.keys(draftHidden).length > 0 && (
            <div className="text-[11px] text-[#FEE75C]">以前の条件（{summarizeConditionSet(draftHidden)}）が入っています。この画面では変えられません{!tabMode && "（Gmail のフィルターでは表せないため、保存できません。条件を作り直してください）"}</div>
          )}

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
                    {fieldOptions(rule.field).map(f => <option key={f} value={f}>{TEXT_FIELD_LABELS[f]}</option>)}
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

          {/* 添付ファイル・未読 */}
          <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
            <ThreeWayToggle label="添付ファイル" value={attachmentChoice} onChange={setAttachmentChoice} yesLabel="あり" noLabel="なし" />
            <ThreeWayToggle label="未読・既読" value={unreadChoice} onChange={setUnreadChoice} yesLabel="未読" noLabel="既読" />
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
