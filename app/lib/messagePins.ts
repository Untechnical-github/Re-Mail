// メッセージのピン留め（2026-12-20 本人指示で復活。README §8.3）。チャットを開いたとき上の帯に出し、押すとそのメッセージへ動く。
// 保存はアカウント設定（D1 の __ACCOUNT_SETTINGS__ の行。暗号化される）に Gmail のメッセージ ID だけを持つ（中身は持たない。絶対ルール1）。
// Gmail には何も送らない（スターとは別。スターは Gmail の STARRED）

// アカウントごとに持てるピン留めの数。超えたら古く付けたものから外す（ピン留めした順に並べて持つ）
export const MAX_PINNED_MESSAGES = 500;
// Gmail のメッセージ ID の形（英数字・- _。長さは余裕を見て64まで）。それ以外は捨てる
const MESSAGE_ID_RE = /^[A-Za-z0-9_-]{1,64}$/;

// 保存値を読む：形の正しい ID だけ・重なりなし・上限まで（新しい側を残す）
export function sanitizePinnedMessageIds(value: unknown): string[] | undefined {
  if (!Array.isArray(value)) return undefined;
  const ids = [...new Set(value.slice(-MAX_PINNED_MESSAGES * 2).filter((v): v is string => typeof v === "string" && MESSAGE_ID_RE.test(v)))];
  return ids.slice(-MAX_PINNED_MESSAGES);
}

// ピン留めを付ける（末尾に足す）・外す。付けたものが上限を超えたら古いものから外す
export function updatePinnedMessageIds(current: readonly string[] | undefined, ids: readonly string[], pinned: boolean): string[] {
  const list = (current || []).filter(id => !ids.includes(id));
  if (!pinned) return list;
  const add = [...new Set(ids)].filter(id => MESSAGE_ID_RE.test(id));
  return [...list, ...add].slice(-MAX_PINNED_MESSAGES);
}
