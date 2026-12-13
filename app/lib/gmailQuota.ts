// Gmail API の利用上限（1ユーザーあたり毎分のユニット数）の見積もり（README §13.1）。
// 画面から /api/emails を呼ぶ前に、その呼び出しが Gmail で何ユニットを使うかを URL から見積もり、requestGate.ts が配分に使う。
// ユニット数は Gmail の公開されている値（messages.list 5・messages.get は metadata 20／full 60・threads.get 120・history.list 2 など）。
// 正確な使用量ではなく、枠を超えそうかを判断するための目安

export const UNITS = {
  list: 5,
  getMetadata: 20,
  getFull: 60,
  threadFull: 120,
  history: 2,
  profile: 1,
  attachment: 5,
  draftsList: 5,
  draftGetMetadata: 20,
  draftGetFull: 60,
  sendAs: 1,
  filtersList: 1,
  labelsList: 1,
  forwardingList: 1,
  send: 100,
} as const;

// 1アカウントが1分（WINDOW_MS）に使ってよいとみなすユニット数。Gmail の枠（毎分6,000）に、ほかの端末・タブ・Gmail 自身の分の余裕を残す
export const BUDGET_UNITS_PER_WINDOW = 4_500;
export const BUDGET_WINDOW_MS = 60_000;

// ID の並び（カンマ区切り）の数
function countIds(v: string | null): number {
  return v ? v.split(",").filter(Boolean).length : 0;
}

export type UsageEstimate = { account: string; units: number };

// /api/emails の URL から、使うアカウント（accountEmail。無ければセッションのアカウント＝""）と、Gmail で使うユニット数を見積もる。
// 差分同期（sync=1）の新着の詳細は応答を見るまで分からないので、history の分だけを見積もり、新着の分はあとで chargeUnits で足す
export function estimateEmailsApiUsage(url: string): UsageEstimate {
  let q: URLSearchParams;
  try { q = new URL(url, "http://localhost").searchParams; } catch { return { account: "", units: 0 }; }
  const account = (q.get("accountEmail") || "").trim().toLowerCase();
  const lite = q.get("lite") === "1";
  const detail = lite ? UNITS.getMetadata : UNITS.getFull;
  const done = (units: number): UsageEstimate => ({ account, units });

  if (q.get("attachmentId")) return done(UNITS.attachment);
  if (q.get("sendAs") === "1") return done(UNITS.sendAs);
  if (q.get("filters") === "1") return done(UNITS.filtersList);
  if (q.get("labels") === "1") return done(UNITS.labelsList);
  if (q.get("forwarding") === "1") return done(UNITS.forwardingList);
  if (q.get("drafts") === "1") return done(UNITS.draftsList);
  if (q.get("draft")) return done(q.get("meta") === "1" ? UNITS.draftGetMetadata : UNITS.draftGetFull);
  if (q.get("sync") === "1") return done(q.get("historyId") ? UNITS.history : UNITS.profile);
  if (q.get("idsOnly") === "1") return done(UNITS.list);
  if (q.get("thread")) return done(UNITS.threadFull);
  if (q.has("ids")) return done(countIds(q.get("ids")) * detail);
  if (q.get("lookupByMessageId")) return done(UNITS.list + UNITS.getFull);
  if (q.get("messageId")) return done(UNITS.getFull);
  // 一覧：messages.list ＋ 取得済み（knownIds）を除いた分の詳細
  const max = Math.max(1, Math.min(500, parseInt(q.get("maxResults") || "10", 10) || 10));
  return done(UNITS.list + Math.max(0, max - countIds(q.get("knownIds"))) * detail);
}

// アカウントごとの直近の使用量の見積もり（時間を渡すので、テストで時計を進められる）
export type ChargeOptions = {
  // 同じ使用量を二度数えないための印（同じ印のものは足さない。タブ間で同じ使用量が行き来しても二重にならないように）
  id?: string;
  // このタブ自身が使った分（ほかのタブへ知らせる・新しいタブへの引き継ぎに渡すもの）
  own?: boolean;
};
export type OwnCharge = { id: string; account: string; units: number; t: number };
export type UsageLedger = {
  // いまの枠内の使用量
  used(account: string, now: number): number;
  charge(account: string, units: number, now: number, opts?: ChargeOptions): void;
  // account が units を使っても枠に収まるまでの待ち（ミリ秒。すぐ使えるなら 0）。1回の見積もりが枠より大きくても、何も使っていなければ待たない
  waitMs(account: string, units: number, now: number): number;
  // このタブ自身が使った分のうち、いまの枠内のもの（新しく開いたタブに渡す）
  ownCharges(now: number): OwnCharge[];
};

type LedgerEntry = { t: number; units: number; id?: string; own?: boolean; account: string };

