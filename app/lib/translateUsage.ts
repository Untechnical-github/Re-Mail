// 翻訳の月の上限（README §13.21）を D1 で数える。キーは本人のアドレスの HMAC で、数えるのは文字数だけ（翻訳した中身は置かない）。
// 鍵が無ければ例外（平文で書く道は無い）
import { hmacId } from "./tokenCrypto";
import { MONTHLY_TRANSLATE_CHARS } from "./translate";

type Db = CloudflareEnv["DB"];

export const translateOwnerKeyOf = (email: string) => hmacId(`translate-owner:${email.trim().toLowerCase()}`);

// その月の分に chars を足す。足すと上限を超えるなら足さずに false。数えるのと確かめるのを1つの文で行う（同時の要求でも上限を超えない）
export async function reserveTranslateChars(db: Db, owner: string, chars: number, month: string, limit = MONTHLY_TRANSLATE_CHARS): Promise<boolean> {
  if (chars > limit) return false;
  const key = await translateOwnerKeyOf(owner);
  const r = await db.prepare(
    "INSERT INTO translate_usage (owner_key, month, chars) VALUES (?, ?, ?) ON CONFLICT(owner_key, month) DO UPDATE SET chars = chars + excluded.chars WHERE chars + excluded.chars <= ? RETURNING chars",
  ).bind(key, month, chars, limit).all<{ chars: number }>();
  const row = r.results[0] as { chars: number } | undefined;
  if (!row) return false;
  // その月の最初の要求なら、前の月の行を消す（行を増やさない）
  if (row.chars === chars) await db.prepare("DELETE FROM translate_usage WHERE owner_key = ? AND month <> ?").bind(key, month).run();
  return true;
}

// 翻訳に失敗したときは、数えた分を戻す
export async function refundTranslateChars(db: Db, owner: string, chars: number, month: string): Promise<void> {
  const key = await translateOwnerKeyOf(owner);
  await db.prepare("UPDATE translate_usage SET chars = MAX(chars - ?, 0) WHERE owner_key = ? AND month = ?").bind(chars, key, month).run();
}
