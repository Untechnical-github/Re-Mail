import { describe, it, expect } from "vitest";
import { estimateEmailsApiUsage, createUsageLedger, createSharedLedger, createBroadcastTransport, UNITS, type QuotaMessage, type QuotaTransport } from "./gmailQuota";

const U = (qs: string) => estimateEmailsApiUsage(`/api/emails?${qs}`);

describe("estimateEmailsApiUsage", () => {
  it("一覧：list ＋ 取得済みを除いた分の詳細（lite は metadata、そうでなければ full）", () => {
    expect(U("maxResults=100&lite=1")).toEqual({ account: "", units: UNITS.list + 100 * UNITS.getMetadata });
    expect(U("maxResults=100&lite=1&knownIds=a,b,c&accountEmail=B@Example.com")).toEqual({ account: "b@example.com", units: UNITS.list + 97 * UNITS.getMetadata });
    expect(U("maxResults=10").units).toBe(UNITS.list + 10 * UNITS.getFull);
    expect(U("").units).toBe(UNITS.list + 10 * UNITS.getFull);
    expect(U("maxResults=2&knownIds=a,b,c").units).toBe(UNITS.list);
  });
  it("ID 指定は件数ぶん。thread は threads.get（full）1回ぶん", () => {
    expect(U("ids=a1,b2,c3&lite=1").units).toBe(3 * UNITS.getMetadata);
    expect(U("ids=a1,b2").units).toBe(2 * UNITS.getFull);
    expect(U("thread=abc123&only=a,b,c").units).toBe(UNITS.threadFull);
  });
  it("差分・起点・下書き・sendAs・添付・ID だけの一覧", () => {
    expect(U("sync=1&historyId=1&lite=1").units).toBe(UNITS.history);
    expect(U("sync=1").units).toBe(UNITS.profile);
    expect(U("drafts=1").units).toBe(UNITS.draftsList);
    expect(U("draft=d1&meta=1").units).toBe(UNITS.draftGetMetadata);
    expect(U("draft=d1").units).toBe(UNITS.draftGetFull);
    expect(U("sendAs=1").units).toBe(UNITS.sendAs);
    expect(U("messageId=m1&attachmentId=x").units).toBe(UNITS.attachment);
    expect(U("idsOnly=1&q=x").units).toBe(UNITS.list);
    expect(U("messageId=m1&html=true").units).toBe(UNITS.getFull);
  });
  it("壊れた URL でも落ちない", () => {
    expect(estimateEmailsApiUsage("http://[").units).toBeGreaterThanOrEqual(0);
  });
});

describe("createUsageLedger", () => {
  it("枠に収まるうちは待たず、超えるなら古い分が枠を出るまで待つ", () => {
    const l = createUsageLedger(1000, 60_000);
    l.charge("a", 600, 0);
    l.charge("a", 300, 10_000);
    expect(l.used("a", 20_000)).toBe(900);
    expect(l.waitMs("a", 100, 20_000)).toBe(0);
    // 200 を足すと 1100：最初の 600 が枠を出る 60,000 まで待つ
    expect(l.waitMs("a", 200, 20_000)).toBe(40_000);
    // 600+300 のうち 300 だけでは足りず 600 が出れば 300+700=1000 で収まる
    expect(l.waitMs("a", 700, 20_000)).toBe(40_000);
    // 900 を足すなら両方が出るまで
    expect(l.waitMs("a", 900, 20_000)).toBe(50_000);
    expect(l.used("a", 60_000)).toBe(300);
    expect(l.used("a", 70_000)).toBe(0);
  });
  it("アカウントごとに別。何も使っていなければ、枠より大きい見積もりでも待たない", () => {
    const l = createUsageLedger(1000, 60_000);
    l.charge("a", 1000, 0);
    expect(l.waitMs("b", 5000, 0)).toBe(0);
    expect(l.waitMs("a", 1, 0)).toBe(60_000);
  });
});

