// 検索画面：結果を下へスクロールしたら、入力欄より下の項目（対象・含む／含まない・詳細条件の行）を隠し、上へスクロールしたら出す。
// 検索の条件・結果は変えない（見た目だけ）。判定は純粋関数にして、画面は scroll のたびに呼ぶだけにする。

// 隠す・出すと決める最小の動き（px）。指の細かい震えで切り替わらないようにする
export const HIDE_DELTA_PX = 12;
export const SHOW_DELTA_PX = 8;
// これより上（先頭付近）では隠さない
export const HIDE_MIN_TOP_PX = 48;
// 隠すと結果欄が広がる分（目安）。隠したあとに結果欄の余白が足りず、先頭へ押し戻されて出し入れを繰り返さないよう、
// これを超えて動ける長さがあるときだけ隠す
export const COLLAPSE_ROOM_PX = 140;

export type ScrollSample = { top: number; lastTop: number; scrollHeight: number; clientHeight: number };

// 隠した状態 hidden から、次の状態を返す。busy（詳細条件を展開している・項目を操作している）の間は隠さず、出す
export function nextControlsHidden(hidden: boolean, s: ScrollSample, busy: boolean): boolean {
  if (busy) return false;
  const top = Math.max(0, s.top);
  const delta = top - Math.max(0, s.lastTop);
  if (!hidden) {
    const room = s.scrollHeight - s.clientHeight;
    return delta >= HIDE_DELTA_PX && top >= HIDE_MIN_TOP_PX && room > COLLAPSE_ROOM_PX;
  }
  return !(delta <= -SHOW_DELTA_PX || top <= 0);
}
