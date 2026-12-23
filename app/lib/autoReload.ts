// 画面の表示エラーで自動で読み込み直すときの歯止め。直らないまま無限に読み込み直さないよう、直近の回数が増えるほど間隔を空ける。
// 記録は読み込み直した時刻だけ（個人情報なし）。タブを閉じると消える sessionStorage に置く。
const KEY = "remail.autoReload";
export const AUTO_RELOAD_WINDOW_MS = 10 * 60 * 1000;
export const AUTO_RELOAD_MAX_HISTORY = 10;
// 直近の回数（0 回目＝すぐ、1 回目＝2 秒後…）ごとの待ち時間。最後の値を上限にする
export const AUTO_RELOAD_DELAYS_MS = [0, 2000, 5000, 15000, 30000, 60000];

// 窓の外の古い記録と、未来の時刻（時計のずれ）を捨て、新しい順に上限件数だけ残す
export function pruneReloadHistory(history: unknown, now: number): number[] {
  if (!Array.isArray(history)) return [];
  return history
    .filter((t): t is number => typeof t === "number" && Number.isFinite(t) && t <= now && now - t < AUTO_RELOAD_WINDOW_MS)
    .sort((a, b) => a - b)
    .slice(-AUTO_RELOAD_MAX_HISTORY);
}

export function reloadDelayMs(history: number[]): number {
  return AUTO_RELOAD_DELAYS_MS[Math.min(history.length, AUTO_RELOAD_DELAYS_MS.length - 1)];
}

export function readReloadHistory(now: number): number[] {
  try {
    return pruneReloadHistory(JSON.parse(sessionStorage.getItem(KEY) || "[]"), now);
  } catch {
    return [];
  }
}

// 読み込み直す予定を記録して、待ち時間（ミリ秒）を返す
export function planAutoReload(now: number): number {
  const history = readReloadHistory(now);
  const delay = reloadDelayMs(history);
  try {
    sessionStorage.setItem(KEY, JSON.stringify([...history, now + delay].slice(-AUTO_RELOAD_MAX_HISTORY)));
  } catch { /* 記録できなくても読み込み直しは行う（待ち時間は最短側になるが、1 回ずつ） */ }
  return delay;
}
