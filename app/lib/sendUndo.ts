// 送信取り消し（README §10・§14.4）。設定で秒数を選んだ人だけ（既定はオフ＝0）、送信ボタンを押してから、その秒数だけ実際の送信を遅らせる。
// 遅らせているあいだに「取り消す」を押せば送らない（入力欄の中身はそのまま残る）。遅らせるのは、送信の確認・差出人・添付の確かめがすべて済んだあと、
// Gmail に送る直前（Message-ID を決める・送信中の印を付けるより前）なので、取り消したら Gmail には何も届いていない。
// 遅らせているあいだにタブを閉じたら、何も送られず、端末の下書き（入力のたびに保存）と Gmail の下書きに残る
export const SEND_UNDO_CHOICES = [5, 10, 20, 30] as const;
export const SEND_UNDO_MIN = 5;
export const SEND_UNDO_MAX = 30;

// 保存した秒数を使える値にする（0・壊れた値はオフ。範囲の外は範囲に収める）
export function normalizeUndoSeconds(v: unknown): number {
  if (typeof v !== "number" || !Number.isFinite(v) || v <= 0) return 0;
  return Math.min(SEND_UNDO_MAX, Math.max(SEND_UNDO_MIN, Math.round(v)));
}

export type UndoOutcome = "send" | "cancelled";
export type UndoWindow = {
  // 送るまでの時刻（ミリ秒）
  until: number;
  // 取り消す。まだ送っていなければ true（送り始めたあとは false で、何もしない）
  cancel: () => boolean;
  // 時間が来たら "send"、取り消したら "cancelled"
  done: Promise<UndoOutcome>;
};

type Timers = { set: (fn: () => void, ms: number) => unknown; clear: (t: unknown) => void };
const realTimers: Timers = { set: (fn, ms) => setTimeout(fn, ms), clear: (t) => clearTimeout(t as ReturnType<typeof setTimeout>) };

// 取り消しを待つ窓を開く。終わるのは一度だけ（時間切れと取り消しが重なっても、先に起きたほうだけ）
export function openUndoWindow(seconds: number, now: number, timers: Timers = realTimers): UndoWindow {
  let settled = false;
  let resolve!: (o: UndoOutcome) => void;
  const done = new Promise<UndoOutcome>(r => { resolve = r; });
  const ms = normalizeUndoSeconds(seconds) * 1000;
  const finish = (o: UndoOutcome) => { if (settled) return false; settled = true; resolve(o); return true; };
  const timer = timers.set(() => { finish("send"); }, ms);
  return {
    until: now + ms,
    cancel: () => { if (!finish("cancelled")) return false; timers.clear(timer); return true; },
    done,
  };
}

// 残りの秒（表示用。切り上げ）
export function undoSecondsLeft(until: number, now: number): number {
  return Math.max(0, Math.ceil((until - now) / 1000));
}
