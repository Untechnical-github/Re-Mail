import { describe, it, expect } from "vitest";
import { changedPrefItems, prefsResetPatch } from "./prefsReset";
import { sanitizeUiPrefs } from "./uiPrefs";

const ids = (p: Parameters<typeof changedPrefItems>[0]) => changedPrefItems(p).map(i => i.id);

describe("changedPrefItems", () => {
  it("何も保存していなければ空", () => {
    expect(changedPrefItems({})).toEqual([]);
  });
  it("既定と同じ値・空のリストは変えていない扱い", () => {
    expect(ids({ chatSort: "date", theme: "auto", starBand: true, chatUnreadCount: true, unreadBold: true, unreadAccent: false, hiddenAccountTabs: [], swipeChatRight: "archive", swipeChatLeft: "archive", talkSwipe: "chat", swipeMsgRight: "none", swipeMsgLeft: "reply" })).toEqual([]);
  });
  it("既定から変えたものだけを画面の順に出す", () => {
    expect(ids({ theme: "dark", chatSort: "unread", starBand: false, enterToSend: true })).toEqual(["chatSort", "starBand", "enterToSend", "theme"]);
  });
  it("メッセージのジェスチャーは右・左へスライドと別の項目", () => {
    expect(ids({ inviteCard: "direct" })).toEqual([]);
    expect(ids({ inviteCard: "tap" })).toEqual(["inviteCard"]);
    expect(ids({ media: "direct" })).toEqual([]);
    expect(ids({ media: "tap" })).toEqual(["media"]);
    expect(ids({ talkSwipe: "message", swipeMsgRight: "star", swipeMsgLeft: "delete" })).toEqual(["talkSwipe", "swipeMsgRight", "swipeMsgLeft"]);
  });
  it("同じ行の設定（未読の見せ方）は片方だけ変えても1項目", () => {
    expect(ids({ unreadAccent: true })).toEqual(["unreadStyle"]);
    expect(ids({ talkUnreadBold: false, talkUnreadAccent: true })).toEqual(["talkUnreadStyle"]);
  });
  it("リストの設定は1つでもあれば変えた扱い", () => {
    expect(ids({ hiddenSenderAddresses: ["a@example.com b@example.com"], kindTabOrder: ["archive"] })).toEqual(["kindTabOrder", "hiddenSenderAddresses"]);
  });
});

describe("prefsResetPatch", () => {
  it("選んだ項目の保存値を消し、ほかは残す", () => {
    const prev = sanitizeUiPrefs({ theme: "dark", fontSize: "large", unreadBold: false, unreadAccent: true, enterToSend: true });
    const next = sanitizeUiPrefs({ ...prev, ...prefsResetPatch(["theme", "unreadStyle"]) });
    expect(next).toEqual({ fontSize: "large", enterToSend: true });
    expect(changedPrefItems(next).map(i => i.id)).toEqual(["enterToSend", "fontSize"]);
  });
  it("空・知らない id は何も変えない", () => {
    expect(prefsResetPatch([])).toEqual({});
    expect(prefsResetPatch(["unknown", "pin:chat:x"])).toEqual({});
  });
});
