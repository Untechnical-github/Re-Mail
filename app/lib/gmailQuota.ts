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
export type UsageLedger = {
  // いまの枠内の使用量
  used(account: string, now: number): number;
  charge(account: string, units: number, now: number): void;
  // account が units を使っても枠に収まるまでの待ち（ミリ秒。すぐ使えるなら 0）。1回の見積もりが枠より大きくても、何も使っていなければ待たない
  waitMs(account: string, units: number, now: number): number;
};

export function createUsageLedger(limit = BUDGET_UNITS_PER_WINDOW, windowMs = BUDGET_WINDOW_MS): UsageLedger {
  const byAccount = new Map<string, { t: number; units: number }[]>();
  const prune = (account: string, now: number) => {
    const list = (byAccount.get(account) || []).filter(e => now - e.t < windowMs);
    byAccount.set(account, list);
    return list;
  };
  return {
    used: (account, now) => prune(account, now).reduce((n, e) => n + e.units, 0),
    charge(account, units, now) {
      if (units <= 0) return;
      prune(account, now).push({ t: now, units });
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
  };
}
