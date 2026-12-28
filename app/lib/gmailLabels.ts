// Gmail のラベル（スター・重要マーク・ユーザーのラベル）の付け外しまわりの純粋な処理（README §13.10・§14.6 の label_edit）。
// - 選べるラベル：ユーザーが作ったラベルだけ（受信箱・送信済み・カテゴリなどのシステムラベルは出さない）。スター・重要マークは別の項目
// - 複数のメールを選んでいるときの状態（全部に付いている／一部だけ／付いていない）と、操作で揃える付け外し
// - 画面に先に当てる形と、失敗したときに元へ戻す形
import type { Email } from "../types/email";
import type { LabelChange } from "./mailboxOps";

export const STARRED_LABEL_ID = "STARRED";
export const IMPORTANT_LABEL_ID = "IMPORTANT";

export type GmailLabelColor = { backgroundColor?: string; textColor?: string };
export type GmailLabel = { id: string; name: string; type: "system" | "user"; color?: GmailLabelColor };

// ユーザーのラベルの ID（Gmail は "Label_<数字>" の形で返す）。システムラベルは大文字の固定の名前
const USER_LABEL_ID = /^Label_[0-9]{1,20}$/;
export function isUserLabelId(id: string): boolean {
  return USER_LABEL_ID.test(id);
}
// 画面からの付け外しで送ってよいラベル（スター・重要マーク・ユーザーのラベル）。受信箱・ゴミ箱などの場所は「移動」で扱う
export function isEditableLabelId(id: unknown): id is string {
  return typeof id === "string" && (id === STARRED_LABEL_ID || id === IMPORTANT_LABEL_ID || isUserLabelId(id));
}
// Gmail の messages.list の labelIds で絞ってよいラベル（タブの追加取得・検索）。
// 付け外しできるものに加え、場所（迷惑メール・ゴミ箱）・未読・カテゴリも検索式ではなくラベル指定で取る
const LIST_LABEL_IDS = new Set(["SPAM", "TRASH", "UNREAD", "CATEGORY_PERSONAL", "CATEGORY_SOCIAL", "CATEGORY_PROMOTIONS", "CATEGORY_UPDATES", "CATEGORY_FORUMS"]);
export function isListLabelId(id: unknown): id is string {
  return isEditableLabelId(id) || (typeof id === "string" && LIST_LABEL_IDS.has(id));
}

// Gmail の色は "#rrggbb" だけを使う（style にそのまま入れるので、ほかの形は捨てる）
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;
// labels.list の結果を整える：形の正しいものだけ、ユーザーのラベルは名前の順。上限を置く
export const MAX_LABELS = 500;
export function sanitizeLabels(raw: unknown): GmailLabel[] {
  if (!Array.isArray(raw)) return [];
  const out: GmailLabel[] = [];
  for (const l of raw.slice(0, MAX_LABELS)) {
    if (!l || typeof l !== "object") continue;
    const o = l as Record<string, unknown>;
    if (typeof o.id !== "string" || typeof o.name !== "string" || !/^[A-Za-z0-9_]{1,64}$/.test(o.id)) continue;
    const c = (o.color && typeof o.color === "object" ? o.color : null) as Record<string, unknown> | null;
    const color: GmailLabelColor | undefined = c && typeof c.backgroundColor === "string" && HEX_COLOR.test(c.backgroundColor)
      ? { backgroundColor: c.backgroundColor, textColor: typeof c.textColor === "string" && HEX_COLOR.test(c.textColor) ? c.textColor : undefined }
      : undefined;
    out.push({ id: o.id, name: o.name.slice(0, 225), type: o.type === "user" && isUserLabelId(o.id) ? "user" : "system", ...(color ? { color } : {}) });
  }
  return out;
}

