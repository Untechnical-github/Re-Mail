import { describe, expect, it } from "vitest";
import { chatEntry, canStepBackFrom } from "./chatExitHistory";
import { BASE_ENTRY, TOP_ENTRY, isAppEntry, isBaseEntry, isHistoryLoad, isOrphanEntry, shouldRestoreModal, startupBaseOps } from "./historyBase";
import { isStaleAfterReload, shouldCloseChatOnPop } from "./mailAppHelpers";
import { pcChatOpenOp } from "./pcChatHistory";

const room = "user@example.com";

describe("isAppEntry", () => {
  it("記録なし・Next.js の項目だけはアプリの記録ではない", () => {
    expect(isAppEntry(null)).toBe(false);
    expect(isAppEntry(undefined)).toBe(false);
    expect(isAppEntry({})).toBe(false);
    expect(isAppEntry({ __NA: true, __PRIVATE_NEXTJS_INTERNALS_TREE: [] })).toBe(false);
  });

  it("アプリが書いた記録", () => {
    expect(isAppEntry(BASE_ENTRY)).toBe(true);
    expect(isAppEntry(TOP_ENTRY)).toBe(true);
    expect(isAppEntry({ __NA: true, chat: room })).toBe(true);
    expect(isAppEntry({ action: "modal" })).toBe(true);
  });
});

describe("startupBaseOps", () => {
  it("履歴から開いたホーム：土台に置き換えて上にホームの記録を積む", () => {
    expect(startupBaseOps(null, false, null, "", true)).toEqual({ replaceBase: true, push: { state: { ...TOP_ENTRY }, keepHash: true } });
    expect(startupBaseOps({ __NA: true }, false, { __NA: true }, "", true)).toEqual({ replaceBase: true, push: { state: { ...TOP_ENTRY }, keepHash: true } });
  });

  it("起動の間にスマホでチャットの記録に揃えた #chat：土台の上に積んだ印を付けて積み直す（「＜」で土台へ戻れる）", () => {
    const ops = startupBaseOps(null, false, { __NA: true, chat: room }, "#chat", true);
    expect(ops).toEqual({ replaceBase: true, push: { state: { chat: room, stacked: true }, keepHash: true } });
    expect(canStepBackFrom(ops.push?.state)).toBe(true);
  });

  it("チャットの記録の無い #chat：土台だけ（チャットの記録はアプリが積む）", () => {
    expect(startupBaseOps(null, false, null, "#chat", true)).toEqual({ replaceBase: true, push: null });
  });

  it("起動の間にアプリが記録を積んだ：下の印の無い記録が土台の代わりなので積まない", () => {
    expect(startupBaseOps(null, true, chatEntry(room), "#chat", true)).toEqual({ replaceBase: false, push: null });
  });

  it("アプリの記録で起動した（リロード・戻る／進む）：積まない", () => {
    expect(startupBaseOps(TOP_ENTRY, false, TOP_ENTRY, "", true)).toEqual({ replaceBase: false, push: null });
    expect(startupBaseOps(chatEntry(room), false, chatEntry(room), "#chat", true)).toEqual({ replaceBase: false, push: null });
    expect(startupBaseOps({ action: "modal", page: "settings", settingsDepth: 0 }, false, { action: "modal" }, "", true)).toEqual({ replaceBase: false, push: null });
  });

  it("土台でリロードした：置き換えずに上にホームの記録を積む（リロードを繰り返しても土台は増えない）", () => {
    expect(startupBaseOps(BASE_ENTRY, false, BASE_ENTRY, "", true)).toEqual({ replaceBase: false, push: { state: { ...TOP_ENTRY }, keepHash: false } });
    expect(startupBaseOps(TOP_ENTRY, false, TOP_ENTRY, "", true)).toEqual({ replaceBase: false, push: null });
  });
});

