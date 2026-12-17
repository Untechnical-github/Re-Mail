import { useState, useEffect, useRef } from "react";
import { Button, Checkbox, CheckList, FIELD_INPUT, PickField, RadioGroup, RowIcon, Select, SheetFooter, SheetHeader, SubSheet, type RowIconColor, type RowIconName } from "../kit";
import { SELECTABLE_TEXT_FIELDS, missingOwnAddresses, type ConditionSet, type TextField, type TextRule } from "../../lib/filterMatch";
import type { RoomKeyStr } from "../../lib/roomKey";
import type { FilterStep } from "../../types/mail";
import type { MailAppHook } from "../../hooks/useMailApp";
import { FilterAccessNotice, LabelDot } from "./shared";
import { DeleteConfirmModal } from "./ConfirmModals";
import { cleanLabelName, selectableLabels } from "../../lib/gmailLabels";
import { summarizeConditionSet, conditionSetLabel, TEXT_FIELD_LABELS } from "../../lib/filterSummary";
import { canAddKeywordRule } from "../../lib/filterEditor";
import { pickSummary } from "../../lib/searchPick";
import { filterMatchesSearch, isEmptyFilterSearch, type FilterSearchCriteria } from "../../lib/filterSearch";
import {
  CATEGORY_NAMES, FILTER_CATEGORIES, actionsToGmail, canChooseUnread, bytesToSize, chatArchiveOf, conditionSetToQuery, criteriaExtras, describeFilterSize, describeGmailAction, describeGmailCriteria,
  extrasToCriteria, filtersReadable, gmailToActions, needsExistingMailConfirm, parseGmailFilter, sanitizeRawCriteria, sizeToBytes, unsupportedConditions,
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
const SearchIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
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
function SizeAndChatsFields({ size, onSize, excludeChats, onExcludeChats, allowAny = false }: { size: SizeInput; onSize: (s: SizeInput) => void; excludeChats: boolean | undefined; onExcludeChats: (v: boolean | undefined) => void; allowAny?: boolean }) {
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
      <PickField label="チャットを除外" value={excludeChats === undefined ? "問わない" : excludeChats ? "はい" : "いいえ"}>
        {(close) => <RadioGroup label="チャットを除外" value={excludeChats === undefined ? "any" : excludeChats ? "yes" : "no"}
          options={[...(allowAny ? [{ value: "any", label: "問わない" }] : []), { value: "no", label: "いいえ" }, { value: "yes", label: "はい" }]}
          onChange={(v) => { onExcludeChats(v === "any" ? undefined : v === "yes"); close(); }} />}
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

// 開閉できる見出し（条件・アクション。設定画面の行のような、丸い色付きアイコン・見出し・説明・∨／∧。閉じても中身は保持する。2026-12-17）
function CollapsibleSection({ title, desc, icon, color, open, onToggle, children }: {
  title: string; desc: string; icon: RowIconName; color: RowIconColor; open: boolean; onToggle: () => void; children: React.ReactNode;
}) {
  return (
    <div className="bg-surface rounded-card border border-line overflow-hidden">
      <button type="button" aria-expanded={open} onClick={onToggle}
        className="w-full flex items-center gap-3 px-4 py-3 text-left transition hover:bg-hover focus-visible:bg-hover">
        <span className="[&>span]:w-11! [&>span]:h-11! [&>span]:rounded-full! [&_svg]:w-6! [&_svg]:h-6!"><RowIcon name={icon} color={color} /></span>
        <span className="min-w-0 flex-1">
          <span className="block text-base font-bold text-fg">{title}</span>
          <span className="block text-xs text-faint leading-relaxed mt-0.5">{desc}</span>
        </span>
        <svg aria-hidden="true" viewBox="0 0 20 20" className={`w-5 h-5 flex-shrink-0 text-muted transition-transform ${open ? "rotate-180" : ""}`} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 8l5 5 5-5" /></svg>
      </button>
      <div className={open ? "space-y-4 px-4 pb-4 pt-1 border-t border-line" : "hidden"}>{children}</div>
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
// 条件は Gmail で表せるもの（差出人・宛先・件名・本文の語〔含む／含まない〕・添付・未読・受け取ったアドレス、フィルター全体のサイズ・チャットを除外）。条件セットは1つだけ
// （OR追加は2026-12-17に廃止）。条件セットで表せない Gmail のフィルター（任意の検索式など）は「Gmail の形式」（純正の作成画面と同じ欄）で編集する。
// 実行は複数まとめて選べる（アーカイブ・既読・スター・ラベル・削除・迷惑メールにしない・重要マーク・カテゴリ）。転送は廃止（2026-12-17。転送先を Re:Mail で追加できないため）。
// 転送・テンプレート送信など Re:Mail で設定できない実行を含むフィルターは編集ボタンを出さない（削除だけできる）。編集は削除＋作り直し（Gmail に更新が無いため）。
// 保存時は、迷惑メールにしないだけの場合を除き、既存のメールにも実行するか確認モーダルで聞く（開いた時点で全件を検索し始める。2026-12-17）。
// 条件と実行する処理はそれぞれ開閉できる見出しにし、追加・編集モーダルの×・←はこのモーダルだけを閉じる。アーカイブと削除は両方選べない。
// 入口は設定のアカウントごとの画面の「フィルター」だけ（2026-12-16 に共通側から移動）。一覧はそのアカウントのフィルターだけを出す（アカウントのタブは廃止）。
// 編集と新規追加は新しいモーダルを開き、検索画面と同じUI（キーワードの欄と∨[対象]・∨[含む／含まない]、その下にアドレスなどの∨）で条件を設定する（2026-12-16。
// Gmail で設定できない要素は出さない）。キーワードとアドレスの間の＋（入力欄と同じ大きさ）は、前の入力欄に入力があるときだけ押せ、キーワードの欄をもう1つ増やす。
// 削除はほかのモーダルと共通の削除確認モーダル（ConfirmModals.tsx の DeleteConfirmModal）
export type FilterNav = { push: (step: FilterStep) => void; replace: (step: FilterStep) => void; back: () => void; backToList: () => void };
export function FilterTool({ app, account: pageAccount, nav }: { app: MailAppHook; account: string; steps: FilterStep[]; nav: FilterNav }) {
  const [editing, setEditing] = useState<{ account: string; filter: GmailFilter } | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  // Gmail の形式で編集しているか（条件セットで表せないフィルター・任意の検索式）。rawLocked は、開いた時点で Gmail の形式だったもの（条件の画面へは戻さない）
  const [rawMode, setRawMode] = useState(false);
  const [rawLocked, setRawLocked] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ account: string; id: string; name: string } | null>(null);
  const [deleteLegacy, setDeleteLegacy] = useState<{ room: RoomKeyStr; name: string } | null>(null);

  // 実行（複数まとめて1つのフィルターに）
  const [actions, setActions] = useState<FilterActions>({});
  // ラベルを付ける：既存ラベルか、新しいラベル（入力欄の左のラジオで選ぶ。作成は保存のときまとめて行う。2026-12-17）
  // 新しいラベルを選んでいる間、actions.label には仮の "Label_0" を入れ、保存時に作ったラベルのIDへ差し替える
  const [newLabelSelected, setNewLabelSelected] = useState(false);
  const [newLabelName, setNewLabelName] = useState("");
  // フィルター全体にかかるサイズ・チャットを除外
  const [sizeInput, setSizeInput] = useState<SizeInput>(EMPTY_SIZE);
  const [excludeChats, setExcludeChats] = useState<boolean | undefined>(false);
  // フィルター検索（作成・編集と同じ画面で条件・アクションを当てはめて一覧を絞る。2026-12-17）
  const [searchMode, setSearchMode] = useState(false);
  const [appliedSearchState, setAppliedSearchState] = useState<{ account: string; criteria: FilterSearchCriteria } | null>(null);
  // Gmail の形式の欄
  const [rawCriteria, setRawCriteria] = useState<GmailFilterCriteria>({});
  const [conditionOpen, setConditionOpen] = useState(false);
  const [actionOpen, setActionOpen] = useState(false);
  // 既存メール確認モーダルと、その検索（開いた時点で開始。「いいえ」・×・戻るで打ち切る）
  const [confirmOpen, setConfirmOpen] = useState(false);
  const [confirmBusy, setConfirmBusy] = useState(false);
  const [searchCount, setSearchCount] = useState(0);
  const [searchError, setSearchError] = useState<string | null>(null);
  const [searchDone, setSearchDone] = useState(false);
  const pendingRef = useRef<{ account: string; filter: NewGmailFilter } | null>(null);
  const searchRef = useRef<{ controller: AbortController; promise: Promise<{ ok: boolean; aborted?: boolean; ids: string[] }> } | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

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
  const myEmail = app.auth?.session?.user?.email || "";
  const appliedSearch = appliedSearchState && appliedSearchState.account === pageAccount ? appliedSearchState.criteria : null;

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
  const draftSet = draftToConditionSet();

  const resetBuilderFields = () => {
    setActions({});
    setNewLabelSelected(false);
    setNewLabelName("");
    setSizeInput(EMPTY_SIZE);
    setExcludeChats(false);
    setRawCriteria({});
    setRawMode(false);
    setRawLocked(false);
    setConditionOpen(false);
    setActionOpen(false);
    setConfirmOpen(false);
    setSearchError(null);
    setSaveError(null);
    clearDraft();
    setFilterAccountEmail("");
    setOwnAddrFilter([]);
  };

  // 「受け取ったアドレス」の選択肢にエイリアス（sendAs）を含めるため、開いたとき・対象のアカウントを切り替えたときに、
  // まだ読めていないアカウントの sendAs を読みにいく（読めたら選択肢に足される）
  const sendAsTarget = filterAccountEmail || pageAccount;
  useEffect(() => {
    app.actions.ensureSendAs(sendAsTarget);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき・対象のアカウントが変わったときだけ読みにいく（関数は描画ごとに作り直されるため入れない）
  }, [sendAsTarget]);


  // account：このフィルターを作るアカウント（設定のアカウントごとの画面から開いたアカウント）
  const openCreate = (account: string) => {
    setSearchMode(false);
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
    setSearchMode(false);
    resetBuilderFields();
    setEditing({ account, filter: f });
    setFilterAccountEmail(account);
    setActions(run);
    const parsed = parseGmailFilter(f);
    if (parsed) {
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
  // フィルター検索を開く（作成・編集と同じ画面。適用中の検索があれば、その指定を入力に戻す）
  const openSearch = (account: string) => {
    setEditing(null);
    resetBuilderFields();
    setSearchMode(true);
    setFilterAccountEmail(account);
    setExcludeChats(undefined);
    const c = appliedSearch;
    if (c) {
      if (c.raw) {
        setRawMode(true);
        setRawCriteria({ ...c.raw, hasAttachment: c.hasAttachment });
      } else {
        setTextRules(c.rules.length > 0 ? c.rules.map(r => ({ ...r })) : [emptyRule()]);
        setOwnAddrFilter(c.ownAddresses);
        setAttachmentChoice(c.hasAttachment === undefined ? "any" : c.hasAttachment ? "yes" : "no");
        setUnreadChoice(c.isUnread === undefined ? "any" : c.isUnread ? "yes" : "no");
      }
      if (c.size) { const { value, unit } = bytesToSize(c.size.bytes); setSizeInput({ comparison: c.size.comparison, value: String(value), unit }); }
      setExcludeChats(c.excludeChats);
      setActions({ ...c.actions });
    }
    setEditorOpen(true);
  };
  // いまの入力を検索の指定にする
  const buildSearchCriteria = (): FilterSearchCriteria => ({
    rules: rawMode ? [] : textRules.filter(r => r.keyword.trim().length > 0),
    ownAddresses: rawMode ? [] : ownAddrFilter,
    hasAttachment: rawMode ? (rawCriteria.hasAttachment ? true : undefined) : attachmentChoice === "any" ? undefined : attachmentChoice === "yes",
    isUnread: rawMode || unreadChoice === "any" ? undefined : unreadChoice === "yes",
    size: sizeBytes ? { comparison: sizeInput.comparison, bytes: sizeBytes } : undefined,
    excludeChats,
    actions: { ...actions },
    raw: rawMode ? { from: rawCriteria.from, to: rawCriteria.to, subject: rawCriteria.subject, query: rawCriteria.query, negatedQuery: rawCriteria.negatedQuery } : undefined,
  });
  const handleSearchClick = () => {
    const c = buildSearchCriteria();
    if (isEmptyFilterSearch(c) || sizeInvalid) return;
    setAppliedSearchState({ account: pageAccount, criteria: c });
    setEditorOpen(false);
  };

  // 条件の画面から Gmail の形式へ（いまの条件の検索式を「含む」に入れる）
  const switchToRaw = () => {
    const q = conditionSetToQuery(draftSet, ownAddrFilter);
    setRawCriteria(q ? { query: q } : {});
    setRawMode(true);
  };

  // 保存する Gmail のフィルター（1つだけ）。表せない・空の条件があれば作らない
  const gmailAction = actionsToGmail(actions);
  const query = conditionSetToQuery(draftSet, ownAddrFilter);
  const unsupported = unsupportedConditions(draftSet);
  const sizeBytes = sizeInputBytes(sizeInput);
  const sizeInvalid = !!sizeInput.value.trim() && sizeBytes === null;
  const extrasCriteria = extrasToCriteria({ ...(sizeBytes ? { size: { comparison: sizeInput.comparison, bytes: sizeBytes } } : {}), excludeChats: !!excludeChats });
  const rawToSave = rawMode ? sanitizeRawCriteria({ ...rawCriteria, ...extrasCriteria }) : null;
  const newLabelValid = !newLabelSelected || !!cleanLabelName(newLabelName);
  const filterToSave: NewGmailFilter | null = !gmailAction || sizeInvalid || !newLabelValid ? null
    : rawMode ? (rawToSave ? { criteria: rawToSave, action: gmailAction } : null)
    : query ? { criteria: { query, ...extrasCriteria }, action: gmailAction }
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

  // フィルターだけを保存する（編集は元のフィルターを消して作り直す）。保存できたら、実際に保存したフィルターを返す。
  // 新しいラベルを選んでいたら、ここでラベルを作ってから保存する（作れなければフィルターは保存せず、元のフィルターも消さない。
  // 同じ名前のラベルが既にあれば、その既存ラベルを使う。useGmailLabels.createLabel）
  const saveFilterOnly = async (account: string, filter: NewGmailFilter): Promise<NewGmailFilter | null> => {
    let toSave = filter;
    if (newLabelSelected) {
      const r = await app.actions.createLabel(account, newLabelName);
      if (!r.ok) { setSaveError(r.message || "ラベルを作れなかったため、フィルターは保存していません。"); return null; }
      toSave = { ...filter, action: { ...filter.action, addLabelIds: (filter.action.addLabelIds || []).map(id => (id === "Label_0" ? r.label.id : id)) } };
    }
    if (editing) {
      const del = await app.actions.deleteFilter(editing.account, editing.filter.id);
      if (!del.ok) { setSaveError(del.scope ? "フィルターの権限に同意していないため、Gmail のフィルターを変えられません。フィルターの一覧に戻ると出る「再ログイン」から同意し直してください（入力した条件はこのまま残ります）。" : "元のフィルターを Gmail で消せなかったため、保存していません。時間をおいてもう一度お試しください。"); return null; }
    }
    const r = await app.actions.createFilters(account, [toSave]);
    if (r.failed > 0) {
      setSaveError(r.scope ? "フィルターの権限に同意していないため、Gmail にフィルターを作れません。フィルターの一覧に戻ると出る「再ログイン」から同意し直してください（入力した条件はこのまま残ります）。"
        : "フィルターを Gmail に作れませんでした。時間をおいてもう一度お試しください。");
      return null;
    }
    return toSave;
  };
  const finishSave = () => { setEditing(null); setEditorOpen(false); };

  // 保存ボタン。迷惑メールにしないだけなら確認なしで保存。それ以外は確認モーダルを開き、同時に既存メールを全件探し始める
  const handleSaveClick = () => {
    if (!filterToSave || isSaving || confirmOpen || confirmBusy) return;
    const account = filterAccountEmail || pageAccount;
    setSaveError(null);
    if (!needsExistingMailConfirm(actions)) {
      setIsSaving(true);
      void (async () => {
        try { if (await saveFilterOnly(account, filterToSave)) { app.actions.showInfoToast("フィルターを保存しました。これから届くメールに Gmail が適用します", 3000); finishSave(); } }
        finally { setIsSaving(false); }
      })();
      return;
    }
    const controller = new AbortController();
    setSearchCount(0);
    setSearchError(null);
    setSearchDone(false);
    pendingRef.current = { account, filter: filterToSave };
    const promise = app.actions.searchExistingMail(account, filterToSave.criteria, controller.signal, setSearchCount);
    searchRef.current = { controller, promise };
    void promise.then(r => { if (r.ok && searchRef.current?.promise === promise) setSearchDone(true); });
    setConfirmOpen(true);
  };

  // 確認モーダルを×・戻るで閉じた：保存せず編集画面に戻る（検索は打ち切る）
  const closeConfirmWithoutSave = () => {
    searchRef.current?.controller.abort();
    searchRef.current = null;
    setConfirmOpen(false);
  };

  // 「いいえ」：すぐに確認モーダルを閉じ、既存メールには適用せずフィルターだけ保存する
  const handleConfirmNo = () => {
    if (!pendingRef.current || confirmBusy) return;
    const { account, filter: filterToSave } = pendingRef.current;
    searchRef.current?.controller.abort();
    searchRef.current = null;
    setConfirmOpen(false);
    setIsSaving(true);
    void (async () => {
      try { if (await saveFilterOnly(account, filterToSave)) { app.actions.showInfoToast("フィルターを保存しました。これから届くメールに Gmail が適用します", 3000); finishSave(); } }
      finally { setIsSaving(false); }
    })();
  };

  // 「はい」：検索が終わるまで待ち、フィルターを保存してから、集めた全件へ適用する。
  // 検索に失敗したら保存せず、確認モーダルで分けて伝える（「はい」で探し直す／「いいえ」でフィルターだけ保存）
  const handleConfirmYes = () => {
    if (!pendingRef.current || confirmBusy) return;
    const { account, filter } = pendingRef.current;
    setConfirmBusy(true);
    setSearchError(null);
    void (async () => {
      try {
        let search = searchRef.current;
        if (!search) {
          const controller = new AbortController();
          setSearchCount(0);
          setSearchDone(false);
          search = { controller, promise: app.actions.searchExistingMail(account, filter.criteria, controller.signal, setSearchCount) };
          searchRef.current = search;
        }
        const found = await search.promise;
        if (found.aborted) { searchRef.current = null; return; }
        if (!found.ok) {
          searchRef.current = null;
          setSearchError("既存のメールを探せませんでした。フィルターはまだ保存していません。「はい」を押すともう一度探します。「いいえ」を押すと、既存のメールに適用せずフィルターだけ保存します。");
          return;
        }
        searchRef.current = null;
        setConfirmOpen(false);
        setIsSaving(true);
        try {
          const saved = await saveFilterOnly(account, filter);
          if (!saved) return;
          const applied = await app.actions.applyToExistingMail(account, found.ids, saved.action);
          if (!applied.ok) app.actions.showErrorToast(`フィルターは保存しましたが、既存のメールへの適用に失敗しました（${found.ids.length}通中${applied.count}通には適用しました）。時間をおいて、純正 Gmail のフィルターの「一致するスレッドにも適用する」でお試しください。`);
          else app.actions.showInfoToast(`フィルターを保存し、既存のメール${applied.count}通に適用しました`, 4000);
          finishSave();
        } finally { setIsSaving(false); }
      } finally { setConfirmBusy(false); }
    })();
  };

  // ---- 編集・新規追加のモーダル（検索画面と同じUI。Gmail で設定できない要素は出さない） ----
  const renderEditor = () => {
    const account = filterAccountEmail || pageAccount;
    const userLabels = selectableLabels(labelsOf(account));
    const toggleAction = (k: "archive" | "read" | "unread" | "star" | "trash" | "neverSpam", on: boolean) => setActions(prev => {
      const next: FilterActions = { ...prev, [k]: on || undefined };
      // 既読と未読、アーカイブと削除は同時に選べない（2026-12-17。検索では両方入ったフィルターも探せるよう排他にしない）
      if (!searchMode) {
        if (on && k === "read") delete next.unread;
        if (on && k === "unread") delete next.read;
        if (on && k === "archive") delete next.trash;
        if (on && k === "trash") delete next.archive;
      }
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
    // 保存できない理由（ボタンの下で伝える）。検索では、何も指定していないときだけ案内する
    const searchEmpty = searchMode && isEmptyFilterSearch(buildSearchCriteria());
    const saveBlock = searchMode ? (sizeInvalid ? "サイズの数を直してください" : searchEmpty ? "条件かアクションを指定してください（指定した項目をすべて満たすフィルターを探します）" : null)
      : sizeInvalid ? "サイズの数を直してください"
      : unsupported.length > 0 ? `Gmail のフィルターで表せない条件があります：${unsupported.join("、")}。条件を変えて作り直してください`
      : !rawMode && !query ? "条件を入れてください"
      : rawMode && !rawToSave ? "条件を入れてください"
      : !newLabelValid ? "新しいラベルの名前を入れてください"
      : !filterToSave && !gmailAction ? "実行する処理を選んでください"
      : !filterToSave ? "この条件は Gmail のフィルターで表せません（語が使えない文字だけ、または長すぎます）"
      : null;
    return (
      <>
      <SubSheet open={editorOpen} onClose={() => setEditorOpen(false)} closeSelfOnly label={searchMode ? "フィルターを検索" : editing ? "フィルターを編集" : "新しいフィルター"} z="z-[65]"
        footer={<SheetFooter>{searchMode
          ? <Button disabled={searchEmpty || sizeInvalid} onClick={handleSearchClick}>検索</Button>
          : <Button disabled={!filterToSave || isSaving} onClick={handleSaveClick}>{isSaving ? "保存しています…" : "保存"}</Button>}</SheetFooter>}>
        <div className="space-y-4">
          <CollapsibleSection title="条件" desc="キーワード・アドレス・添付・サイズなど" icon="filter" color="purple" open={conditionOpen} onToggle={() => setConditionOpen(v => !v)}>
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
              <SizeAndChatsFields size={sizeInput} onSize={setSizeInput} excludeChats={excludeChats} onExcludeChats={setExcludeChats} allowAny={searchMode} />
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
                  footnote={searchMode ? "選んだアドレスを受け取ったアドレス条件に含むフィルターを探します。全部選ぶと指定なし" : "選んだアドレスで受け取ったメールだけが対象になります。全部選ぶと、すべてのアドレス"}>
                  <CheckList label="アドレス" picked={addrPick ?? addressOptions} onToggle={toggleAddress}
                    options={addressOptions.map(a => ({ value: a, label: missing.includes(a) ? <>{a}<span className="block text-[11px] text-danger-fg">見つからないアドレス（外すと条件から外れます）</span></> : a }))} />
                </PickField>
              )}
              <ThreeWayPick label="添付ファイル" value={attachmentChoice} onChange={setAttachmentChoice} yesLabel="あり" noLabel="なし" />
              <ThreeWayPick label="未読・既読" value={unreadChoice} onChange={setUnreadChoice} yesLabel="未読" noLabel="既読" />
              <SizeAndChatsFields size={sizeInput} onSize={setSizeInput} excludeChats={excludeChats} onExcludeChats={setExcludeChats} allowAny={searchMode} />
              <button type="button" onClick={switchToRaw} className="w-full text-left px-3 rounded-xl text-xs text-muted hover:text-fg hover:bg-hover min-h-9 pointer-coarse:min-h-tap">
                Gmail の形式で入力する（任意の検索式・OR・ラベルなど、純正の作成画面と同じ欄）
              </button>
            </>
          )}
          </CollapsibleSection>

          {/* アクション（複数選べる。純正 Gmail のフィルターの作成画面と同じ項目） */}
          <CollapsibleSection title="アクション" desc="実行する処理（複数選べます）" icon="check" color="blue" open={actionOpen} onToggle={() => setActionOpen(v => !v)}>
          <div className="space-y-1">
            {check("archive", "受信トレイをスキップ（アーカイブする）")}
            {check("read", "既読にする")}
            {(searchMode || canChooseUnread(editing ? gmailToActions(editing.filter.action || {}) : null)) && check("unread", "未読にする", searchMode ? undefined : "Gmail のフィルターに無い実行です（以前の Re:Mail で作ったもの）。外すことをおすすめします")}
            {check("star", "スターを付ける")}
            <div className="py-1">
              <Checkbox checked={actions.label !== undefined} label="ラベルを付ける（1つまで）" disabled={searchMode && userLabels.length === 0}
                onChange={(on) => {
                  if (!on) { setActions(prev => ({ ...prev, label: undefined })); setNewLabelSelected(false); return; }
                  void app.actions.loadLabels(account);
                  if (userLabels[0]) { setNewLabelSelected(false); setActions(prev => ({ ...prev, label: userLabels[0].id })); }
                  else if (!searchMode) { setNewLabelSelected(true); setActions(prev => ({ ...prev, label: "Label_0" })); }
                }} />
              {actions.label !== undefined && (
                <div role="radiogroup" aria-label="付けるラベル" className="ml-6 mt-1 space-y-0.5">
                  {/* 既存ラベル行と新しいラベル行は、高さ・幅・余白・背景・文字・ラジオと名前の位置まで完全に同じにする。
                      入力欄は行の中に枠なしで置き、行そのものが入力欄の枠になる（2026-12-17） */}
                  {userLabels.map(l => {
                    const on = !newLabelSelected && actions.label === l.id;
                    return (
                      <button key={l.id} type="button" role="radio" aria-checked={on}
                        onClick={() => { setNewLabelSelected(false); setActions(prev => ({ ...prev, label: l.id })); }}
                        className={`w-full h-11 flex items-center gap-2 px-2 rounded text-left text-sm text-fg-2 hover:bg-hover focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-primary ${on ? "bg-hover" : ""}`}>
                        <span aria-hidden="true" className={`inline-flex items-center justify-center w-5 h-5 rounded-full border-2 flex-shrink-0 ${on ? "border-primary" : "border-line-strong"}`}>{on && <span className="w-2.5 h-2.5 rounded-full bg-primary" />}</span>
                        <LabelDot label={l} />
                        <span className="flex-1 min-w-0 truncate">{l.name}</span>
                      </button>
                    );
                  })}
                  {/* 新しいラベル：入力欄の左のラジオを選んで保存すると、ラベル作成とフィルター保存をまとめて行う（検索では出さない） */}
                  {!searchMode && <div className={`w-full h-11 flex items-center gap-2 px-2 rounded text-left text-sm text-fg-2 hover:bg-hover focus-within:ring-1 focus-within:ring-primary ${newLabelSelected ? "bg-hover" : ""}`}>
                    <button type="button" role="radio" aria-checked={newLabelSelected} aria-label="新しいラベルを作って付ける"
                      onClick={() => { setNewLabelSelected(true); setActions(prev => ({ ...prev, label: "Label_0" })); }}
                      className={`inline-flex items-center justify-center w-5 h-5 rounded-full border-2 flex-shrink-0 ${newLabelSelected ? "border-primary" : "border-line-strong"}`}>
                      {newLabelSelected && <span className="w-2.5 h-2.5 rounded-full bg-primary" />}
                    </button>
                    <span aria-hidden="true" className="inline-block w-2 h-2 rounded-full flex-shrink-0" style={{ background: "var(--rm-faint)" }} />
                    <input value={newLabelName} maxLength={225} placeholder="新しいラベルの名前" aria-label="新しいラベルの名前"
                      onChange={(e) => { setNewLabelName(e.target.value); setNewLabelSelected(true); setActions(prev => ({ ...prev, label: "Label_0" })); }}
                      onFocus={() => { setNewLabelSelected(true); setActions(prev => ({ ...prev, label: "Label_0" })); }}
                      className="flex-1 min-w-0 h-full bg-transparent text-sm text-fg-2 placeholder:text-faint focus:outline-none" />
                  </div>}
                  {!searchMode && newLabelSelected && newLabelName.trim() && !cleanLabelName(newLabelName) && (
                    <div className="text-[11px] text-danger-fg px-2">ラベルの名前を確かめてください（225文字まで。「受信トレイ」などGmailの決まった名前は使えません）</div>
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
          </CollapsibleSection>
          {!searchMode && editing && <div className="text-[11px] text-faint">編集は、元の Gmail のフィルターを消してから作り直します。</div>}
          {saveBlock && <div className="text-[11px] text-faint">{saveBlock}</div>}
          {!searchMode && saveError && <div className="text-xs text-danger-fg">{saveError}</div>}
        </div>
      </SubSheet>
      {/* 既存のメールにも実行するかの確認（削除確認モーダルと同じ見た目。×・←・戻るでは保存せず編集画面に戻る） */}
      <SubSheet open={confirmOpen} onClose={closeConfirmWithoutSave} closeSelfOnly label="既存のメールにも実行しますか" z="z-[70]"
        footer={<SheetFooter><div className="flex items-center justify-center gap-3">
          <Button variant="ghost" disabled={confirmBusy} onClick={handleConfirmNo}>いいえ</Button>
          <Button disabled={confirmBusy} onClick={handleConfirmYes}>{confirmBusy ? "探しています…" : "はい"}</Button>
        </div></SheetFooter>}>
        <p className="text-sm text-fg-3 leading-relaxed">このフィルターに当てはまる既存のメールにも、選んだ処理を実行しますか？（迷惑メール・ゴミ箱のメールは含めません）</p>
        <p className="text-xs text-faint mt-2">{searchError ?? searchDone ? `当てはまる既存のメールは${searchCount}通です` : `当てはまる既存のメールを探しています…（${searchCount}通見つかりました）`}</p>
      </SubSheet>
      </>
    );
  };

  // ---- 一覧（設定のアカウントごとの画面の中の画面。そのアカウントのフィルターだけを出し、＋ボタンはチャット作成ボタンと同じ位置・大きさ） ----
  const sameAcc = (x: string, y: string) => x.toLowerCase() === y.toLowerCase();
  const acc = pageAccount;
  const state = app.state.filtersByAccount[acc];
  // 権限に同意していない（"scope"）アカウントも一覧は読めているので出す（上に再ログインの入口を出す）
  const filters: GmailFilter[] = filtersReadable(state) ? state.filters : [];
  // 検索で絞り込んだ一覧（検索中は以前の Re:Mail のフィルターは判定できないので出さない）
  const shownFilters = appliedSearch ? filters.filter(f => filterMatchesSearch(f, appliedSearch)) : filters;
  // 以前の Re:Mail のフィルターで、表せない条件を含むため Gmail へ移せなかったもの（D1 に残っている。消せる）
  const unconvertible = (app.state.unconvertibleFilters as { room: RoomKeyStr; account: string; name: string; reasons: string[] }[]).filter(u => sameAcc(u.account, acc));
  return (
    <>
      <SheetHeader title="フィルター" onBack={nav.back} />
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pb-24">
        <div className="space-y-2">
          <FilterAccessNotice account={acc} status={state?.status} sessionEmail={myEmail} onRetry={() => { void app.actions.loadFilters(acc); }} />
          {filtersReadable(state) && (
            <button type="button" onClick={() => openSearch(acc)}
              className="w-full min-h-12 rounded-full bg-sunken text-muted text-sm flex items-center gap-2 px-4 transition hover:bg-hover">
              <SearchIcon /><span>フィルターを検索</span>
            </button>
          )}
          {appliedSearch && (
            <div className="flex items-center gap-2 bg-surface-2 rounded-xl px-3 py-2">
              <span className="flex-1 min-w-0 text-xs text-fg-3">検索中：{shownFilters.length}件（全{filters.length}件）</span>
              <button type="button" onClick={() => openSearch(acc)} className="text-xs font-bold text-primary hover:text-fg min-h-9 pointer-coarse:min-h-tap px-1">条件を変える</button>
              <button type="button" onClick={() => setAppliedSearchState(null)} className="text-xs font-bold text-primary hover:text-fg min-h-9 pointer-coarse:min-h-tap px-1">解除</button>
            </div>
          )}
          {filtersReadable(state) && (
            <>
              {shownFilters.length === 0 && <div className="text-xs text-faint text-center py-6">{appliedSearch ? "当てはまるフィルターはありません" : "Gmail のフィルターはありません"}</div>}
              {shownFilters.map(f => {
                // 編集できないのは、チャットのアーカイブ（「解除」で扱う）と、転送など Re:Mail で設定できない実行・条件を含むもの（削除だけできる）
                const editable = !chatArchiveOf(f) && !!gmailToActions(f.action || {}) && (!!parseGmailFilter(f) || !!sanitizeRawCriteria(f.criteria || {}));
                return (
                  <div key={f.id} className="flex items-center gap-1 bg-surface-2 rounded p-2.5">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-bold text-fg break-all">{gmailFilterName(f)}</div>
                      <div className="text-[11px] text-faint break-all">{describeGmailAction(f.action || {}, labelNameIn(acc))}</div>
                      {editable && !parseGmailFilter(f) && <div className="text-[11px] text-faint">Gmail の形式で編集します</div>}
                      {!editable && !chatArchiveOf(f) && <div className="text-[11px] text-faint">{f.action?.forward ? "転送を含むため、Re:Mail では編集できません（削除はできます）" : "Re:Mail で設定できない実行・条件を含むため、ここでは削除だけできます"}</div>}
                    </div>
                    {editable && <IconAction label="編集" onClick={() => openEdit(acc, f)}><EditIcon /></IconAction>}
                    <IconAction label="削除" danger onClick={() => setDeleteTarget({ account: acc, id: f.id, name: gmailFilterName(f) })}><TrashIcon /></IconAction>
                  </div>
                );
              })}
            </>
          )}
          {!appliedSearch && unconvertible.length > 0 && (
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
      <DeleteConfirmModal closeSelfOnly open={!!deleteTarget} onClose={() => setDeleteTarget(null)}
        message={deleteTarget ? `「${deleteTarget.name}」の Gmail のフィルターを削除しますか？（すでに動かしたメールは戻りません）` : ""}
        onDelete={() => { if (deleteTarget) void deleteFromList(deleteTarget.account, deleteTarget.id); }} />
      <DeleteConfirmModal closeSelfOnly open={!!deleteLegacy} onClose={() => setDeleteLegacy(null)}
        message={deleteLegacy ? `「${deleteLegacy.name}」を削除しますか？（動いていない以前のフィルターです）` : ""}
        onDelete={() => { if (deleteLegacy) void app.actions.deleteChatConfigByRoomKey(deleteLegacy.room); }} />
    </>
  );
}
