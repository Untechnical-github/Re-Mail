import { describe, it, expect } from "vitest";
import { mapWithConcurrency, reconcileFakeSentEmails, parseAddressSet, sameAddressSet, countOccurrences, restorableSelectionMode, shouldCloseChatOnPop, modalAfterPop, settingsDepthOf, restoredModalHistory, isStaleAfterReload, skippedSettingsForward } from "./mailAppHelpers";
import type { ModalState, SettingsPage } from "../types/mail";
import type { Email } from "../types/email";

const mail = (over: Partial<Email>): Email => ({ id: "x", threadId: "t", subject: "件名", from: "a@example.com", to: "b@example.com", date: "2026-01-01T00:00:00Z", body: "", snippet: "", labelIds: [], ...over } as Email);

describe("mapWithConcurrency", () => {
  it("順番どおりの結果を返し、同時に動くのは上限まで", async () => {
    let running = 0;
    let peak = 0;
    const out = await mapWithConcurrency([1, 2, 3, 4, 5], 2, async (n) => {
      running++;
      peak = Math.max(peak, running);
      await new Promise(r => setTimeout(r, 5 - n));
      running--;
      return n * 10;
    });
    expect(out).toEqual([10, 20, 30, 40, 50]);
    expect(peak).toBe(2);
  });

  it("空の配列は空を返す・上限0でも1つずつ動く", async () => {
    expect(await mapWithConcurrency([], 3, async (n: number) => n)).toEqual([]);
    expect(await mapWithConcurrency([1, 2], 0, async (n) => n + 1)).toEqual([2, 3]);
  });
});

describe("reconcileFakeSentEmails", () => {
  const real = mail({ id: "18c2f0a1b2c3d4e5", isMe: true, accountId: "user@example.com", to: "b@example.com", subject: "s", date: "2026-01-01T00:00:00Z" });

  it("仮 ID が無ければそのまま返す", () => {
    const list = [real];
    expect(reconcileFakeSentEmails(list)).toBe(list);
  });

  it("同じアカウント・宛先・件名で5分以内の実メールがあれば仮 ID を除く", () => {
    const fake = mail({ id: "fake-1", isMe: true, accountId: "user@example.com", to: "b@example.com", subject: "s", date: "2026-01-01T00:04:59Z" });
    expect(reconcileFakeSentEmails([fake, real]).map(e => e.id)).toEqual([real.id]);
  });

  it("5分ちょうど離れている・宛先が違う・自分の送信でないときは残す", () => {
    const far = mail({ id: "fake-2", isMe: true, accountId: "user@example.com", to: "b@example.com", subject: "s", date: "2026-01-01T00:05:00Z" });
    const otherTo = mail({ id: "fake-3", isMe: true, accountId: "user@example.com", to: "c@example.com", subject: "s", date: "2026-01-01T00:00:00Z" });
    const notMine = { ...real, isMe: false };
    expect(reconcileFakeSentEmails([far, otherTo, notMine]).map(e => e.id)).toEqual(["fake-2", "fake-3", real.id]);
  });

  it("Gmail から取り直した実メール（isMe が無く SENT ラベルだけ）でも仮 ID を除く", () => {
    const fake = mail({ id: "fake-4", isMe: true, accountId: "user@example.com", to: "b@example.com", subject: "s", date: "2026-01-01T00:01:00Z" });
    const fetched = mail({ id: "18c2f0a1b2c3d4e6", accountId: "user@example.com", to: "b@example.com", subject: "s", labelIds: ["SENT"], date: "2026-01-01T00:01:00Z" });
    expect(reconcileFakeSentEmails([fake, fetched]).map(e => e.id)).toEqual([fetched.id]);
  });
});

describe("parseAddressSet / sameAddressSet", () => {
  it("名前付き・大文字・空の項目を正規化する", () => {
    expect([...parseAddressSet("Taro <A@Example.com>, b@example.com ,")]).toEqual(["a@example.com", "b@example.com"]);
    expect(parseAddressSet("").size).toBe(0);
  });

  it("同じ集合だけ true。空どうしは false", () => {
    expect(sameAddressSet(parseAddressSet("a@example.com, b@example.com"), parseAddressSet("B@example.com, a@example.com"))).toBe(true);
    expect(sameAddressSet(parseAddressSet("a@example.com"), parseAddressSet("a@example.com, b@example.com"))).toBe(false);
    expect(sameAddressSet(new Set(), new Set())).toBe(false);
  });
});

describe("countOccurrences", () => {
  it("大文字小文字を無視し、重ならずに数える", () => {
    expect(countOccurrences("Abc abc ABC", "abc")).toBe(3);
    expect(countOccurrences("aaaa", "aa")).toBe(2);
    expect(countOccurrences("abc", "")).toBe(0);
    expect(countOccurrences("", "a")).toBe(0);
  });
});

