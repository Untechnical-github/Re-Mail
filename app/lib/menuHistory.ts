// 下からのメニュー（長押し・右クリック・「その他」）を端末の「戻る」キーで閉じるための履歴の管理。
// メニューを開くと履歴を1つ積み、戻るキーで1つ戻ったらメニューだけ閉じる。ボタン・Esc・外側タップで閉じたときは、積んだ履歴を戻す。
// どちらの popstate も useMailApp.ts の popstate 処理（モーダル・選択モードを閉じる）に渡さない（handleMenuPop が true を返す）。

export type MenuHistoryEnv = { push: () => void; back: () => void };

export function createMenuHistory(env: MenuHistoryEnv) {
  // 開いているメニューの「閉じる」。後ろほど新しい
  const open: (() => void)[] = [];
  // こちらから back() した分の popstate（読み飛ばす数）
  let expected = 0;
  return {
    /** メニューを開いた。返す関数は、メニューが閉じたときに呼ぶ（戻るキーで閉じたあとに呼んでも害はない） */
    // adopt: 履歴にはすでにこのメニューの分の記録がある（検索結果から開いたチャットで戻って検索結果を作り直したとき）ので、積み足さない
    enter(close: () => void, opts?: { adopt?: boolean }): () => void {
      open.push(close);
      if (!opts?.adopt) env.push();
      return () => {
        const i = open.lastIndexOf(close);
        if (i < 0) return;
        open.splice(i, 1);
        expected++;
        env.back();
      };
    },
    /** popstate を受けたとき。メニューの履歴の分なら true（呼び出し側は他の処理をしない） */
    handlePop(): boolean {
      if (expected > 0) { expected--; return true; }
      const close = open.pop();
      if (!close) return false;
      close();
      return true;
    },
    openCount: () => open.length,
    /** 画面全体を閉じるとき（設定・検索の ×）。開いているメニュー・シートの履歴の数を返し、もう戻さない（呼び出し側がその数も含めて一度に戻る） */
    discardAll(): number {
      const n = open.length;
      open.length = 0;
      return n;
    },
  };
}

export const menuHistory = createMenuHistory({
  push: () => window.history.pushState({ action: "menu" }, "", window.location.href),
  back: () => window.history.back(),
});