describe("新しく開いたのに閉じる前の記録が残っている（同じタブで履歴から開き直した。navigate）", () => {
  const settings = { action: "modal", page: "settings", settingsDepth: 0, sid: "s1" };

  it("設定・検索・メニューの記録：土台に置き換えて上にホームの記録を積む（その上に復元がモーダルを積む）", () => {
    expect(startupBaseOps(settings, false, settings, "", false)).toEqual({ replaceBase: true, push: { state: { ...TOP_ENTRY }, keepHash: true } });
    expect(startupBaseOps({ action: "modal", page: "search" }, false, { action: "modal", page: "search" }, "", false)).toEqual({ replaceBase: true, push: { state: { ...TOP_ENTRY }, keepHash: true } });
    expect(startupBaseOps({ action: "menu" }, false, { action: "menu" }, "", false)).toEqual({ replaceBase: true, push: { state: { ...TOP_ENTRY }, keepHash: true } });
  });

  it("ホームの記録・土台の上に積んだホームの記録：土台に置き換えて積み直す", () => {
    expect(startupBaseOps(TOP_ENTRY, false, TOP_ENTRY, "", false)).toEqual({ replaceBase: true, push: { state: { ...TOP_ENTRY }, keepHash: true } });
    expect(startupBaseOps({ remailTop: true, __NA: true }, false, { remailTop: true, __NA: true }, "", false)).toEqual({ replaceBase: true, push: { state: { ...TOP_ENTRY }, keepHash: true } });
  });

  it("チャットの記録：土台の上に積んだ印を付けて積み直す（「＜」とブラウザの戻るが同じ一覧へ）", () => {
    const ops = startupBaseOps(chatEntry(room), false, chatEntry(room), "#chat", false);
    expect(ops).toEqual({ replaceBase: true, push: { state: { chat: room, stacked: true }, keepHash: true } });
    expect(canStepBackFrom(ops.push?.state)).toBe(true);
  });

  it("下に何も無い記録か（リロード・戻る／進むのアプリの記録・アプリの印の無い記録は違う）", () => {
    expect(isOrphanEntry(settings, false)).toBe(true);
    expect(isOrphanEntry({ action: "menu" }, false)).toBe(true);
    expect(isOrphanEntry(settings, true)).toBe(false);
    expect(isOrphanEntry(null, false)).toBe(false);
    expect(isOrphanEntry({ __NA: true }, false)).toBe(false);
  });

  it("土台の記録で新しく開いた：上にホームの記録だけ積む", () => {
    expect(startupBaseOps(BASE_ENTRY, false, BASE_ENTRY, "", false)).toEqual({ replaceBase: false, push: { state: { ...TOP_ENTRY }, keepHash: false } });
  });
});

describe("isHistoryLoad（PerformanceNavigationTiming の type）", () => {
  it("リロード・戻る／進むは true（アプリの記録なら土台は下にある）", () => {
    expect(isHistoryLoad([{ type: "reload" }])).toBe(true);
    expect(isHistoryLoad([{ type: "back_forward" }])).toBe(true);
  });

  it("新しく開いた・先読み・読めないときは false（積む側に倒す）", () => {
    expect(isHistoryLoad([{ type: "navigate" }])).toBe(false);
    expect(isHistoryLoad([{ type: "prerender" }])).toBe(false);
    expect(isHistoryLoad([])).toBe(false);
    expect(isHistoryLoad(null)).toBe(false);
    expect(isHistoryLoad(undefined)).toBe(false);
    expect(isHistoryLoad([null])).toBe(false);
    expect(isHistoryLoad([{}])).toBe(false);
    expect(isHistoryLoad([{ type: 1 }])).toBe(false);
  });

  it("新しく開いたら設定・検索・チャット・ホームのどれでも土台を積み、リロード・戻る／進むでは重ねない", () => {
    const states: unknown[] = [{ action: "modal", page: "settings", settingsDepth: 0 }, { action: "modal", page: "search" }, chatEntry(room), TOP_ENTRY, null];
    for (const st of states) {
      const fresh = startupBaseOps(st, false, st, typeof (st as { chat?: unknown } | null)?.chat === "string" ? "#chat" : "", isHistoryLoad([{ type: "navigate" }]));
      expect(fresh.replaceBase).toBe(true);
      for (const type of ["reload", "back_forward"]) {
        const again = startupBaseOps(st, false, st, "", isHistoryLoad([{ type }]));
        expect(again.replaceBase).toBe(st === null);
      }
    }
  });
});

describe("土台・ホームの記録と既存の戻る", () => {
  it("土台へ戻るとチャットを閉じる（スマホ）・画面に戻らない記録ではない", () => {
    expect(isBaseEntry(BASE_ENTRY)).toBe(true);
    expect(shouldCloseChatOnPop(BASE_ENTRY, "", room)).toBe(true);
    expect(isStaleAfterReload(BASE_ENTRY)).toBe(false);
    expect(isStaleAfterReload(TOP_ENTRY)).toBe(false);
  });

  it("PC：土台・ホームの記録の上ではホームと同じにチャットの記録を積む", () => {
    expect(pcChatOpenOp(BASE_ENTRY, "")).toBe("push");
    expect(pcChatOpenOp(TOP_ENTRY, "")).toBe("push");
  });

  it("ホームの記録はチャットの中の記録ではない（「＜」はここで止まる）", () => {
    expect(canStepBackFrom(TOP_ENTRY)).toBe(false);
    expect(canStepBackFrom(BASE_ENTRY)).toBe(false);
  });
});

describe("shouldRestoreModal（保存したモーダルを戻すか）", () => {
  it("リロード・戻る／進むは戻し、新しく開いたときは戻さない", () => {
    expect(shouldRestoreModal(isHistoryLoad([{ type: "reload" }]))).toBe(true);
    expect(shouldRestoreModal(isHistoryLoad([{ type: "back_forward" }]))).toBe(true);
    expect(shouldRestoreModal(isHistoryLoad([{ type: "navigate" }]))).toBe(false);
    expect(shouldRestoreModal(isHistoryLoad([]))).toBe(false);
  });
});