describe("restorableSelectionMode", () => {
  it("有効な選択モードはそのまま復元する", () => {
    expect(restorableSelectionMode("chat_select")).toBe("chat_select");
    expect(restorableSelectionMode("msg_move")).toBe("msg_move");
    expect(restorableSelectionMode("chat_move")).toBe("chat_move");
    expect(restorableSelectionMode("chat_archive")).toBe("chat_archive");
  });
  it("消した値・知らない値・none・文字列以外は復元しない", () => {
    expect(restorableSelectionMode("chat_reset")).toBeNull();
    expect(restorableSelectionMode("msg_reset")).toBeNull();
    expect(restorableSelectionMode("unknown")).toBeNull();
    expect(restorableSelectionMode("none")).toBeNull();
    expect(restorableSelectionMode("")).toBeNull();
    expect(restorableSelectionMode("toString")).toBeNull();
    expect(restorableSelectionMode(null)).toBeNull();
    expect(restorableSelectionMode(1)).toBeNull();
  });
});

describe("shouldCloseChatOnPop（スマホで戻ったらチャットを閉じるか）", () => {
  it("#chat でない履歴へ戻ったら閉じる", () => {
    expect(shouldCloseChatOnPop(null, "", "room-a")).toBe(true);
    expect(shouldCloseChatOnPop({ action: "modal" }, "", "room-a")).toBe(true);
  });
  it("戻った先が別のチャットの履歴でも閉じ、画面が変わらない1回にしない", () => {
    expect(shouldCloseChatOnPop({ chat: "room-a" }, "#chat", "room-b")).toBe(true);
    expect(shouldCloseChatOnPop({ chat: "room-a" }, "#chat", null)).toBe(true);
  });
  it("同じチャット・検索バー・選択モード・モーダルの履歴では閉じない", () => {
    expect(shouldCloseChatOnPop({ chat: "room-a" }, "#chat", "room-a")).toBe(false);
    expect(shouldCloseChatOnPop({ action: "findbar" }, "#chat", "room-a")).toBe(false);
    expect(shouldCloseChatOnPop({ action: "select" }, "#chat", "room-a")).toBe(false);
    expect(shouldCloseChatOnPop({ action: "modal" }, "#chat", "room-a")).toBe(false);
    expect(shouldCloseChatOnPop(null, "#chat", "room-a")).toBe(false);
  });
});

