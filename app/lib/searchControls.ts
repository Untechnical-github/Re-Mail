// 検索画面：結果を下へスクロールしたら、入力欄より下の項目（対象・含む／含まない・詳細条件の行）を入力欄の裏へ隠し、上へスクロールしたら出す。
// 手本は Photo-Video-Share のメディアログのタブ帯（media-log.js の ml-tabs--hidden）。基準位置（anchor）からの距離で判定するので、
// ゆっくりでも速くても隠れる（1回の scroll の動きが小さくても、基準から離れた分が積もる）。
// 検索の条件・結果は変えない（見た目だけ）。判定は純粋関数にして、画面は scroll のたびに呼ぶだけにする。

// 基準位置から、この距離（px）以上動いたら切り替える。指の細かい震えで切り替わらないようにする
export const SWITCH_DELTA_PX = 6;
// この位置（px）以内（先頭付近）では必ず出す
export const SHOW_AT_TOP_PX = 48;

export type ControlsState = { hidden: boolean; anchor: number };
export const INITIAL_CONTROLS_STATE: ControlsState = { hidden: false, anchor: 0 };

// scroll のたびに、今の状態 prev とスクロール位置 top から次の状態を返す。
// busy（詳細条件を展開している・項目を操作している）の間は隠さず、出す
export function nextControlsState(prev: ControlsState, top: number, busy: boolean): ControlsState {
  const y = Math.max(0, top);
  if (busy || y <= SHOW_AT_TOP_PX) return { hidden: false, anchor: y };
  if (y - prev.anchor > SWITCH_DELTA_PX) return { hidden: true, anchor: y };
  if (prev.anchor - y > SWITCH_DELTA_PX) return { hidden: false, anchor: y };
  return prev;
}