// BroadcastChannel の代わり：同じ「バス」につないだタブどうしにだけ届く（自分には届かない。実際の BroadcastChannel と同じ）
function bus() {
  const subs: { cb: (m: QuotaMessage) => void }[] = [];
  const posted: QuotaMessage[] = [];
  const connect = (): QuotaTransport => {
    const me: { cb: (m: QuotaMessage) => void } = { cb: () => {} };
    subs.push(me);
    return {
      post: (m) => { posted.push(m); for (const s of subs) if (s !== me) s.cb(JSON.parse(JSON.stringify(m)) as QuotaMessage); },
      subscribe: (cb) => { me.cb = cb; },
    };
  };
  return { connect, posted };
}

describe("createSharedLedger（タブ間で使用量を共有する）", () => {
  const opts = { limit: 1000, windowMs: 60_000, now: () => 1000 };
  it("ほかのタブの使用量が、このタブの待ちに反映される", () => {
    const b = bus();
    const t1 = createSharedLedger({ ...opts, transport: b.connect(), tabId: "t1" });
    const t2 = createSharedLedger({ ...opts, transport: b.connect(), tabId: "t2" });
    t1.charge("a", 900, 1000);
    expect(t2.used("a", 1000)).toBe(900);
    expect(t2.waitMs("a", 200, 1000)).toBe(60_000);
    expect(t2.waitMs("b", 200, 1000)).toBe(0);
  });
  it("自分の使用量は二重に数えない（自分の台帳に1回、ほかのタブから戻ってきても足さない）", () => {
    const b = bus();
    const t1 = createSharedLedger({ ...opts, transport: b.connect(), tabId: "t1" });
    const t2 = createSharedLedger({ ...opts, transport: b.connect(), tabId: "t2" });
    t1.charge("a", 300, 1000);
    expect(t1.used("a", 1000)).toBe(300);
    expect(t2.used("a", 1000)).toBe(300);
    // t2 が届いた分を知らせ直していない（charge の知らせは t1 の1回だけ）
    expect(b.posted.filter(m => m.k === "charge")).toHaveLength(1);
    // 同じ知らせがもう一度届いても足さない
    const dup = b.posted.find(m => m.k === "charge")!;
    const other = b.connect();
    other.post(dup);
    other.post(dup);
    expect(t2.used("a", 1000)).toBe(300);
    expect(t1.used("a", 1000)).toBe(300);
  });
  it("新しく開いたタブには、各タブが自分の分だけを渡す（3つのタブでも二重にならない）", () => {
    const b = bus();
    const t1 = createSharedLedger({ ...opts, transport: b.connect(), tabId: "t1" });
    const t2 = createSharedLedger({ ...opts, transport: b.connect(), tabId: "t2" });
    t1.charge("a", 100, 1000);
    t2.charge("a", 200, 1000);
    const t3 = createSharedLedger({ ...opts, transport: b.connect(), tabId: "t3" });
    expect(t3.used("a", 1000)).toBe(300);
    expect(t1.used("a", 1000)).toBe(300);
    expect(t2.used("a", 1000)).toBe(300);
  });
  it("transport が無い（BroadcastChannel の無い環境）ときは、このタブの中だけで動く", () => {
    const l = createSharedLedger({ ...opts, transport: null });
    l.charge("a", 500, 1000);
    expect(l.used("a", 1000)).toBe(500);
    expect(l.waitMs("a", 600, 1000)).toBe(60_000);
    expect(createBroadcastTransport()).toBeNull();
  });
  it("窓を過ぎた分は共有した分も消える", () => {
    const b = bus();
    const t1 = createSharedLedger({ ...opts, transport: b.connect(), tabId: "t1" });
    const t2 = createSharedLedger({ ...opts, transport: b.connect(), tabId: "t2" });
    t1.charge("a", 900, 1000);
    expect(t2.used("a", 61_001)).toBe(0);
  });
});
