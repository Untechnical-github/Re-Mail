// 自分で付け外ししたラベル（スター・重要マーク・ユーザーのラベル・既読／未読）を、古い取得の結果で戻さないための「いまの操作の記録」（README §13.10）。
// 付け外しした直後は、画面を先に変え、Gmail に送る。そのあいだ・送り終えた直後に、操作より前の状態を持った取得の結果
// （差分同期の「前の変化のときのラベル」・開いたときの本文の取得・一覧の取り直し・端末のキャッシュ）が届くと、付けたラベルが外れた
// ラベルで上書きされ、消えて見えていた（2026-12-13 にスターで起きた。次の差分で戻る。その間に再読み込みすると端末のキャッシュにも消えたまま入る）。
// 記録は短い時間（LABEL_OVERRIDE_MS）だけ持ち、画面の一覧への書き込みのたびに、その時間のあいだは自分の操作の結果（各ラベルの有無）で上書きし直す。
// Gmail への反映に失敗したら記録を消して画面を戻す（useMailboxActions.ts）
import type { Email } from "../types/email";
import { mailIdentity } from "./historySync";
import { STARRED_LABEL_ID, isEditableLabelId } from "./gmailLabels";

export const LABEL_OVERRIDE_MS = 2 * 60 * 1000;
// 記録できるラベル：付け外しできるラベル（スター・重要マーク・ユーザーのラベル）と、既読・未読（UNREAD。2026-12-15）
export const READ_LABEL_ID = "UNREAD";
export function isOverridableLabelId(id: unknown): id is string {
  return isEditableLabelId(id) || id === READ_LABEL_ID;
}
// ラベル ID → 付いているべきか
export type LabelOverride = { labels: Record<string, boolean>; at: number };
export type LabelOverrides = Map<string, LabelOverride>;

type Ref = Pick<Email, "id" | "accountId">;

// 操作を記録する（同じメールの前の記録に重ねる。時刻は新しくする）
export function recordLabelOverrides(map: LabelOverrides, emails: readonly Ref[], labels: Readonly<Record<string, boolean>>, defaultAccount: string, now: number): void {
  for (const e of emails) {
    const key = mailIdentity(e, defaultAccount);
    const prev = map.get(key);
    map.set(key, { labels: { ...(prev && now - prev.at <= LABEL_OVERRIDE_MS ? prev.labels : {}), ...labels }, at: now });
  }
}
// 記録を消す（labelIds を渡したらそのラベルだけ。失敗したときに、その操作の分だけ消す）
export function clearLabelOverrides(map: LabelOverrides, emails: readonly Ref[], defaultAccount: string, labelIds?: readonly string[]): void {
  for (const e of emails) {
    const key = mailIdentity(e, defaultAccount);
    if (!labelIds) { map.delete(key); continue; }
    const o = map.get(key);
    if (!o) continue;
    const rest = { ...o.labels };
    for (const id of labelIds) delete rest[id];
    if (Object.keys(rest).length === 0) map.delete(key); else map.set(key, { labels: rest, at: o.at });
  }
}

// 一覧に、記録している間のラベルの有無を重ねる。古くなった記録は捨てる。変わるメールが無ければ同じ配列を返す（無駄に描き直さない）
export function applyLabelOverrides(emails: Email[], map: LabelOverrides, defaultAccount: string, now: number): Email[] {
  if (map.size === 0) return emails;
  for (const [key, o] of map) if (now - o.at > LABEL_OVERRIDE_MS) map.delete(key);
  if (map.size === 0) return emails;
  let changed = false;
  const out = emails.map(e => {
    const o = map.get(mailIdentity(e, defaultAccount));
    if (!o) return e;
    const set = new Set(e.labelIds || []);
    let diff = false;
    for (const [id, on] of Object.entries(o.labels)) {
      if (on && !set.has(id)) { set.add(id); diff = true; }
      else if (!on && set.has(id)) { set.delete(id); diff = true; }
    }
    if (!diff) return e;
    changed = true;
    return { ...e, labelIds: [...set] };
  });
  return changed ? out : emails;
}

// スターだけの記録（以前の呼び方。スターの付け外しと同じ）
export function recordStarOverrides(map: LabelOverrides, emails: readonly Ref[], starred: boolean, defaultAccount: string, now: number): void {
  recordLabelOverrides(map, emails, { [STARRED_LABEL_ID]: starred }, defaultAccount, now);
}

// 再読み込みをまたいで持つ（sessionStorage。タブを閉じる・ログアウトで消える。deviceData.ts が remail_ で始まるキーを消す）。
// 付け外しした直後に再読み込みしても、端末のキャッシュ・差分の取り直しの結果で消えないようにするため
export const LABEL_OVERRIDES_STORAGE_KEY = "remail_label_overrides";
const STORAGE_MAX_ENTRIES = 200;
const MAX_LABELS_PER_ENTRY = 20;
export type OverrideStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function loadLabelOverrides(storage: OverrideStorage | null, now: number): LabelOverrides {
  const map: LabelOverrides = new Map();
  if (!storage) return map;
  try {
    const raw = JSON.parse(storage.getItem(LABEL_OVERRIDES_STORAGE_KEY) || "null") as unknown;
    if (!Array.isArray(raw)) return map;
    for (const item of raw.slice(0, STORAGE_MAX_ENTRIES)) {
      if (!Array.isArray(item) || item.length !== 2) continue;
      const [key, o] = item as [unknown, unknown];
      const v = o as Partial<LabelOverride> | null;
      if (typeof key !== "string" || !v || typeof v.at !== "number" || !v.labels || typeof v.labels !== "object") continue;
      if (now - v.at > LABEL_OVERRIDE_MS || v.at > now + 60_000) continue;
      const labels: Record<string, boolean> = {};
      for (const [id, on] of Object.entries(v.labels).slice(0, MAX_LABELS_PER_ENTRY)) if (isOverridableLabelId(id) && typeof on === "boolean") labels[id] = on;
      if (Object.keys(labels).length > 0) map.set(key, { labels, at: v.at });
    }
  } catch { /* 読めない・壊れた値は無かったことにする */ }
  return map;
}

export function saveLabelOverrides(storage: OverrideStorage | null, map: LabelOverrides, now: number): void {
  if (!storage) return;
  try {
    const live = [...map].filter(([, o]) => now - o.at <= LABEL_OVERRIDE_MS).slice(-STORAGE_MAX_ENTRIES);
    if (live.length === 0) storage.removeItem(LABEL_OVERRIDES_STORAGE_KEY);
    else storage.setItem(LABEL_OVERRIDES_STORAGE_KEY, JSON.stringify(live));
  } catch { /* 保存できなくても動作は続ける */ }
}
