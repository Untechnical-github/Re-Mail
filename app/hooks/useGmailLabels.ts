// Gmail のラベルの一覧（labels.list）と新しいラベルの作成（labels.create）（README §13.10・§14.6 の label_edit）。
// アカウントごとに持つ。アカウントがそろったら一度ずつ読み（吹き出しにラベルの名前を出すため）、ラベルを選ぶ画面を開いたときにも読み直す。
// 作るのは送り直さない（二重にできるため）。同じ名前がもうあれば一覧を読み直してそれを使う。
// 読めなくても、ほかの機能・ほかのアカウントは止めない（ラベルの名前が出ないだけ）
import { useEffect, useRef, useState } from "react";
import type { Session } from "next-auth";
import { gatedFetch } from "../lib/requestGate";
import { logWarn } from "../lib/safeLog";
import { cleanLabelName, mergeCreatedLabels, upsertCreatedLabel, type GmailLabel } from "../lib/gmailLabels";

export type AccountLabels = { status: "loading" | "ok" | "reauth" | "error"; labels: GmailLabel[] };
export type LabelCreateResult = { ok: true; label: GmailLabel } | { ok: false; message: string };

export function useGmailLabels({ session, accounts, enabled }: { session: Session | null; accounts: string[]; enabled: boolean }) {
  const [byAccount, setByAccount] = useState<Record<string, AccountLabels>>({});
  const loadingRef = useRef(new Set<string>());
  // この端末で作ったラベル（アカウントごと）。あとから届く取得結果に重ねる（古い結果で消さない）
  const createdRef = useRef<Record<string, GmailLabel[]>>({});
  const me = session?.user?.email || "";
  const acctParam = (account: string) => (account && account !== me ? `&accountEmail=${encodeURIComponent(account)}` : "");

  const loadLabels = async (account: string): Promise<AccountLabels> => {
    const key = account.toLowerCase();
    loadingRef.current.add(key);
    setByAccount(prev => ({ ...prev, [account]: { status: "loading", labels: prev[account]?.labels || [] } }));
    let next: AccountLabels;
    try {
      const res = await gatedFetch(`/api/emails?labels=1${acctParam(account)}`, { cache: "no-store" }, "low");
      if (res.ok) {
        const data = (await res.json()) as { labels?: GmailLabel[] };
        next = { status: "ok", labels: mergeCreatedLabels(Array.isArray(data.labels) ? data.labels : [], createdRef.current[key] || []) };
      } else {
        logWarn("labels.load", { status: res.status });
        next = { status: res.status === 401 ? "reauth" : "error", labels: [] };
      }
    } catch (e) {
      logWarn("labels.load", {}, e);
      next = { status: "error", labels: [] };
    } finally {
      loadingRef.current.delete(key);
    }
    // 読めなかったときは、前に読めた一覧を残す（名前の表示を消さない）
    setByAccount(prev => ({ ...prev, [account]: next.status === "ok" ? next : { status: next.status, labels: prev[account]?.labels || [] } }));
    return next;
  };

  const accountsKey = accounts.join(",");
  useEffect(() => {
    if (!enabled || !session) return;
    let cancelled = false;
    void (async () => {
      for (const a of accounts) {
        if (cancelled) return;
        if (byAccount[a] || loadingRef.current.has(a.toLowerCase())) continue;
        await loadLabels(a);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- アカウントの顔ぶれが変わったときだけ（読み終えた分は読み直さない）
  }, [enabled, accountsKey, session]);

  const createLabel = async (account: string, rawName: string): Promise<LabelCreateResult> => {
    const name = cleanLabelName(rawName);
    if (!name) return { ok: false, message: "ラベルの名前を確かめてください（空・225文字を超える・「受信トレイ」などGmailの決まった名前は使えません）。" };
    try {
      const res = await fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "labelCreate", accountEmail: account, name }) });
      if (res.ok) {
        const data = (await res.json()) as { label?: GmailLabel };
        if (data.label) {
          const label = upsertCreatedLabel([], data.label)[0];
          createdRef.current[account.toLowerCase()] = upsertCreatedLabel(createdRef.current[account.toLowerCase()] || [], label);
          // 一覧の状態をすぐ更新する（ラベルの画面・検索・フィルターは同じ状態を見る。取り直しはしない）
          setByAccount(prev => ({ ...prev, [account]: { status: "ok", labels: upsertCreatedLabel(prev[account]?.labels || [], label) } }));
          return { ok: true, label };
        }
      }
      if (res.status === 409) {
        // 同じ名前のラベルがもうある：一覧を読み直して、それを使う
        const st = await loadLabels(account);
        const found = st.labels.find(l => l.type === "user" && l.name.toLowerCase() === name.toLowerCase());
        if (found) return { ok: true, label: found };
        return { ok: false, message: "同じ名前のラベルがすでにあります。一覧から選んでください。" };
      }
      logWarn("labels.create", { status: res.status });
      return { ok: false, message: res.status === 401
        ? "ログインが切れているため、ラベルを作れませんでした。プロフィールのボタンから再ログインしてから、もう一度お試しください。"
        : "ラベルを作れませんでした。時間をおいてもう一度お試しいただくか、純正 Gmail で作ってください。" };
    } catch (e) {
      logWarn("labels.create", {}, e);
      // 作れたか分からない：一覧を読み直して確かめる（作れていればそれを使う。送り直さない）
      const st = await loadLabels(account);
      const found = st.labels.find(l => l.type === "user" && l.name.toLowerCase() === name.toLowerCase());
      if (found) return { ok: true, label: found };
      return { ok: false, message: "ラベルを作れたか確かめられませんでした。通信状況を確認して、もう一度お試しください。" };
    }
  };

  return { labelsByAccount: byAccount, loadLabels, createLabel };
}
