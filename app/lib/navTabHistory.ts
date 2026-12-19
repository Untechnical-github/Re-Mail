// 新しいUIでナビゲーションバーの検索⇄設定を切り替えるときの履歴の付け替え（2026-12-19 本人指示）。
// 戻るはそのタブの中だけ（設定の中の画面・検索結果など）を1つずつ戻り、タブの最初の画面からはホームへ戻る。
// 切り替える前のタブが積んだ履歴（中の画面・シート）を最初の記録まで戻してから、その記録を移った先のタブの記録に差し替える
// （前のタブの履歴を残すと、戻るで直前に開いていたタブへ戻ってしまう）。
// 戻すのは非同期なので、戻り終わる（popstate）まで画面の切り替え（apply）と積み直しを待つ
// （戻る途中に pushState すると履歴の位置がずれる。SearchModal の rememberSearch の注意と同じ）。
// 戻り終わりの popstate は useMailApp の popstate 処理に渡さない（handlePop が true を返す）
//
// 移った先のタブで積むのはタブの最初の画面の記録1つだけ。前に離れた中の画面（設定の深い画面・検索の結果専用画面）は、
// 最初の画面を描き終えてから1画面ずつ積む（afterPaint。SettingsModal・SearchModal が行う。2026-12-20 本人指摘）。
// Safari は記録を離れる（pushState・戻る）ときに今の画面を撮り、戻るスワイプの途中にその絵を出す。
// 1回の操作で何画面分も積むと、間の記録が描かれる前の画面（ホーム・前のタブ）の絵になり、戻る途中に別のタブが見えていた
import type { ModalState, SettingsPage } from "../types/mail";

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

/**
 * ナビバーで検索・設定へ移るときに積む（差し替える）記録と、開く画面。
 * restoredStack は前に離れたときの設定の画面の積み重ね、searchView は前に離れたときの検索の画面。
 * 中の画面は settingsPending・searchResultsPending に回し、最初の画面を描き終えてから積む
 */
export function navTabStart(type: "search" | "settings", restoredStack: SettingsPage[] | null, searchView: string | null): { entry: object; modal: NonNullable<ModalState> } {
  const entry = { action: "modal", page: type, ...(type === "settings" ? { settingsDepth: 0 } : {}) };
  const base = { type, targetMode: "all_chats" as const, targets: [], navDepth: 1 };
  if (type === "settings") {
    if (!restoredStack || restoredStack.length === 0) return { entry, modal: base };
    return { entry, modal: { ...base, settingsStack: restoredStack.slice(0, 1), ...(restoredStack.length > 1 ? { settingsPending: restoredStack.slice(1) } : {}) } };
  }
  return { entry, modal: { ...base, ...(searchView === "results" ? { searchResultsPending: true } : {}) } };
}

/** 設定の残りの画面を1つ進める：積む記録と次のモーダル（残りが無ければ null） */
export function nextSettingsStage(modal: ModalState): { state: object; modal: NonNullable<ModalState> } | null {
  if (modal?.type !== "settings" || !modal.settingsPending || modal.settingsPending.length === 0) return null;
  const [next, ...rest] = modal.settingsPending;
  const stack = [...(modal.settingsStack && modal.settingsStack.length > 0 ? modal.settingsStack : [{ page: "root" as const }]), next];
  return {
    state: { action: "modal", page: "settings", settingsDepth: stack.length - 1, ...(modal.historySid ? { sid: modal.historySid } : {}) },
    modal: { ...modal, settingsStack: stack, settingsPending: rest.length > 0 ? rest : undefined },
  };
}

export type AfterPaintEnv = {
  raf: (fn: () => void) => unknown;
  cancelRaf: (id: unknown) => void;
  setTimer: (fn: () => void, ms: number) => unknown;
  clearTimer: (id: unknown) => void;
};
// 裏のタブなどで requestAnimationFrame が来ないときに待つのをやめるまでの時間
const PAINT_FALLBACK_MS = 200;

/**
 * 今の画面を描き終えてから fn を呼ぶ（2つ目の requestAnimationFrame。1つ目の後の描画が画面に出たあと）。返す関数で取り消す。
 * Safari が次の pushState で撮る絵を、今の記録の画面にするため
 */
export function afterPaint(fn: () => void, env: AfterPaintEnv = browserPaintEnv): () => void {
  let done = false;
  let raf: unknown = null;
  let timer: unknown = null;
  const cancel = () => {
    done = true;
    if (raf !== null) env.cancelRaf(raf);
    if (timer !== null) env.clearTimer(timer);
    raf = timer = null;
  };
  const run = () => { if (done) return; cancel(); fn(); };
  raf = env.raf(() => { raf = env.raf(run); });
  timer = env.setTimer(run, PAINT_FALLBACK_MS);
  return cancel;
}

const browserPaintEnv: AfterPaintEnv = {
  raf: (fn) => window.requestAnimationFrame(fn),
  cancelRaf: (id) => window.cancelAnimationFrame(id as number),
  setTimer: (fn, ms) => setTimeout(fn, ms),
  clearTimer: (id) => clearTimeout(id as ReturnType<typeof setTimeout>),
};
