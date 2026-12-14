// Service Worker（/sw.js。README §13.16）。PWA としてインストールできるようにし、新着通知のプッシュで起こされたら、
// この端末で通知するアカウントの新着の差出人・件名を自分で取って（/api/notify の peek）通知を出す。本文は取らない・出さない。
// 押したら Re:Mail を開く。オフラインのキャッシュは持たない（メールを端末の別の場所に置かないため）。
// 「ここまで通知した」時刻だけを Cache Storage に置く（ログアウトで消す。deviceData.ts）
export const dynamic = "force-static";

const SW_SOURCE = `"use strict";
const STATE_CACHE = "remail-notify-v1";
const STATE_URL = "/__remail_notify_state";
async function readState() {
  try { const c = await caches.open(STATE_CACHE); const r = await c.match(STATE_URL); return r ? await r.json() : { since: {} }; } catch (e) { return { since: {} }; }
}
async function writeState(s) {
  try { const c = await caches.open(STATE_CACHE); await c.put(STATE_URL, new Response(JSON.stringify(s), { headers: { "Content-Type": "application/json" } })); } catch (e) {}
}
self.addEventListener("install", () => { self.skipWaiting(); });
self.addEventListener("activate", (e) => { e.waitUntil(self.clients.claim()); });
async function onPush() {
  const sub = await self.registration.pushManager.getSubscription();
  if (!sub) return;
  // 画面を見ているなら、画面が自分で新着を取るので出さない
  const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
  if (wins.some((w) => w.visibilityState === "visible" && w.focused)) return;
  const st = await readState();
  let data = null;
  try {
    const res = await fetch("/api/notify", { method: "POST", credentials: "same-origin", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "peek", endpoint: sub.endpoint, since: st.since || {} }) });
    if (res.ok) data = await res.json();
  } catch (e) {}
  if (data && data.cursors) { st.since = Object.assign({}, st.since || {}, data.cursors); await writeState(st); }
  const n = data && data.notification;
  if (n) return self.registration.showNotification(n.title, { body: n.body, tag: n.tag, renotify: true, icon: "/icon.svg", data: { url: "/" } });
  // 取りにいけなかった（ログインが切れた・通信できない）ときは、中身の無い知らせだけを出す
  if (!data) return self.registration.showNotification("Re:Mail", { body: "新着メールがあります", tag: "remail-new", icon: "/icon.svg", data: { url: "/" } });
}
self.addEventListener("push", (e) => { e.waitUntil(onPush()); });
self.addEventListener("notificationclick", (e) => {
  e.notification.close();
  e.waitUntil((async () => {
    const wins = await self.clients.matchAll({ type: "window", includeUncontrolled: true });
    const w = wins.find((c) => new URL(c.url).origin === self.location.origin);
    if (w) return w.focus();
    return self.clients.openWindow("/");
  })());
});
self.addEventListener("message", (e) => {
  if (e.data && e.data.type === "remail-notify-reset") e.waitUntil(caches.delete(STATE_CACHE));
});
`;

export function GET() {
  return new Response(SW_SOURCE, {
    headers: {
      "Content-Type": "application/javascript; charset=utf-8",
      // 新しい版をすぐ使うため、毎回確かめさせる
      "Cache-Control": "no-cache",
    },
  });
}
