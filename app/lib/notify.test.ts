import { describe, it, expect, beforeAll, beforeEach } from "vitest";
import { createFakeD1, type FakeD1 } from "./fakeD1.testutil";
import { isAllowedPushEndpoint, vapidJwt, vapidKeysUsable, sendEmptyPush, bytesToBase64Url, base64UrlToBytes, type VapidKeys } from "./webPush";
import { parsePubSubPush, watchNeedsRenewal, shouldPushNow, sameSecret, notifyConfigured, buildNotification, peekSince, WATCH_RENEW_BEFORE_MS, PUSH_MIN_INTERVAL_MS, PEEK_DEFAULT_LOOKBACK_MS } from "./notifyCore";
import { readNotifyAccounts, readNotifyEnabled, effectiveNotifyAccounts, toggleNotifyAccount, onlyLoggedIn, notifyStatus } from "./notifyClient";

type Store = typeof import("./notifyStore");
let store: Store;
const TEST_KEY = Buffer.alloc(32, 7).toString("base64");
beforeAll(async () => { process.env.TOKEN_ENCRYPTION_KEY = TEST_KEY; store = await import("./notifyStore"); });
beforeEach(() => { process.env.TOKEN_ENCRYPTION_KEY = TEST_KEY; });

const FCM = "https://fcm.googleapis.com/fcm/send/abc123";
const MOZ = "https://updates.push.services.mozilla.com/wpush/v2/xyz";
const ME = "me@example.com", B = "b@example.com";

async function makeVapid(): Promise<{ keys: VapidKeys; pub: CryptoKey }> {
  const kp = await crypto.subtle.generateKey({ name: "ECDSA", namedCurve: "P-256" }, true, ["sign", "verify"]);
  const raw = new Uint8Array(await crypto.subtle.exportKey("raw", kp.publicKey));
  const jwk = await crypto.subtle.exportKey("jwk", kp.privateKey);
  return { keys: { publicKey: bytesToBase64Url(raw), privateKey: jwk.d as string, subject: "mailto:admin@example.com" }, pub: kp.publicKey };
}

describe("Web Push（空のプッシュ・VAPID）", () => {
  it("送り先はブラウザのプッシュの受け口だけ（https・決まったホスト）", () => {
    expect(isAllowedPushEndpoint(FCM)).toBe(true);
    expect(isAllowedPushEndpoint(MOZ)).toBe(true);
    expect(isAllowedPushEndpoint("https://web.push.apple.com/QX")).toBe(true);
    expect(isAllowedPushEndpoint("http://fcm.googleapis.com/x")).toBe(false);
    expect(isAllowedPushEndpoint("https://evil.example.com/fcm.googleapis.com")).toBe(false);
    expect(isAllowedPushEndpoint("https://fcm.googleapis.com.evil.example/x")).toBe(false);
    expect(isAllowedPushEndpoint("https://user:pw@fcm.googleapis.com/x")).toBe(false);
    expect(isAllowedPushEndpoint(`https://fcm.googleapis.com/${"a".repeat(2000)}`)).toBe(false);
    expect(isAllowedPushEndpoint(3)).toBe(false);
  });
  it("VAPID の JWT は ES256 で、公開鍵で確かめられる（aud は受け口のオリジン・12時間）", async () => {
    const { keys, pub } = await makeVapid();
    expect(vapidKeysUsable(keys)).toBe(true);
    expect(vapidKeysUsable({ ...keys, subject: "admin" })).toBe(false);
    const jwt = await vapidJwt(keys, FCM, 1_000_000);
    const [h, c, sig] = jwt.split(".");
    expect(JSON.parse(new TextDecoder().decode(base64UrlToBytes(c)))).toEqual({ aud: "https://fcm.googleapis.com", exp: 1000 + 43200, sub: "mailto:admin@example.com" });
    const ok = await crypto.subtle.verify({ name: "ECDSA", hash: "SHA-256" }, pub, base64UrlToBytes(sig), new TextEncoder().encode(`${h}.${c}`));
    expect(ok).toBe(true);
  });
  it("中身の無いプッシュを送る。受け口が無くなった（404・410）なら gone、許していない送り先には送らない", async () => {
    const { keys } = await makeVapid();
    const calls: { url: string; init: RequestInit }[] = [];
    const fake = (status: number) => (async (url: string | URL | Request, init?: RequestInit) => { calls.push({ url: String(url), init: init || {} }); return new Response(null, { status }); }) as typeof fetch;
    expect(await sendEmptyPush(FCM, keys, 0, fake(201))).toBe("sent");
    expect(calls[0].init.body).toBeUndefined();
    expect(String((calls[0].init.headers as Record<string, string>).Authorization)).toMatch(/^vapid t=.+, k=/);
    expect(await sendEmptyPush(FCM, keys, 0, fake(410))).toBe("gone");
    expect(await sendEmptyPush(FCM, keys, 0, fake(500))).toBe("failed");
    const before = calls.length;
    expect(await sendEmptyPush("https://evil.example.com/x", keys, 0, fake(201))).toBe("gone");
    expect(calls.length).toBe(before);
  });
});