export function createUsageLedger(limit = BUDGET_UNITS_PER_WINDOW, windowMs = BUDGET_WINDOW_MS): UsageLedger {
  const byAccount = new Map<string, LedgerEntry[]>();
  const seen = new Map<string, number>();
  const prune = (account: string, now: number) => {
    const list = (byAccount.get(account) || []).filter(e => now - e.t < windowMs);
    byAccount.set(account, list);
    return list;
  };
  return {
    used: (account, now) => prune(account, now).reduce((n, e) => n + e.units, 0),
    charge(account, units, now, opts = {}) {
      if (units <= 0) return;
      if (opts.id) {
        for (const [id, t] of seen) if (now - t >= windowMs) seen.delete(id);
        if (seen.has(opts.id)) return;
        seen.set(opts.id, now);
      }
      prune(account, now).push({ t: now, units, id: opts.id, own: opts.own, account });
    },
    waitMs(account, units, now) {
      const list = prune(account, now);
      let total = list.reduce((n, e) => n + e.units, 0);
      if (total === 0 || total + units <= limit) return 0;
      // 古いものから枠を出ていき、収まるようになる時刻まで待つ
      for (const e of list) {
        total -= e.units;
        if (total + units <= limit || total === 0) return Math.max(0, e.t + windowMs - now);
      }
      return 0;
    },
    ownCharges(now) {
      const out: OwnCharge[] = [];
      for (const account of [...byAccount.keys()]) {
        for (const e of prune(account, now)) if (e.own && e.id) out.push({ id: e.id, account, units: e.units, t: e.t });
      }
      return out;
    },
  };
}

// 同じブラウザの複数のタブで使用量の見積もりを共有する（README §13.6）。Gmail の利用上限はユーザー単位なので、
// ほかのタブが使った分も、このタブの「裏の取得を待つか」の判断に入れる。
// 自分が使った分は自分の台帳に1回だけ足し、ほかのタブへ知らせる。ほかのタブから届いた分は台帳に足すだけで、さらに知らせ直さない
// （行き来しても二重に数えない。印〔id〕でも重ねて足さない）。新しく開いたタブには、各タブが自分の分だけを渡す。
// 共有できない環境（transport が無い）では、このタブの中だけで動く
export type QuotaMessage =
  | { k: "charge"; id: string; account: string; units: number; t: number }
  | { k: "hello"; from: string }
  | { k: "snapshot"; to: string; entries: OwnCharge[] };
export type QuotaTransport = { post(m: QuotaMessage): void; subscribe(cb: (m: QuotaMessage) => void): void };

export function createSharedLedger(opts: { transport?: QuotaTransport | null; tabId?: string; now?: () => number; limit?: number; windowMs?: number } = {}): UsageLedger {
  const base = createUsageLedger(opts.limit, opts.windowMs);
  const now = opts.now || Date.now;
  const tabId = opts.tabId || Math.random().toString(36).slice(2, 10);
  const transport = opts.transport || null;
  let seq = 0;
  if (transport) {
    transport.subscribe((m) => {
      const t = now();
      if (m.k === "charge") base.charge(m.account, m.units, Math.min(m.t, t), { id: m.id });
      else if (m.k === "hello") { if (m.from !== tabId) transport.post({ k: "snapshot", to: m.from, entries: base.ownCharges(t) }); }
      else if (m.k === "snapshot" && m.to === tabId) for (const e of m.entries) base.charge(e.account, e.units, Math.min(e.t, t), { id: e.id });
    });
    transport.post({ k: "hello", from: tabId });
  }
  return {
    ...base,
    charge(account, units, at, o) {
      if (units <= 0) return;
      const id = o?.id || `${tabId}:${seq++}`;
      base.charge(account, units, at, { id, own: o?.own ?? true });
      // 自分が使った分だけを知らせる（届いた分を知らせ直さない）
      if (transport && !o?.id) transport.post({ k: "charge", id, account, units, t: at });
    },
  };
}

// 同じブラウザのタブ間の BroadcastChannel。無い環境（古いブラウザ・サーバー側）では null
export function createBroadcastTransport(name = "remail-gmail-quota"): QuotaTransport | null {
  if (typeof window === "undefined" || typeof BroadcastChannel === "undefined") return null;
  try {
    const ch = new BroadcastChannel(name);
    return {
      post: (m) => { try { ch.postMessage(m); } catch { /* 送れなければ、このタブの中だけで動く */ } },
      subscribe: (cb) => { ch.onmessage = (ev: MessageEvent) => { const d = ev.data as QuotaMessage | null; if (d && typeof d === "object" && typeof d.k === "string") cb(d); }; },
    };
  } catch { return null; }
}
