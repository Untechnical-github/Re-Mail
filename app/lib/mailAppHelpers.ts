// useMailApp.ts から分けた、React に依存しない小さな計算（一覧の取得・グループ・検索バー・画面の状態の復元）
import type { Email } from "../types/email";
import type { ModalState, SelectionMode } from "../types/mail";

// 同時実行数を制限しつつ配列の各要素に非同期処理を適用する。連携アカウント数が多い場合に
// 全アカウントを一斉にPromise.allで叩くと、各アカウントのメール取得（内部でさらにメッセージ
// 詳細を並列取得する）が重なってGmail APIのレート制限に触れる恐れがあるため、
// アカウント単位のフェッチはこれで束ねる
export async function mapWithConcurrency<T, R>(items: T[], limit: number, fn: (item: T) => Promise<R>): Promise<R[]> {
  const results: R[] = new Array(items.length);
  let nextIndex = 0;
  const workers = Array.from({ length: Math.max(1, Math.min(limit, items.length)) }, async () => {
    while (nextIndex < items.length) {
      const current = nextIndex++;
      results[current] = await fn(items[current]);
    }
  });
  await Promise.all(workers);
  return results;
}

// 送信直後、Gmailが採番した実IDを取得できなかった場合にだけ使うその場限りのフェイクID
// （"fake-<timestamp>"）が、後からの再取得で同じメールの「実データ版」と重複して
// 両方残ってしまうのを防ぐ。同じアカウント・送信済み・同じ宛先＋件名で、日時が数分以内に
// 近い実メールが見つかったら、フェイク側を取り除いて実データ側だけを残す
// （実IDを取得できた通常ケースでは、mapのキーがそもそも同じIDになるため、
// この関数を通しても何も除去されない＝無害）
export function reconcileFakeSentEmails(list: Email[]): Email[] {
  const fakes = list.filter(e => typeof e.id === "string" && e.id.startsWith("fake-"));
  if (fakes.length === 0) return list;
  const reals = list.filter(e => typeof e.id === "string" && !e.id.startsWith("fake-"));
  const supersededFakeIds = new Set<string>();
  fakes.forEach(fake => {
    const fakeTime = new Date(fake.date).getTime();
    const match = reals.find(real =>
      (real.accountId || "") === (fake.accountId || "") &&
      (!!real.isMe || !!real.labelIds?.includes("SENT")) && // Gmail から取り直したメールには isMe が無いため、送信済みラベルでも見る
      (real.to || "") === (fake.to || "") &&
      (real.subject || "") === (fake.subject || "") &&
      Math.abs(new Date(real.date).getTime() - fakeTime) < 5 * 60 * 1000
    );
    if (match) supersededFakeIds.add(fake.id);
  });
  return supersededFakeIds.size === 0 ? list : list.filter(e => !supersededFakeIds.has(e.id));
}

// グループチャットの「送信済みメール」判定用: DBには何も永続化せず、Toヘッダーの宛先セットが
// メンバー全員と完全一致するかどうかだけで、その都度判定する（送信履歴が増えてもD1を圧迫しない）
export function parseAddressSet(field: string): Set<string> {
  const set = new Set<string>();
  (field || "").split(",").forEach((part: string) => {
    const match = part.match(/<([^>]+)>/);
    const addr = (match ? match[1] : part).trim().toLowerCase();
    if (addr) set.add(addr);
  });
  return set;
}
export function sameAddressSet(a: Set<string>, b: Set<string>): boolean {
  return a.size > 0 && a.size === b.size && [...a].every(addr => b.has(addr));
}

// 大文字小文字を無視して、text内にkwが出現する回数を数える（検索バーの「1件名あたり複数ヒット」対応用）
export function countOccurrences(text: string, kwLower: string): number {
  if (!kwLower) return 0;
  const lower = text.toLowerCase();
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = lower.indexOf(kwLower, pos);
    if (idx === -1) break;
    count++;
    pos = idx + kwLower.length;
  }
  return count;
}