describe("Pub/Sub の知らせ・watch の期限・間引き", () => {
  const push = (obj: unknown) => ({ message: { data: btoa(JSON.stringify(obj)), messageId: "1" }, subscription: "projects/p/subscriptions/s" });
  it("アドレスだけを読む（形が違うものは無視）", () => {
    expect(parsePubSubPush(push({ emailAddress: "Me@Example.com", historyId: "123" }))).toEqual({ emailAddress: "me@example.com" });
    expect(parsePubSubPush(push({ historyId: "1" }))).toBeNull();
    expect(parsePubSubPush({ message: { data: "%%%" } })).toBeNull();
    expect(parsePubSubPush(null)).toBeNull();
  });
  it("合言葉は全部一致のときだけ。設定がそろっていなければ通知は使えない", () => {
    expect(sameSecret("abcdefgh12345678", "abcdefgh12345678")).toBe(true);
    expect(sameSecret("abcdefgh12345678", "abcdefgh1234567")).toBe(false);
    expect(sameSecret(null, "x")).toBe(false);
    const full = { VAPID_PUBLIC_KEY: "p", VAPID_PRIVATE_KEY: "k", VAPID_SUBJECT: "mailto:a@example.com", GMAIL_PUBSUB_TOPIC: "projects/p/topics/gmail", PUBSUB_VERIFICATION_TOKEN: "x".repeat(16) };
    expect(notifyConfigured(full)).toBe(true);
    expect(notifyConfigured({ ...full, GMAIL_PUBSUB_TOPIC: "gmail" })).toBe(false);
    expect(notifyConfigured({ ...full, PUBSUB_VERIFICATION_TOKEN: "short" })).toBe(false);
    expect(notifyConfigured({})).toBe(false);
  });
  it("watch は期限の2日前から付け直す。同じアカウントへのプッシュは間を空ける", () => {
    const now = 10_000_000_000;
    expect(watchNeedsRenewal(now + WATCH_RENEW_BEFORE_MS + 1, now)).toBe(false);
    expect(watchNeedsRenewal(now + WATCH_RENEW_BEFORE_MS - 1, now)).toBe(true);
    expect(watchNeedsRenewal(null, now)).toBe(true);
    expect(shouldPushNow(0, now)).toBe(true);
    expect(shouldPushNow(now - PUSH_MIN_INTERVAL_MS + 1, now)).toBe(false);
    expect(shouldPushNow(now - PUSH_MIN_INTERVAL_MS, now)).toBe(true);
  });
});

describe("通知の文（差出人・件名だけ。本文は入れない）", () => {
  it("1通なら差出人と件名、2通以上なら件数と差出人", () => {
    expect(buildNotification([])).toBeNull();
    expect(buildNotification([{ account: ME, from: "田中 <tanaka@example.com>", subject: "  見積の件\n" }])).toEqual({ title: "田中", body: "見積の件", tag: "remail-new" });
    expect(buildNotification([{ account: ME, from: "a@example.com", subject: "" }])?.body).toBe("（件名なし）");
    const many = buildNotification([1, 2, 3, 4].map(i => ({ account: ME, from: `U${i} <u${i}@example.com>`, subject: "s" })));
    expect(many).toEqual({ title: "4件の新着メール", body: "U1、U2、U3 ほか", tag: "remail-new" });
  });
  it("「ここまで通知した」時刻：無い・未来・古すぎるものを直す", () => {
    const now = 1_000_000_000_000;
    expect(peekSince(undefined, now)).toBe(now - PEEK_DEFAULT_LOOKBACK_MS);
    expect(peekSince(now + 5, now)).toBe(now - PEEK_DEFAULT_LOOKBACK_MS);
    expect(peekSince(now - 1000, now)).toBe(now - 1000);
    expect(peekSince(1, now)).toBe(now - 24 * 3600 * 1000);
  });
});

