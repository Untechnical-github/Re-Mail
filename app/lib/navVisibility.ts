// スマホの新しいUI：下へスクロールしたらナビゲーションバーを隠し、上へ戻したら出す（2026-12-18 本人指示）。
// ブラウザの下部バー自体は操作できないので、Re:Mail のバーだけを同じ向きに隠す。
// scrollTop の増減で向きを決める。トークのメッセージ一覧は flex-col-reverse で、
// 新しいほう（下）へ進むと scrollTop が 0 に近づく（増える）ため、通常の一覧と同じ符号で扱える。
export function navHiddenOnScroll(prevTop: number, nextTop: number, hidden: boolean): boolean {
  const delta = nextTop - prevTop;
  // 上端付近では常に出す
  if (Math.abs(nextTop) < 24) return false;
  if (delta > 8) return true;
  if (delta < -8) return false;
  return hidden;
}
