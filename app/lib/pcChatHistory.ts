// PCのメッセージ画面をブラウザの戻る（ボタン・マウスの戻る・トラックパッドのスワイプ）で閉じるための履歴（2026-12-23 本人報告）。
// PCは一覧とメッセージ画面を並べて出すため、チャットを開いても履歴を積まず、ブラウザの戻るでメッセージ画面を閉じられなかった。
// ホームの一覧から開いたらスマホと同じチャットの記録（#chat）を積み、開いているチャットの記録の上で別のチャットへ移るときは置き換える
// （戻るは前のチャットへ戻らず、メッセージ画面を閉じる。PCの「＜」と同じ）。
// チャットの記録の上に積む記録（モーダル・検索バー・選択モード・検索・設定の画面）はアドレスの #chat を引き継ぐので、
// #chat の無い記録に着いたら、チャットの記録より前へ戻った＝メッセージ画面を閉じる（下の画面〔検索・設定〕はそのまま）。
// 検索・設定の画面・メニューの記録の上では積まない（ナビバーの切り替え・ホームへ戻る数〔NavBar の navPageControls〕を変えないため）。
// 積まずに開いたチャット（作成から開いた・検索の画面から開いて検索を閉じた・起動時に戻した）は、戻るの後・起動時に useMailApp が積む

export type PcChatOpenOp = "push" | "replace" | null;

type EntryShape = { chat?: unknown; action?: unknown; page?: unknown };
const shapeOf = (historyState: unknown): EntryShape =>
  historyState && typeof historyState === "object" ? historyState as EntryShape : {};

/**
 * PCでチャットを開くときの履歴の扱い。historyState は今の記録、hash は今のアドレスの #。
 * replaceHistory: 今の記録（モーダル）をチャットの記録に置き換えたい。fromSearch: 検索を閉じて開いた（検索の記録は戻る先に残す）
 */
export function pcChatOpenOp(historyState: unknown, hash: string, opts?: { replaceHistory?: boolean; fromSearch?: boolean }): PcChatOpenOp {
  const o = shapeOf(historyState);
  // 開いているチャットの記録の上（一覧で別のチャットを押した・2本指で隣のチャットへ移った）
  if (typeof o.chat === "string" && hash === "#chat") return "replace";
  // 検索・設定の画面の記録の上（PCの新しいUIで検索結果から右側に開く）は触らない
  if (o.page !== undefined) return null;
  // 閉じたモーダル（差出人の切り替えなど）の記録をチャットの記録にする
  if (opts?.replaceHistory && o.action === "modal") return "replace";
  // もともとのUIで検索を閉じて開いた：検索の記録（結果画面のメニューの記録も）の上に積む（戻るで検索結果へ。README §14.7）
  if (opts?.fromSearch) return "push";
  // ホーム（アプリの印の無い記録）の上に積む。モーダル・メニュー・検索バー・選択モードの記録の上では積まない
  // （作成のモーダルを閉じる history.go() の途中に積むと、戻った先がずれるため。閉じ終えたあと useMailApp が積む）
  if (o.action === undefined && o.chat === undefined) return "push";
  return null;
}

export function createPcChatHistory() {
  // 開いているチャットの記録（#chat）が履歴にある
  let active = false;
  // 「＜」で閉じて戻った分（戻った先の popstate で検索へ戻さない）
  let quiet = false;
  return {
    /** チャットの記録を積んだ・置き換えた・あると分かった */
    mark() { active = true; },
    isActive: () => active,
    /**
     * PCの「＜」でメッセージ画面を閉じたとき。今の記録がアプリの積んだチャットの記録なら1つ戻る（true。着いた先の popstate は handlePop が受ける）。
     * ほかの記録が上にあるとき・印が無いときは戻らない（false）
     */
    closeByButton(historyState: unknown, hash: string): boolean {
      const o = shapeOf(historyState) as EntryShape & { stacked?: unknown };
      if (active && hash === "#chat" && typeof o.chat === "string" && o.stacked === true && o.action === undefined) {
        quiet = true;
        return true;
      }
      active = false;
      return false;
    },
    /** popstate（PCのとき）。チャットの記録より前へ戻ったら、閉じ方（quiet：「＜」で閉じた分）を返す。それ以外は null */
    handlePop(hash: string): { quiet: boolean } | null {
      if (!active || hash === "#chat") return null;
      const result = { quiet };
      active = false;
      quiet = false;
      return result;
    },
  };
}

export const pcChatHistory = createPcChatHistory();
