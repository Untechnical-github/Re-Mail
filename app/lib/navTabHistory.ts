// 新しいUIでナビゲーションバーの検索⇄設定を切り替えるときの履歴の付け替え（2026-12-19 本人指示）。
// 戻るはそのタブの中だけ（設定の中の画面・検索結果など）を1つずつ戻り、タブの最初の画面からはホームへ戻る。
// 切り替える前のタブが積んだ履歴（中の画面・シート）を最初の記録まで戻してから、その記録を移った先のタブの記録に差し替え、
// 移った先の中の画面の分を積み直す（前のタブの履歴を残すと、戻るで直前に開いていたタブへ戻ってしまう）。
// 戻すのは非同期なので、戻り終わる（popstate）まで画面の切り替え（apply）と積み直しを待つ
// （戻る途中に pushState すると履歴の位置がずれる。SearchModal の rememberSearch の注意と同じ）。
// 戻り終わりの popstate は useMailApp の popstate 処理に渡さない（handlePop が true を返す）

export type NavTabHistoryEnv = {
  go: (delta: number) => void;
  replace: (state: object) => void;
  push: (state: object) => void;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (id: unknown) => void;
};

type Pending = { entries: object[]; apply: () => void };

// popstate が来ないとき（戻る先が無いなど）に待つのをやめるまでの時間
const POP_TIMEOUT_MS = 500;

export function createNavTabHistory(env: NavTabHistoryEnv) {
  let pending: Pending | null = null;
  let timer: unknown = null;
  // こちらから戻した分の popstate（読み飛ばす数）
  let expected = 0;

  const commit = (p: Pending) => {
    p.apply();
    // entries が空なら、タブの最初の記録も戻してホームへ（戻る途中にホームを押したとき）
    if (p.entries.length === 0) { expected++; env.go(-1); return; }
    env.replace(p.entries[0]);
    for (const s of p.entries.slice(1)) env.push(s);
  };
  const finish = () => {
    if (timer !== null) { env.clearTimer(timer); timer = null; }
    const p = pending;
    pending = null;
    if (p) commit(p);
  };

  return {
    /**
     * タブを切り替える。rewind は今のタブが最初の記録より上に積んだ数（中の画面・シート）、
     * entries は移った先のタブの記録（最初の画面から順に。空ならホームへ戻る）、apply は画面の切り替え
     */
    switchTab(rewind: number, entries: object[], apply: () => void) {
      // 戻っている途中なら、戻り終わったあとの行き先だけを差し替える（もう一度は戻さない）
      if (pending) { pending = { entries, apply }; return; }
      if (rewind <= 0) { commit({ entries, apply }); return; }
      pending = { entries, apply };
      expected++;
      env.go(-rewind);
      timer = env.setTimer(() => { timer = null; expected = 0; finish(); }, POP_TIMEOUT_MS);
    },
    isPending: () => pending !== null,
    /** popstate を受けたとき。こちらから戻した分なら true（呼び出し側は他の処理をしない） */
    handlePop(): boolean {
      if (expected <= 0) return false;
      expected--;
      finish();
      return true;
    },
  };
}

export const navTabHistory = createNavTabHistory({
  go: (delta) => window.history.go(delta),
  replace: (state) => window.history.replaceState(state, "", window.location.href),
  push: (state) => window.history.pushState(state, "", window.location.href),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
});
