// 翻訳の月の上限を、本物の SQLite で確かめる
import { describe, it, expect, beforeAll } from "vitest";
import { createFakeD1 } from "./fakeD1.testutil";

type Mod = typeof import("./translateUsage");
let mod: Mod;
type Db = Parameters<Mod["reserveTranslateChars"]>[0];

beforeAll(async () => {
  // テスト用の鍵（本物の鍵ではない）
  process.env.TOKEN_ENCRYPTION_KEY = Buffer.alloc(32, 6).toString("base64");
  mod = await import("./translateUsage");
});

const ME = "owner@example.com";

describe("reserveTranslateChars", () => {
  it("上限ちょうどまでは数え、超える分は数えずに断る（境界値）", async () => {
    const fake = createFakeD1();
    const db = fake as unknown as Db;
    expect(await mod.reserveTranslateChars(db, ME, 60, "2026-12", 100)).toBe(true);
    expect(await mod.reserveTranslateChars(db, ME, 40, "2026-12", 100)).toBe(true);
    expect(await mod.reserveTranslateChars(db, ME, 1, "2026-12", 100)).toBe(false);
    expect(fake.dump("translate_usage").map(r => r.chars)).toEqual([100]);
    expect(await mod.reserveTranslateChars(db, ME, 101, "2027-01", 100)).toBe(false);
  });
  it("人ごとに数え、アドレスは平文で置かない", async () => {
    const fake = createFakeD1();
    const db = fake as unknown as Db;
    await mod.reserveTranslateChars(db, ME, 100, "2026-12", 100);
    expect(await mod.reserveTranslateChars(db, "Other@example.com", 100, "2026-12", 100)).toBe(true);
    expect(JSON.stringify(fake.dump("translate_usage"))).not.toContain("example.com");
    expect(await mod.translateOwnerKeyOf(" OWNER@example.com ")).toBe(await mod.translateOwnerKeyOf(ME));
  });
  it("月が変われば数え直し、前の月の行は消す", async () => {
    const fake = createFakeD1();
    const db = fake as unknown as Db;
    await mod.reserveTranslateChars(db, ME, 100, "2026-12", 100);
    expect(await mod.reserveTranslateChars(db, ME, 30, "2027-01", 100)).toBe(true);
    expect(fake.dump("translate_usage").map(r => [r.month, r.chars])).toEqual([["2027-01", 30]]);
  });
  it("失敗の分は戻し、0 より下にはしない", async () => {
    const fake = createFakeD1();
    const db = fake as unknown as Db;
    await mod.reserveTranslateChars(db, ME, 100, "2026-12", 100);
    await mod.refundTranslateChars(db, ME, 40, "2026-12");
    expect(await mod.reserveTranslateChars(db, ME, 40, "2026-12", 100)).toBe(true);
    await mod.refundTranslateChars(db, ME, 500, "2026-12");
    expect(fake.dump("translate_usage").map(r => r.chars)).toEqual([0]);
  });
});
