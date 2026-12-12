import { describe, it, expect, vi, afterEach } from "vitest";
import { createUsageLedger } from "./gmailQuota";
import { createRequestGate } from "./requestGate";

const deferred = () => { let resolve!: () => void; const promise = new Promise<void>(r => { resolve = r; }); return { promise, resolve }; };
const tick = () => new Promise(r => setTimeout(r, 0));

describe("createRequestGate", () => {
  it("同時に流す数を上限までにし、空いたら次を流す", async () => {
    const gate = createRequestGate(2);
    const d = [deferred(), deferred(), deferred()];
    const started: number[] = [];
    const ps = d.map((x, i) => gate.run("normal", async () => { started.push(i); await x.promise; }));
    await tick();
    expect(started).toEqual([0, 1]);
    expect(gate.stats()).toEqual({ running: 2, waiting: 1 });
    d[0].resolve(); await tick();
    expect(started).toEqual([0, 1, 2]);
    d[1].resolve(); d[2].resolve(); await Promise.all(ps);
    expect(gate.stats()).toEqual({ running: 0, waiting: 0 });
  });
  it("待っている間は high → normal → low の順、同じ優先度は投げた順", async () => {
    const gate = createRequestGate(1);
    const first = deferred();
    const order: string[] = [];
    const ps = [
      gate.run("normal", async () => { await first.promise; order.push("first"); }),
      gate.run("low", async () => { order.push("low1"); }),
      gate.run("normal", async () => { order.push("normal1"); }),
      gate.run("high", async () => { order.push("high1"); }),
      gate.run("low", async () => { order.push("low2"); }),
      gate.run("high", async () => { order.push("high2"); }),
    ];
    await tick(); first.resolve(); await Promise.all(ps);
    expect(order).toEqual(["first", "high1", "high2", "normal1", "low1", "low2"]);
  });
  it("失敗した要求も列を止めず、結果（例外）をそのまま返す", async () => {
    const gate = createRequestGate(1);
    const bad = gate.run("normal", async () => { throw new Error("x"); });
    const ok = gate.run("normal", async () => 7);
    await expect(bad).rejects.toThrow("x");
    await expect(ok).resolves.toBe(7);
    const syncThrow = gate.run("low", () => { throw new Error("sync"); });
    await expect(syncThrow).rejects.toThrow("sync");
    await expect(gate.run("low", async () => 1)).resolves.toBe(1);
  });
});

describe("利用上限の配分", () => {
  afterEach(() => { vi.useRealTimers(); });
  const setup = () => {
    vi.useFakeTimers();
    let t = 0;
    const ledger = createUsageLedger(1000, 60_000);
    const gate = createRequestGate(4, { now: () => t, ledger });
    return { gate, ledger, advance: (ms: number) => { t += ms; vi.advanceTimersByTime(ms); } };
  };
  it("low は枠を超えそうなら待ち、枠が空いたら流す。待つあいだ normal は先に流れる", async () => {
    const { gate, advance } = setup();
    const order: string[] = [];
    await gate.run("normal", async () => { order.push("n0"); }, { account: "a", units: 900 });
    const low = gate.run("low", async () => { order.push("low"); }, { account: "a", units: 500 });
    await vi.advanceTimersByTimeAsync(0);
    expect(order).toEqual(["n0"]);
    expect(gate.stats().waiting).toBe(1);
    await gate.run("normal", async () => { order.push("n1"); }, { account: "a", units: 500 });
    expect(order).toEqual(["n0", "n1"]);
    advance(60_000); await vi.advanceTimersByTimeAsync(100);
    await low;
    expect(order).toEqual(["n0", "n1", "low"]);
  });
  it("high・normal は枠を超えても止めない（使った分は数える）。ほかのアカウントの low は待たない", async () => {
    const { gate } = setup();
    const done: string[] = [];
    await gate.run("high", async () => { done.push("h"); }, { account: "a", units: 5000 });
    await gate.run("normal", async () => { done.push("n"); }, { account: "a", units: 5000 });
    await gate.run("low", async () => { done.push("lowB"); }, { account: "b", units: 500 });
    expect(done).toEqual(["h", "n", "lowB"]);
    let lowA = false;
    void gate.run("low", async () => { lowA = true; }, { account: "a", units: 10 });
    await vi.advanceTimersByTimeAsync(0);
    expect(lowA).toBe(false);
  });
  it("charge で足した使用量も low の待ちに効く", async () => {
    const { gate, advance } = setup();
    gate.charge("a", 950);
    let ran = false;
    void gate.run("low", async () => { ran = true; }, { account: "a", units: 100 });
    await vi.advanceTimersByTimeAsync(0);
    expect(ran).toBe(false);
    advance(61_000); await vi.advanceTimersByTimeAsync(100);
    expect(ran).toBe(true);
  });
});
