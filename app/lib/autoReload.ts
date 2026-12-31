// 画面を読み込めなかったときは、確認画面を出さず自動で読み込み直す（2026-12-31 本人指示）。
// 直らないときに読み込み直し続けないよう、直近 AUTO_RELOAD_WINDOW_MS の間に AUTO_RELOAD_MAX 回までにする。
// 超えたら「画面の読み込みに失敗しました」と「再試行」を出す（app/error.tsx・components/AutoReload.tsx）。
// 記録は読み込み直した時刻だけで、このタブの sessionStorage に置く（タブを閉じれば消える）
export const AUTO_RELOAD_KEY = "remail:autoReload";
export const AUTO_RELOAD_MAX = 2;
export const AUTO_RELOAD_WINDOW_MS = 5 * 60_000;

// stored：前の記録（壊れていれば無かったことにする）。reload が true なら next を書いてから読み込み直す
export function planAutoReload(stored: string | null, now: number): { reload: boolean; next: string } {
  let times: number[] = [];
  try {
    const v: unknown = stored ? JSON.parse(stored) : [];
    if (Array.isArray(v)) times = v.filter((t): t is number => typeof t === "number" && Number.isFinite(t));
  } catch { /* 壊れた記録は無かったことにする */ }
  const recent = times.filter(t => t <= now && now - t < AUTO_RELOAD_WINDOW_MS).slice(-AUTO_RELOAD_MAX);
  if (recent.length >= AUTO_RELOAD_MAX) return { reload: false, next: JSON.stringify(recent) };
  return { reload: true, next: JSON.stringify([...recent, now]) };
}

// 読み込み直したら true。記録を残せない（sessionStorage が使えない）ときは、繰り返しを止められないので読み込み直さない
export function tryAutoReload(storage: Pick<Storage, "getItem" | "setItem"> | null, now: number, reload: () => void): boolean {
  if (!storage) return false;
  try {
    const plan = planAutoReload(storage.getItem(AUTO_RELOAD_KEY), now);
    storage.setItem(AUTO_RELOAD_KEY, plan.next);
    if (!plan.reload) return false;
  } catch {
    return false;
  }
  reload();
  return true;
}