describe("通知の設定（端末側）", () => {
  it("この端末で通知するアカウントの読み書き・ログインしているものだけに絞る", () => {
    expect(readNotifyAccounts('["Me@Example.com","x",3,"me@example.com"]')).toEqual([ME]);
    expect(readNotifyAccounts("{broken")).toEqual([]);
    expect(toggleNotifyAccount([ME], B, true)).toEqual([ME, B]);
    expect(toggleNotifyAccount([ME, B], "ME@example.com", false)).toEqual([B]);
    expect(onlyLoggedIn([ME, B], [ME])).toEqual([ME]);
  });
  it("全体のオン／オフ：保存が無ければオン（以前のアカウントごとの設定をそのまま使う）。オフの間はどれも通知しない", () => {
    expect(readNotifyEnabled(null)).toBe(true);
    expect(readNotifyEnabled("true")).toBe(true);
    expect(readNotifyEnabled("false")).toBe(false);
    expect(effectiveNotifyAccounts(true, [ME, B])).toEqual([ME, B]);
    expect(effectiveNotifyAccounts(false, [ME, B])).toEqual([]);
  });
  it("画面に出す状態：iPhone はホーム画面に追加が先、拒否・未設定・非対応を見分ける", () => {
    const base = { hasPush: true, hasNotification: true, isIos: false, standalone: false, configured: true, permission: "default" };
    expect(notifyStatus(base)).toBe("ready");
    expect(notifyStatus({ ...base, isIos: true })).toBe("ios-install");
    expect(notifyStatus({ ...base, isIos: true, standalone: true })).toBe("ready");
    expect(notifyStatus({ ...base, hasPush: false })).toBe("unsupported");
    expect(notifyStatus({ ...base, configured: false })).toBe("not-configured");
    expect(notifyStatus({ ...base, permission: "denied" })).toBe("denied");
  });
});

describe("D1 の保存（暗号化・HMAC・watch を止める判断）", () => {
  let db: FakeD1;
  beforeEach(() => { db = createFakeD1(); });
  const asDb = () => db as unknown as CloudflareEnv["DB"];
  it("受け口・アドレス・トークンは平文で置かない", async () => {
    await store.saveSubscription(asDb(), ME, FCM, [ME, B], 1);
    await store.saveWatch(asDb(), ME, "1//refresh-secret", 999, 1);
    const dump = JSON.stringify([db.dump("push_subscriptions"), db.dump("push_targets"), db.dump("gmail_watches")]);
    expect(dump).not.toContain("fcm.googleapis.com");
    expect(dump).not.toContain("example.com");
    expect(dump).not.toContain("refresh-secret");
    expect((await store.targetsOf(asDb(), ME, FCM)).sort()).toEqual([B, ME]);
    expect((await store.endpointsForAccount(asDb(), B)).map(t => t.endpoint)).toEqual([FCM]);
  });
  it("ほかの人の受け口を指定しても、その端末の通知先は読めない・消せない", async () => {
    await store.saveSubscription(asDb(), ME, FCM, [ME], 1);
    expect(await store.targetsOf(asDb(), "other@example.com", FCM)).toEqual([]);
    expect(await store.deleteSubscription(asDb(), "other@example.com", FCM)).toEqual([]);
    expect(await store.targetsOf(asDb(), ME, FCM)).toEqual([ME]);
  });
  it("端末から外したアカウントは、ほかに通知する端末が無いときだけ watch を止める対象になる", async () => {
    await store.saveSubscription(asDb(), ME, FCM, [ME, B], 1);
    await store.saveSubscription(asDb(), ME, MOZ, [B], 1);
    // FCM の端末から B を外しても、MOZ の端末がまだ B を通知するので止めない。ME は誰も通知しなくなるので止める
    const orphaned = await store.saveSubscription(asDb(), ME, FCM, [], 2);
    expect(orphaned).toEqual([await store.accountKeyOf(ME)]);
    // MOZ の端末の登録を消すと、B も止める
    expect(await store.deleteSubscription(asDb(), ME, MOZ)).toEqual([await store.accountKeyOf(B)]);
  });
  it("アカウントからログアウトしたら、本人のどの端末からも外す。watch の定期の更新は通知する端末があるものだけ", async () => {
    await store.saveSubscription(asDb(), ME, FCM, [ME, B], 1);
    await store.saveSubscription(asDb(), ME, MOZ, [B], 1);
    await store.saveWatch(asDb(), ME, "rt1", 100, 1);
    await store.saveWatch(asDb(), B, "rt2", 100, 1);
    expect(await store.removeAccountForOwner(asDb(), ME, B)).toEqual([await store.accountKeyOf(B)]);
    expect((await store.watchesDue(asDb(), 200)).map(w => w.account_key)).toEqual([await store.accountKeyOf(ME)]);
    expect((await store.orphanWatches(asDb())).map(w => w.account_key)).toEqual([await store.accountKeyOf(B)]);
  });
});
