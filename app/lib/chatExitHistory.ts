// スマホのメッセージ画面の「＜」・左端スワイプを、ブラウザの戻る（ボタン・スワイプ・端末の戻るキー）と同じ行き先にする（2026-12-19 本人指摘）。
// 以前は画面を直接一覧へ戻して今の履歴を置き換えていたため、ブラウザの戻ると行き先が違った
// （検索結果から開いたチャットで「＜」だと検索結果でなくホームへ、一覧へ戻ったあとの戻るが1回空振りする・検索結果が出てくる）。
// チャットが積んだ履歴（チャットの記録と、その上の検索バー・選択モード・モーダルの記録）を、チャットの外の記録に着くまで続けて戻る。
// 着いた先の popstate は useMailApp の popstate 処理にそのまま渡す（ブラウザの戻るでチャットの記録から戻ったときと同じ処理になる）。
// 途中の記録の popstate は渡さない（handlePop が true を返す）。「＜」は従来どおり1回で一覧（検索から開いたなら検索結果）へ戻る
import { shouldCloseChatOnPop } from "./mailAppHelpers";

export type ChatExitHistoryEnv = {
  back: () => void;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (id: unknown) => void;
};

// popstate が来ないとき（戻る先が無いなど）に待つのをやめるまでの時間
const POP_WAIT_MS = 500;
// 続けて戻る数の上限（記録が想定外に積まれていても、ここで止めて直接一覧へ戻す）
export const CHAT_EXIT_MAX_STEPS = 30;

// チャットの記録。stacked はアプリが別の記録の上に積んだ印（戻ってもこのサイトの外へ出ない）。
// 印の無いチャットの記録（リロード時に今の記録をチャットの記録に揃えたもの）からは戻らず、直接一覧へ戻す
export function chatEntry(sender: string): { chat: string; stacked: true } {
  return { chat: sender, stacked: true };
}

// 今の記録から戻ってよいか（戻った先がこのアプリの記録だと分かっている）。チャットの記録なら印があるときだけ
export function canStepBackFrom(historyState: unknown): boolean {
  if (!historyState || typeof historyState !== "object") return false;
  const o = historyState as { chat?: unknown; action?: unknown; stacked?: unknown };
  if (typeof o.chat === "string") return o.stacked === true;
  return typeof o.action === "string";
}

export function createChatExitHistory(env: ChatExitHistoryEnv) {
  // 戻っている途中のチャットと、戻れなかったときの代わり（直接一覧へ戻す）
  let active: { sender: string; steps: number; fallback: () => void } | null = null;
  let timer: unknown = null;

  const stopTimer = () => { if (timer !== null) { env.clearTimer(timer); timer = null; } };
  const step = () => {
    if (!active) return;
    active.steps++;
    env.back();
    timer = env.setTimer(() => {
      timer = null;
      const a = active;
      active = null;
      a?.fallback();
    }, POP_WAIT_MS);
  };
  const giveUp = () => { const a = active; active = null; a?.fallback(); };

  return {
    /**
     * チャットから出る。sender は開いているチャット、historyState は今の記録、
     * fallback は履歴で戻れないとき（記録が無い・印が無い・popstate が来ない）に直接一覧へ戻す処理
     */
    exit(sender: string, historyState: unknown, fallback: () => void) {
      if (active) return;
      if (!canStepBackFrom(historyState)) { fallback(); return; }
      active = { sender, steps: 0, fallback };
      step();
    },
    isActive: () => active !== null,
    /** popstate を受けたとき。まだチャットの中の記録で、続けて戻ったなら true（呼び出し側は他の処理をしない） */
    handlePop(historyState: unknown, hash: string): boolean {
      if (!active) return false;
      stopTimer();
      if (shouldCloseChatOnPop(historyState, hash, active.sender)) { active = null; return false; }
      if (active.steps >= CHAT_EXIT_MAX_STEPS || !canStepBackFrom(historyState)) { giveUp(); return true; }
      step();
      return true;
    },
  };
}

export const chatExitHistory = createChatExitHistory({
  back: () => window.history.back(),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
});
