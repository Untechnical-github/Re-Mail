// 起動時に履歴へ積む土台（2026-12-28 本人指示）。
// ブラウザの履歴・ブックマーク・アドレス入力から開くと、今の記録がこのサイトの最初の記録になり、ブラウザの戻るで外へ出てしまう
// （チャットを戻した起動では「＜」は一覧へ戻るのに、ブラウザの戻るはサイトの外へ出ていた）。
// 新しく開いた（遷移の種類が navigate）なら、今の記録を土台（#chat の無いホーム）に置き換え、上に今の画面の記録を積み直す。
// 土台へ戻った popstate はホームの記録へ戻ったのと同じ（モーダル・チャットを閉じる）。開いた直後のホームからの1回目の戻るは外へ出ない（許容済み）。
// リロード・戻る／進む（reload・back_forward）でアプリの記録に来たなら、土台は下に既にあるので積まない。
// 下に土台があるかは記録やタブの印（sessionStorage）では分からない（同じタブで履歴から開き直すと前の印が残る。2026-12-28 本人再報告）ので、
// PerformanceNavigationTiming の type で決める。type が読めない環境では新しく開いたものとして積む
// （土台が重なるのは戻るが1回増えるだけ、積まずに外へ出るより軽い）

export const BASE_ENTRY = { remailBase: true } as const;
// 土台の上に積み直したホームの記録（リロードでもう一度土台を積まないための印）
export const TOP_ENTRY = { remailTop: true } as const;

type Entry = Record<string, unknown>;
const entryOf = (historyState: unknown): Entry | null =>
  historyState && typeof historyState === "object" ? historyState as Entry : null;

// アプリが書いた記録か（Next.js が写す __NA などの "__" で始まる項目だけなら、アプリの記録ではない）
export function isAppEntry(historyState: unknown): boolean {
  const o = entryOf(historyState);
  return !!o && Object.keys(o).some(k => !k.startsWith("__"));
}

// アプリの項目だけ（Next.js の項目は pushState のときに Next.js が今の記録から写し直す）
const appPart = (o: Entry | null): Entry => Object.fromEntries(Object.entries(o || {}).filter(([k]) => !k.startsWith("__")));

/**
 * 今のページの読み込みがリロード・戻る／進むか（PerformanceNavigationTiming の type）。
 * navigate（リンク・履歴・ブックマーク・アドレス入力）・prerender・読めないときは false（新しく開いたものとして土台を積む）
 */
export function isHistoryLoad(navigationEntries: readonly unknown[] | null | undefined): boolean {
  const type = (entryOf(navigationEntries?.[0]) as { type?: unknown } | null)?.type;
  return type === "reload" || type === "back_forward";
}

// 下に土台もアプリの記録も無いアプリの記録か（新しく開いたのに閉じる前の記録が残っている）
export const isOrphanEntry = (historyState: unknown, historyLoad: boolean): boolean => !historyLoad && isAppEntry(historyState);

export const isBaseEntry = (historyState: unknown): boolean => entryOf(historyState)?.remailBase === true;

export type BaseOps = {
  // 今の記録を土台に置き換える
  replaceBase: boolean;
  // 土台の上に積む記録（null なら積まない。チャットの記録はアプリの effect が積む）
  push: { state: Entry; keepHash: boolean } | null;
};

/**
 * 起動時の土台の積み方。
 * initialState: 起動した瞬間（アプリが履歴を触る前）の記録、grew: それから今までにアプリが記録を積んだ（その下の印の無い記録が土台の代わりになる）、
 * currentState / hash: 今の記録とアドレスの #、historyLoad: リロード・戻る／進むで読み込んだか（isHistoryLoad）
 */
export function startupBaseOps(initialState: unknown, grew: boolean, currentState: unknown, hash: string, historyLoad: boolean): BaseOps {
  // 土台の上で起動した（土台でリロードした）：上にホームの記録を積む（積まないと次の戻るで外へ出る）
  if (isBaseEntry(currentState)) return { replaceBase: false, push: { state: { ...TOP_ENTRY }, keepHash: false } };
  if ((isAppEntry(initialState) && historyLoad) || grew) return { replaceBase: false, push: null };
  const cur = entryOf(currentState);
  // 起動の間にチャットを戻した記録（スマホで #chat の記録をチャットの記録に揃えた）は、土台の上に積んだ印を付けて積み直す（「＜」で土台へ戻れる）
  if (typeof cur?.chat === "string") return { replaceBase: true, push: { state: { ...appPart(cur), stacked: true }, keepHash: true } };
  // チャットの記録の無い #chat：積み直さない（土台は #chat を外すので、チャットを開いていればアプリの effect がチャットの記録を積む）
  if (hash === "#chat") return { replaceBase: true, push: null };
  return { replaceBase: true, push: { state: { ...TOP_ENTRY }, keepHash: true } };
}

// 保存したモーダル（設定・検索など）を戻すか。リロード・戻る／進むだけ戻し、新しく開いたときはホームを開く（2026-12-28 本人決定。
// 履歴から開いた直後のブラウザの戻るは Chrome の仕様で受け止められず、設定画面のまま外へ出てしまうため）。チャットなどモーダル以外の復元は変えない
export const shouldRestoreModal = (historyLoad: boolean): boolean => historyLoad;
