// スマホの新しいUI：下へスクロールしたらナビゲーションバーとタブバー（アドレス・種類のタブ）を
// Safari のツールバーと同じように、スクロールの動きに追随して少しずつ引っ込め、上へ戻したら少しずつ出す
// （2026-12-18 本人指示）。ブラウザの下部バー自体は操作できないので、Re:Mail のバーだけを同じ向きに動かす。
// 進み具合は 0（全部出ている）〜1（全部引っ込んだ）で、HomePage が CSS 変数 --rm-nav-progress に入れる。
// scrollTop の増減をそのまま進み具合に足すので、指の動きとバーの動きが 1 対 1 に近くなる。
// トークのメッセージ一覧は文書スクロールで新しいほう（下）へ進むと scrollTop が増えるため、通常の一覧と同じ符号で扱える。

// 全部引っ込むまでに必要なスクロール量（px）。ナビバーの高さ64px＋下の余白12pxに近い値で、
// Safari のツールバーが引っ込む速さに合わせる
export const NAV_HIDE_TRAVEL_PX = 88;

export function navProgressOnScroll(prevTop: number, nextTop: number, progress: number): number {
  // 上端では常に出す（引っ張ってリロードの途中でも半端に引っ込んだままにしない）
  if (nextTop <= 0) return 0;
  const next = progress + (nextTop - prevTop) / NAV_HIDE_TRAVEL_PX;
  return Math.min(1, Math.max(0, next));
}

// スクロールが止まったら、半端な位置のままにせず近いほうへ寄せる（Safari のツールバーと同じ）。
// 上端付近では常に出す
export function navSnapTarget(progress: number, scrollTop: number): number {
  if (scrollTop < 24) return 0;
  return progress >= 0.5 ? 1 : 0;
}

// 作成画面：下へスクロールしたら差出人〜宛先の入力欄を隠し、上へ戻したら出す（2026-12-21 本人指示）。
// 隠す・出すは段で切り替える（入力欄は一覧の中の先頭にあり、出している間だけ上に貼り付ける。高さが変わらないのでスクロール位置は飛ばない）。
// 小さな揺れ（慣性の終わり・指のぶれ）では切り替えない。1回のスクロールの動きは数pxずつ届くので、最後に切り替えた位置（anchor）からの量で見る。上端では常に出す
export const COMPOSE_HEAD_TOGGLE_PX = 12;

export function composeHeadOnScroll(anchor: number, nextTop: number, hidden: boolean): { hidden: boolean; anchor: number } {
  if (nextTop <= 0) return { hidden: false, anchor: 0 };
  const d = nextTop - anchor;
  if (d > COMPOSE_HEAD_TOGGLE_PX) return { hidden: true, anchor: nextTop };
  if (d < -COMPOSE_HEAD_TOGGLE_PX) return { hidden: false, anchor: nextTop };
  return { hidden, anchor };
}
