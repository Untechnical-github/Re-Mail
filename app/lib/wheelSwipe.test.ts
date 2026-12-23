import { describe, expect, it } from "vitest";
import { addWheel, blocksBrowser, isTrackpadSlide, startWheelSlide, WHEEL_SLIDE_END_MS } from "./wheelSwipe";
import { readFileSync } from "node:fs";
import { MOUSE_QUERY } from "./selectionInput";

const wheel = (o: Partial<{ ctrlKey: boolean; shiftKey: boolean; metaKey: boolean; deltaMode: number; deltaX: number; deltaY: number }> = {}) =>
  ({ ctrlKey: false, shiftKey: false, metaKey: false, deltaMode: 0, deltaX: 5, deltaY: 0, ...o });

describe("isTrackpadSlide", () => {
  it("ピクセル単位の修飾キーなしの wheel は2本指スライドとして扱う", () => {
    expect(isTrackpadSlide(wheel())).toBe(true);
    expect(isTrackpadSlide(wheel({ deltaX: 0, deltaY: -3 }))).toBe(true);
  });
  it("ピンチ（ctrl）・Shift＋ホイール・⌘・行やページ単位の wheel は扱わない", () => {
    expect(isTrackpadSlide(wheel({ ctrlKey: true }))).toBe(false);
    expect(isTrackpadSlide(wheel({ shiftKey: true }))).toBe(false);
    expect(isTrackpadSlide(wheel({ metaKey: true }))).toBe(false);
    expect(isTrackpadSlide(wheel({ deltaMode: 1 }))).toBe(false);
    expect(isTrackpadSlide(wheel({ deltaMode: 2 }))).toBe(false);
  });
  it("数でない移動量は扱わない", () => {
    expect(isTrackpadSlide(wheel({ deltaX: NaN }))).toBe(false);
    expect(isTrackpadSlide(wheel({ deltaY: Infinity }))).toBe(false);
  });
});

describe("addWheel", () => {
  it("中身を右へ送る wheel（deltaX が正）は、指を左へ動かした（dx が負）とみなし、始めた位置からの移動量を足していく", () => {
    let s = startWheelSlide(100, 200);
    s = addWheel(s, 4, 0);
    s = addWheel(s, 8, 1);
    expect(s).toMatchObject({ x: 100, y: 200, dx: -12, dy: -1 });
  });
  it("横か縦かは指と同じしきい値（10px）で決め、決まるまでは null", () => {
    let s = addWheel(startWheelSlide(0, 0), 9, 0);
    expect(s.axis).toBeNull();
    s = addWheel(s, 1, 0);
    expect(s.axis).toBe("x");
    expect(addWheel(startWheelSlide(0, 0), 3, -10).axis).toBe("y");
  });
  it("一度決まった向きは、あとで逆の向きが大きくなっても変えない", () => {
    let s = addWheel(startWheelSlide(0, 0), 0, 12);
    expect(s.axis).toBe("y");
    s = addWheel(s, 100, 0);
    expect(s.axis).toBe("y");
  });
  it("右へのスライド（deltaX が負）は dx が正", () => {
    expect(addWheel(startWheelSlide(0, 0), -15, 0)).toMatchObject({ dx: 15, axis: "x" });
  });
});

describe("blocksBrowser", () => {
  it("横に決まったら、縦向きの wheel が混ざっても止める", () => {
    const s = addWheel(startWheelSlide(0, 0), 20, 0);
    expect(blocksBrowser(s, 0, 3)).toBe(true);
  });
  it("縦に決まったら止めない（普通にスクロールする）", () => {
    const s = addWheel(startWheelSlide(0, 0), 0, 20);
    expect(blocksBrowser(s, 5, 0)).toBe(false);
  });
  it("決まるまでは、横向きのほうが大きい wheel だけ止める（同じ大きさは止めない）", () => {
    const s = addWheel(startWheelSlide(0, 0), 2, 1);
    expect(blocksBrowser(s, 2, 1)).toBe(true);
    expect(blocksBrowser(s, 1, 2)).toBe(false);
    expect(blocksBrowser(s, 2, -2)).toBe(false);
  });
});

it("離したとみなす間は、慣性の wheel（約16ms おき）より長く、止めてから決まるまで待たせすぎない", () => {
  expect(WHEEL_SLIDE_END_MS).toBeGreaterThan(50);
  expect(WHEEL_SLIDE_END_MS).toBeLessThanOrEqual(200);
});

describe("マウスのある端末ではブラウザの2本指の戻る・進むを止めない（2026-12-23 17:03 本人報告）", () => {
  it("globals.css：(any-pointer: fine) で文書と overscroll-contain の枠の横を auto に戻す（縦は止めたまま）", () => {
    const css = readFileSync("app/globals.css", "utf8");
    const block = css.match(/@media \(any-pointer: fine\) \{\s*html, \.overscroll-contain \{\s*overscroll-behavior-x: auto;\s*\}\s*\}/);
    expect(block).not.toBeNull();
    expect(MOUSE_QUERY).toBe("(any-pointer: fine)");
    expect(css).toMatch(/html \{\s*overscroll-behavior: none;\s*\}/);
  });
  it("入力欄の iframe も、マウスのある端末では横を auto にする", () => {
    const src = readFileSync("app/lib/composeEditor.ts", "utf8");
    expect(src).toContain('if (window.matchMedia?.(MOUSE_QUERY).matches) doc.documentElement.style.overscrollBehaviorX = "auto";');
  });
});
