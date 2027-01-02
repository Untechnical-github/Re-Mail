import { useState, useEffect, useContext } from "react";
import { AddPillButton, Button, CHOICE_HIT, CHOICE_TEXT, choiceRowBoxClass, choiceRowClass, useChoiceMarks, Checkbox, CheckList, CollapsibleSection, ConditionList, DatePicker, RadioMark, FIELD_BOX, FIELD_BOX_INPUT, FIELD_INPUT, FIELD_SHAPE, PickField, RadioGroup, Select, SheetFooter, SheetHeader, SheetNavContext, SubSheet, ToggleCard, ToggleRow } from "../kit";
import { ACTION_BAR_ICON, EditIcon, TrashIcon } from "../ui";
import { SELECTABLE_TEXT_FIELDS, missingOwnAddresses, type ConditionSet, type MailCategory, type TextField, type TextRule } from "../../lib/filterMatch";
import { ATTACHMENT_KINDS, ATTACHMENT_KIND_LABELS, MAIL_CATEGORIES, MAIL_CATEGORY_LABELS } from "../../lib/advancedConditions";
import { MultiPick } from "./AdvancedConditionsEditor";
import type { FilterStep } from "../../types/mail";
import type { MailAppHook } from "../../hooks/useMailApp";
import { FilterAccessNotice, LabelDot } from "./shared";
import { DeleteConfirmModal } from "./ConfirmModals";
import { cleanLabelName, selectableLabels } from "../../lib/gmailLabels";
import { filterConditionLabel, TEXT_FIELD_LABELS } from "../../lib/filterSummary";
import { canAddKeywordRule } from "../../lib/filterEditor";
import { pickSummary } from "../../lib/searchPick";
import { filterMatchesKeyword } from "../../lib/filterSearch";
import {
  CATEGORY_NAMES, FILTER_CATEGORIES, actionsToGmail, canChooseUnread, bytesToSize, chatArchiveOf, conditionPartsToQuery, criteriaExtras, describeFilterSize, describeGmailAction, describeGmailCriteria,
  extrasToCriteria, filtersReadable, gmailToActions, canApplyToExistingMail, parseGmailFilterParts, sanitizeRawCriteria, sizeToBytes, MAX_FILTER_CONDITIONS,
  type FilterActions, type FilterCategory, type FilterConditionPart, type FilterExtras, type GmailFilter, type GmailFilterCriteria, type NewGmailFilter, type SizeUnit,
} from "../../lib/gmailFilters";

type ThreeWay = "any" | "yes" | "no";
// サイズの入力（純正の作成画面の「サイズ」と同じ。空なら指定しない）
type SizeInput = { comparison: "larger" | "smaller"; value: string; unit: SizeUnit };
const EMPTY_SIZE: SizeInput = { comparison: "larger", value: "", unit: "MB" };
const sizeInputBytes = (x: SizeInput): number | null => (x.value.trim() ? sizeToBytes(Number(x.value), x.unit) : null);
const emptyRule = (): TextRule => ({ field: "subject", mode: "contains", keyword: "" });
// キーワードの対象（検索の対象と同じく添付ファイル名も。Gmail の filename:）
const FILTER_TEXT_FIELDS: readonly TextField[] = [...SELECTABLE_TEXT_FIELDS, "attachmentName"];
const toThree = (v: boolean | undefined): ThreeWay => (v === undefined ? "any" : v ? "yes" : "no");
const fromThree = (v: ThreeWay): boolean | undefined => (v === "any" ? undefined : v === "yes");
const DIRECTIONS = ["received", "sent"] as const;
// 条件1つの入力中の値（キーワード・添付・未読のほかの条件〔方向・期間・添付の種類・スター・重要・カテゴリ〕と、受け取ったアドレス。空＝全アドレス。README §7.7）。
// 複数の条件は OR（2027-01-02 本人指示）
type PartDraft = { more: ConditionSet; textRules: TextRule[]; attachment: ThreeWay; unread: ThreeWay; own: string[] };
const emptyPart = (): PartDraft => ({ more: {}, textRules: [emptyRule()], attachment: "any", unread: "any", own: [] });
const partFromCondition = ({ set, ownAddresses }: FilterConditionPart): PartDraft => {
  const { textRules: rules, hasAttachment, isUnread, ...more } = set;
  return {
    more,
    textRules: rules && rules.length > 0 ? rules.map(r => ({ ...r })) : [emptyRule()],
    // 添付の種類は「あり」の下に出す（filename: だけのフィルターも、あり として開く）
    attachment: hasAttachment === undefined ? (more.attachmentTypes ? "yes" : "any") : hasAttachment ? "yes" : "no",
    unread: isUnread === undefined ? "any" : isUnread ? "yes" : "no",
    own: [...ownAddresses],
  };
};
const partToCondition = (d: PartDraft): FilterConditionPart => {
  const s: ConditionSet = { ...d.more };
  if (d.attachment !== "yes") delete s.attachmentTypes;
  const validRules = d.textRules.filter(r => r.keyword.trim().length > 0);
  if (validRules.length > 0) s.textRules = validRules;
  if (d.attachment !== "any") s.hasAttachment = d.attachment === "yes";
  if (d.unread !== "any") s.isUnread = d.unread === "yes";
  return { set: s, ownAddresses: d.own };
};
const isEmptyCondition = (c: FilterConditionPart) => Object.keys(c.set).length === 0 && c.ownAddresses.length === 0;