// ラベルを作った直後の一覧の更新：作ったラベルを一覧に入れる（同じ ID は置き換え）。作ったラベルはユーザーのラベル（レスポンスに type が無くても）
export function upsertCreatedLabel(labels: readonly GmailLabel[], created: GmailLabel): GmailLabel[] {
  const label: GmailLabel = isUserLabelId(created.id) ? { ...created, type: "user" } : created;
  return [...labels.filter(l => l.id !== label.id), label];
}
// 取得した一覧に、この端末で作ったラベルを重ねる（作る前に始めた取得の古い結果で、作ったラベルが消えないように。Gmail 側の反映の遅れにも効く）
export function mergeCreatedLabels(fetched: readonly GmailLabel[], created: readonly GmailLabel[]): GmailLabel[] {
  return created.reduce((acc, c) => (acc.some(l => l.id === c.id) ? acc : upsertCreatedLabel(acc, c)), [...fetched]);
}

// 選べる一覧に出すラベル（ユーザーのラベルだけ、名前の順）
export function selectableLabels(labels: readonly GmailLabel[]): GmailLabel[] {
  return labels.filter(l => l.type === "user" && isUserLabelId(l.id)).sort((a, b) => a.name.localeCompare(b.name, "ja"));
}

// 新しいラベルの名前（Gmail の上限は225文字。改行・制御文字は入れない。"/" は入れ子のラベルとして Gmail が扱う）
export const LABEL_NAME_MAX = 225;
export function cleanLabelName(name: string): string | null {
  const s = name.replace(/[\u0000-\u001f\u007f]/g, " ").replace(/\s+/g, " ").trim();
  if (!s || s.length > LABEL_NAME_MAX) return null;
  // システムラベルと同じ名前は Gmail が断るので、先に弾く
  if (/^(inbox|sent|draft|drafts|spam|trash|starred|important|unread|chat|chats)$/i.test(s)) return null;
  return s;
}

// 設定の「ラベルを追加」で、使えない名前か同じ名前（大文字・小文字の違いは同じ）のラベルがもうあるか。あれば追加ボタンを押せなくする（2026-12-28 本人指示）
export function labelAddBlocked(labels: readonly GmailLabel[], rawName: string): boolean {
  const name = cleanLabelName(rawName);
  return !name || labels.some(l => l.name.toLowerCase() === name.toLowerCase());
}

// ラベルの名前の変更（設定の「ラベル」。2026-12-20）で Gmail に送る変更の一覧。純正 Gmail と同じく、入れ子の子ラベル（「親/子」）の名前も
// 新しい親の名前に付け替える（Gmail の入れ子は名前の「/」だけで決まり、labels.patch は1つずつのため）。親を先に、上限は MAX_LABELS 件。
// 名前が正しくない・子の名前が上限を超える・ほかのラベルと名前がぶつかるときは理由を返す（何も送らない）
export type LabelRename = { id: string; name: string };
export function labelRenamePlan(labels: readonly GmailLabel[], labelId: string, rawName: string): { ok: true; renames: LabelRename[] } | { ok: false; reason: "invalid" | "same" | "exists" | "missing" | "tooLong" } {
  const target = labels.find(l => l.id === labelId && l.type === "user");
  if (!target) return { ok: false, reason: "missing" };
  const name = cleanLabelName(rawName);
  if (!name) return { ok: false, reason: "invalid" };
  if (name === target.name) return { ok: false, reason: "same" };
  const prefix = `${target.name}/`;
  const children = labels.filter(l => l.type === "user" && l.id !== labelId && l.name.startsWith(prefix)).slice(0, MAX_LABELS - 1);
  const renames: LabelRename[] = [{ id: labelId, name }, ...children.map(c => ({ id: c.id, name: `${name}/${c.name.slice(prefix.length)}` }))];
  if (renames.some(r => r.name.length > LABEL_NAME_MAX)) return { ok: false, reason: "tooLong" };
  const moving = new Set(renames.map(r => r.id));
  const others = new Set(labels.filter(l => !moving.has(l.id)).map(l => l.name.toLowerCase()));
  // 大文字・小文字だけの変更は自分自身なのでぶつからない（others に自分は入れていない）
  if (renames.some(r => others.has(r.name.toLowerCase()))) return { ok: false, reason: "exists" };
  return { ok: true, renames };
}
// 名前を変えたラベルを一覧に入れる（ID はそのまま。メールに付いたラベルは ID で持つので、表示の名前だけが変わる）
export function applyLabelRenames(labels: readonly GmailLabel[], renames: readonly LabelRename[]): GmailLabel[] {
  const byId = new Map(renames.map(r => [r.id, r.name]));
  return labels.map(l => (byId.has(l.id) ? { ...l, name: byId.get(l.id) as string } : l));
}

