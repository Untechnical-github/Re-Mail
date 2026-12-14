// 新着通知の中継（README §13.16）。サーバーは Gmail watch（Pub/Sub）で新着を知り、登録した端末を Web Push で起こすだけ。
// プッシュには中身を入れない（空のプッシュ。暗号化した本文も送らない）。起こされた端末が自分で差出人・件名を取りにいく。
// 送り先は、ブラウザの決まったプッシュの受け口だけ（ほかの宛先へは送らない。登録の時点で確かめる）。VAPID の署名は Web Crypto で作る（依存を足さない）

// ブラウザのプッシュの受け口（Chrome・Edge は FCM、Firefox は Mozilla、Safari は Apple、旧 Edge は Windows）。これ以外の URL は登録しない
const PUSH_HOSTS: readonly RegExp[] = [
  /^fcm\.googleapis\.com$/,
  /^updates\.push\.services\.mozilla\.com$/,
  /^[a-z0-9-]+\.push\.services\.mozilla\.com$/,
  /^web\.push\.apple\.com$/,
  /^[a-z0-9-]+\.push\.apple\.com$/,
  /^[a-z0-9-]+\.notify\.windows\.com$/,
];
export const MAX_ENDPOINT_LENGTH = 1024;
export function isAllowedPushEndpoint(raw: unknown): raw is string {
  if (typeof raw !== "string" || raw.length > MAX_ENDPOINT_LENGTH) return false;
  let u: URL;
  try { u = new URL(raw); } catch { return false; }
  if (u.protocol !== "https:" || u.username || u.password || (u.port && u.port !== "443")) return false;
  return PUSH_HOSTS.some(h => h.test(u.hostname.toLowerCase()));
}

export function base64UrlToBytes(s: string): Uint8Array<ArrayBuffer> {
  const b64 = s.replace(/-/g, "+").replace(/_/g, "/") + "=".repeat((4 - (s.length % 4)) % 4);
  const bin = atob(b64);
  const out = new Uint8Array(new ArrayBuffer(bin.length));
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
export function bytesToBase64Url(bytes: Uint8Array): string {
  let bin = "";
  for (const b of bytes) bin += String.fromCharCode(b);
  return btoa(bin).replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
}
const textB64 = (s: string) => bytesToBase64Url(new TextEncoder().encode(s));

// VAPID の鍵（`npx web-push generate-vapid-keys` と同じ形：公開鍵は65バイトの非圧縮の点、秘密鍵は32バイト。どちらも base64url）
export type VapidKeys = { publicKey: string; privateKey: string; subject: string };
export function vapidKeysUsable(k: Partial<VapidKeys>): k is VapidKeys {
  try {
    if (!k.publicKey || !k.privateKey || !k.subject) return false;
    if (!/^(mailto:|https:\/\/)/.test(k.subject)) return false;
    const pub = base64UrlToBytes(k.publicKey), priv = base64UrlToBytes(k.privateKey);
    return pub.length === 65 && pub[0] === 4 && priv.length === 32;
  } catch {
    return false;
  }
}

async function importVapidPrivateKey(k: VapidKeys): Promise<CryptoKey> {
  const pub = base64UrlToBytes(k.publicKey);
  const jwk: JsonWebKey = {
    kty: "EC", crv: "P-256", ext: false,
    x: bytesToBase64Url(pub.slice(1, 33)), y: bytesToBase64Url(pub.slice(33, 65)), d: k.privateKey,
  };
  return crypto.subtle.importKey("jwk", jwk, { name: "ECDSA", namedCurve: "P-256" }, false, ["sign"]);
}

// VAPID の JWT（ES256。aud は受け口のオリジン、期限は12時間）
export async function vapidJwt(k: VapidKeys, endpoint: string, nowMs: number): Promise<string> {
  const header = textB64(JSON.stringify({ typ: "JWT", alg: "ES256" }));
  const claims = textB64(JSON.stringify({ aud: new URL(endpoint).origin, exp: Math.floor(nowMs / 1000) + 12 * 3600, sub: k.subject }));
  const data = `${header}.${claims}`;
  const key = await importVapidPrivateKey(k);
  const sig = new Uint8Array(await crypto.subtle.sign({ name: "ECDSA", hash: "SHA-256" }, key, new TextEncoder().encode(data)));
  return `${data}.${bytesToBase64Url(sig)}`;
}

export type PushResult = "sent" | "gone" | "failed";
// 空のプッシュを送る。受け口が「もう無い」（404・410）と返したら gone（登録を消す）。送り直しはしない（届かなくても次の新着でまた起こす）
export async function sendEmptyPush(endpoint: string, k: VapidKeys, nowMs: number, doFetch: typeof fetch = fetch): Promise<PushResult> {
  if (!isAllowedPushEndpoint(endpoint)) return "gone";
  try {
    const jwt = await vapidJwt(k, endpoint, nowMs);
    const res = await doFetch(endpoint, {
      method: "POST",
      headers: { Authorization: `vapid t=${jwt}, k=${k.publicKey}`, TTL: "3600", Urgency: "normal", "Content-Length": "0" },
    });
    if (res.status === 404 || res.status === 410) return "gone";
    return res.ok ? "sent" : "failed";
  } catch {
    return "failed";
  }
}
