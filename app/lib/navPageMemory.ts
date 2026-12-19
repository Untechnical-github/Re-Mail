// ナビゲーションバー（新しいUI）でホーム・検索・設定を行き来したとき、離れた画面の中身を戻すための一時置き場（2026-12-19 本人指示）。
// 検索は条件・結果・条件／結果の画面、設定は開いていた画面の積み重ね、どちらもスクロール位置を覚える（ホームの一覧の位置は useMailApp の accountTabScrollRef）。
// 画面のメモリ上にだけ置く（端末に保存しない・同期しない。リロード・ログアウトで消える）。README §14.3
import type { SettingsPage } from "../types/mail";
import type { SearchResumeFields } from "./searchResume";

export type NavMemoryPage = "search" | "settings";

let search: SearchResumeFields | null = null;
let settingsStack: SettingsPage[] | null = null;
// キーは画面（文書スクロールの位置）か「画面:枠の名前」（枠の中のスクロール。data-nav-scroll）
let scrolls: Record<string, number> = {};

type ScrollBox = { scrollTop: number; dataset: { navScroll?: string } };
export type NavScrollEnv = { scrollY: number; scrollTo: (x: number, y: number) => void; boxes: () => ScrollBox[] };
function browserEnv(): NavScrollEnv | null {
  if (typeof window === "undefined") return null;
  return {
    scrollY: window.scrollY,
    scrollTo: (x, y) => window.scrollTo(x, y),
    boxes: () => Array.from(document.querySelectorAll<HTMLElement>("[data-nav-scroll]")),
  };
}
const top = (v: number) => Math.max(0, Math.round(v)) || 0;

export const navPageMemory = {
  saveSearch(fields: SearchResumeFields) { search = fields; },
  search: (): SearchResumeFields | null => search,
  saveSettingsStack(stack: SettingsPage[] | undefined) { settingsStack = stack && stack.length > 0 ? stack : null; },
  settingsStack: (): SettingsPage[] | null => settingsStack,
  /** 画面を閉じる直前（DOM が残っているうち）に、文書の位置と枠ごとの位置を覚える */
  captureScroll(page: NavMemoryPage, documentScroll: boolean, env: NavScrollEnv | null = browserEnv()) {
    if (!env) return;
    navPageMemory.forgetScroll(page);
    if (documentScroll) scrolls[page] = top(env.scrollY);
    for (const box of env.boxes()) if (box.dataset.navScroll) scrolls[`${page}:${box.dataset.navScroll}`] = top(box.scrollTop);
  },
  /** 覚えた位置を捨てる（検索結果から開いたチャットから戻ったときは従来どおり位置を戻さない。§14.7） */
  forgetScroll(page: NavMemoryPage) { for (const k of Object.keys(scrolls)) if (k === page || k.startsWith(`${page}:`)) delete scrolls[k]; },
  documentScrollOf: (page: NavMemoryPage): number => scrolls[page] || 0,
  /** 開き直した画面を、覚えた位置へ戻す（覚えていなければ文書は上端から。枠は作り直したばかりなので上端のまま）。文書を動かした位置を返す */
  restoreScroll(page: NavMemoryPage, documentScroll: boolean, env: NavScrollEnv | null = browserEnv()): number | null {
    if (!env) return null;
    for (const box of env.boxes()) {
      const v = box.dataset.navScroll ? scrolls[`${page}:${box.dataset.navScroll}`] : undefined;
      if (v) box.scrollTop = v;
    }
    if (!documentScroll) return null;
    const y = scrolls[page] || 0;
    env.scrollTo(0, y);
    return y;
  },
  clear() { search = null; settingsStack = null; scrolls = {}; },
};
