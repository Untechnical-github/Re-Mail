import { describe, expect, it } from "vitest";
import { chatEntry, canStepBackFrom } from "./chatExitHistory";
import { BASE_ENTRY, TOP_ENTRY, isAppEntry, isBaseEntry, startupBaseOps } from "./historyBase";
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
    expect(startupBaseOps(null, false, null, "")).toEqual({ replaceBase: true, push: { state: { ...TOP_ENTRY }, keepHash: true } });
    expect(startupBaseOps({ __NA: true }, false, { __NA: true }, "")).toEqual({ replaceBase: true, push: { state: { ...TOP_ENTRY }, keepHash: true } });
  });

  it("起動の間にスマホでチャットの記録に揃えた #chat：土台の上に積んだ印を付けて積み直す（「＜」で土台へ戻れる）", () => {
    const ops = startupBaseOps(null, false, { __NA: true, chat: room }, "#chat");
    expect(ops).toEqual({ replaceBase: true, push: { state: { chat: room, stacked: true }, keepHash: true } });
    expect(canStepBackFrom(ops.push?.state)).toBe(true);
  });

  it("チャットの記録の無い #chat：土台だけ（チャットの記録はアプリが積む）", () => {
    expect(startupBaseOps(null, false, null, "#chat")).toEqual({ replaceBase: true, push: null });
  });

  it("起動の間にアプリが記録を積んだ：下の印の無い記録が土台の代わりなので積まない", () => {
    expect(startupBaseOps(null, true, chatEntry(room), "#chat")).toEqual({ replaceBase: false, push: null });
  });

  it("アプリの記録で起動した（リロード・戻る／進む）：積まない", () => {
    expect(startupBaseOps(TOP_ENTRY, false, TOP_ENTRY, "")).toEqual({ replaceBase: false, push: null });
    expect(startupBaseOps(chatEntry(room), false, chatEntry(room), "#chat")).toEqual({ replaceBase: false, push: null });
    expect(startupBaseOps({ action: "modal", page: "settings", settingsDepth: 0 }, false, { action: "modal" }, "")).toEqual({ replaceBase: false, push: null });
  });

  it("土台でリロードした：置き換えずに上にホームの記録を積む（リロードを繰り返しても土台は増えない）", () => {
    expect(startupBaseOps(BASE_ENTRY, false, BASE_ENTRY, "")).toEqual({ replaceBase: false, push: { state: { ...TOP_ENTRY }, keepHash: false } });
    expect(startupBaseOps(TOP_ENTRY, false, TOP_ENTRY, "")).toEqual({ replaceBase: false, push: null });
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
