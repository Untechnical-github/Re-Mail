// スクロールで隠すもの（タブバー・ナビゲーションバー。2026-12-19 本人指示）。
// ブラウザのツールバーを隠す設定は 2026-12-22 の本人指示で廃止した（文書自体をスクロールさせるのをやめ、どの画面も枠の中でスクロールさせる）。
// 前に保存した値（remail_hide_browser_toolbar_on_scroll）は読まない。ログアウトのときに消える（deviceData.ts の残すキーから外れたため）
// 端末ごとに選ぶので共通設定には入れず、この端末の localStorage にだけ置く（同期しない）。
// 個人の情報を含まない見た目の設定なので、ログアウトしても残す（deviceData.ts）。
// 保存が無い・壊れた値は「隠す」（これまでの動き）。
// あとから足したホーム画面のヘッダー（2026-12-21 本人指示）は新しい機能なので、保存が無い・壊れた値は「隠さない」
// ヘッダー（homeHeader）は名前はそのままで、検索・設定（2026-12-21 22:22）とメッセージ画面（2026-12-22。talkBands.ts の talkScrollHideOf）のヘッダーにも効く
export type ScrollHideKey = "tabBar" | "navBar" | "homeHeader";

export const SCROLL_HIDE_STORAGE_KEYS: Record<ScrollHideKey, string> = {
  tabBar: "remail_hide_tabbar_on_scroll",
  navBar: "remail_hide_navbar_on_scroll",
  homeHeader: "remail_hide_home_header_on_scroll",
};

// 保存が無いときの値（既定）
export const SCROLL_HIDE_DEFAULTS: Record<ScrollHideKey, boolean> = { tabBar: true, navBar: true, homeHeader: false };

export type ScrollHide = Record<ScrollHideKey, boolean>;

// 既定が「隠す」のものは "0" だけ隠さない、既定が「隠さない」のものは "1" だけ隠す
export function parseScrollHideValue(v: string | null | undefined, fallback = true): boolean {
  return fallback ? v !== "0" : v === "1";
}

export const SCROLL_HIDE_KEYS = Object.keys(SCROLL_HIDE_STORAGE_KEYS) as ScrollHideKey[];

// 保存値を1つの文字列（"110" など）にまとめる（購読の比較を値で行うため）
export function encodeScrollHide(s: ScrollHide): string {
  return SCROLL_HIDE_KEYS.map(k => (s[k] ? "1" : "0")).join("");
}

export function decodeScrollHide(code: string): ScrollHide {
  return Object.fromEntries(SCROLL_HIDE_KEYS.map((k, i) => [k, code[i] === undefined ? SCROLL_HIDE_DEFAULTS[k] : code[i] !== "0"])) as ScrollHide;
}

// 実際に動くかどうか：どれもスマホだけ。ナビゲーションバーは新しいUIにだけある
export function effectiveScrollHide(s: ScrollHide, newUi: boolean, isMobile: boolean): { tabBar: boolean; navBar: boolean; homeHeader: boolean } {
  return { tabBar: isMobile && s.tabBar, navBar: isMobile && newUi && s.navBar, homeHeader: isMobile && s.homeHeader };
}
