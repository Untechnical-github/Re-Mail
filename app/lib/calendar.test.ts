import { describe, expect, it } from "vitest";
import { addDays, addMonths, daysInMonth, displayDate, formatDateInput, inRange, isCalendarKey, monthGrid, moveDate, parseDateInput, shiftMonth, todayInput } from "./calendar";

describe("parseDateInput / formatDateInput", () => {
  it("実在する日だけ読む", () => {
    expect(parseDateInput("2026-12-14")).toEqual({ y: 2026, m: 12, d: 14 });
    expect(parseDateInput("2024-02-29")).toEqual({ y: 2024, m: 2, d: 29 });
    expect(parseDateInput("2026-02-29")).toBeNull();
    expect(parseDateInput("2026-13-01")).toBeNull();
    expect(parseDateInput("2026-00-10")).toBeNull();
    expect(parseDateInput("2026-04-31")).toBeNull();
    expect(parseDateInput("2026-1-1")).toBeNull();
    expect(parseDateInput(" 2026-01-01")).toBeNull();
    expect(parseDateInput("")).toBeNull();
    expect(parseDateInput("0000-01-01")).toBeNull();
  });
  it("書き戻すと元の文字列になる", () => {
    for (const s of ["2026-12-14", "2000-01-01", "0999-05-09"]) expect(formatDateInput(parseDateInput(s)!)).toBe(s);
  });
  it("今日は端末の日付", () => {
    expect(todayInput(new Date(2026, 0, 5, 23, 59))).toBe("2026-01-05");
  });
  it("表示は和文、読めない値は空", () => {
    expect(displayDate("2026-12-04")).toBe("2026年12月4日");
    expect(displayDate("x")).toBe("");
  });
});

describe("月の計算", () => {
  it("月末・うるう年", () => {
    expect(daysInMonth(2024, 2)).toBe(29);
    expect(daysInMonth(2026, 2)).toBe(28);
    expect(daysInMonth(2026, 12)).toBe(31);
  });
  it("shiftMonth は年をまたぐ", () => {
    expect(shiftMonth(2026, 12, 1)).toEqual({ y: 2027, m: 1 });
    expect(shiftMonth(2026, 1, -1)).toEqual({ y: 2025, m: 12 });
    expect(shiftMonth(2026, 6, -18)).toEqual({ y: 2024, m: 12 });
    expect(shiftMonth(2026, 6, 0)).toEqual({ y: 2026, m: 6 });
  });
  it("addMonths は月末に丸める", () => {
    expect(addMonths({ y: 2026, m: 1, d: 31 }, 1)).toEqual({ y: 2026, m: 2, d: 28 });
    expect(addMonths({ y: 2024, m: 3, d: 31 }, -1)).toEqual({ y: 2024, m: 2, d: 29 });
  });
  it("addDays は月・年をまたぐ", () => {
    expect(addDays({ y: 2026, m: 12, d: 31 }, 1)).toEqual({ y: 2027, m: 1, d: 1 });
    expect(addDays({ y: 2026, m: 3, d: 1 }, -1)).toEqual({ y: 2026, m: 2, d: 28 });
  });
});

describe("monthGrid", () => {
  it("42マス・日曜はじまり・前後の月を含む", () => {
    const g = monthGrid(2026, 12); // 2026-12-01 は火曜
    expect(g).toHaveLength(42);
    expect(g[0]).toEqual({ date: "2026-11-29", day: 29, inMonth: false });
    expect(g[2]).toEqual({ date: "2026-12-01", day: 1, inMonth: true });
    expect(g.filter(c => c.inMonth)).toHaveLength(31);
    expect(g[41].inMonth).toBe(false);
  });
  it("1日が日曜なら先頭がその日", () => {
    const g = monthGrid(2026, 2); // 2026-02-01 は日曜
    expect(g[0]).toEqual({ date: "2026-02-01", day: 1, inMonth: true });
    expect(g.filter(c => c.inMonth)).toHaveLength(28);
  });
  it("年をまたぐ月", () => {
    const g = monthGrid(2027, 1);
    expect(g.some(c => c.date === "2027-01-31" && c.inMonth)).toBe(true);
    expect(g[0].date <= "2027-01-01").toBe(true);
  });
});

describe("moveDate（キーボード）", () => {
  const v = { y: 2026, m: 12, d: 14 }; // 月曜
  it("矢印は1日・1週", () => {
    expect(moveDate(v, "ArrowLeft")).toEqual({ y: 2026, m: 12, d: 13 });
    expect(moveDate(v, "ArrowRight")).toEqual({ y: 2026, m: 12, d: 15 });
    expect(moveDate(v, "ArrowUp")).toEqual({ y: 2026, m: 12, d: 7 });
    expect(moveDate(v, "ArrowDown")).toEqual({ y: 2026, m: 12, d: 21 });
  });
  it("PageUp/Down は1か月", () => {
    expect(moveDate(v, "PageDown")).toEqual({ y: 2027, m: 1, d: 14 });
    expect(moveDate(v, "PageUp")).toEqual({ y: 2026, m: 11, d: 14 });
  });
  it("Home/End は週の日曜／土曜", () => {
    expect(moveDate(v, "Home")).toEqual({ y: 2026, m: 12, d: 13 });
    expect(moveDate(v, "End")).toEqual({ y: 2026, m: 12, d: 19 });
    expect(moveDate({ y: 2026, m: 12, d: 13 }, "Home")).toEqual({ y: 2026, m: 12, d: 13 });
  });
  it("キーの判定", () => {
    expect(isCalendarKey("PageUp")).toBe(true);
    expect(isCalendarKey("Enter")).toBe(false);
  });
});

describe("inRange", () => {
  it("境界を含む", () => {
    expect(inRange("2026-12-14", "2026-12-14", "2026-12-14")).toBe(true);
    expect(inRange("2026-12-13", "2026-12-14")).toBe(false);
    expect(inRange("2026-12-15", undefined, "2026-12-14")).toBe(false);
    expect(inRange("2026-12-15")).toBe(true);
    expect(inRange("bad")).toBe(false);
    expect(inRange("2026-12-15", "bad", "bad")).toBe(true);
  });
});