describe("modalAfterPop（戻ったあとのモーダル）・設定の画面の履歴", () => {
  const settings = (stack: SettingsPage[]): NonNullable<ModalState> => ({ type: "settings", targetMode: "all_chats", targets: [], settingsStack: stack });
  const deep: SettingsPage[] = [{ page: "root" }, { page: "filter", account: "a@example.com", step: "list" }, { page: "filter", account: "a@example.com", step: "orList" }, { page: "filter", account: "a@example.com", step: "action" }];
  it("履歴の深さ：設定を開いた履歴・メニューの履歴は 0、設定の外は -1", () => {
    expect(settingsDepthOf({ action: "modal", settingsDepth: 3 })).toBe(3);
    expect(settingsDepthOf({ action: "modal" })).toBe(0);
    expect(settingsDepthOf({ action: "menu" })).toBe(0);
    expect(settingsDepthOf({ action: "modal", settingsDepth: -1 })).toBe(0);
    expect(settingsDepthOf({ action: "modal", settingsDepth: 1.5 })).toBe(0);
    expect(settingsDepthOf({ chat: "x" })).toBe(-1);
    expect(settingsDepthOf({ action: "select" })).toBe(-1);
    expect(settingsDepthOf(null)).toBe(-1);
  });
  it("ブラウザの戻るは ← と同じ：戻った先の深さまで設定の画面を戻す（go(-n) で何段も戻っても1回で揃う）", () => {
    expect(modalAfterPop(settings(deep), { action: "modal", settingsDepth: 2 })).toEqual(settings(deep.slice(0, 3)));
    expect(modalAfterPop(settings(deep), { action: "modal", settingsDepth: 1 })).toEqual(settings(deep.slice(0, 2)));
    expect(modalAfterPop(settings(deep), { action: "modal" })).toEqual(settings([{ page: "root" }]));
    // ナビバーで出し直している途中（まだ積んでいない残りがある）に戻ったら、残りは捨てる（lib/navTabHistory.ts）
    expect(modalAfterPop({ ...settings(deep.slice(0, 2)), settingsPending: deep.slice(2) }, { action: "modal" })?.settingsPending).toBeUndefined();
    // 画面の積み重ねが無い（開いたばかり）なら最初の画面
    expect(modalAfterPop({ type: "settings", targetMode: "all_chats", targets: [] }, { action: "modal" })).toEqual(settings([{ page: "root" }]));
  });
  it("設定の最初の画面より前へ戻ったら閉じる（× は設定を開く前の履歴まで一度に戻る）", () => {
    expect(modalAfterPop(settings(deep), null)).toBeNull();
    expect(modalAfterPop(settings(deep), { chat: "room" })).toBeNull();
  });
  it("復元した設定は画面の積み重ねの分だけ履歴を積み直し、復元前の古い履歴へ戻っても再び開かない", () => {
    const restored = restoredModalHistory(settings(deep), "sid-1");
    expect(restored.entries).toEqual([0, 1, 2, 3].map(depth => ({ action: "modal", page: "settings", settingsDepth: depth, sid: "sid-1" })));
    expect(restored.modal).toEqual({ ...settings(deep), historySid: "sid-1" });
    // 積み直した履歴の中では ← と同じに戻る
    expect(modalAfterPop(restored.modal, { action: "modal", settingsDepth: 2, sid: "sid-1" })).toEqual({ ...settings(deep.slice(0, 3)), historySid: "sid-1" });
    // 復元前の古い履歴（印が無い・違う）に着いたら閉じたまま
    expect(modalAfterPop(restored.modal, { action: "modal", settingsDepth: 0 })).toBeNull();
    expect(modalAfterPop(restored.modal, { action: "menu" })).toBeNull();
    expect(modalAfterPop(restored.modal, { action: "modal", settingsDepth: 1, sid: "old" })).toBeNull();
  });
  it("リロード後の履歴の記録が同じ画面なら履歴を積み足さず、戻るで1つ前の画面へ戻る", () => {
    const sRestored = restoredModalHistory(settings(deep), "sid-1", { action: "modal", page: "settings", settingsDepth: 3 });
    expect(sRestored).toEqual({ modal: { ...settings(deep), historySid: undefined }, entries: [] });
    expect(modalAfterPop(sRestored.modal, { action: "modal", page: "search" })).toMatchObject({ type: "search" });
    expect(modalAfterPop(sRestored.modal, {})).toBeNull();
    const search: ModalState = { type: "search", targetMode: "all_chats", targets: [] };
    expect(restoredModalHistory(search, "sid-1", { action: "modal", page: "search" })).toEqual({ modal: search, entries: [] });
    // 深さや種類が合わなければ従来どおり積み直す
    expect(restoredModalHistory(settings(deep), "sid-1", { action: "modal", page: "settings", settingsDepth: 1 }).entries).toHaveLength(4);
    expect(restoredModalHistory(search, "sid-1", { action: "modal", page: "settings", settingsDepth: 0 }).entries).toHaveLength(1);
  });
  it("復元した設定以外のモーダルは履歴を1つ積み直す。モーダルが無ければ積まない", () => {
    const search: ModalState = { type: "search", targetMode: "all_chats", targets: [] };
    expect(restoredModalHistory(search, "sid-1")).toEqual({ modal: search, entries: [{ action: "modal", sid: "sid-1", page: "search" }] });
    expect(restoredModalHistory(null, "sid-1")).toEqual({ modal: null, entries: [] });
    // 積み重ねが無い設定は最初の画面の分だけ
    expect(restoredModalHistory({ type: "settings", targetMode: "all_chats", targets: [] }, "sid-1").entries)
      .toEqual([{ action: "modal", page: "settings", settingsDepth: 0, sid: "sid-1" }]);
  });
  it("検索・設定以外のモーダルは、今の記録が開いたときの { action: \"modal\" } なら積み足さず、戻る1回で閉じる", () => {
    const compose: ModalState = { type: "compose_new_chat", targetMode: "current_chat", targets: [] };
    const reused = restoredModalHistory(compose, "sid-1", { action: "modal", __NA: true });
    expect(reused).toEqual({ modal: compose, entries: [] });
    expect(modalAfterPop(reused.modal, { chat: "room" })).toBeNull();
    // 記録がモーダルでない・検索や設定の画面の記録なら従来どおり1つ積む
    expect(restoredModalHistory(compose, "sid-1", { chat: "room" }).entries).toEqual([{ action: "modal", sid: "sid-1" }]);
    expect(restoredModalHistory(compose, "sid-1", { action: "modal", page: "settings", settingsDepth: 0 }).entries).toHaveLength(1);
    expect(restoredModalHistory(compose, "sid-1", { action: "menu" }).entries).toHaveLength(1);
  });
  it("リロード後に画面へ戻らない記録（メニュー・シート・検索結果・検索バー）だけを古い記録とみなす", () => {
    expect(isStaleAfterReload({ action: "menu" })).toBe(true);
    expect(isStaleAfterReload({ action: "findbar", __NA: true })).toBe(true);
    expect(isStaleAfterReload({ action: "modal", page: "settings", settingsDepth: 1 })).toBe(false);
    expect(isStaleAfterReload({ action: "modal" })).toBe(false);
    expect(isStaleAfterReload({ action: "select" })).toBe(false);
    expect(isStaleAfterReload({ chat: "room" })).toBe(false);
    expect(isStaleAfterReload({})).toBe(false);
    expect(isStaleAfterReload(null)).toBe(false);
    expect(isStaleAfterReload("menu")).toBe(false);
  });
  it("シートを開いたままリロード → 古い記録を戻ってから復元すると、設定は積み直さず戻るで1つ前の画面へ", () => {
    // 履歴 [ホーム, 設定0, 設定1, シート]。シートの記録を戻った先（設定1）で復元する
    const stack: SettingsPage[] = [{ page: "root" }, { page: "tabs" }];
    const restored = restoredModalHistory(settings(stack), "sid-1", { action: "modal", page: "settings", settingsDepth: 1 });
    expect(restored.entries).toEqual([]);
    expect(modalAfterPop(restored.modal, { action: "modal", page: "settings", settingsDepth: 0 })).toMatchObject({ settingsStack: [{ page: "root" }] });
  });
  it("新しいUIでナビバーから検索⇄設定を切り替えた履歴へ戻ったら、前の画面に戻る", () => {
    const search: ModalState = { type: "search", targetMode: "all_chats", targets: [], settingsStack: deep, navDepth: 2 };
    expect(modalAfterPop(search, { action: "modal", page: "settings", settingsDepth: 3 }))
      .toEqual({ type: "settings", targetMode: "all_chats", targets: [], settingsStack: deep, navDepth: 1 });
    expect(modalAfterPop({ ...settings(deep), navDepth: 2 }, { action: "modal", page: "search" }))
      .toEqual({ type: "search", targetMode: "all_chats", targets: [], navDepth: 1 });
  });
  it("ナビバーで開き直した深い画面から戻って最初の画面の記録が読み飛ばされ、設定の外に着いたら、1つ手前の画面の記録まで進み直す", () => {
    // 「操作」→ホーム→設定：[ホーム, 設定(0), 操作(1)] の 操作 から戻ってホームに着いた → 1つ進んで設定(0)
    const reopened = { ...settings([{ page: "root" }, { page: "operation" }]), navDepth: 1 };
    expect(skippedSettingsForward(reopened, null)).toBe(1);
    expect(skippedSettingsForward(reopened, { chat: "room" })).toBe(1);
    // 4画面の深さからホームに着いた → 3つ進んで深さ2の記録へ（着いた先の popstate で modalAfterPop が揃える）
    expect(skippedSettingsForward({ ...settings(deep), navDepth: 1 }, {})).toBe(3);
    expect(modalAfterPop({ ...settings(deep), navDepth: 1 }, { action: "modal", page: "settings", settingsDepth: 2 })).toEqual({ ...settings(deep.slice(0, 3)), navDepth: 1 });
  });
  it("読み飛ばしでないとき（設定の中の記録・最初の画面・ナビバー以外で開いた・復元した設定・設定以外）は進み直さない", () => {
    const reopened = { ...settings([{ page: "root" }, { page: "operation" }]), navDepth: 1 };
    expect(skippedSettingsForward(reopened, { action: "modal", page: "settings", settingsDepth: 0 })).toBe(0);
    expect(skippedSettingsForward(reopened, { action: "menu" })).toBe(0);
    expect(skippedSettingsForward({ ...settings([{ page: "root" }]), navDepth: 1 }, null)).toBe(0);
    expect(skippedSettingsForward({ type: "settings", targetMode: "all_chats", targets: [], navDepth: 1 }, null)).toBe(0);
    expect(skippedSettingsForward(settings(deep), null)).toBe(0);
    expect(skippedSettingsForward({ ...settings(deep), navDepth: 1, historySid: "sid-1" }, null)).toBe(0);
    expect(skippedSettingsForward({ type: "search", targetMode: "all_chats", targets: [], navDepth: 1 }, null)).toBe(0);
    expect(skippedSettingsForward(null, null)).toBe(0);
  });
  it("設定以外のモーダルは戻ったら閉じる", () => {
    expect(modalAfterPop({ type: "search", targetMode: "all_chats", targets: [] }, { action: "modal" })).toBeNull();
    expect(modalAfterPop({ type: "account_menu", targetMode: "all_chats", targets: [] }, { action: "modal", settingsDepth: 1 })).toBeNull();
    expect(modalAfterPop(null, { action: "modal" })).toBeNull();
  });
});
