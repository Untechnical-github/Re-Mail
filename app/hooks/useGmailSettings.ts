// Gmail の設定（自動返信・差出人の名前と署名）を、設定画面のアカウントのタブを開いたときに読み、書き換える（README §13.17）。
// 値はメモリにだけ持つ（Gmail が正。端末にも D1 にも保存しない）
import { fetchUntilLoaded } from "../lib/loadRetry";
import { useRef, useState } from "react";
import type { Session } from "next-auth";
import { gatedFetch } from "../lib/requestGate";
import { logWarn } from "../lib/safeLog";
import { SIGNATURE_MAX, type VacationSettings } from "../lib/gmailSettings";

export type GmailSettingsLoad<T> = { status: "loading" | "ok" | "scope" | "reauth" | "error"; value: T | null };
// retryable：入力の検証で断られたのではない失敗（トーストに「再試行」を付ける）
export type GmailSettingsSaveResult = { ok: true } | { ok: false; message: string; retryable: boolean };

const failureMessage = (status: number, data: { error?: string; reason?: string } | null): string => {
  // ログイン切れ・権限なしは文を出さない（ログイン画面で案内する。2026-12-27 本人指示）
  if (reloginReason(status, data)) return "";
  if (data?.error === "INVALID" && data.reason) return data.reason;
  if (data?.error === "SIGNATURE_TOO_LONG") return `署名は${SIGNATURE_MAX}文字までです`;
  if (data?.error === "INVALID_NAME") return "名前に改行は入れられません";
  return "保存できませんでした";
};
const retryableFailure = (data: { error?: string } | null): boolean =>
  !["INVALID", "SIGNATURE_TOO_LONG", "INVALID_NAME"].includes(data?.error ?? "");
const reloginReason = (status: number, data: { error?: string } | null): "expired" | "scope" | null =>
  status === 401 ? "expired" : status === 403 && data?.error === "SCOPE_MISSING" ? "scope" : null;
const loadStatus = (status: number, data: { error?: string } | null): GmailSettingsLoad<never>["status"] =>
  status === 401 ? "reauth" : status === 403 && data?.error === "SCOPE_MISSING" ? "scope" : "error";

export function useGmailSettings({ session, onSendAsSaved, onRelogin }: {
  session: Session | null;
  // 保存がログイン切れ・権限なしで断られたとき（ログイン画面で案内する。useMailApp.ts の requestRelogin）
  onRelogin: (account: string, reason: "expired" | "scope") => void;
  // 差出人の名前・署名を保存できたとき（作成画面の署名を入れ替えるため useSendAs に入れる）
  onSendAsSaved: (account: string, sendAsEmail: string, saved: { displayName: string; signature: string }) => void;
}) {
  const me = session?.user?.email || "";
  const acct = (account: string) => (account && account !== me ? `&accountEmail=${encodeURIComponent(account)}` : "");
  const [vacationByAccount, setVacationByAccount] = useState<Record<string, GmailSettingsLoad<VacationSettings>>>({});
  const loadingRef = useRef(new Set<string>());

  const load = async <T,>(kind: "vacation", account: string, pick: (d: Record<string, unknown>) => T | null, set: React.Dispatch<React.SetStateAction<Record<string, GmailSettingsLoad<T>>>>) => {
    const key = `${kind} ${account}`;
    if (loadingRef.current.has(key)) return;
    loadingRef.current.add(key);
    set(prev => ({ ...prev, [account]: { status: "loading", value: prev[account]?.value ?? null } }));
    try {
      // 読めるまで少しあけて取り直す（lib/loadRetry.ts。通信できなければ null）
      const res = await fetchUntilLoaded(() => gatedFetch(`/api/gmail-settings?kind=${kind}${acct(account)}`, { cache: "no-store" }, "normal"));
      if (!res) throw new Error("offline");
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      if (res.ok && data) set(prev => ({ ...prev, [account]: { status: "ok", value: pick(data) } }));
      else {
        logWarn(`settings.${kind}.load`, { status: res.status });
        set(prev => ({ ...prev, [account]: { status: loadStatus(res.status, data as { error?: string } | null), value: null } }));
      }
    } catch (e) {
      logWarn(`settings.${kind}.load`, {}, e);
      set(prev => ({ ...prev, [account]: { status: "error", value: null } }));
    } finally {
      loadingRef.current.delete(key);
    }
  };
  const loadVacation = (account: string) => load("vacation", account, d => (d.vacation as VacationSettings) || null, setVacationByAccount);

  // 保存（送り直さない。失敗は文で返し、画面が伝える）
  const post = async (account: string, body: Record<string, unknown>): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> => {
    try {
      const res = await fetch("/api/gmail-settings", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, accountEmail: account }) });
      const data = (await res.json().catch(() => null)) as Record<string, unknown> | null;
      const reason = res.ok ? null : reloginReason(res.status, data as { error?: string } | null);
      if (reason) onRelogin(account, reason);
      return { ok: res.ok, status: res.status, data };
    } catch {
      return { ok: false, status: 0, data: null };
    }
  };
  const saveVacation = async (account: string, settings: VacationSettings, originalText: string): Promise<GmailSettingsSaveResult> => {
    const r = await post(account, { kind: "vacation", settings, originalText });
    if (!r.ok || !r.data?.vacation) { logWarn("settings.vacation.save", { status: r.status }); return { ok: false, message: failureMessage(r.status, r.data as { error?: string } | null), retryable: retryableFailure(r.data as { error?: string } | null) }; }
    setVacationByAccount(prev => ({ ...prev, [account]: { status: "ok", value: r.data!.vacation as VacationSettings } }));
    return { ok: true };
  };
  const saveSendAs = async (account: string, sendAsEmail: string, patch: { displayName?: string; signature?: string }): Promise<GmailSettingsSaveResult> => {
    const r = await post(account, { kind: "sendAs", sendAsEmail, ...patch });
    if (!r.ok) { logWarn("settings.sendAs.save", { status: r.status }); return { ok: false, message: failureMessage(r.status, r.data as { error?: string } | null), retryable: retryableFailure(r.data as { error?: string } | null) }; }
    onSendAsSaved(account, sendAsEmail, { displayName: String(r.data?.displayName ?? patch.displayName ?? ""), signature: String(r.data?.signature ?? patch.signature ?? "") });
    return { ok: true };
  };

  return { vacationByAccount, loadVacation, saveVacation, saveSendAs };
}
