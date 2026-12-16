import { useState, useEffect } from "react";
import { Button, Checkbox, CheckList, FIELD_INPUT, PickField, RadioGroup, Select, SheetFooter, SheetHeader, SubSheet } from "../kit";
import { SELECTABLE_TEXT_FIELDS, missingOwnAddresses, type ConditionSet, type TextField, type TextRule } from "../../lib/filterMatch";
import type { RoomKeyStr } from "../../lib/roomKey";
import type { FilterStep } from "../../types/mail";
import type { MailAppHook } from "../../hooks/useMailApp";
import { ModalTabs, accountTabLabel, FilterAccessNotice, LabelChoiceList, NewLabelInput } from "./shared";
import { DeleteConfirmModal } from "./ConfirmModals";
import { selectableLabels } from "../../lib/gmailLabels";
import { summarizeConditionSet, conditionSetLabel, TEXT_FIELD_LABELS } from "../../lib/filterSummary";
import { canAddKeywordRule, effectiveConditionSets } from "../../lib/filterEditor";
import { pickSummary } from "../../lib/searchPick";
import {
  CATEGORY_NAMES, FILTER_CATEGORIES, actionsToGmail, canChooseUnread, bytesToSize, chatArchiveOf, conditionSetToQuery, criteriaExtras, describeFilterSize, describeGmailAction, describeGmailCriteria,
  extrasToCriteria, filtersReadable, gmailToActions, parseGmailFilter, sanitizeRawCriteria, sizeToBytes, unsupportedConditions,
  type FilterActions, type FilterCategory, type FilterExtras, type GmailFilter, type GmailFilterCriteria, type NewGmailFilter, type SizeUnit,
} from "../../lib/gmailFilters";

type ThreeWay = "any" | "yes" | "no";
// サイズの入力（純正の作成画面の「サイズ」と同じ。空なら指定しない）
type SizeInput = { comparison: "larger" | "smaller"; value: string; unit: SizeUnit };
const EMPTY_SIZE: SizeInput = { comparison: "larger", value: "", unit: "MB" };
const sizeInputBytes = (x: SizeInput): number | null => (x.value.trim() ? sizeToBytes(Number(x.value), x.unit) : null);
const emptyRule = (): TextRule => ({ field: "subject", mode: "contains", keyword: "" });

// 編集・削除のシンプルなアイコン（一覧の文字ボタンの代わり。2026-12-16）
const EditIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20l4-1 11-11-3-3L5 16zM14 6l3 3" /></svg>
);
const TrashIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" /></svg>
);
function IconAction({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={`w-11 h-11 inline-flex items-center justify-center rounded-full flex-shrink-0 transition hover:bg-hover ${danger ? "text-danger-fg" : "text-primary hover:text-fg"}`}>
      {children}
    </button>
  );
}

// サイズ・チャットを除外の入力（条件セットとは別に、フィルター全体にかかる。Gmail の形式でも同じ部品）
function SizeAndChatsFields({ size, onSize, excludeChats, onExcludeChats }: { size: SizeInput; onSize: (s: SizeInput) => void; excludeChats: boolean; onExcludeChats: (v: boolean) => void }) {
  const invalid = !!size.value.trim() && sizeInputBytes(size) === null;
  return (
    <div className="space-y-4">
      <div>
        <div className="text-xs font-bold text-muted mb-1">サイズ（空なら指定しない）</div>
        <div className="flex gap-1.5 items-center">
          <Select label="サイズの条件" className="w-36" value={size.comparison} onChange={(v) => onSize({ ...size, comparison: v })}
            options={[{ value: "larger", label: "より大きい" }, { value: "smaller", label: "より小さい" }]} />
          <input inputMode="decimal" value={size.value} onChange={(e) => onSize({ ...size, value: e.target.value.slice(0, 12) })} placeholder="数" aria-label="サイズの数"
            className="w-24 bg-sunken text-fg text-sm px-3 min-h-9 pointer-coarse:min-h-tap rounded-xl focus:outline-none focus:ring-1 focus:ring-primary" />
          <Select label="サイズの単位" className="w-28" value={size.unit} onChange={(v) => onSize({ ...size, unit: v })}
            options={[{ value: "MB", label: "MB" }, { value: "KB", label: "KB" }, { value: "B", label: "バイト" }]} />
        </div>
        {invalid && <div className="text-[11px] text-danger-fg mt-1">0より大きく、2GB未満の数を入れてください</div>}
      </div>
      <PickField label="チャットを除外" value={excludeChats ? "はい" : "いいえ"}>
        {(close) => <RadioGroup label="チャットを除外" value={excludeChats ? "yes" : "no"} options={[{ value: "no", label: "いいえ" }, { value: "yes", label: "はい" }]}
          onChange={(v) => { onExcludeChats(v === "yes"); close(); }} />}
      </PickField>
    </div>
  );
}

