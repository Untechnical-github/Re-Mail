import { describe, it, expect } from "vitest";
import { COMPOSE_KEEP_OPEN_SELECTOR, isInsideComposeKeepOpen } from "./composeKeepOpen";

describe("isInsideComposeKeepOpen", () => {
  it("選択肢の一覧（listbox）の中を押してもたたまない", () => {
    expect(COMPOSE_KEEP_OPEN_SELECTOR).toContain('[role="listbox"]');
    const seen: string[] = [];
    expect(isInsideComposeKeepOpen({ closest: (s) => { seen.push(s); return {}; } })).toBe(true);
    expect(seen).toEqual([COMPOSE_KEEP_OPEN_SELECTOR]);
  });
  it("どれにも入っていなければたたむ", () => {
    expect(isInsideComposeKeepOpen({ closest: () => null })).toBe(false);
    expect(isInsideComposeKeepOpen({})).toBe(false);
    expect(isInsideComposeKeepOpen(null)).toBe(false);
  });
});
