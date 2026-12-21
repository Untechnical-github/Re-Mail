// チャット・メールの選択の仕組みの判定（チャット一覧・トーク・検索結果で共通。2026-12-21 本人指示）。
// 画面の幅ではなくマウスがあるかで決める：幅の広いタブレットでもマウスが無ければ長押しで選び、
// 幅の狭いウィンドウでもマウスがあれば左のチェックで選ぶ。
// 「マウスがある」は、つながっている入力のどれか1つでもマウス・トラックパッドなどの細かいポインタ（`any-pointer: fine`。
// 2026-12-21 本人指示：マウスやトラックパッドをつないだ iPad はマウスありで判定する）。
// 主な入力だけを見る `pointer: fine` だと、iPad はつないでも主な入力がタッチのままでマウスなしになるため使わない
// ブラウザが「タッチモード／マウスモード」を知らせる仕組み（Windows のタブレットモードなど）はウェブには無いので、つながっている入力で決める（2026-12-21 確認）

/** マウスがあるかを見るメディアクエリ。`useMailApp` の `hasMouse` はこれで決める */
export const MOUSE_QUERY = "(any-pointer: fine)";

/** いまマウスがあるか（window の無いところでは false） */
export function matchesMouse(): boolean {
  return typeof window !== "undefined" && !!window.matchMedia?.(MOUSE_QUERY).matches;
}

export type SelectionInput = {
  /** 行・メッセージの左にチェックを出す（押すと選択モードに入る／選ぶ。Shift で範囲） */
  checkbox: boolean;
  /** 長押しで選択モードに入る */
  longPress: boolean;
  /** 左にチェックを足さず、選んだ行・メッセージのアバター自体をチェックに変える（選択前後で位置・幅が変わらない） */
  avatarCheck: boolean;
};

/** マウスがあればチェック、無ければ長押し＋アバターのチェック */
export function selectionInput(hasMouse: boolean): SelectionInput {
  return { checkbox: hasMouse, longPress: !hasMouse, avatarCheck: !hasMouse };
}
