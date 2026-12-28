// アカウントを1つだけログアウトする・連携を外す（ほかのアカウントはそのまま。端末のそのアカウントのデータを消す）。
// すべてのアカウントからログアウトする（連携もすべて外す）。
// useMailApp.ts から分けた（動きは変えない）
import type { MutableRefObject } from "react";
import { navPageMemory } from "../lib/navPageMemory";
import { signOut, type useSession } from "next-auth/react";
import type { Session } from "next-auth";
import type { Email } from "../types/email";
import { clearDeviceData, clearAccountDeviceData, DEVICE_OWNER_KEY } from "../lib/deviceData";
import { type RoomKeyStr, decodeRoomKey } from "../lib/roomKey";
import { logError } from "../lib/safeLog";
import { accountUnlinked } from "../lib/writeVerify";
import type { SetState } from "./mailAppTypes";

export function useAccounts({
  session, updateSession, linkedAccountsRef, setLinkedAccounts, reauthNeededAccounts, setReauthNeededAccounts, setLinkedAccountProfiles,
  setEmails, setCurrentNextPageTokens, selectedSender, setSelectedSender, showErrorToast, disableNotificationsOnDevice,
}: {
  session: Session | null;
  updateSession: ReturnType<typeof useSession>["update"];
  linkedAccountsRef: MutableRefObject<string[]>;
  setLinkedAccounts: SetState<string[]>;
  reauthNeededAccounts: string[];
  setReauthNeededAccounts: SetState<string[]>;
  setLinkedAccountProfiles: SetState<Record<string, { name?: string; picture?: string }>>;
  setEmails: SetState<Email[]>;
  setCurrentNextPageTokens: SetState<Record<string, string | null>>;
  selectedSender: RoomKeyStr | null;
  setSelectedSender: SetState<RoomKeyStr | null>;
  showErrorToast: (message: string, onRetry?: () => void) => void;
  // すべてログアウトする前に、この端末の新着通知を止める（README §13.16）
  disableNotificationsOnDevice: () => Promise<void>;
}) {
  // アカウント連携の解除。D1のlinked_accounts行だけを消す（chat_configsは再連携時に復元できるようあえて残す。
  // /api/accounts のDELETEハンドラ自体の方針と同じ）。ローカル側はそのアカウント分のメールを一覧から
  // 即座に取り除き、開いていたチャットがそのアカウントのものだった場合は閉じる
  // アカウントを1つだけログアウトする。ほかのアカウントはログインしたまま使える。
  // ログインのセッションを持っているアカウントをログアウトするときは、ほかのアカウントの1つにセッションを引き継ぐ
  // （サーバーの auth.ts）。ほかに使えるアカウントが無ければ、すべてログアウトする
  const logoutAccount = async (account: string) => {
    const me = session?.user?.email || "";
    if (account.toLowerCase() !== me.toLowerCase()) {
      await unlinkAccount(account);
      return;
    }
    const next = linkedAccountsRef.current.find(a => !reauthNeededAccounts.includes(a));
    if (!next) {
      await logoutAll();
      return;
    }
    try {
      const updated = await updateSession({ switchTo: next });
      if ((updated?.user?.email || "").toLowerCase() !== next.toLowerCase()) throw new Error("switch failed");
    } catch (e) {
      logError("accounts.logoutOne", {}, e);
      showErrorToast("ログアウトできませんでした", () => { void logoutAccount(account); });
      return;
    }
    // ログアウトしたアカウントの端末のデータ（添付・ピン留めの中身・下書き）だけを消し、残りのアカウントの分は残す
    await clearAccountDeviceData(me);
    try {
      localStorage.setItem(DEVICE_OWNER_KEY, next);
      localStorage.removeItem("remail_selected_sender");
      localStorage.removeItem("remail_scroll_main");
    } catch { /* 端末の保存領域が使えなくても続ける */ }
    window.location.reload();
  };

  // すべてのアカウントからログアウトする。先にサーバーの連携（linked_accounts）をすべて外す。
  // 外さずにセッションだけ切ると、同じアカウントでログインし直したときに前の連携アカウントまでログインしたように戻る（2026-12-21 本人報告）。
  // 外せなかったときはログアウトせずに伝える（このまま切ると連携が残るため）
  const logoutAll = async () => {
    try {
      const res = await fetch("/api/accounts?all=1", { method: "DELETE" });
      if (!res.ok) throw new Error(`status ${res.status}`);
    } catch (e) {
      logError("accounts.logoutAll", {}, e);
      showErrorToast("ログアウトできませんでした", () => { void logoutAll(); });
      return;
    }
    // ログアウトの前に、この端末の新着通知を止め、端末に残したメールの中身・下書き・添付を消す（共有の PC で次の人に見られないように）
    await disableNotificationsOnDevice();
    await clearDeviceData();
    await signOut({ callbackUrl: "/" });
  };

  const unlinkAccount = async (accountEmail: string) => {
    const myEmail = session?.user?.email || "";
    // ナビバーで戻すために覚えた検索・設定の中身（外したアカウントの画面・アドレスを含みうる）は捨てる
    navPageMemory.clear();
    setLinkedAccounts(prev => prev.filter(a => a !== accountEmail));
    linkedAccountsRef.current = linkedAccountsRef.current.filter(a => a !== accountEmail);
    setReauthNeededAccounts(prev => prev.filter(a => a !== accountEmail));
    setLinkedAccountProfiles(prev => {
      const next = { ...prev };
      delete next[accountEmail];
      return next;
    });
    setEmails(prev => prev.filter((e) => (e.accountId || myEmail) !== accountEmail));
    setCurrentNextPageTokens(prev => {
      const next = { ...prev };
      delete next[accountEmail];
      return next;
    });
    if (selectedSender) {
      try {
        if (decodeRoomKey(selectedSender).accountEmail === accountEmail) {
          setSelectedSender(null);
          if (typeof window !== "undefined") {
            localStorage.removeItem("remail_selected_sender");
            localStorage.removeItem("remail_scroll_main");
          }
        }
      } catch { /* 複合キーでない古いデータは無視 */ }
    }
    // 端末に残したそのアカウントの添付・下書き（と以前のピン留めの端末キャッシュ）を消す
    await clearAccountDeviceData(accountEmail);
    try {
      const res = await fetch(`/api/accounts?account_email=${encodeURIComponent(accountEmail)}`, { method: "DELETE" });
      if (!res.ok) showErrorToast("ログアウトできませんでした", () => { void unlinkAccount(accountEmail); });
    } catch (e) {
      logError("accounts.unlink", {}, e);
      // 外せたか分からない：連携の一覧を読み直して確かめる（外れていれば何も出さない。読み直せなければ失敗として伝える）
      const unlinked = await fetch("/api/accounts", { cache: "no-store" })
        .then(async r => {
          const list = r.ok ? ((await r.json()) as { accounts?: { account_email: string }[] }).accounts : undefined;
          return Array.isArray(list) && accountUnlinked(list, accountEmail);
        })
        .catch(() => false);
      if (!unlinked) showErrorToast("ログアウトできませんでした", () => { void unlinkAccount(accountEmail); });
    }
  };

  return { logoutAccount, logoutAll, unlinkAccount };
}
