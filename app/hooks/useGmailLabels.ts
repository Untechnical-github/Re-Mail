// Gmail のラベルの一覧（labels.list）と新しいラベルの作成（labels.create）（README §13.10・§14.6 の label_edit）。
// アカウントごとに持つ。アカウントがそろったら一度ずつ読み（吹き出しにラベルの名前を出すため）、ラベルを選ぶ画面を開いたときにも読み直す。
// 作るのは送り直さない（二重にできるため）。同じ名前がもうあれば一覧を読み直してそれを使う。
// 読めなくても、ほかの機能・ほかのアカウントは止めない（ラベルの名前が出ないだけ）
import { fetchUntilLoaded } from "../lib/loadRetry";
import { useEffect, useRef, useState } from "react";
import type { Session } from "next-auth";
import { gatedFetch } from "../lib/requestGate";
import { logWarn } from "../lib/safeLog";
import { applyLabelRenames, cleanLabelName, labelRenamePlan, mergeCreatedLabels, upsertCreatedLabel, type GmailLabel } from "../lib/gmailLabels";

export type AccountLabels = { status: "loading" | "ok" | "reauth" | "error"; labels: GmailLabel[] };
export type LabelCreateResult = { ok: true; label: GmailLabel } | { ok: false; message: string };
export type LabelUpdateResult = { ok: true } | { ok: false; message: string };

export function useGmailLabels({ session, accounts, enabled, onRelogin }: {
  session: Session | null; accounts: string[]; enabled: boolean;
  // 書き込みがログイン切れ（401）で断られたとき（文は出さずログイン画面で案内する。useMailApp.ts の requestRelogin）
  onRelogin: (account: string, reason: "expired") => void;
}) {
  const [byAccount, setByAccount] = useState<Record<string, AccountLabels>>({});
  const loadingRef = useRef(new Set<string>());
  // この端末で作ったラベル（アカウントごと）。あとから届く取得結果に重ねる（古い結果で消さない）
  const createdRef = useRef<Record<string, GmailLabel[]>>({});
  const me = session?.user?.email || "";
  const reauth = (account: string) => { onRelogin(account, "expired"); return ""; };
  const acctParam = (account: string) => (account && account !== me ? `&accountEmail=${encodeURIComponent(account)}` : "");

  const loadLabels = async (account: string): Promise<AccountLabels> => {
    const key = account.toLowerCase();
    loadingRef.current.add(key);
    setByAccount(prev => ({ ...prev, [account]: { status: "loading", labels: prev[account]?.labels || [] } }));
    let next: AccountLabels;
    try {
      // 読めるまで少しあけて取り直す（lib/loadRetry.ts。通信できなければ null）
      const res = await fetchUntilLoaded(() => gatedFetch(`/api/emails?labels=1${acctParam(account)}`, { cache: "no-store" }, "low"));
      if (!res) throw new Error("offline");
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
      return { ok: false, message: res.status === 401 ? reauth(account)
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

  // 名前の変更・削除（設定の「ラベル」。2026-12-20）。ラベルは ID で持つので、メールに付いたラベル・ラベルのタブは名前だけが変わる／消える
  // ログイン切れ：ログイン画面で案内し、文は空（画面は空の文を出さない）
  const sendLabelUpdate = async (body: Record<string, unknown>): Promise<Response | null> => {
    try {
      return await fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
    } catch (e) {
      logWarn("labels.update", {}, e);
      return null;
    }
  };
  // この端末で作ったラベルの控えも合わせる（古い取得結果に重ねたときに古い名前・消したラベルが戻らないように）
  const updateCreated = (account: string, f: (labels: GmailLabel[]) => GmailLabel[]) => {
    const key = account.toLowerCase();
    if (createdRef.current[key]) createdRef.current[key] = f(createdRef.current[key]);
  };

  const renameLabel = async (account: string, labelId: string, rawName: string): Promise<LabelUpdateResult> => {
    const plan = labelRenamePlan(byAccount[account]?.labels || [], labelId, rawName);
    if (!plan.ok) {
      if (plan.reason === "same") return { ok: true };
      return { ok: false, message: plan.reason === "exists" ? "同じ名前のラベルがすでにあります。別の名前にしてください。"
        : plan.reason === "tooLong" ? "中に入っているラベルの名前が225文字を超えるため、この名前にできません。短い名前にしてください。"
        : plan.reason === "missing" ? "このラベルが見つかりませんでした。開き直して一覧を確かめてください。"
        : "ラベルの名前を確かめてください（空・225文字を超える・「受信トレイ」などGmailの決まった名前は使えません）。" };
    }
    // 親から順に1つずつ送る（子ラベルの付け替え）。途中で失敗したら止めて、一覧を読み直して今の名前を出す
    const done: typeof plan.renames = [];
    let failed: Response | null | undefined;
    for (const r of plan.renames) {
      const res = await sendLabelUpdate({ action: "labelRename", accountEmail: account, labelId: r.id, name: r.name });
      if (!res?.ok) { failed = res; break; }
      done.push(r);
    }
    if (done.length) {
      updateCreated(account, l => applyLabelRenames(l, done));
      setByAccount(prev => ({ ...prev, [account]: { status: prev[account]?.status || "ok", labels: applyLabelRenames(prev[account]?.labels || [], done) } }));
    }
    if (failed === undefined) return { ok: true };
    if (failed) logWarn("labels.rename", { status: failed.status, count: done.length });
    void loadLabels(account);
    const partial = done.length ? `（${plan.renames.length}件のうち${done.length}件は変わりました）` : "";
    // ログイン切れでも一部が変わっていれば、そのことは伝える
    return { ok: false, message: failed?.status === 401 && !partial ? reauth(account)
      : failed?.status === 409 ? `同じ名前のラベルがすでにあります。別の名前にしてください。${partial}`
      : `ラベルの名前を変えられませんでした${partial}。一覧を読み直したので、確かめてもう一度お試しいただくか、純正 Gmail で変えてください。` };
  };

  const deleteLabel = async (account: string, labelId: string): Promise<LabelUpdateResult> => {
    const res = await sendLabelUpdate({ action: "labelDelete", accountEmail: account, labelId });
    if (res?.ok) {
      updateCreated(account, l => l.filter(x => x.id !== labelId));
      setByAccount(prev => ({ ...prev, [account]: { status: prev[account]?.status || "ok", labels: (prev[account]?.labels || []).filter(l => l.id !== labelId) } }));
      return { ok: true };
    }
    if (res) logWarn("labels.delete", { status: res.status });
    // 消せたか分からないときは一覧を読み直す（消えていれば一覧からも消える）
    if (!res) void loadLabels(account);
    return { ok: false, message: res?.status === 401 ? reauth(account)
      : !res ? "ラベルを削除できたか確かめられませんでした。一覧を読み直したので、確かめてもう一度お試しください。"
      : "ラベルを削除できませんでした。時間をおいてもう一度お試しいただくか、純正 Gmail で削除してください。" };
  };

  return { labelsByAccount: byAccount, loadLabels, createLabel, renameLabel, deleteLabel };
}