// 選択モードの有効な値（SelectionMode と同じ。足し忘れ・消し忘れは型で分かる）
const SELECTION_MODES: Record<SelectionMode, true> = {
  none: true, chat_select: true, msg_select: true, chat_archive: true, chat_delete: true, msg_archive: true, msg_delete: true,
  chat_pin: true, chat_move: true, msg_move: true,
};
// 端末に残した画面の状態（remail_ui_state）の選択モードを読む。消した値（以前の chat_reset など）・知らない値・"none" は null（復元しない）
export function restorableSelectionMode(value: unknown): Exclude<SelectionMode, "none"> | null {
  if (typeof value !== "string" || value === "none" || !Object.prototype.hasOwnProperty.call(SELECTION_MODES, value)) return null;
  return value as Exclude<SelectionMode, "none">;
}

// 設定の画面の履歴（{ action: "modal", settingsDepth }）の深さ。設定を開いたときの履歴（action: "modal"）は最初の画面（0）。
// メニュー・選択シートの履歴（action: "menu"）が設定を開いた履歴の代わりに残っていることがある（メニューから設定を開いたとき）ので、それも 0。設定の外の履歴は -1
export function settingsDepthOf(historyState: unknown): number {
  if (!historyState || typeof historyState !== "object") return -1;
  const o = historyState as { action?: unknown; settingsDepth?: unknown };
  if (o.action !== "modal" && o.action !== "menu") return -1;
  return typeof o.settingsDepth === "number" && Number.isInteger(o.settingsDepth) && o.settingsDepth >= 0 ? o.settingsDepth : 0;
}

// スマホで履歴を戻ったとき、開いているチャットを閉じて一覧へ戻すか。
// #chat でない履歴へ戻ったら閉じる。#chat のままでも、戻った先が別のチャットの履歴なら閉じる
// （検索・設定から別のチャットを開いたあと、戻るを1回押しても前のチャットの履歴を消費するだけで
// 画面が変わらない、という状態にしない。2026-12-18 実機）。
// 同じチャットの履歴、検索バー・選択モード・モーダルなど action の履歴では閉じない
export function shouldCloseChatOnPop(historyState: unknown, hash: string, selectedSender: string | null): boolean {
  if (hash !== "#chat") return true;
  if (!historyState || typeof historyState !== "object") return false;
  const chat = (historyState as { chat?: unknown }).chat;
  return typeof chat === "string" && chat !== selectedSender;
}

// 戻る（popstate）のあとのモーダル。ふつうは閉じる。設定を開いているときは、戻った先の履歴の深さまで設定の画面を戻す（← と同じ。README §14.6）。
// 設定の最初の画面より前（設定を開く前の履歴）へ戻ったら設定を閉じる
export function modalAfterPop(prev: ModalState, historyState: unknown): ModalState {
  // 新しいUIでナビバーから検索⇄設定を切り替えた履歴へ戻ったら、前の画面に戻る（2026-12-18）
  const page = (historyState as { page?: unknown } | null)?.page;
  if ((prev?.type === "search" || prev?.type === "settings") && (page === "search" || page === "settings") && page !== prev.type) {
    return {
      type: page, targetMode: "all_chats", targets: [],
      ...(page === "settings" && prev.settingsStack ? { settingsStack: prev.settingsStack } : {}),
      navDepth: Math.max(1, (prev.navDepth || 1) - 1),
    };
  }
  if (prev?.type === "settings") {
    // 復元時に作り直した履歴より前（復元前の古い履歴）へ戻ったら、設定は閉じたままにする
    if (prev.historySid && (historyState as { sid?: unknown } | null)?.sid !== prev.historySid) return null;
    const depth = settingsDepthOf(historyState);
    if (depth >= 0) {
      const stack = prev.settingsStack && prev.settingsStack.length > 0 ? prev.settingsStack : [{ page: "root" as const }];
      // まだ積んでいない残りの画面（ナビバーで出し直している途中。lib/navTabHistory.ts）は捨てる
      return { ...prev, settingsStack: stack.slice(0, depth + 1), settingsPending: undefined };
    }
  }
  return null;
}

