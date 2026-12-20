// 「返信元を選択」の検索（README §14.4。2026-12-20 に検索画面と同じ形：キーワードの欄と∨の条件を「検索」ボタンか Enter で当てる）。
// 対象は件名・本文だけ（宛先名・アドレスでは探さない）。当てた条件で、読み込み済みのメールを絞って並べる。純粋関数だけ
import { pickedOf } from "./searchPick";

export type ReplySearchTarget = "subject" | "body";
export const REPLY_SEARCH_TARGETS: readonly ReplySearchTarget[] = ["subject", "body"];
export const REPLY_SEARCH_TARGET_LABELS: Record<ReplySearchTarget, string> = { subject: "件名", body: "本文" };
export type ReplySort = "newest" | "oldest";
export const REPLY_SORT_LABELS: Record<ReplySort, string> = { newest: "新しい順", oldest: "古い順" };

// targets は null なら全部（searchPick.ts）。場所は選んだものだけ true
export type ReplySearch<B extends string> = { keyword: string; targets: ReplySearchTarget[] | null; boxes: Record<B, boolean>; sort: ReplySort };

type Searchable = { subject?: string; body?: string; date: string };

export function replySearchResults<E extends Searchable, B extends string>(emails: readonly E[], search: ReplySearch<B>, boxOf: (e: E) => B): E[] {
  const kw = search.keyword.trim().toLowerCase();
  if (!kw) return [];
  const fields = pickedOf(search.targets, REPLY_SEARCH_TARGETS);
  const list = emails.filter(e => search.boxes[boxOf(e)] && fields.some(f => (e[f] || "").toLowerCase().includes(kw)));
  const time = (e: E) => new Date(e.date).getTime();
  return list.sort((a, b) => search.sort === "oldest" ? time(a) - time(b) : time(b) - time(a));
}