// 選んだメールの、そのラベルの状態（全部／一部／無し）
export type LabelState = "all" | "some" | "none";
export function labelState(emails: readonly Pick<Email, "labelIds">[], labelId: string): LabelState {
  if (emails.length === 0) return "none";
  const n = emails.filter(e => !!e.labelIds?.includes(labelId)).length;
  return n === 0 ? "none" : n === emails.length ? "all" : "some";
}
// 画面で押したときの次の選択（pending：undefined＝変えない、true＝全部に付ける、false＝全部から外す）。純正 Gmail のラベルのチェックと同じ順：
// 一部だけ → 全部 → 無し → 一部だけ（元のまま）。全部・無しから始まるものは、付ける／外すを行き来する（元と同じになったら「変えない」）
export function displayedLabelState(original: LabelState, pending: boolean | undefined): LabelState {
  return pending === undefined ? original : pending ? "all" : "none";
}
export function cycleLabelPending(original: LabelState, pending: boolean | undefined): boolean | undefined {
  const shown = displayedLabelState(original, pending);
  const next: boolean | undefined = shown === "some" ? true : shown === "all" ? false : original === "some" ? undefined : true;
  if (next === true && original === "all") return undefined;
  if (next === false && original === "none") return undefined;
  return next;
}

// 画面で選んだ「付ける／外す」の組（ラベル ID → 付けるなら true）から Gmail に送る付け外しを作る。送れないラベルは落とす
export function labelChangeFromSelection(selection: Readonly<Record<string, boolean>>): LabelChange {
  const add: string[] = [], remove: string[] = [];
  for (const [id, on] of Object.entries(selection)) {
    if (!isEditableLabelId(id)) continue;
    (on ? add : remove).push(id);
  }
  return { addLabelIds: add, removeLabelIds: remove };
}

// メールに付け外しを当てた形（画面に先に当てる）
export function applyLabelChange<E extends Pick<Email, "labelIds">>(e: E, change: LabelChange): E {
  const set = new Set(e.labelIds || []);
  let changed = false;
  for (const id of change.removeLabelIds) if (set.delete(id)) changed = true;
  for (const id of change.addLabelIds) if (!set.has(id)) { set.add(id); changed = true; }
  return changed ? { ...e, labelIds: [...set] } : e;
}
// 付け外しで実際に変わるメールか（変わらないものは Gmail に送らない）
export function labelChangeAffects(e: Pick<Email, "labelIds">, change: LabelChange): boolean {
  const has = (id: string) => !!e.labelIds?.includes(id);
  return change.addLabelIds.some(id => !has(id)) || change.removeLabelIds.some(has);
}
// 失敗したときに、触ったラベルだけを元の有無へ戻す（そのあいだのほかのラベルの変化は消さない）
export function restoreLabels<E extends Pick<Email, "labelIds">>(e: E, originalLabelIds: readonly string[] | undefined, change: LabelChange): E {
  const touched = [...change.addLabelIds, ...change.removeLabelIds];
  const orig = new Set(originalLabelIds || []);
  const set = new Set(e.labelIds || []);
  for (const id of touched) { if (orig.has(id)) set.add(id); else set.delete(id); }
  return { ...e, labelIds: [...set] };
}

// 吹き出しに出すラベル（スター・重要マークは印で出すので除く。ユーザーのラベルを、分かる名前で）
export function messageUserLabels(e: Pick<Email, "labelIds">, labels: readonly GmailLabel[] | undefined): GmailLabel[] {
  if (!labels || !e.labelIds?.length) return [];
  const byId = new Map(labels.map(l => [l.id, l] as const));
  return e.labelIds.filter(isUserLabelId).flatMap(id => { const l = byId.get(id); return l ? [l] : []; })
    .sort((a, b) => a.name.localeCompare(b.name, "ja"));
}

export function isImportant(e: Pick<Email, "labelIds">): boolean {
  return !!e.labelIds?.includes(IMPORTANT_LABEL_ID);
}