// 新しいUIでナビバーから設定を開き直し、前に離れた深い画面から出したときは、1回の操作のあと画面の数だけ続けて履歴を積む
// （NavBar の openPage と SettingsModal。最初の画面を描き終えてから1画面ずつ。lib/navTabHistory.ts）。
// Chrome などは、利用者の操作なしに次の記録が積まれた記録をブラウザの戻る（ボタン・スワイプ）で読み飛ばすので、
// 最初の画面の記録が飛ばされ、設定を開く前の記録（ホーム）に着いてしまう（2026-12-19 本人指摘：「操作」→ホーム→設定→戻るでホームへ）。
// そう着いたとき、先へ進む数（戻った先の1つ手前の画面の記録まで。読み飛ばされた記録は先にまだ残っている）を返す。0 なら普通に閉じる
export function skippedSettingsForward(prev: ModalState, historyState: unknown): number {
  if (prev?.type !== "settings" || !prev.navDepth || prev.historySid) return 0;
  const len = prev.settingsStack?.length || 0;
  if (len <= 1 || settingsDepthOf(historyState) >= 0) return 0;
  return len - 1;
}

// リロード後に残っていても画面には戻らない履歴の記録（下からのメニュー・選択シート・検索結果〔menuHistory.ts〕、検索バー）。
// 起動時にこれより前の記録まで戻ってから画面を戻す。残したままだと、今の記録が戻した画面と合わず履歴を積み直すことになり、
// 戻るで積み直す前の古い記録に着いて画面が閉じる（ホームへ飛ぶ）か、画面の変わらない戻るが要る
export function isStaleAfterReload(historyState: unknown): boolean {
  if (!historyState || typeof historyState !== "object") return false;
  const action = (historyState as { action?: unknown }).action;
  return action === "menu" || action === "findbar";
}

// 端末の保存（remail_ui_state）からモーダルを復元するときに積み直す履歴。
// 保存されたモーダルだけ復元して履歴を作り直さないと、×・Esc・背景クリックが履歴の移動任せになり、
// 戻る先が無い（新しいタブで開いた・履歴が途中で切れた・選択シートの履歴だけ残った）ときに閉じられなくなる。
// 設定は画面の積み重ねの分だけ深さ付きで積み、印（sid）を付けて復元前の古い履歴と区別する
// currentState（リロード後も残っている今の履歴の記録）がそのモーダルの画面そのもの（検索・設定は種類と設定の深さまで同じ）なら、
// 履歴は積み足さずその記録をそのまま使う（戻ると、そのモーダルを開く前の画面へ1つ戻る。ホームへは飛ばない）
export function restoredModalHistory(modal: ModalState, sid: string, currentState?: unknown): { modal: ModalState; entries: Record<string, unknown>[] } {
  if (!modal) return { modal, entries: [] };
  const cur = (currentState && typeof currentState === "object" ? currentState : null) as { action?: unknown; page?: unknown; sid?: unknown } | null;
  if (cur && cur.action === "modal" && (modal.type === "search" || modal.type === "settings") && cur.page === modal.type) {
    if (modal.type === "search") return { modal, entries: [] };
    const stackLen = modal.settingsStack && modal.settingsStack.length > 0 ? modal.settingsStack.length : 1;
    if (settingsDepthOf(currentState) === stackLen - 1) return { modal: { ...modal, historySid: undefined }, entries: [] };
  }
  // 検索・設定以外のモーダルは開いたときに { action: "modal" } を1つ積む。それが今の記録なら積み足さない
  // （積み足すと、戻るで閉じたあとにもう1回、画面の変わらない戻るが要る）
  if (cur && cur.action === "modal" && cur.page === undefined && modal.type !== "search" && modal.type !== "settings") return { modal, entries: [] };
  if (modal.type === "settings") {
    const stack = modal.settingsStack && modal.settingsStack.length > 0 ? modal.settingsStack : [{ page: "root" as const }];
    return {
      modal: { ...modal, settingsStack: stack, historySid: sid },
      entries: stack.map((_, depth) => ({ action: "modal", page: "settings", settingsDepth: depth, sid })),
    };
  }
  return { modal, entries: [{ action: "modal", sid, ...(modal.type === "search" ? { page: "search" } : {}) }] };
}
