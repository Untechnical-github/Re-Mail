// 種類のタブ（グループ・プロモーション・OTP・スター付き・重要・追加したタブ）の「対象メール」まわりの純粋な処理（README §14.3）。
// 対象メール＝そのタブに出す理由になったメール（プロモーションならプロモーションのメール）。filter が null のタブ（個人チャット・グループ）は全メールが対象。
// 並び・一覧の行の件名と時刻・開いたトークに出すメールは、どれも対象メールだけで決める（対象でないメールの件名・日時は出さない）。
// 共通設定の「並び順」（uiPrefs.chatSort）は個人チャットのタブにだけ効き、ここで扱うタブには使わない
import type { Email } from "../types/email";

export type TabEmailFilter<T = Email> = ((e: T) => boolean) | null;

// そのタブでチャットを開いたときのトークに出すメール：対象のメールだけ（対象でないメールと、別の場所のそのメールの「タップして〜のメールを表示」ボタンは出さない）
export function emailsForChatTab<T>(filter: TabEmailFilter<T>, emails: readonly T[]): readonly T[] {
  return filter ? emails.filter(filter) : emails;
}

// 一覧の行に出すメール：表示中の場所の最新の対象メール、なければ別の場所を含めた最新の対象メール（emails は新しい順）。filter が null のときは undefined（呼ぶ側が従来どおり決める）
export function latestTabEmail<T>(filter: TabEmailFilter<T>, visible: readonly T[], all: readonly T[]): T | undefined {
  return filter ? visible.find(filter) || all.find(filter) : undefined;
}

// 一覧の並び：作成直後の下書き（draft）→ ピン留め（pinned）→ 対象メールのうち最新のものの日時の新しい順（同じ日時は元の順）
export function sortRoomsByTabLatest<K extends string, E extends Pick<Email, "date">>(
  rooms: readonly K[],
  emailsOf: (room: K) => readonly E[],
  filter: TabEmailFilter<E>,
  opts: { pinned: (room: K) => boolean; draft?: (room: K) => boolean },
): K[] {
  const latest = (room: K) => emailsOf(room).reduce((max, e) => (!filter || filter(e)) ? Math.max(max, new Date(e.date).getTime() || 0) : max, 0);
  const keyed = rooms.map(room => ({ room, draft: Number(!!opts.draft?.(room)), pin: Number(opts.pinned(room)), at: latest(room) }));
  return keyed.sort((a, b) => b.draft - a.draft || b.pin - a.pin || b.at - a.at).map(k => k.room);
}
