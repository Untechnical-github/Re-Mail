// sendAs（自分のアドレスの一覧）の端末キャッシュ（README §7.7）。起動の最初の描画から自分のメールを自分側で組み立てるため、
// 前回読めた一覧を IndexedDB にアカウントごとに置く。置くのは**アドレスと、差出人に使えるかだけ**（名前・署名・トークンは置かない。サーバーにも置かない）。
// ログアウト・アカウントのログアウト・別の人のログインで消す（deviceData.ts）。読めない・壊れた値は捨てて、いつもどおり取る（止めない）
import localforage from "localforage";
import { normalizeAddress, isValidOwnAddress } from "./ownAddresses";

export const SEND_AS_CACHE_VERSION = 1;
// 1アカウントで置くアドレスの数の上限（壊れた値で画面を固めない。Gmail の sendAs の上限より十分大きい）
export const SEND_AS_CACHE_MAX = 200;

export type SendAsCacheEntry = {
  v: typeof SEND_AS_CACHE_VERSION;
  // 保存したときのログインのアカウント（この端末の持ち主。違う人のものは使わない）
  owner: string;
  account: string;
  // 差出人に使える sendAs（確認済み・主アドレス）
  sendable: string[];
  // 確認待ちも含めた sendAs のすべて（受け取ったメールの判定用）
  receive: string[];
};

const accountKey = (account: string) => account.trim().toLowerCase();

let storeInstance: LocalForage | null = null;
function store(): LocalForage {
  if (!storeInstance) storeInstance = localforage.createInstance({ name: "remail", storeName: "send_as_v1" });
  return storeInstance;
}

function addressList(v: unknown): string[] | null {
  if (!Array.isArray(v)) return null;
  const out: string[] = [];
  for (const raw of v.slice(0, SEND_AS_CACHE_MAX)) {
    if (typeof raw !== "string") continue;
    const a = normalizeAddress(raw);
    if (a && isValidOwnAddress(a) && !out.includes(a)) out.push(a);
  }
  return out;
}

// 読み戻した値を確かめる。版・持ち主・アカウントが合わないもの、形が壊れたものは使わない（null）
export function readSendAsEntry(v: unknown, owner: string, account: string): SendAsCacheEntry | null {
  if (!v || typeof v !== "object") return null;
  const o = v as Record<string, unknown>;
  if (o.v !== SEND_AS_CACHE_VERSION) return null;
  if (typeof o.owner !== "string" || accountKey(o.owner) !== accountKey(owner)) return null;
  if (typeof o.account !== "string" || accountKey(o.account) !== accountKey(account)) return null;
  const sendable = addressList(o.sendable);
  const receive = addressList(o.receive);
  if (!sendable || !receive) return null;
  return { v: SEND_AS_CACHE_VERSION, owner, account, sendable, receive };
}

// 取れた sendAs から置く形にする（アドレスだけ。差出人に使えるのは確認済みのもの）
export function toSendAsEntry(owner: string, account: string, sendable: string[], receive: string[]): SendAsCacheEntry {
  return { v: SEND_AS_CACHE_VERSION, owner: accountKey(owner), account: accountKey(account), sendable: addressList(sendable) || [], receive: addressList(receive) || [] };
}

export async function readSendAsCaches(owner: string, accounts: string[]): Promise<Record<string, SendAsCacheEntry>> {
  const out: Record<string, SendAsCacheEntry> = {};
  await Promise.all(accounts.map(async (account) => {
    try {
      const entry = readSendAsEntry(await store().getItem(accountKey(account)), owner, account);
      if (entry) out[account] = entry;
    } catch { /* 読めなければ、いつもどおり Gmail から取る */ }
  }));
  return out;
}

export async function saveSendAsCache(entry: SendAsCacheEntry): Promise<void> {
  try { await store().setItem(accountKey(entry.account), entry); } catch { /* 保存できなくても動作は続ける */ }
}

// ログインしているアカウント以外の分を消す
export async function pruneSendAsCaches(accounts: string[]): Promise<void> {
  try {
    const keep = new Set(accounts.map(accountKey));
    const keys = await store().keys();
    await Promise.all(keys.filter(k => !keep.has(k)).map(k => store().removeItem(k)));
  } catch { /* 使えない環境では何も残っていない */ }
}

export async function removeAccountSendAsCache(account: string): Promise<void> {
  try { await store().removeItem(accountKey(account)); } catch { /* 同上 */ }
}

export async function clearSendAsCaches(): Promise<void> {
  try { await store().clear(); } catch { /* 同上 */ }
}
