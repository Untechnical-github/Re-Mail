import { afterEach, describe, expect, it, vi } from "vitest";
import { matchesMouse, MOUSE_QUERY, selectionInput } from "./selectionInput";

describe("selectionInput（選択の仕組みはマウスの有無で決める）", () => {
  it("マウスがあればチェックだけ、長押し・アバターのチェックは使わない", () => {
    expect(selectionInput(true)).toEqual({ checkbox: true, longPress: false, avatarCheck: false });
  });
  it("マウスが無ければ（スマホ・タブレット）長押しとアバターのチェック、左のチェックは出さない", () => {
    expect(selectionInput(false)).toEqual({ checkbox: false, longPress: true, avatarCheck: true });
  });
  it("チェックと長押しはどちらか一方だけになる", () => {
    for (const m of [true, false]) {
      const s = selectionInput(m);
      expect(s.checkbox).not.toBe(s.longPress);
      expect(s.avatarCheck).toBe(s.longPress);
    }
  });
});

describe("matchesMouse", () => {
  afterEach(() => vi.unstubAllGlobals());
  it("どれか1つでもマウス等の細かいポインタがあれば true（any-pointer: fine を見る）", () => {
    expect(MOUSE_QUERY).toBe("(any-pointer: fine)");
    const matchMedia = vi.fn((q: string) => ({ matches: q === MOUSE_QUERY }));
    vi.stubGlobal("window", { matchMedia });
    expect(matchesMouse()).toBe(true);
    expect(matchMedia).toHaveBeenCalledWith(MOUSE_QUERY);
    vi.stubGlobal("window", { matchMedia: () => ({ matches: false }) });
    expect(matchesMouse()).toBe(false);
  });
  it("matchMedia の無いところでは false", () => {
    vi.stubGlobal("window", {});
    expect(matchesMouse()).toBe(false);
  });
});
