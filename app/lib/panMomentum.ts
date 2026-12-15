// メール本文のパンの慣性（指を離したあとに、減速しながら少し進む）。速度の単位は px/ms
// 摩擦：速度は時間の指数で減る（時定数 MOMENTUM_TAU_MS）
export const MOMENTUM_TAU_MS = 325;
// これより遅い速度は慣性にしない（止める）
export const MOMENTUM_MIN_SPEED = 0.05;
// 最後の動きからこれ以上たってから離したら、止まっていたとみなして慣性にしない
export const MOMENTUM_STALE_MS = 80;
// 端に着いた軸は速度を 0 にする（端で止まる。跳ね返らない）。続けるなら moving が true
export function momentumStep(vx: number, vy: number, dtMs: number, hitX: boolean, hitY: boolean): { vx: number; vy: number; moving: boolean } {
  const k = Math.exp(-Math.max(0, dtMs) / MOMENTUM_TAU_MS);
  const nx = hitX ? 0 : vx * k, ny = hitY ? 0 : vy * k;
  return { vx: nx, vy: ny, moving: Math.hypot(nx, ny) >= MOMENTUM_MIN_SPEED / 4 };
}
