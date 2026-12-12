import { describe, it, expect } from "vitest";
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
