// PCの新しいUIで、左の画面（一覧・条件・結果・設定の最初の画面）の横幅を境界のドラッグで変える（2026-12-18 本人指示）。
// 幅は見た目の設定なので共通設定には入れず、この端末の localStorage にだけ置く（同期しない）。
// 個人の情報を含まないので、ログアウトしても残す（deviceData.ts）
export type PaneKind = "home" | "search" | "searchResults" | "settings";

export const PANE_WIDTH_KEYS: Record<PaneKind, string> = {
  home: "remail_pane_width_home",
  search: "remail_pane_width_search",
  searchResults: "remail_pane_width_search_results",
  settings: "remail_pane_width_settings",
};

export const PANE_WIDTH_DEFAULT = 380;
export const PANE_WIDTH_MIN = 280;
export const PANE_WIDTH_MAX = 640;
// 右側の画面（メッセージ・結果・遷移先）に最低限残す幅
export const PANE_REST_MIN = 360;
// ナビゲーションバーの幅（NavBar.tsx の w-[220px]）
export const NAV_BAR_WIDTH = 220;
export const PANE_KEY_STEP = 20;

// 範囲に収める。数でない値は既定の幅。max は画面が狭いときの上限（最小を下回るなら最小）
export function clampPaneWidth(v: number, max: number = PANE_WIDTH_MAX): number {
  if (!Number.isFinite(v)) return PANE_WIDTH_DEFAULT;
  const hi = Math.max(PANE_WIDTH_MIN, Math.min(PANE_WIDTH_MAX, max));
  return Math.round(Math.min(hi, Math.max(PANE_WIDTH_MIN, v)));
}

// 保存が無い・壊れた値は既定の幅
export function parsePaneWidth(raw: string | null | undefined): number {
  if (raw == null || raw.trim() === "") return PANE_WIDTH_DEFAULT;
  return clampPaneWidth(Number(raw));
}

// ウィンドウ幅に対して、右側に PANE_REST_MIN を残せる左の画面の最大幅
export function paneMaxForViewport(viewportWidth: number, extraLeft = 0): number {
  return viewportWidth - NAV_BAR_WIDTH - extraLeft - PANE_REST_MIN;
}
