// 検索結果からチャット・メールを開いたあと、戻る操作（ブラウザバック・「＜」）で検索結果に戻すための、画面の状態の一時置き場。
// 画面のメモリ上にだけ置く（保存しない・同期しない。戻ったら使い切る）。README §14.7
import type { ModalState } from "../types/mail";
import type { AdvancedCriteria } from "./advancedConditions";
import type { AppliedSearch, SearchMode, SearchTarget, SearchView } from "./searchRun";

export type SearchResumeFields = {
  keyword: string;
  targetPick: SearchTarget[] | null;
  advanced: AdvancedCriteria;
  mode: SearchMode;
  applied: AppliedSearch | null;
  sortOrder: "newest" | "oldest" | "kana";
  boxes: string[];
  addrPick: string[] | null;
  tabPick: string[] | null;
  expandedAllSections: Record<string, boolean>;
  view: SearchView;
};
export type SearchResumeEntry = { modal: ModalState; fields: SearchResumeFields };

let pending: SearchResumeEntry | null = null;
// 戻る操作で検索へ戻すと決めた（検索の画面を作り直すとき pending を使う）。決めていないのに検索を開いたら、残っていた分は捨てる
let armed = false;
// 検索結果のメールをモーダルで開いている間（戻るでそのモーダルだけ閉じる）
let emailOverlay = false;

export const searchResume = {
  /** 検索結果からチャット・メールへ移る直前に残す */
  save(entry: SearchResumeEntry) { pending = entry; },
  isPending: () => pending !== null,
  /** 戻る操作で検索へ戻す。戻す先の検索の状態（modal）を返す。残していなければ null */
  arm(): NonNullable<ModalState> | null { if (!pending || !pending.modal) { armed = false; return null; } armed = true; return pending.modal; },
  /** 検索の画面を作り直すときに1回だけ取り出す（arm していなければ残っていた分を捨てて null） */
  take(): SearchResumeEntry | null { const p = armed ? pending : null; pending = null; armed = false; return p; },
  clear() { pending = null; armed = false; emailOverlay = false; },
  setEmailOverlay(v: boolean) { emailOverlay = v; },
  /** 戻るでメールのモーダルだけ閉じる分なら true（1回で使い切る） */
  takeEmailOverlay(): boolean { const v = emailOverlay; emailOverlay = false; return v; },
};

// 戻った先の履歴の記録が、検索の画面（検索を開いた記録・結果画面の記録）かどうか。チャットの記録・検索バーの記録は含まない
export function isSearchEntry(historyState: unknown): boolean {
  if (!historyState || typeof historyState !== "object") return false;
  const o = historyState as { action?: unknown; chat?: unknown };
  return !o.chat && (o.action === "menu" || o.action === "modal");
}
