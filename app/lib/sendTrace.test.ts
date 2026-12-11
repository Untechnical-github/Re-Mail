import { describe, it, expect } from "vitest";
import { createSendTrace, nextSendRequest, pickSendTrace, randomTraceId, TRACE_ID_RE, MAX_SEND_ATTEMPT } from "./sendTrace";

// 呼ぶたびに違うバイト列を返す決まった乱数（テスト用）
const seq = () => {
  let n = 0;
  return (len: number) => { n += 1; return new Uint8Array(len).fill(n); };
};

describe("randomTraceId", () => {
  it("32文字の小文字16進", () => {
    const id = randomTraceId();
    expect(id).toMatch(/^[0-9a-f]{32}$/);
    expect(TRACE_ID_RE.test(id)).toBe(true);
  });
  it("0 埋めする", () => {
    expect(randomTraceId(n => new Uint8Array(n))).toBe("0".repeat(32));
  });
});

describe("createSendTrace / nextSendRequest", () => {
  it("1回の送信操作で sendId は同じ、attempt は1から増え、requestId は呼ぶたびに変わる", () => {
    const rand = seq();
    const trace = createSendTrace(rand);
    const a = nextSendRequest(trace, rand);
    const b = nextSendRequest(trace, rand);
    expect(a.attempt).toBe(1);
    expect(b.attempt).toBe(2);
    expect(a.sendId).toBe(trace.sendId);
    expect(b.sendId).toBe(trace.sendId);
    expect(a.requestId).not.toBe(b.requestId);
    expect(a.requestId).not.toBe(trace.sendId);
  });
  it("別の送信操作は別の sendId で attempt も1から", () => {
    const t1 = createSendTrace();
    const t2 = createSendTrace();
    nextSendRequest(t1);
    expect(t1.sendId).not.toBe(t2.sendId);
    expect(nextSendRequest(t2).attempt).toBe(1);
  });
});

describe("pickSendTrace", () => {
  const sendId = "0123456789abcdef0123456789abcdef";
  it("形の合うものだけを取り出す", () => {
    expect(pickSendTrace({ sendId, requestId: sendId, attempt: 3 })).toEqual({ sendId, requestId: sendId, attempt: 3 });
    expect(pickSendTrace({ sendId: "user@example.com", requestId: 42, attempt: "1" })).toEqual({});
    expect(pickSendTrace({ attempt: MAX_SEND_ATTEMPT + 1 })).toEqual({});
    expect(pickSendTrace({ sendId: "a".repeat(33) })).toEqual({});
    expect(pickSendTrace({})).toEqual({});
  });
});
