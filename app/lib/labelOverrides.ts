// 自分で付け外ししたスターを、古い取得の結果で戻さないための「いまの操作の記録」（README §13.10）。
// スターを付けた直後は、画面を先に変え、Gmail に送る。そのあいだ・送り終えた直後に、操作より前の状態を持った取得の結果
// （差分同期の「前の変化のときのラベル」・開いたときの本文の取得・一覧の取り直し・端末のキャッシュ）が届くと、付けたスターが外れた
// ラベルで上書きされ、星が消えて見えていた（次の差分で戻る。その間に再読み込みすると端末のキャッシュにも消えたまま入る）。
// 記録は短い時間（STAR_OVERRIDE_MS）だけ持ち、画面の一覧への書き込みのたびに、その時間のあいだは自分の操作の結果（スターの有無）で上書きし直す。
// Gmail への反映に失敗したら記録を消して画面を戻す（useMailboxActions.ts）
import type { Email } from "../types/email";
import { applyStarLabels, isStarred } from "./starred";
import { mailIdentity } from "./historySync";

export const STAR_OVERRIDE_MS = 2 * 60 * 1000;
export type StarOverride = { starred: boolean; at: number };
export type StarOverrides = Map<string, StarOverride>;

export function recordStarOverrides(map: StarOverrides, emails: readonly Pick<Email, "id" | "accountId">[], starred: boolean, defaultAccount: string, now: number): void {
  for (const e of emails) map.set(mailIdentity(e, defaultAccount), { starred, at: now });
}
export function clearStarOverrides(map: StarOverrides, emails: readonly Pick<Email, "id" | "accountId">[], defaultAccount: string): void {
  for (const e of emails) map.delete(mailIdentity(e, defaultAccount));
}

// 一覧に、記録している間のスターの有無を重ねる。古くなった記録は捨てる。変わるメールが無ければ同じ配列を返す（無駄に描き直さない）
export function applyStarOverrides(emails: Email[], map: StarOverrides, defaultAccount: string, now: number): Email[] {
  if (map.size === 0) return emails;
  for (const [key, o] of map) if (now - o.at > STAR_OVERRIDE_MS) map.delete(key);
  if (map.size === 0) return emails;
  let changed = false;
  const out = emails.map(e => {
    const o = map.get(mailIdentity(e, defaultAccount));
    if (!o || isStarred(e) === o.starred) return e;
    changed = true;
    return applyStarLabels(e, o.starred);
  });
  return changed ? out : emails;
}

// 再読み込みをまたいで持つ（sessionStorage。タブを閉じる・ログアウトで消える。deviceData.ts が remail_ で始まるキーを消す）。
// スターを付けた直後に再読み込みしても、端末のキャッシュ・差分の取り直しの結果で星が消えないようにするため
export const STAR_OVERRIDES_STORAGE_KEY = "remail_star_overrides";
const STORAGE_MAX_ENTRIES = 200;
export type OverrideStorage = Pick<Storage, "getItem" | "setItem" | "removeItem">;

export function loadStarOverrides(storage: OverrideStorage | null, now: number): StarOverrides {
  const map: StarOverrides = new Map();
  if (!storage) return map;
  try {
    const raw = JSON.parse(storage.getItem(STAR_OVERRIDES_STORAGE_KEY) || "null") as unknown;
    if (!Array.isArray(raw)) return map;
    for (const item of raw.slice(0, STORAGE_MAX_ENTRIES)) {
      if (!Array.isArray(item) || item.length !== 2) continue;
      const [key, o] = item as [unknown, unknown];
      const v = o as Partial<StarOverride> | null;
      if (typeof key !== "string" || !v || typeof v.starred !== "boolean" || typeof v.at !== "number") continue;
      if (now - v.at > STAR_OVERRIDE_MS || v.at > now + 60_000) continue;
      map.set(key, { starred: v.starred, at: v.at });
    }
  } catch { /* 読めない・壊れた値は無かったことにする */ }
  return map;
}

export function saveStarOverrides(storage: OverrideStorage | null, map: StarOverrides, now: number): void {
  if (!storage) return;
  try {
    const live = [...map].filter(([, o]) => now - o.at <= STAR_OVERRIDE_MS).slice(-STORAGE_MAX_ENTRIES);
    if (live.length === 0) storage.removeItem(STAR_OVERRIDES_STORAGE_KEY);
    else storage.setItem(STAR_OVERRIDES_STORAGE_KEY, JSON.stringify(live));
  } catch { /* 保存できなくても動作は続ける */ }
}
