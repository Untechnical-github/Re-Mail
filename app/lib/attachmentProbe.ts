// 本文が省略・非表示のとき、添付のあるメールだけ本文を取るための判定（README §14.4）。
// 添付の一覧は本文を取るまで分からないので、Gmail の検索 has:attachment で、開いているチャットの partial なメールのうち添付があるものを絞る。
import type { Email } from "../types/email";
import { mailIdentity } from "./historySync";

// 検索式に入れるアドレスの数・検索で見る ID の上限（チャットの範囲を日付で絞るので、通常は1ページで足りる）
export const PROBE_MAX_ADDRESSES = 30;
export const PROBE_PAGE = 500;
export const PROBE_MAX_PAGES = 4;

// 検索式に入れてよいアドレス（空白・引用符・括弧・波括弧を含まない、@ のあるもの）
const SAFE_ADDRESS = /^[^\s"(){}]{1,320}@[^\s"(){}]{1,255}$/;

// チャットの相手（グループは参加者）のいずれかが差出人・宛先にいる、添付つきのメール。oldestMs 以降（1日の余裕つき）だけを見る。使えるアドレスが無ければ null。
// invites：招待（Gmail の has:invite・.ics の名前）のあるメールも含める（本文を取らないと招待の有無が分からないため。予定カードはいつも出すので、アプリからは常に true。README §13.20）
export function attachmentProbeQuery(addresses: string[], oldestMs: number, invites = false): string | null {
  const list = [...new Set(addresses.map(a => (a || "").trim().toLowerCase()).filter(a => SAFE_ADDRESS.test(a)))].slice(0, PROBE_MAX_ADDRESSES);
  if (list.length === 0 || !Number.isFinite(oldestMs)) return null;
  const afterSec = Math.max(0, Math.floor(oldestMs / 1000) - 86_400);
  return `${invites ? "(has:attachment OR has:invite OR filename:ics)" : "has:attachment"} after:${afterSec} (${list.map(a => `from:${a} OR to:${a} OR cc:${a}`).join(" OR ")})`;
}

export const probeKey = (e: Email, myEmail: string): string => `${e.accountId || myEmail}\u0000${e.id}`;

// まだ確かめていない対象：partial で、添付の有無がまだ分からないメール（attachments・hasAttachment が分かっているものは除く）。
// invites のときは、添付が分かっているものも対象にする：端末のキャッシュのメールは添付の一覧を持つが本文・招待を持たず、
// 除くと invite.ics のチップだけが出て、カードはモーダルで本文を取るまで出ない（2026-12-31 本人報告。README §13.20）
export function attachmentProbeTargets(emails: Email[], checked: ReadonlySet<string>, myEmail: string, invites = false): Email[] {
  const seen = new Set<string>();
  const out: Email[] = [];
  for (const e of emails) {
    if (!e.partial || e.id.startsWith("fake-")) continue;
    if (!invites && (e.attachments?.length || e.hasAttachment !== undefined)) continue;
    const k = probeKey(e, myEmail);
    if (checked.has(k) || seen.has(mailIdentity(e, myEmail))) continue;
    seen.add(mailIdentity(e, myEmail));
    out.push(e);
  }
  return out;
}

// 確かめられなかったとき（検索・本文の取得の失敗。利用上限〔rateLimited・429〕を含む）の取り直しの待ち。本文の自動取得（useMailApp.ts）と同じ間隔で、
// 取り直している間は知らせない。使い切っても取れなければ知らせる（利用上限でも黙って捨てない）
export const PROBE_RETRY_DELAYS_MS = [3_000, 8_000, 15_000, 30_000] as const;

// keys：取れなかったメール（probeKey）。retryable：待てば取れるかもしれない（ログイン切れ・権限なしなどは false で、取り直さずに知らせる）
export type ProbeFailure = { keys: readonly string[]; retryable: boolean };
export type ProbeStep = { kind: "retry"; delayMs: number } | { kind: "notify" } | { kind: "quiet" };

// 失敗のあとにすること。attempt は、このチャットを開いてから自動で取り直した回数。
// 取り直しを使い切ったら、まだ知らせていないメールの失敗があるときだけ知らせる（同じ失敗では、チャットを開き直しても繰り返し知らせない）
export function probeNextStep(attempt: number, failure: ProbeFailure, notified: ReadonlySet<string>, delays: readonly number[] = PROBE_RETRY_DELAYS_MS): ProbeStep {
  if (failure.keys.length === 0) return { kind: "quiet" };
  if (failure.retryable && attempt < delays.length) return { kind: "retry", delayMs: delays[attempt] };
  return failure.keys.some(k => !notified.has(k)) ? { kind: "notify" } : { kind: "quiet" };
}
