// メールの並び順（新しい順）。トークの吹き出し・一覧・端末キャッシュで同じ並びにする。
// Date が同じ（秒まで同じ・秒の無い Date ヘッダー）メールは、並べる前の順のままだと端末キャッシュの一覧と取得結果のまとめ方の違いで前後が入れ替わり、
// 読み込みの途中で吹き出しの並びが変わっていた（2026-12-31 本人報告）。同じ時刻のものは ID で決める（Gmail の ID は届いた順に大きくなる16進）。
// 読めない Date は一番古いものとして扱う（NaN のまま比べると並びが定まらない）
import type { Email } from "../types/email";

const timeOf = (date: string): number => new Date(date).getTime() || 0;

export function compareNewestFirst(a: Pick<Email, "id" | "date">, b: Pick<Email, "id" | "date">): number {
  const d = timeOf(b.date) - timeOf(a.date);
  if (d !== 0) return d;
  const ai = a.id || "", bi = b.id || "";
  if (ai.length !== bi.length) return bi.length - ai.length;
  return ai < bi ? 1 : ai > bi ? -1 : 0;
}