// 編集・削除のボタン（一覧の文字ボタンの代わり。2026-12-16。アイコンはアクションバーの名前変更・削除と同じ ui.tsx の EditIcon・TrashIcon・大きさ。2026-12-19）
const SearchIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><circle cx="11" cy="11" r="7" /><path d="m20 20-3.5-3.5" /></svg>
);
export function IconAction({ label, onClick, children }: { label: string; onClick: () => void; children: React.ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={`w-12 h-12 inline-flex items-center justify-center rounded-full flex-shrink-0 transition hover:bg-hover text-fg-2 hover:text-fg`}>
      {children}
    </button>
  );
}

// サイズ・Google Chatを除外するの入力（条件とは別に、フィルター全体にかかる。Gmail の形式でも同じ部品）
function SizeAndChatsFields({ size, onSize, excludeChats, onExcludeChats }: { size: SizeInput; onSize: (s: SizeInput) => void; excludeChats: boolean; onExcludeChats: (v: boolean) => void }) {
  const invalid = !!size.value.trim() && sizeInputBytes(size) === null;
  return (
    <div className="space-y-4">
      <div>
        <div className="flex gap-1.5 items-center">
          <Select label="サイズの条件" className="w-36" value={size.comparison} onChange={(v) => onSize({ ...size, comparison: v })}
            options={[{ value: "larger", label: "より大きい" }, { value: "smaller", label: "より小さい" }]} />
          <input inputMode="decimal" value={size.value} onChange={(e) => onSize({ ...size, value: e.target.value.slice(0, 12) })} placeholder="数" aria-label="サイズの数"
            className={`${FIELD_SHAPE} w-24`} />
          <Select label="サイズの単位" className="w-28" value={size.unit} onChange={(v) => onSize({ ...size, unit: v })}
            options={[{ value: "MB", label: "MB" }, { value: "KB", label: "KB" }, { value: "B", label: "バイト" }]} />
        </div>
        {invalid && <div className="text-[11px] text-danger-fg mt-1">0より大きく、2GB未満の数を入れてください</div>}
      </div>
      <ToggleCard title="Google Chatを除外する" checked={excludeChats} onChange={onExcludeChats} />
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

// Gmail のフィルター1つの、一覧に出す名前（条件から自動で付ける。条件の画面で読めないものは Gmail の形式の条件をそのまま）
function gmailFilterName(f: GmailFilter): string {
  const archive = chatArchiveOf(f);
  if (archive) return `チャットのアーカイブ：${archive.addresses.join("、")}`;
  const parsed = parseGmailFilterParts(f);
  if (!parsed) return describeGmailCriteria(f.criteria || {});
  // 複数の条件（OR）は「または」でつなぐ
  const label = parsed.parts.map(p => filterConditionLabel(p.set, p.ownAddresses)).filter(Boolean).join(" または ");
  const size = f.criteria?.size !== undefined ? `サイズ${describeFilterSize(f.criteria)}` : "";
  return [label, size, f.criteria?.excludeChats ? "Google Chatを除外する" : ""].filter(Boolean).join("・") || "条件なし";
}

// フィルターツール（README §14.8）：Gmail のフィルター（users.settings.filters）を一覧・作成・編集・削除する。フィルターの保存先は Gmail だけで、
// 実行も Gmail だけが行う（Re:Mail 独自の保存・自動適用は 2026-12-13 に廃止）。Gmail で作ったフィルターも同じ一覧に出る。
// 条件は Gmail で表せるもの（差出人・宛先・件名・本文・添付ファイル名の語〔含む／含まない〕・受け取ったアドレス・方向・期間・添付と添付の種類・未読・スター・重要・
// カテゴリ、フィルター全体のサイズ・Google Chatを除外する。2026-12-31 に Gmail の検索式の演算子で見直した。gmailFilters.ts の unsupportedConditions）。
// 表せない条件（返信・転送・形式・リンク・宛先の役割・人数など）は出さない。条件は＋で複数足せ、どれか1つに当てはまれば実行する（OR。2027-01-02 本人指示。
// 条件ごとの検索式を括弧でくくり OR でつないだ1つのフィルターにする。サイズ・Google Chatを除外するはフィルター全体）。条件の画面で読めない Gmail のフィルター（任意の検索式など）は「Gmail の形式」（純正の作成画面と同じ欄）で編集する。
// 実行は複数まとめて選べる（アーカイブ・既読・スター・ラベル・削除・迷惑メールにしない・重要マーク・カテゴリ）。転送は廃止（2026-12-17。転送先を Re:Mail で追加できないため）。
// 転送・テンプレート送信など Re:Mail で設定できない実行を含むフィルターは編集ボタンを出さない（削除だけできる）。編集は削除＋作り直し（Gmail に更新が無いため）。
// 既存のメールにも実行するかは、アクションの下のトグルで選ぶ（迷惑メールにしないだけのときはグレーアウト。2026-12-18）。
// 条件と実行する処理はそれぞれ開閉できる見出しにし、追加・編集モーダルの×・←はこのモーダルだけを閉じる。アーカイブと削除は両方選べない。
// 入口は設定のアカウントごとの画面の「フィルター」だけ（2026-12-16 に共通側から移動）。一覧はそのアカウントのフィルターだけを出す（アカウントのタブは廃止）。
// 編集と新規追加は新しいモーダルを開き、検索画面と同じUI（キーワードの欄と∨[対象]・∨[含む／含まない]、その下にアドレスなどの∨）で条件を設定する（2026-12-16。
// Gmail で設定できない要素は出さない）。キーワードとアドレスの間の＋（入力欄と同じ大きさ。kit の AddPillButton）は、前の入力欄に入力があるときだけ押せ、キーワードの欄をもう1つ増やす。
// 削除はほかのモーダルと共通の削除確認モーダル（ConfirmModals.tsx の DeleteConfirmModal）
export type FilterNav = { push: (step: FilterStep) => void; replace: (step: FilterStep) => void; back: () => void; backToList: () => void };
export function FilterTool({ app, account: pageAccount, nav }: { app: MailAppHook; account: string; steps: FilterStep[]; nav: FilterNav }) {
  const [editing, setEditing] = useState<{ account: string; filter: GmailFilter } | null>(null);
  const [editorOpen, setEditorOpen] = useState(false);
  // Gmail の形式で編集しているか（開いた既存フィルターが条件の画面で読めないとき＝任意の検索式など。条件の画面へは戻さない）
  const [rawMode, setRawMode] = useState(false);
  const [deleteTarget, setDeleteTarget] = useState<{ account: string; id: string; name: string } | null>(null);

  // 実行（複数まとめて1つのフィルターに）
  const [actions, setActions] = useState<FilterActions>({});
  // ラベルを付ける：既存ラベルか、新しいラベル（入力欄の左のラジオで選ぶ。作成は保存のときまとめて行う。2026-12-17）
  // 新しいラベルを選んでいる間、actions.label には仮の "Label_0" を入れ、保存時に作ったラベルのIDへ差し替える
  const [newLabelSelected, setNewLabelSelected] = useState(false);
  const marks = useChoiceMarks();
  const [newLabelName, setNewLabelName] = useState("");
  // フィルター全体にかかるサイズ・Google Chatを除外する
  const [sizeInput, setSizeInput] = useState<SizeInput>(EMPTY_SIZE);
  const [excludeChats, setExcludeChats] = useState(false);
  // フィルター検索（一覧のキーワード入力で絞る。条件の値・条件やアクションの名前でも探せる。2026-12-17）
  const [searchState, setSearchState] = useState<{ account: string; keyword: string }>({ account: "", keyword: "" });
  const searchKeyword = searchState.account === pageAccount ? searchState.keyword : "";
  const setSearchKeyword = (keyword: string) => setSearchState({ account: pageAccount, keyword });
  // Gmail の形式の欄
  const [rawCriteria, setRawCriteria] = useState<GmailFilterCriteria>({});
  const [conditionOpen, setConditionOpen] = useState(false);
  const [actionOpen, setActionOpen] = useState(false);
  // 既存のメールにも実行するか（アクションの下のトグル。初期値はオフ）
  const [applyExisting, setApplyExisting] = useState(false);
  const [savePhase, setSavePhase] = useState<"searching" | "saving" | "applying" | null>(null);
  const [isSaving, setIsSaving] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);

  // 条件（OR）の入力中の値と、開いている条件（同時に開くのは1つだけ。null は全部閉じている）
  const [parts, setParts] = useState<PartDraft[]>([emptyPart()]);
  const [openPart, setOpenPart] = useState<number | null>(0);

  // このフィルターのアカウント。Gmail のフィルターはアカウントごと
  const [filterAccountEmail, setFilterAccountEmail] = useState("");
  const conditions = parts.map(partToCondition);
  // ＋は上限まで、空の条件が無いときだけ押せる（＋は開いている条件を閉じて新しい条件を開く）
  const canAddPart = parts.length < MAX_FILTER_CONDITIONS && !conditions.some(isEmptyCondition);
  const addPart = () => {
    if (!canAddPart) return;
    setParts([...parts, emptyPart()]);
    setOpenPart(parts.length);
  };
  const removePart = (i: number) => {
    setParts(parts.filter((_, j) => j !== i));
    setOpenPart(openPart === null || openPart === i ? null : openPart > i ? openPart - 1 : openPart);
  };
  const patchPart = (i: number, f: (p: PartDraft) => Partial<PartDraft>) => setParts(ps => ps.map((p, j) => (j === i ? { ...p, ...f(p) } : p)));

  const resetBuilderFields = () => {
    setActions({});
    setNewLabelSelected(false);
    setNewLabelName("");
    setSizeInput(EMPTY_SIZE);
    setExcludeChats(false);
    setRawCriteria({});
    setRawMode(false);
    setConditionOpen(false);
    setActionOpen(false);
    setApplyExisting(false);
    setSavePhase(null);
    setSaveError(null);
    setParts([emptyPart()]);
    setOpenPart(0);
    setFilterAccountEmail("");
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
    setEditing(null);
    resetBuilderFields();
    setFilterAccountEmail(account);
    setEditorOpen(true);
  };

  // サイズ・Google Chatを除外するを入力欄に戻す
  const loadExtras = (x: FilterExtras) => {
    if (x.size) { const { value, unit } = bytesToSize(x.size.bytes); setSizeInput({ comparison: x.size.comparison, value: String(value), unit }); }
    setExcludeChats(!!x.excludeChats);
  };
  // Gmail のフィルターの編集。条件の画面で読めるものは条件の画面で、読めないもの（Gmail で任意の式で作ったものなど）は Gmail の形式で開く。
  // 保存すると、元のフィルターを消して作り直す
  const openEdit = (account: string, f: GmailFilter) => {
    const run = gmailToActions(f.action || {});
    if (!run || chatArchiveOf(f)) return;
    resetBuilderFields();
    setEditing({ account, filter: f });
    setFilterAccountEmail(account);
    setActions(run);
    const parsed = parseGmailFilterParts(f);
    if (parsed) {
      // 条件ごとに読み戻す（条件が1つなら開いておく）
      setParts(parsed.parts.map(partFromCondition));
      setOpenPart(parsed.parts.length === 1 ? 0 : null);
      loadExtras(parsed.extras);
    } else {
      const c = f.criteria || {};
      setRawCriteria({ from: c.from, to: c.to, subject: c.subject, query: c.query, negatedQuery: c.negatedQuery, hasAttachment: c.hasAttachment });
      loadExtras(criteriaExtras(c) || {});
      setRawMode(true);
    }
    setEditorOpen(true);
  };

  // 保存する Gmail のフィルター（1つだけ。複数の条件は括弧でくくって OR でつなぐ）。空の条件は含めず、全部空なら作らない
  const gmailAction = actionsToGmail(actions);
  const query = conditionPartsToQuery(conditions);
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

  // 一覧からの削除。権限に同意していなければ、文は出さずログイン画面で案内する（useGmailFilters が "scope" にして requestRelogin を呼ぶ）
  const deleteFromList = async (account: string, id: string) => {
    const r = await app.actions.deleteFilter(account, id);
    if (r.ok || r.scope) return;
    app.actions.showErrorToast("フィルターの削除に失敗しました", () => { void deleteFromList(account, id); });
  };

  // フィルターだけを保存する（編集は元のフィルターを消して作り直す）。保存できたら、実際に保存したフィルターを返す。
  // 新しいラベルを選んでいたら、ここでラベルを作ってから保存する（作れなければフィルターは保存せず、元のフィルターも消さない。
  // 同じ名前のラベルが既にあれば、その既存ラベルを使う。useGmailLabels.createLabel）
  const saveFilterOnly = async (account: string, filter: NewGmailFilter): Promise<NewGmailFilter | null> => {
    let toSave = filter;
    if (newLabelSelected) {
      const r = await app.actions.createLabel(account, newLabelName);
      if (!r.ok) { setSaveError(r.message ?? "ラベルの作成に失敗しました"); return null; }
      toSave = { ...filter, action: { ...filter.action, addLabelIds: (filter.action.addLabelIds || []).map(id => (id === "Label_0" ? r.label.id : id)) } };
    }
    if (editing) {
      const del = await app.actions.deleteFilter(editing.account, editing.filter.id);
      // 権限なしは文を出さない（ログイン画面で案内する。入力した条件はこのまま残る）
      if (!del.ok) { if (!del.scope) setSaveError("フィルターの保存に失敗しました"); return null; }
    }
    const r = await app.actions.createFilters(account, [toSave]);
    if (r.failed > 0) {
      if (!r.scope) setSaveError("フィルターの保存に失敗しました");
      return null;
    }
    return toSave;
  };
  const finishSave = () => { setEditing(null); setEditorOpen(false); };
  // 既存のメールへの適用（フィルターは保存済み。失敗したらトーストの「再試行」で同じメールへもう一度当てる）
  const applyToExisting = async (account: string, ids: string[], action: NewGmailFilter["action"]) => {
    const applied = await app.actions.applyToExistingMail(account, ids, action);
    if (!applied.ok) app.actions.showErrorToast("既存のメールへの適用に失敗しました", () => { void applyToExisting(account, ids, action); });
  };

  // 保存ボタン。トグルがオンで実行できるアクションなら、既存のメールを全件探してから
  // フィルターを保存し、集めた全件へ一回だけ当てる。オフ（または迷惑メールにしないだけ）ならフィルターだけ保存する。
  // 検索に失敗したら保存せず、この画面で伝える（もう一度保存を押すと探し直す。トグルをオフにすればフィルターだけ保存できる）。
  // 適用だけ失敗したら、フィルター保存済みであることと分けて伝える（2026-12-18）
  const handleSaveClick = () => {
    if (!filterToSave || isSaving) return;
    const account = filterAccountEmail || pageAccount;
    const filter = filterToSave;
    const apply = applyExisting && canApplyToExistingMail(actions);
    setSaveError(null);
    setIsSaving(true);
    void (async () => {
      try {
        let ids: string[] | null = null;
        if (apply) {
          setSavePhase("searching");
          const found = await app.actions.searchExistingMail(account, filter.criteria, new AbortController().signal);
          if (!found.ok) {
            setSaveError("既存のメールの検索に失敗しました");
            return;
          }
          ids = found.ids;
        }
        setSavePhase("saving");
        const saved = await saveFilterOnly(account, filter);
        if (!saved) return;
        if (ids !== null) {
          setSavePhase("applying");
          await applyToExisting(account, ids, saved.action);
        }
        finishSave();
      } finally { setIsSaving(false); setSavePhase(null); }
    })();
  };

  // ---- 編集・新規追加のモーダル（検索画面と同じUI。Gmail で設定できない要素は出さない） ----
  const renderEditor = () => {
    const account = filterAccountEmail || pageAccount;
    const userLabels = selectableLabels(labelsOf(account));
    const toggleAction = (k: "archive" | "read" | "unread" | "star" | "trash" | "neverSpam", on: boolean) => setActions(prev => {
      const next: FilterActions = { ...prev, [k]: on || undefined };
      // 既読と未読、アーカイブと削除は同時に選べない（2026-12-17）
      if (on && k === "read") delete next.unread;
      if (on && k === "unread") delete next.read;
      if (on && k === "archive") delete next.trash;
      if (on && k === "trash") delete next.archive;
      return next;
    });
    const check = (k: "archive" | "read" | "unread" | "star" | "trash" | "neverSpam", label: string) => (
      <Checkbox key={k} checked={!!actions[k]} onChange={(on) => toggleAction(k, on)}
        label={label} />
    );
    // 以前の条件の項目（相手の名前・アドレス）のまま開いた語は、その項目も選べるようにしておく（読めなくしない）
    const fieldOptions = (current: TextField): TextField[] => (FILTER_TEXT_FIELDS.includes(current) ? [...FILTER_TEXT_FIELDS] : [...FILTER_TEXT_FIELDS, current]);
    const known = app.actions.ownAddressesFor(account);
    // 条件1つの入力欄（検索画面と同じUI）
    const renderPart = (i: number) => {
      const d = parts[i];
      const setMore = <K extends keyof ConditionSet>(k: K, v: ConditionSet[K] | undefined) => patchPart(i, p => {
        const next = { ...p.more };
        if (v === undefined) delete next[k]; else next[k] = v;
        return { more: next };
      });
      const setTextRules = (f: (rules: TextRule[]) => TextRule[]) => patchPart(i, p => ({ textRules: f(p.textRules) }));
      const updateRule = (k: number, u: Partial<TextRule>) => setTextRules(rules => rules.map((r, j) => (j === k ? { ...r, ...u } : r)));
      // 受け取ったアドレス（検索の「アドレス」と同じ∨。全部選んだら条件にしない＝全アドレス）
      const missing = missingOwnAddresses({ ownAddresses: d.own }, known);
      const addressOptions = [...known, ...missing];
      const addrPick: string[] | null = d.own.length === 0 ? null : d.own;
      const toggleAddress = (addr: string) => {
        const picked = addrPick ?? addressOptions;
        const next = picked.includes(addr) ? picked.filter(a => a !== addr) : [...picked, addr];
        if (next.length === 0) return;
        patchPart(i, () => ({ own: next.length === addressOptions.length ? [] : next }));
      };
      return (
        <>
          {/* キーワード（検索画面と同じ：見出しの下に欄、その下に∨の行［対象］・［含む／含まない］） */}
          {d.textRules.map((rule, k) => (
            <div key={k}>
              <div className="flex items-center gap-2">
                <input type="text" value={rule.keyword} maxLength={200} onChange={(e) => updateRule(k, { keyword: e.target.value })}
                  placeholder="キーワード" aria-label="キーワード" className={`${FIELD_INPUT} flex-1`} />
                {d.textRules.length > 1 && (
                  <IconAction label="このキーワードを削除" onClick={() => setTextRules(rules => rules.filter((_, j) => j !== k))}>
                    <svg aria-hidden="true" viewBox="0 0 20 20" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M5 5l10 10M15 5L5 15" /></svg>
                  </IconAction>
                )}
              </div>
              <div className="mt-4 space-y-4">
                <PickField label="対象" value={TEXT_FIELD_LABELS[rule.field]}>
                  {(close) => <RadioGroup label="対象" value={rule.field} options={fieldOptions(rule.field).map(f => ({ value: f, label: TEXT_FIELD_LABELS[f] }))}
                    onChange={(f) => { updateRule(k, { field: f }); close(); }} />}
                </PickField>
                <PickField label="含む／含まない" value={rule.mode === "contains" ? "含む" : "含まない"}>
                  {(close) => <RadioGroup label="含む／含まない" value={rule.mode} options={[{ value: "contains" as const, label: "含む" }, { value: "not_contains" as const, label: "含まない" }]}
                    onChange={(m) => { updateRule(k, { mode: m }); close(); }} />}
                </PickField>
              </div>
            </div>
          ))}
          {/* キーワードとアドレスの間の＋（入力欄と同じ大きさ。前の入力欄に入力があるときだけ押せる） */}
          <AddPillButton label="キーワードを追加" disabled={!canAddKeywordRule(d.textRules)} onClick={() => setTextRules(rules => [...rules, emptyRule()])} />
          <div className="border-t border-line" />
          {/* アドレス（受け取ったアドレス。検索の「アドレス」と同じ∨。自分のアドレスが2つ以上あるか、もう指定してあるときだけ） */}
          {(addressOptions.length >= 2 || d.own.length > 0) && (
            <PickField label="アドレス" value={pickSummary(addrPick, addressOptions, a => a)} >
              <CheckList label="アドレス" picked={addrPick ?? addressOptions} onToggle={toggleAddress}
                options={addressOptions.map(a => ({ value: a, label: a }))} />
            </PickField>
          )}
          {/* 方向・期間・添付の種類は検索画面と同じ部品・並び（Gmail の from:me・after: / before:・filename:） */}
          <MultiPick label="方向" all={DIRECTIONS} labels={{ received: "受信", sent: "送信" }} current={d.more.direction ? [d.more.direction] : null}
            onChange={(p) => setMore("direction", p && p.length === 1 ? p[0] : undefined)} />
          <div>
            <div className="grid grid-cols-2 gap-2">
              <DatePicker label="開始日" value={d.more.dateRange?.from || ""} onChange={(v) => { const r = { ...d.more.dateRange, from: v || undefined }; setMore("dateRange", r.from || r.to ? r : undefined); }} />
              <DatePicker label="終了日" value={d.more.dateRange?.to || ""} onChange={(v) => { const r = { ...d.more.dateRange, to: v || undefined }; setMore("dateRange", r.from || r.to ? r : undefined); }} />
            </div>
          </div>
          <ThreeWayPick label="未読・既読" value={d.unread} onChange={(v) => patchPart(i, () => ({ unread: v }))} yesLabel="未読" noLabel="既読" />
          <ThreeWayPick label="添付ファイル" value={d.attachment} onChange={(v) => patchPart(i, () => ({ attachment: v }))} yesLabel="あり" noLabel="なし" />
          {d.attachment === "yes" && (
            <MultiPick label="添付の種類" all={ATTACHMENT_KINDS} labels={ATTACHMENT_KIND_LABELS} current={d.more.attachmentTypes?.length ? d.more.attachmentTypes : null}
              onChange={(p) => setMore("attachmentTypes", p ?? undefined)} />
          )}
          <ThreeWayPick label="スター" value={toThree(d.more.isStarred)} onChange={(v) => setMore("isStarred", fromThree(v))} yesLabel="スター付き" noLabel="スターなし" />
          <ThreeWayPick label="重要" value={toThree(d.more.isImportant)} onChange={(v) => setMore("isImportant", fromThree(v))} yesLabel="重要" noLabel="重要でない" />
          <PickField label="カテゴリ" value={d.more.category ? MAIL_CATEGORY_LABELS[d.more.category] : "問わない"}>
            {(close) => <RadioGroup label="カテゴリ" value={d.more.category ?? ""} onChange={(v) => { setMore("category", (v || undefined) as MailCategory | undefined); close(); }}
              options={[{ value: "", label: "問わない" }, ...MAIL_CATEGORIES.map(c => ({ value: c, label: MAIL_CATEGORY_LABELS[c] }))]} />}
          </PickField>
        </>
      );
    };
    const setRaw = (k: keyof GmailFilterCriteria, v: string) => setRawCriteria(prev => ({ ...prev, [k]: v }));
    const rawField = (k: "from" | "to" | "subject" | "query" | "negatedQuery", label: string) => (
      <div key={k}>
        <div className="text-xs font-bold text-muted mb-1">{label}</div>
        <input value={(rawCriteria[k] as string) || ""} onChange={(e) => setRaw(k, e.target.value.slice(0, 1500))} aria-label={label} className={FIELD_INPUT} />
      </div>
    );
    // 保存できないエラー（ボタンの下で伝える）。入れていない・選んでいないだけのときは文を出さずボタンをグレーアウトする（2026-12-27 本人指示）
    return (
      <>
      <SubSheet open={editorOpen} onClose={() => { if (!isSaving) setEditorOpen(false); }} closeSelfOnly label={editing ? "フィルターを編集" : "新しいフィルター"} z="z-[65]"
        footer={<SheetFooter><Button disabled={!filterToSave || isSaving} onClick={handleSaveClick}>{savePhase === "searching" ? "検索中" : savePhase === "applying" ? "適用中" : isSaving ? "保存中" : "保存"}</Button></SheetFooter>}>
        <div className="space-y-4">
          <CollapsibleSection title="条件" icon="filter" color="purple" open={conditionOpen} onToggle={() => setConditionOpen(v => !v)}>
          {rawMode ? (
            <>
              {rawField("from", "From")}
              {rawField("to", "To")}
              {rawField("subject", "件名")}
              {rawField("query", "含む")}
              {rawField("negatedQuery", "含まない")}
              <ThreeWayPick label="添付ファイル" value={rawCriteria.hasAttachment ? "yes" : "any"} yesLabel="あり" noLabel="なし"
                onChange={(v) => setRawCriteria(prev => ({ ...prev, hasAttachment: v === "yes" ? true : undefined }))} />
              <SizeAndChatsFields size={sizeInput} onSize={setSizeInput} excludeChats={excludeChats} onExcludeChats={setExcludeChats} />
            </>
          ) : (
            <>
              <ConditionList titles={conditions.map(c => filterConditionLabel(c.set, c.ownAddresses) || "条件")} open={openPart} onOpen={setOpenPart}
                onDelete={parts.length > 1 ? removePart : undefined} render={renderPart} />
              <AddPillButton label="条件を追加" onClick={addPart} disabled={!canAddPart} />
              <SizeAndChatsFields size={sizeInput} onSize={setSizeInput} excludeChats={excludeChats} onExcludeChats={setExcludeChats} />
            </>
          )}
          </CollapsibleSection>

          {/* アクション（複数選べる。純正 Gmail のフィルターの作成画面と同じ項目） */}
          <CollapsibleSection title="アクション" icon="check" color="blue" open={actionOpen} onToggle={() => setActionOpen(v => !v)}>
          <div className="space-y-1">
            {check("archive", "アーカイブする")}
            {check("read", "既読にする")}
            {canChooseUnread(editing ? gmailToActions(editing.filter.action || {}) : null) && check("unread", "未読にする")}
            {check("star", "スターを付ける")}
            <div>
              <Checkbox checked={actions.label !== undefined} label="ラベルを付ける"
                onChange={(on) => {
                  if (!on) { setActions(prev => ({ ...prev, label: undefined })); setNewLabelSelected(false); return; }
                  void app.actions.loadLabels(account);
                  if (userLabels[0]) { setNewLabelSelected(false); setActions(prev => ({ ...prev, label: userLabels[0].id })); }
                  else { setNewLabelSelected(true); setActions(prev => ({ ...prev, label: "Label_0" })); }
                }} />
              {actions.label !== undefined && (
                <div role="radiogroup" aria-label="付けるラベル" className="pl-9">
                  {/* 既存ラベル行と新しいラベル行は共通の選択の行（choiceRowClass・choiceRowBoxClass。色の点・入力欄だけこの画面の要素）。ラジオは上のチェックボックスの文字の位置にそろえる。
                      新しいラベルの入力欄は、ほかの画面の入力欄と同じ形・高さ（FIELD_BOX。2026-12-20 本人指示で全入力欄を揃える） */}
                  {userLabels.map(l => {
                    const on = !newLabelSelected && actions.label === l.id;
                    return (
                      <button key={l.id} type="button" role="radio" aria-checked={on}
                        onClick={() => { setNewLabelSelected(false); setActions(prev => ({ ...prev, label: l.id })); }}
                        className={choiceRowClass(marks, on)}>
                        {marks && <RadioMark on={on} />}
                        <LabelDot label={l} />
                        <span className={CHOICE_TEXT}>{l.name}</span>
                      </button>
                    );
                  })}
                  {/* 新しいラベル：入力欄の左のラジオを選んで保存すると、ラベル作成とフィルター保存をまとめて行う */}
                  {/* 選択の行の印を出さない設定では、ラジオを出さず行の背景で示す（入力欄を押すと選ぶ） */}
                  <div className={choiceRowBoxClass(marks, newLabelSelected)}>
                    {marks && <button type="button" role="radio" aria-checked={newLabelSelected} aria-label="新しいラベルを作って付ける"
                      onClick={() => { setNewLabelSelected(true); setActions(prev => ({ ...prev, label: "Label_0" })); }}
                      className={`${CHOICE_HIT} -m-2.5`}>
                      <RadioMark on={newLabelSelected} />
                    </button>}
                    <div className={`${FIELD_BOX} flex-1 gap-2`}>
                      <span aria-hidden="true" className="inline-block w-2 h-2 rounded-full flex-shrink-0" style={{ background: "var(--rm-faint)" }} />
                      <input value={newLabelName} maxLength={225} placeholder="新しいラベルの名前" aria-label="新しいラベルの名前"
                        onChange={(e) => { setNewLabelName(e.target.value); setNewLabelSelected(true); setActions(prev => ({ ...prev, label: "Label_0" })); }}
                        onFocus={() => { setNewLabelSelected(true); setActions(prev => ({ ...prev, label: "Label_0" })); }}
                        className={FIELD_BOX_INPUT} />
                    </div>
                  </div>
                </div>
              )}
            </div>
            {check("trash", "削除する")}
            {check("neverSpam", "迷惑メールにしない")}
            <div className="py-1">
              <PickField label="重要" value={actions.important === "always" ? "常に重要マークを付ける" : actions.important === "never" ? "常に重要マークをつけない" : "自動判定"}>
                {(close) => <RadioGroup label="重要" value={actions.important ?? ""} onChange={(v) => { setActions(prev => ({ ...prev, important: v || undefined })); close(); }}
                  options={[{ value: "", label: "自動判定" }, { value: "always", label: "常に重要マークを付ける" }, { value: "never", label: "常に重要マークをつけない" }]} />}
              </PickField>
            </div>
            <div className="py-1">
              <PickField label="カテゴリ" value={actions.category ? CATEGORY_NAMES[actions.category] : "指定しない"}>
                {(close) => <RadioGroup label="カテゴリ" value={actions.category ?? ""} onChange={(v) => { setActions(prev => ({ ...prev, category: (v || undefined) as FilterCategory | undefined })); close(); }}
                  options={[{ value: "", label: "指定しない" }, ...FILTER_CATEGORIES.map(c => ({ value: c, label: CATEGORY_NAMES[c] }))]} />}
              </PickField>
            </div>
          </div>
          </CollapsibleSection>
          {/* 既存のメールにも実行する（アクションの下のトグル。迷惑メールにしないだけのときは実質無効なのでグレーアウト。2026-12-18） */}
          <div className="bg-surface rounded-card border border-line overflow-hidden">
            <ToggleRow title="既存のメールにも実行する"
              checked={applyExisting} onChange={setApplyExisting} disabled={!canApplyToExistingMail(actions) || isSaving}
              className={!canApplyToExistingMail(actions) ? "opacity-50" : undefined} />
          </div>
          {saveError && <div className="text-xs text-danger-fg">{saveError}</div>}
        </div>
      </SubSheet>
      </>
    );
  };

  // ---- 一覧（設定のアカウントごとの画面の中の画面。そのアカウントのフィルターだけを出し、＋ボタンはチャット作成ボタンと同じ位置・大きさ） ----
  const acc = pageAccount;
  const state = app.state.filtersByAccount[acc];
  // 権限に同意していない（"scope"）アカウントも一覧は読めているので出す（上に再ログインの入口を出す）
  const filters: GmailFilter[] = filtersReadable(state) ? state.filters : [];
  // キーワードで絞り込んだ一覧（空入力では全件）
  const shownFilters = filters.filter(f => filterMatchesKeyword(f, searchKeyword, labelNameIn(acc)));
  // スマホの普通の画面では、見出しを浮かせて本文をその裏まで広げ、＋ボタンはナビバーと一緒に動かす（kit.tsx の floatBars）
  const floatBars = useContext(SheetNavContext)?.floatBars;
  return (
    <>
      <SheetHeader title="フィルター" onBack={nav.back} />
      <div className={`flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-2 pb-24 ${floatBars ? "rm-float-scroll" : ""}`}>
        <div className="space-y-2">
          <FilterAccessNotice status={state?.status} onRetry={() => { void app.actions.loadFilters(acc); }} onRelogin={(r) => app.actions.requestRelogin(acc, r)} />
          {filtersReadable(state) && (
            <div className={`${FIELD_BOX} gap-2`}>
              <span className="text-muted flex-shrink-0"><SearchIcon /></span>
              <input type="text" value={searchKeyword} onChange={(e) => setSearchKeyword(e.target.value.slice(0, 200))}
                placeholder="検索" aria-label="フィルターを検索"
                className={FIELD_BOX_INPUT} />
              {searchKeyword && (
                <button type="button" aria-label="検索を解除" onClick={() => setSearchKeyword("")}
                  className="text-xs font-bold text-primary hover:text-fg min-h-9 pointer-coarse:min-h-tap px-1 flex-shrink-0">解除</button>
              )}
            </div>
          )}
          {filtersReadable(state) && (
            <>
              {shownFilters.length === 0 && <div className="text-xs text-faint text-center py-6">{searchKeyword.trim() ? "見つかりませんでした" : "フィルターはありません"}</div>}
              {shownFilters.map(f => {
                // 編集できないのは、チャットのアーカイブ（「解除」で扱う）と、転送など Re:Mail で設定できない実行・条件を含むもの（削除だけできる）
                const editable = !chatArchiveOf(f) && !!gmailToActions(f.action || {}) && (!!parseGmailFilterParts(f) || !!sanitizeRawCriteria(f.criteria || {}));
                return (
                  <div key={f.id} className="flex items-center gap-1 bg-surface-2 rounded p-2.5">
                    <div className="flex-1 min-w-0">
                      <div className="text-sm font-bold text-fg break-all">{gmailFilterName(f)}</div>
                      <div className="text-[11px] text-faint break-all">{describeGmailAction(f.action || {}, labelNameIn(acc))}</div>
                    </div>
                    {editable && <IconAction label="編集" onClick={() => openEdit(acc, f)}><EditIcon className={ACTION_BAR_ICON} /></IconAction>}
                    <IconAction label="削除" onClick={() => setDeleteTarget({ account: acc, id: f.id, name: gmailFilterName(f) })}><TrashIcon className={ACTION_BAR_ICON} /></IconAction>
                  </div>
                );
              })}
            </>
          )}
        </div>
      </div>
      {/* 新しいフィルターを追加：チャット作成ボタンと同じ位置（右下）・同じ大きさ（直径60pxの紫の丸）の＋ボタン */}
      {filtersReadable(state) && (
        <button type="button" onClick={() => openCreate(acc)} title="新しいフィルターを追加" aria-label="新しいフィルターを追加"
          className={floatBars
            ? "fixed right-4 rm-fab-bottom rm-fab-btn z-40 w-[60px] h-[60px] rounded-full bg-primary hover:bg-primary-strong text-white shadow-pop flex items-center justify-center active:scale-95"
            : "absolute right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-10 w-[60px] h-[60px] rounded-full bg-primary hover:bg-primary-strong text-white shadow-pop flex items-center justify-center transition active:scale-95"}>
          <svg aria-hidden="true" viewBox="0 0 24 24" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
        </button>
      )}
      {renderEditor()}
      <DeleteConfirmModal title="フィルターを削除" closeSelfOnly open={!!deleteTarget} onClose={() => setDeleteTarget(null)}
        message={deleteTarget ? "このフィルターを削除します。" : ""}
        onDelete={() => { if (deleteTarget) void deleteFromList(deleteTarget.account, deleteTarget.id); }} />
    </>
  );
}
