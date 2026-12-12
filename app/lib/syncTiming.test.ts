import { describe, it, expect } from "vitest";
import { SYNC_INTERVAL_MS, LINKED_STATUS_INTERVAL_MS } from "./syncTiming";

describe("自動更新の間隔", () => {
  it("差分確認は15秒、連携アカウントの状態確認は60秒", () => {
    expect(SYNC_INTERVAL_MS).toBe(15_000);
    expect(LINKED_STATUS_INTERVAL_MS).toBe(60_000);
  });
});
