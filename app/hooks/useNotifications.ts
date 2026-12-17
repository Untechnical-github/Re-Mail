// 新着通知の端末側（README §13.16）。Service Worker（/sw.js）を登録し（PWA としてインストールできるようにする）、
// 設定で選んだアカウントの新着を、この端末にプッシュで知らせてもらう。どのアカウントをこの端末で通知するかと全体のオン／オフは端末ごと（端末だけに置く）。
// 全体がオフの間は登録を消して watch も止め、アカウントごとの設定だけ保持する（オンに戻せば元の状態に戻る）。
// 開くたびに登録を送り直す（ログインのアカウントが変わっていても、この端末の登録として置き換える。watch の期限が近ければサーバーが付け直す）。
// 失敗してもほかの機能は止めない（通知が届かないだけ。設定画面に状態を出す）
import { useEffect, useRef, useState } from "react";
import type { Session } from "next-auth";
import { logWarn } from "../lib/safeLog";
import {
  NOTIFY_ACCOUNTS_KEY, NOTIFY_ENABLED_KEY, applicationServerKey, effectiveNotifyAccounts, notifyStatus, onlyLoggedIn, readNotifyAccounts, readNotifyEnabled, toggleNotifyAccount, type NotifyStatus,
} from "../lib/notifyClient";

type Env = { hasPush: boolean; hasNotification: boolean; isIos: boolean; standalone: boolean };
function detectEnv(): Env {
  if (typeof window === "undefined") return { hasPush: false, hasNotification: false, isIos: false, standalone: false };
  const ua = navigator.userAgent || "";
  // iPadOS は Mac と名乗るので、タッチの有無でも見る
  const isIos = /iPhone|iPad|iPod/.test(ua) || (/Macintosh/.test(ua) && navigator.maxTouchPoints > 1);
  const standalone = window.matchMedia?.("(display-mode: standalone)").matches || (navigator as Navigator & { standalone?: boolean }).standalone === true;
  return { hasPush: "serviceWorker" in navigator && "PushManager" in window, hasNotification: "Notification" in window, isIos, standalone };
}