// 問わない／はい／いいえの∨（検索画面と同じ形。選択肢の左にラジオボタン、選ぶと閉じる）
function ThreeWayPick({ label, value, onChange, yesLabel, noLabel }: { label: string; value: ThreeWay; onChange: (v: ThreeWay) => void; yesLabel: string; noLabel: string }) {
  const options = [{ value: "any" as const, label: "問わない" }, { value: "yes" as const, label: yesLabel }, { value: "no" as const, label: noLabel }];
  return (
    <PickField label={label} value={options.find(o => o.value === value)!.label}>
      {(close) => <RadioGroup label={label} value={value} options={options} onChange={(v) => { onChange(v); close(); }} />}
    </PickField>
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
// 入口は設定の「フィルター」だけ（2026-12-15）。一覧は設定の中の画面で、アカウントのタブは上部に固定する。
// 編集と新規追加は新しいモーダルを開き、検索画面と同じUI（キーワードの欄と∨[対象]・∨[含む／含まない]、その下にアドレスなどの∨）で条件を設定する（2026-12-16。
// Gmail で設定できない要素は出さない）。キーワードとアドレスの間の＋（入力欄と同じ大きさ）は、前の入力欄に入力があるときだけ押せ、キーワードの欄をもう1つ増やす。
// 削除はほかのモーダルと共通の削除確認モーダル（ConfirmModals.tsx の DeleteConfirmModal）
export type FilterNav = { push: (step: FilterStep) => void; replace: (step: FilterStep) => void; back: () => void; backToList: () => void };
export function FilterTool({ app, nav }: { app: MailAppHook; steps: FilterStep[]; nav: FilterNav }) {
  const [editing, setEditing] = useState<{ account: string; filter: GmailFilter } | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  // Gmail の形式で編集しているか（条件セットで表せないフィルター・任意の検索式）。rawLocked は、開いた時点で Gmail の形式だったもの（条件の画面へは戻さない）
  const [rawMode, setRawMode] = useState(false);
  const [rawLocked, setRawLocked] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ account: string; id: string; name: string } | null>(null);
  const [deleteLegacy, setDeleteLegacy] = useState<{ room: RoomKeyStr; name: string } | null>(null);

  // 実行（複数まとめて1つのフィルターに）
  const [actions, setActions] = useState<FilterActions>({});
  // フィルター全体にかかるサイズ・チャットを除外
  const [sizeInput, setSizeInput] = useState<SizeInput>(EMPTY_SIZE);
  const [excludeChats, setExcludeChats] = useState(false);
  // Gmail の形式の欄
  const [rawCriteria, setRawCriteria] = useState<GmailFilterCriteria>({});
  const [applyExisting, setApplyExisting] = useState(false);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // OR結合される条件セット一覧（確定済み）と、今まさに編集中の1セット分のドラフト
  const [conditionSets, setConditionSets] = useState<ConditionSet[]>([]);
  const [editingSetIndex, setEditingSetIndex] = useState<number | null>(null);
  // 画面に出さない以前の条件（方向・期間・返信・転送・形式。以前の条件の編集で、そのまま残すため）
  const [draftHidden, setDraftHidden] = useState<ConditionSet>({});
  const [textRules, setTextRules] = useState<TextRule[]>([emptyRule()]);
  const [attachmentChoice, setAttachmentChoice] = useState<ThreeWay>("any");
  // 未読（yes）か既読（no）か。問わないなら any
  const [unreadChoice, setUnreadChoice] = useState<ThreeWay>("any");

  // このフィルターのアカウント。Gmail のフィルターはアカウントごと
  const [filterAccountEmail, setFilterAccountEmail] = useState("");
  // 受け取ったアドレスの条件（そのアカウントの自分のアドレスから複数選ぶ。空＝全アドレス。README §7.7）
  const [ownAddrFilter, setOwnAddrFilter] = useState<string[]>([]);
  // フィルターの一覧で開いているアカウントのタブ。開いたときは、選んでいるタブのアカウント（「すべて」タブなら先頭のアドレスのタブのアカウント）
  const [filterTab, setFilterTab] = useState<string>(app.state.activeTabAccount);

  const myEmail = app.auth?.session?.user?.email || "";
  const linkedAccounts: string[] = app.state.linkedAccounts || [];
  const accounts = [myEmail, ...linkedAccounts].filter(Boolean);

  const clearDraft = () => {
    setDraftHidden({});
    setTextRules([emptyRule()]);
    setAttachmentChoice("any"); setUnreadChoice("any");
  };

  const loadDraftFromSet = (set: ConditionSet) => {
    const { textRules: rules, hasAttachment, isUnread, ...hidden } = set;
    setDraftHidden(hidden);
    setTextRules(rules && rules.length > 0 ? rules.map(r => ({ ...r })) : [emptyRule()]);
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
  // いま保存される条件セット（編集中のドラフトを当てたもの）
  const effectiveSets = effectiveConditionSets(conditionSets, draftToConditionSet(), editingSetIndex);

  const resetBuilderFields = () => {
    setActions({});
    setSizeInput(EMPTY_SIZE);
    setExcludeChats(false);
    setRawCriteria({});
    setRawMode(false);
    setRawLocked(false);
    setApplyExisting(false);
    setSaveError(null);
    setConditionSets([]);
    setEditingSetIndex(null);
    clearDraft();
    setFilterAccountEmail("");
    setOwnAddrFilter([]);
  };

  // 「受け取ったアドレス」の選択肢にエイリアス（sendAs）を含めるため、開いたとき・対象のアカウントを切り替えたときに、
  // まだ読めていないアカウントの sendAs を読みにいく（読めたら選択肢に足される）
  const sendAsTarget = filterAccountEmail || filterTab || app.state.activeTabAccount || myEmail;
  useEffect(() => {
    app.actions.ensureSendAs(sendAsTarget);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき・対象のアカウントが変わったときだけ読みにいく（関数は描画ごとに作り直されるため入れない）
  }, [sendAsTarget]);

  // 編集モーダルを開いていて転送を選んでいれば（編集で開いたときなど）転送先を読む
  const forwardAccount = filterAccountEmail || myEmail;
  useEffect(() => {
    if (!editorOpen || actions.forward === undefined) return;
    const st = app.state.forwardingByAccount[forwardAccount];
    if (!st || st.status === "error") void app.actions.loadForwarding(forwardAccount);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- モーダルを開いたときだけ（関数は描画ごとに作り直されるため入れない）
  }, [editorOpen, forwardAccount]);

  // account：このフィルターを作るアカウント（フィルターの一覧で、どのアカウントのタブから作ったか）
  const openCreate = (account: string) => {
    setEditing(null);
    resetBuilderFields();
    setFilterAccountEmail(account);
    setEditorOpen(true);
  };

  // サイズ・チャットを除外を入力欄に戻す
  const loadExtras = (x: FilterExtras) => {
    if (x.size) { const { value, unit } = bytesToSize(x.size.bytes); setSizeInput({ comparison: x.size.comparison, value: String(value), unit }); }
    setExcludeChats(!!x.excludeChats);
  };
  // Gmail のフィルターの編集。条件セットで表せるものは条件の画面で、表せないもの（Gmail で任意の式で作ったものなど）は Gmail の形式で開く。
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
      setEditingSetIndex(0);
      loadDraftFromSet(parsed.set);
      setOwnAddrFilter(parsed.ownAddresses);
      loadExtras(parsed.extras);
    } else {
      const c = f.criteria || {};
      setRawCriteria({ from: c.from, to: c.to, subject: c.subject, query: c.query, negatedQuery: c.negatedQuery, hasAttachment: c.hasAttachment });
      loadExtras(criteriaExtras(c) || {});
      setRawMode(true);
      setRawLocked(true);
    }
    setEditorOpen(true);
  };
  // 条件の画面から Gmail の形式へ（条件セットが1つなら、その検索式を「含む」に入れる）
  const switchToRaw = () => {
    const q = effectiveSets.length === 1 ? conditionSetToQuery(effectiveSets[0], ownAddrFilter) : null;
    setRawCriteria(q ? { query: q } : {});
    setRawMode(true);
  };

  // 条件セットの切り替え（OR）。いまのドラフトを確定してから、別のセットを読み込む／新しいセットを足す
  const commitDraft = (): ConditionSet[] => {
    const next = effectiveSets;
    setConditionSets(next);
    return next;
  };
  const openAddConditionSet = () => {
    commitDraft();
    clearDraft();
    setEditingSetIndex(null);
  };
  const openEditConditionSet = (index: number) => {
    const next = commitDraft();
    if (!next[index]) return;
    loadDraftFromSet(next[index]);
    setEditingSetIndex(index);
  };
  const deleteConditionSet = (index: number) => {
    const next = effectiveSets.filter((_, i) => i !== index);
    setConditionSets(next);
    if (editingSetIndex === index) {
      if (next.length > 0) { loadDraftFromSet(next[0]); setEditingSetIndex(0); }
      else { clearDraft(); setEditingSetIndex(null); }
    } else if (editingSetIndex !== null && editingSetIndex > index) {
      setEditingSetIndex(editingSetIndex - 1);
    }
  };

  // 保存する Gmail のフィルター。条件セットごとに1つ（サイズ・チャットを除外はどれにも付ける）、Gmail の形式なら1つ。表せない・空の条件があれば作らない
  const gmailAction = actionsToGmail(actions);
  const queries = effectiveSets.map(s => conditionSetToQuery(s, ownAddrFilter));
  const unsupported = [...new Set(effectiveSets.flatMap(unsupportedConditions))];
  const sizeBytes = sizeInputBytes(sizeInput);
  const sizeInvalid = !!sizeInput.value.trim() && sizeBytes === null;
  const extrasCriteria = extrasToCriteria({ ...(sizeBytes ? { size: { comparison: sizeInput.comparison, bytes: sizeBytes } } : {}), excludeChats });
  const rawToSave = rawMode ? sanitizeRawCriteria({ ...rawCriteria, ...extrasCriteria }) : null;
  const filtersToSave: NewGmailFilter[] | null = !gmailAction || sizeInvalid ? null
    : rawMode ? (rawToSave ? [{ criteria: rawToSave, action: gmailAction }] : null)
    : effectiveSets.length > 0 && queries.every(q => !!q) ? (queries as string[]).map(query => ({ criteria: { query, ...extrasCriteria }, action: gmailAction }))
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
      setEditorOpen(false);
    } finally {
      setIsSaving(false);
    }
  };

  // ---- 編集・新規追加のモーダル（検索画面と同じUI。Gmail で設定できない要素は出さない） ----
  const renderEditor = () => {
    const account = filterAccountEmail || myEmail;
    const userLabels = selectableLabels(labelsOf(account));
    const fwd = app.state.forwardingByAccount[account];
    const toggleAction = (k: "archive" | "read" | "unread" | "star" | "trash" | "neverSpam", on: boolean) => setActions(prev => {
      const next: FilterActions = { ...prev, [k]: on || undefined };
      // 既読と未読は同時に選べない
      if (on && k === "read") delete next.unread;
      if (on && k === "unread") delete next.read;
      return next;
    });
    const check = (k: "archive" | "read" | "unread" | "star" | "trash" | "neverSpam", label: string, note?: string) => (
      <Checkbox key={k} checked={!!actions[k]} onChange={(on) => toggleAction(k, on)}
        label={<span>{label}{note && <span className="block text-[11px] text-faint">{note}</span>}</span>} />
    );
    // 以前の条件の項目（相手の名前・アドレス）のまま開いた語は、その項目も選べるようにしておく（読めなくしない）
    const fieldOptions = (current: TextField): TextField[] => (SELECTABLE_TEXT_FIELDS.includes(current) ? [...SELECTABLE_TEXT_FIELDS] : [...SELECTABLE_TEXT_FIELDS, current]);
    const updateRule = (i: number, u: Partial<TextRule>) => setTextRules(rules => rules.map((r, j) => (j === i ? { ...r, ...u } : r)));
    // 受け取ったアドレス（検索の「アドレス」と同じ∨。全部選んだら条件にしない＝全アドレス）
    const known = app.actions.ownAddressesFor(account);
    const missing = missingOwnAddresses({ ownAddresses: ownAddrFilter }, known);
    const addressOptions = [...known, ...missing];
    const addrPick: string[] | null = ownAddrFilter.length === 0 ? null : ownAddrFilter;
    const toggleAddress = (addr: string) => {
      const picked = addrPick ?? addressOptions;
      const next = picked.includes(addr) ? picked.filter(a => a !== addr) : [...picked, addr];
      if (next.length === 0) return;
      setOwnAddrFilter(next.length === addressOptions.length ? [] : next);
    };
    const setRaw = (k: keyof GmailFilterCriteria, v: string) => setRawCriteria(prev => ({ ...prev, [k]: v }));
    const rawField = (k: "from" | "to" | "subject" | "query" | "negatedQuery", label: string) => (
      <div key={k}>
        <div className="text-xs font-bold text-muted mb-1">{label}</div>
        <input value={(rawCriteria[k] as string) || ""} onChange={(e) => setRaw(k, e.target.value.slice(0, 1500))} aria-label={label} className={FIELD_INPUT} />
      </div>
    );
    // 保存できない理由（ボタンの下で伝える）
    const saveBlock = sizeInvalid ? "サイズの数を直してください"
      : unsupported.length > 0 ? `Gmail のフィルターで表せない条件があります：${unsupported.join("、")}。条件を変えて作り直してください`
      : !rawMode && effectiveSets.length === 0 ? "条件を入れてください"
      : rawMode && !rawToSave ? "条件を入れてください"
      : !filtersToSave && !gmailAction ? "実行する処理を選んでください"
      : !filtersToSave ? "この条件は Gmail のフィルターで表せません（語が使えない文字だけ、または長すぎます）"
      : null;
    return (
      <SubSheet open={editorOpen} onClose={() => setEditorOpen(false)} label={editing ? "フィルターを編集" : "新しいフィルター"} z="z-[65]"
        footer={<SheetFooter><Button disabled={!filtersToSave || isSaving} onClick={() => { void handlePrimary(); }}>{isSaving ? "Gmail に保存しています…" : "Gmail に保存"}</Button></SheetFooter>}>
        <div className="space-y-4">
          {linkedAccounts.length > 0 && (
            <div className="text-[11px] text-faint truncate">{account} の Gmail のフィルター（このアカウントのメールにだけ効きます）</div>
          )}
          {rawMode ? (
            <>
              <div className="text-[11px] text-faint">純正 Gmail のフィルターの作成画面と同じ欄です。入れた文字は Gmail の検索式としてそのまま使われます（OR・label: なども使えます）</div>
              {rawField("from", "From")}
              {rawField("to", "To")}
              {rawField("subject", "件名")}
              {rawField("query", "含む")}
              {rawField("negatedQuery", "含まない")}
              <ThreeWayPick label="添付ファイル" value={rawCriteria.hasAttachment ? "yes" : "any"} yesLabel="あり" noLabel="なし"
                onChange={(v) => setRawCriteria(prev => ({ ...prev, hasAttachment: v === "yes" ? true : undefined }))} />
              <SizeAndChatsFields size={sizeInput} onSize={setSizeInput} excludeChats={excludeChats} onExcludeChats={setExcludeChats} />
              {!rawLocked && (
                <button type="button" onClick={() => setRawMode(false)} className="text-xs font-bold text-primary hover:text-fg min-h-9 pointer-coarse:min-h-tap px-1">条件の画面に戻る</button>
              )}
            </>
          ) : (
            <>
              {Object.keys(draftHidden).length > 0 && (
                <div className="text-[11px] text-pin">以前の条件（{summarizeConditionSet(draftHidden)}）が入っています。この画面では変えられません（Gmail のフィルターでは表せないため、保存できません。条件を作り直してください）</div>
              )}
              {/* キーワード（検索画面と同じ：見出しの下に欄、その下に∨[対象]・∨[含む／含まない]） */}
              {textRules.map((rule, i) => (
                <div key={i}>
                  <div className="text-xs font-bold text-muted mb-1">キーワード</div>
                  <div className="flex items-center gap-2">
                    <input type="text" value={rule.keyword} maxLength={200} onChange={(e) => updateRule(i, { keyword: e.target.value })}
                      placeholder="キーワードを入力..." aria-label="キーワード" className={`${FIELD_INPUT} flex-1`} />
                    {textRules.length > 1 && (
                      <IconAction label="このキーワードを削除" onClick={() => setTextRules(rules => rules.filter((_, j) => j !== i))}>
                        <svg aria-hidden="true" viewBox="0 0 20 20" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 5l10 10M15 5L5 15" /></svg>
                      </IconAction>
                    )}
                  </div>
                  <div className="mt-2 flex flex-wrap items-center gap-1.5">
                    <PickField heading={false} size="field" label="対象" className="flex-1 min-w-[8rem]" value={TEXT_FIELD_LABELS[rule.field]}>
                      {(close) => <RadioGroup label="対象" value={rule.field} options={fieldOptions(rule.field).map(f => ({ value: f, label: TEXT_FIELD_LABELS[f] }))}
                        onChange={(f) => { updateRule(i, { field: f }); close(); }} />}
                    </PickField>
                    <PickField heading={false} size="field" label="含む／含まない" className="w-36 flex-shrink-0" value={rule.mode === "contains" ? "含む" : "含まない"}>
                      {(close) => <RadioGroup label="含む／含まない" value={rule.mode} options={[{ value: "contains" as const, label: "含む" }, { value: "not_contains" as const, label: "含まない" }]}
                        onChange={(m) => { updateRule(i, { mode: m }); close(); }} />}
                    </PickField>
                  </div>
                </div>
              ))}
              {/* キーワードとアドレスの間の＋（入力欄と同じ大きさ。前の入力欄に入力があるときだけ押せる） */}
              <button type="button" aria-label="キーワードを追加" title="キーワードを追加" disabled={!canAddKeywordRule(textRules)}
                onClick={() => setTextRules(rules => [...rules, emptyRule()])}
                className="w-full min-h-12 rounded-full bg-sunken text-fg-2 text-2xl leading-none flex items-center justify-center transition hover:bg-hover disabled:opacity-40 disabled:pointer-events-none">
                <svg aria-hidden="true" viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
              </button>
              {/* アドレス（受け取ったアドレス。検索の「アドレス」と同じ∨。自分のアドレスが2つ以上あるか、もう指定してあるときだけ） */}
              {(addressOptions.length >= 2 || ownAddrFilter.length > 0) && (
                <PickField label="アドレス" value={pickSummary(addrPick, addressOptions, a => a)}
                  footnote="選んだアドレスで受け取ったメールだけが対象になります。全部選ぶと、すべてのアドレス">
                  <CheckList label="アドレス" picked={addrPick ?? addressOptions} onToggle={toggleAddress}
                    options={addressOptions.map(a => ({ value: a, label: missing.includes(a) ? <>{a}<span className="block text-[11px] text-danger-fg">見つからないアドレス（外すと条件から外れます）</span></> : a }))} />
                </PickField>
              )}
              <ThreeWayPick label="添付ファイル" value={attachmentChoice} onChange={setAttachmentChoice} yesLabel="あり" noLabel="なし" />
              <ThreeWayPick label="未読・既読" value={unreadChoice} onChange={setUnreadChoice} yesLabel="未読" noLabel="既読" />
              <SizeAndChatsFields size={sizeInput} onSize={setSizeInput} excludeChats={excludeChats} onExcludeChats={setExcludeChats} />
              {/* 条件セットの OR（いずれか1つに一致すれば対象。Gmail にはセットごとに1つのフィルターを作る） */}
              <div className="space-y-2">
                <div className="text-xs font-bold text-muted">条件セット（いずれか1つに一致すれば対象＝OR）</div>
                {effectiveSets.length === 0 && <div className="text-xs text-faint px-1">条件がありません</div>}
                {effectiveSets.map((set, i) => (
                  <div key={i} className="flex items-center gap-1 bg-surface-2 rounded p-2.5">
                    <div className="text-xs text-fg-3 flex-1 min-w-0 break-all">
                      {i > 0 && <span className="text-primary font-bold mr-1">または</span>}
                      {summarizeConditionSet(set)}
                      {i === editingSetIndex && <span className="text-primary font-bold ml-1">（編集中）</span>}
                      {unsupportedConditions(set).length > 0 && <div className="text-[11px] text-danger-fg mt-1">Gmail のフィルターで表せない条件があります：{unsupportedConditions(set).join("、")}</div>}
                    </div>
                    <IconAction label="この条件セットを編集" onClick={() => openEditConditionSet(i)}><EditIcon /></IconAction>
                    <IconAction label="この条件セットを削除" danger onClick={() => deleteConditionSet(i)}><TrashIcon /></IconAction>
                  </div>
                ))}
                <button type="button" onClick={openAddConditionSet}
                  className="w-full text-left px-3 rounded-xl bg-surface text-sm text-primary hover:bg-hover font-bold min-h-9 pointer-coarse:min-h-tap">＋ 別の条件をOR追加</button>
                <button type="button" onClick={switchToRaw} className="w-full text-left px-3 rounded-xl text-xs text-muted hover:text-fg hover:bg-hover min-h-9 pointer-coarse:min-h-tap">
                  Gmail の形式で入力する（任意の検索式・OR・ラベルなど、純正の作成画面と同じ欄）
                </button>
              </div>
            </>
          )}

          {/* 実行する処理（複数選べる。純正 Gmail のフィルターの作成画面と同じ項目） */}
          <div className="space-y-1">
            <div className="text-xs font-bold text-muted mb-1">実行する処理（複数選べます）</div>
            {check("archive", "受信トレイをスキップ（アーカイブする）")}
            {check("read", "既読にする")}
            {canChooseUnread(editing ? gmailToActions(editing.filter.action || {}) : null) && check("unread", "未読にする", "Gmail のフィルターに無い実行です（以前の Re:Mail で作ったもの）。外すことをおすすめします")}
            {check("star", "スターを付ける")}
            <div className="py-1">
              <Checkbox checked={actions.label !== undefined} label="ラベルを付ける（1つまで）"
                onChange={(on) => { if (!on) setActions(prev => ({ ...prev, label: undefined })); else { setActions(prev => ({ ...prev, label: userLabels[0]?.id ?? "" })); void app.actions.loadLabels(account); } }} />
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
              <Checkbox checked={actions.forward !== undefined} label="転送する"
                onChange={(on) => {
                  if (!on) { setActions(prev => ({ ...prev, forward: undefined })); return; }
                  const first = fwd?.addresses.find(a => a.verified)?.email;
                  setActions(prev => ({ ...prev, forward: first || "" }));
                  if (!fwd || fwd.status !== "ok") void app.actions.loadForwarding(account);
                }} />
              {actions.forward !== undefined && (
                <div className="ml-6 mt-1 space-y-1 text-[11px]">
                  {(!fwd || fwd.status === "loading") && <div className="text-faint">転送先を読み込んでいます…</div>}
                  {fwd?.status === "scope" && <div className="text-danger-fg">転送先を読む権限がありません。フィルターの一覧の「再ログイン」から同意し直してください。</div>}
                  {fwd?.status === "reauth" && <div className="text-danger-fg">ログインが切れています。プロフィールのボタンから再ログインしてください。</div>}
                  {fwd?.status === "error" && <div className="text-danger-fg">転送先を読み込めませんでした。<button type="button" onClick={() => { void app.actions.loadForwarding(account); }} className="font-bold text-primary hover:underline">再読み込み</button></div>}
                  {fwd?.status === "ok" && fwd.addresses.filter(a => a.verified).length === 0 && (
                    <div className="text-pin">確認済みの転送先がありません。純正 Gmail の「設定 → メール転送と POP/IMAP」で転送先を追加し、確認を済ませてから選んでください（Gmail の決まりで、確認済みのアドレスにだけ転送できます）。</div>
                  )}
                  {fwd?.status === "ok" && fwd.addresses.length > 0 && (
                    <RadioGroup label="転送先" value={actions.forward ?? ""} onChange={(email) => setActions(prev => ({ ...prev, forward: email }))}
                      options={fwd.addresses.map(a => ({ value: a.email, label: <span className="truncate">{a.email}{!a.verified && "（確認待ち）"}</span>, disabled: !a.verified }))} />
                  )}
                </div>
              )}
            </div>
            {check("trash", "削除する（ゴミ箱へ）")}
            {check("neverSpam", "迷惑メールにしない")}
            <div className="py-1">
              <PickField label="重要マーク" value={actions.important === "always" ? "常に重要マークを付ける" : actions.important === "never" ? "重要マークを付けない" : "指定しない"}>
                {(close) => <RadioGroup label="重要マーク" value={actions.important ?? ""} onChange={(v) => { setActions(prev => ({ ...prev, important: v || undefined })); close(); }}
                  options={[{ value: "", label: "指定しない" }, { value: "always", label: "常に重要マークを付ける" }, { value: "never", label: "重要マークを付けない" }]} />}
              </PickField>
            </div>
            <div className="py-1">
              <PickField label="カテゴリを設定" value={actions.category ? CATEGORY_NAMES[actions.category] : "指定しない"}>
                {(close) => <RadioGroup label="カテゴリを設定" value={actions.category ?? ""} onChange={(v) => { setActions(prev => ({ ...prev, category: (v || undefined) as FilterCategory | undefined })); close(); }}
                  options={[{ value: "", label: "指定しない" }, ...FILTER_CATEGORIES.map(c => ({ value: c, label: CATEGORY_NAMES[c] }))]} />}
              </PickField>
            </div>
          </div>

          <Checkbox checked={applyExisting} onChange={setApplyExisting} className="bg-surface-2 rounded-xl p-2.5 w-full !items-start"
            label={<span className="text-xs text-fg-3">一致する既存のメールにも適用する（Gmail の「一致するスレッドにも適用する」と同じ。迷惑メール・ゴミ箱のメールは含めません。一度に最大1,000通）</span>} />
          {editing && <div className="text-[11px] text-faint">編集は、元の Gmail のフィルターを消してから作り直します。</div>}
          {saveBlock && <div className="text-[11px] text-faint">{saveBlock}</div>}
          {saveError && <div className="text-xs text-danger-fg">{saveError}</div>}
        </div>
      </SubSheet>
    );
  };

  // ---- 一覧（設定の中の画面。アカウントのタブは上部に固定し、＋ボタンはチャット作成ボタンと同じ位置・大きさ） ----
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
    <>
      <SheetHeader title="フィルター" onBack={nav.back} />
      {accounts.length > 1 && (
        <div className="flex-shrink-0 px-4">
          <ModalTabs tabs={accounts.map(a => ({ key: a, label: accountTabLabel(a, nameOf(a)), title: a }))} active={acc} onChange={setFilterTab} />
          <div className="text-[11px] text-faint truncate -mt-2 mb-2">{acc} の Gmail のフィルター（このアカウントのメールにだけ効きます）</div>
        </div>
      )}
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-24">
        <div className="space-y-2">
          <FilterAccessNotice account={acc} status={state?.status} sessionEmail={myEmail} onRetry={() => { void app.actions.loadFilters(acc); }} />
          {filtersReadable(state) && (
            <>
              {filters.length === 0 && <div className="text-xs text-faint text-center py-6">Gmail のフィルターはありません</div>}
              {filters.map(f => {
                // 編集できないのは、チャットのアーカイブ（「解除」で扱う）と、純正の画面にも無い付け外し（API で作られたもの）だけ
                const editable = !chatArchiveOf(f) && !!gmailToActions(f.action || {}) && (!!parseGmailFilter(f) || !!sanitizeRawCriteria(f.criteria || {}));
                return (
                  <div key={f.id} className="flex items-center gap-1 bg-surface-2 rounded p-2.5">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-bold text-fg break-all">{gmailFilterName(f)}</div>
                      <div className="text-[11px] text-faint break-all">{describeGmailAction(f.action || {}, labelNameIn(acc))}</div>
                      {editable && !parseGmailFilter(f) && <div className="text-[11px] text-faint">Gmail の形式で編集します</div>}
                      {!editable && !chatArchiveOf(f) && <div className="text-[11px] text-faint">純正 Gmail の画面にも無い実行・条件を含むため、ここでは削除だけできます</div>}
                    </div>
                    {editable && <IconAction label="編集" onClick={() => openEdit(acc, f)}><EditIcon /></IconAction>}
                    <IconAction label="削除" danger onClick={() => setDeleteTarget({ account: acc, id: f.id, name: gmailFilterName(f) })}><TrashIcon /></IconAction>
                  </div>
                );
              })}
            </>
          )}
          {unconvertible.length > 0 && (
            <div className="pt-2 space-y-2">
              <div className="text-xs font-bold text-pin">Gmail へ移せなかった以前の Re:Mail のフィルター（動いていません）</div>
              {unconvertible.map(u => (
                <div key={u.room} className="flex items-center gap-1 bg-surface-2 rounded p-2.5">
                  <div className="flex-1 min-w-0">
                    <div className="text-sm font-bold text-fg truncate">{u.name || "（名前なし）"}</div>
                    <div className="text-[11px] text-faint">Gmail で表せない条件があります：{u.reasons.join("、")}。条件を変えて作り直してください</div>
                  </div>
                  <IconAction label="削除" danger onClick={() => setDeleteLegacy({ room: u.room, name: u.name || "（名前なし）" })}><TrashIcon /></IconAction>
                </div>
              ))}
            </div>
          )}
        </div>
      </div>
      {/* 新しいフィルターを追加：チャット作成ボタンと同じ位置（右下）・同じ大きさ（直径60pxの紫の丸）の＋ボタン */}
      {filtersReadable(state) && (
        <button type="button" onClick={() => openCreate(acc)} title="新しいフィルターを追加" aria-label="新しいフィルターを追加"
          className="absolute right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-10 w-[60px] h-[60px] rounded-full bg-primary hover:bg-primary-strong text-white shadow-pop flex items-center justify-center transition active:scale-95">
          <svg aria-hidden="true" viewBox="0 0 24 24" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
        </button>
      )}
      {renderEditor()}
      <DeleteConfirmModal open={!!deleteTarget} onClose={() => setDeleteTarget(null)}
        message={deleteTarget ? `「${deleteTarget.name}」の Gmail のフィルターを削除しますか？（すでに動かしたメールは戻りません）` : ""}
        onDelete={() => { if (deleteTarget) void deleteFromList(deleteTarget.account, deleteTarget.id); }} />
      <DeleteConfirmModal open={!!deleteLegacy} onClose={() => setDeleteLegacy(null)}
        message={deleteLegacy ? `「${deleteLegacy.name}」を削除しますか？（動いていない以前のフィルターです）` : ""}
        onDelete={() => { if (deleteLegacy) void app.actions.deleteChatConfigByRoomKey(deleteLegacy.room); }} />
    </>
  );
}
