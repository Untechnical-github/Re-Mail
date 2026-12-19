// スクロールで隠すもの（タブバー・ナビゲーションバー・ブラウザのツールバー。2026-12-19 本人指示）。
// 端末ごとに選ぶので共通設定には入れず、この端末の localStorage にだけ置く（同期しない）。
// 個人の情報を含まない見た目の設定なので、ログアウトしても残す（deviceData.ts）。
// 保存が無い・壊れた値は「隠す」（これまでの動き）
export type ScrollHideKey = "tabBar" | "navBar" | "browserToolbar";

export const SCROLL_HIDE_STORAGE_KEYS: Record<ScrollHideKey, string> = {
  tabBar: "remail_hide_tabbar_on_scroll",
  navBar: "remail_hide_navbar_on_scroll",
  browserToolbar: "remail_hide_browser_toolbar_on_scroll",
};

export type ScrollHide = Record<ScrollHideKey, boolean>;

export function parseScrollHideValue(v: string | null | undefined): boolean {
  return v !== "0";
}

export const SCROLL_HIDE_KEYS = Object.keys(SCROLL_HIDE_STORAGE_KEYS) as ScrollHideKey[];

// 3つの保存値を1つの文字列（"111" など）にまとめる（購読の比較を値で行うため）
export function encodeScrollHide(s: ScrollHide): string {
  return SCROLL_HIDE_KEYS.map(k => (s[k] ? "1" : "0")).join("");
}

export function decodeScrollHide(code: string): ScrollHide {
  return Object.fromEntries(SCROLL_HIDE_KEYS.map((k, i) => [k, code[i] !== "0"])) as ScrollHide;
}

// 実際に動くかどうか：ナビゲーションバーは新しいUIにだけある。
// ブラウザのツールバーを隠すには文書自体をスクロールさせる必要があり、スマホだけが対象
export function effectiveScrollHide(s: ScrollHide, newUi: boolean, isMobile: boolean): { tabBar: boolean; navBar: boolean; documentScroll: boolean } {
  return { tabBar: isMobile && s.tabBar, navBar: isMobile && newUi && s.navBar, documentScroll: isMobile && s.browserToolbar };
}
