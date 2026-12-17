// 「三」つまみのドラッグ並び替えの計算（タブ設定。2026-12-18）。
// ドラッグ中は並びをその場で組み替えず、掴んだ行を指の移動量だけずらし、
// ほかの行を掴んだ行の高さ分だけ滑らせて空きを作る。離したときに並びを確定する。
// 組み替えながら位置を測り直すと、行の高さが違う分だけずれが蓄積して指から離れていくため、
// 掴んだ時点の位置（mids）だけを使って行き先を決める。

// 掴んだ行の中心（center）が今どこにあるかで、離したときの行き先の位置を決める。
// mids は掴んだ時点の各行の中心（掴んだ行を含む並び順）。中心を越えた行の数だけ先へ入る。
export function dragTargetIndex(mids: readonly number[], from: number, center: number): number {
  let to = 0;
  for (let i = 0; i < mids.length; i++) {
    if (i !== from && mids[i] < center) to++;
  }
  return Math.min(Math.max(to, 0), Math.max(mids.length - 1, 0));
}

// ドラッグ中に各行をどれだけずらすか。掴んだ行は指の移動量（offset）そのまま。
// 掴んだ行と行き先の間にある行は、掴んだ行の高さ（height）分だけ反対向きに滑って空きを作る。
export function dragRowShift(index: number, from: number, to: number, offset: number, height: number): number {
  if (index === from) return offset;
  if (from < to && index > from && index <= to) return -height;
  if (to < from && index >= to && index < from) return height;
  return 0;
}

// 掴んだ行が一覧の外へ出ないよう、指の移動量を止める。
// top / bottom は掴んだ行の掴んだ時点の上端・下端、listTop / listBottom は一覧の上端・下端（同じ座標系）。
export function clampDragOffset(offset: number, top: number, bottom: number, listTop: number, listBottom: number): number {
  return Math.min(Math.max(offset, listTop - top), listBottom - bottom);
}