export function useNotifications({ session, loggedInAccounts, ready }: { session: Session | null; loggedInAccounts: string[]; ready: boolean }) {
  const [env] = useState<Env>(detectEnv);
  const [configured, setConfigured] = useState<boolean | null>(null);
  const [vapidKey, setVapidKey] = useState<string | null>(null);
  const [permission, setPermission] = useState<string>(() => (typeof Notification !== "undefined" ? Notification.permission : "default"));
  const [accounts, setAccounts] = useState<string[]>(() => (typeof localStorage !== "undefined" ? readNotifyAccounts(localStorage.getItem(NOTIFY_ACCOUNTS_KEY)) : []));
  const [enabled, setEnabled] = useState<boolean>(() => (typeof localStorage !== "undefined" ? readNotifyEnabled(localStorage.getItem(NOTIFY_ENABLED_KEY)) : true));
  const [subscribed, setSubscribed] = useState<boolean | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const syncedRef = useRef(false);

  const status: NotifyStatus = notifyStatus({ ...env, configured, permission });

  // Service Worker を登録し（インストールできるように）、サーバーの設定を聞く
  useEffect(() => {
    if (!session) return;
    if ("serviceWorker" in navigator) navigator.serviceWorker.register("/sw.js").catch(e => logWarn("notify.sw", {}, e));
    if (env.hasPush && "serviceWorker" in navigator) {
      navigator.serviceWorker.ready.then(reg => reg.pushManager.getSubscription()).then(sub => setSubscribed(!!sub)).catch(() => setSubscribed(false));
    } else setSubscribed(false);
    fetch("/api/notify", { cache: "no-store" })
      .then(r => (r.ok ? r.json() : null))
      .then((d: { configured?: boolean; vapidPublicKey?: string | null } | null) => { setConfigured(!!d?.configured); setVapidKey(d?.vapidPublicKey || null); })
      .catch(() => setConfigured(null));
  // eslint-disable-next-line react-hooks/exhaustive-deps -- ログインしたときに一度だけ（env は変わらない）
  }, [session]);

  const save = (list: string[]) => {
    setAccounts(list);
    try { localStorage.setItem(NOTIFY_ACCOUNTS_KEY, JSON.stringify(list)); } catch { /* 保存できなくても今の画面では使える */ }
  };
  const saveEnabled = (on: boolean) => {
    setEnabled(on);
    try { localStorage.setItem(NOTIFY_ENABLED_KEY, String(on)); } catch { /* 保存できなくても今の画面では使える */ }
  };

  const currentSubscription = async (): Promise<PushSubscription | null> => {
    if (!env.hasPush) return null;
    const reg = await navigator.serviceWorker.ready;
    return reg.pushManager.getSubscription();
  };

  // この端末の登録をサーバーに送る（list が空なら登録を消す）
  const sync = async (list: string[], allowPrompt: boolean): Promise<boolean> => {
    if (list.length === 0) {
      const sub = await currentSubscription().catch(() => null);
      if (sub) {
        await fetch("/api/notify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "unsubscribe", endpoint: sub.endpoint }) }).catch(() => {});
        await sub.unsubscribe().catch(() => {});
      }
      setSubscribed(false);
      return true;
    }
    if (status !== "ready" || !vapidKey) return false;
    let perm = typeof Notification !== "undefined" ? Notification.permission : "default";
    if (perm !== "granted") {
      if (!allowPrompt) return false;
      perm = await Notification.requestPermission();
      setPermission(perm);
      if (perm !== "granted") return false;
    }
    const reg = await navigator.serviceWorker.ready;
    const sub = (await reg.pushManager.getSubscription()) || (await reg.pushManager.subscribe({ userVisibleOnly: true, applicationServerKey: applicationServerKey(vapidKey) }));
    const res = await fetch("/api/notify", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "subscribe", endpoint: sub.endpoint, accounts: list }) });
    if (!res.ok) { logWarn("notify.subscribe", { status: res.status }); return false; }
    setSubscribed(true);
    const data = (await res.json().catch(() => null)) as { failed?: number } | null;
    if (data?.failed) setError("一部のアカウントで、新着を知らせてもらう登録ができませんでした。時間をおいてもう一度オンにしてください。");
    return true;
  };

  // 開くたびに：ログインしているアカウントに絞って送り直す（ログアウトしたアカウントの通知を止め、watch の期限が近ければ付け直す）。
  // 全体がオフなら登録を消す（アカウントごとの設定は保持。ほかに通知する端末が無ければサーバーが watch を止める）
  const loggedKey = loggedInAccounts.map(a => a.toLowerCase()).sort().join(",");
  useEffect(() => {
    if (!ready || syncedRef.current) return;
    if (!enabled) {
      syncedRef.current = true;
      void Promise.resolve().then(() => sync([], false)).catch(e => logWarn("notify.resync", {}, e));
      return;
    }
    if (configured !== true || !vapidKey) return;
    syncedRef.current = true;
    // ログアウトしたアカウントは送らない（端末に残っていても、送る一覧から外れるので止まる）
    const list = effectiveNotifyAccounts(enabled, onlyLoggedIn(accounts, loggedInAccounts));
    if (list.length === 0 && accounts.length === 0) return;
    // 描画が終わってから送る（送ったあとに画面の状態を変えることがあるため）
    void Promise.resolve().then(() => sync(list, false)).catch(e => logWarn("notify.resync", {}, e));
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき（アカウントと設定がそろったとき）に一度だけ
  }, [ready, configured, vapidKey, loggedKey, enabled]);

  // 設定画面のアカウントごとのオン／オフ（全体がオンのときだけ登録に反映し、許可を聞く。全体オフの間は設定だけ保持する）
  const setAccountNotify = async (account: string, on: boolean) => {
    setError(null);
    const next = toggleNotifyAccount(onlyLoggedIn(accounts, loggedInAccounts), account, on);
    if (!enabled) { save(next); return; }
    setBusy(true);
    try {
      const ok = await sync(next, true);
      if (ok) save(next);
      else if (on) setError(permissionMessage());
    } catch (e) {
      logWarn("notify.toggle", {}, e);
      setError("通知の設定を変えられませんでした。通信状況を確認して、もう一度お試しください。");
    } finally {
      setBusy(false);
    }
  };
  // 全体のオン／オフ。オフで登録を消し（watch も止まる）、オンで保持していたアカウントごとの設定に戻す
  const setNotifyEnabled = async (on: boolean) => {
    setError(null);
    setBusy(true);
    try {
      const ok = await sync(on ? onlyLoggedIn(accounts, loggedInAccounts) : [], true);
      if (ok) saveEnabled(on);
      else if (on) setError(permissionMessage());
    } catch (e) {
      logWarn("notify.enabled", {}, e);
      setError("通知の設定を変えられませんでした。通信状況を確認して、もう一度お試しください。");
    } finally {
      setBusy(false);
    }
  };
  const permissionMessage = () => (typeof Notification !== "undefined" && Notification.permission === "denied"
    ? "通知が拒否されています。ブラウザのサイトの設定で、このサイトの通知を「許可」にしてください。"
    : "通知をオンにできませんでした。");

  // この端末の通知をすべて止める（ログアウトのとき・設定画面）。失敗しても続ける
  const disableOnDevice = async () => {
    try {
      await sync([], false);
      navigator.serviceWorker?.controller?.postMessage({ type: "remail-notify-reset" });
    } catch (e) {
      logWarn("notify.disable", {}, e);
    }
    save([]);
    setEnabled(true);
  };

  return {
    notifyStatus: status, notifyAccounts: ready ? onlyLoggedIn(accounts, loggedInAccounts) : accounts,
    notifyEnabled: enabled, notifyPermission: permission, notifySubscribed: subscribed,
    notifyBusy: busy, notifyError: error, setAccountNotify, setNotifyEnabled, disableNotificationsOnDevice: disableOnDevice,
  };
}
