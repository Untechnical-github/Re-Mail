// Gmail のフィルター（users.settings.filters）の読み込み・作成・削除・既存のメールへの一回だけの適用（README §13.11・§14.8）。
// フィルターの保存先は Gmail だけで、実行も Gmail だけが行う（Re:Mail 独自の保存・自動適用は 2026-12-13 に廃止）。
// アカウントごとに一覧を持つ。権限（gmail.settings.basic）に同意する前のアカウントは status が "scope"（フィルターの画面で再ログインを促す。
// ほかの機能は止めない）。一覧の取得は以前の権限でも通るので、"scope" は作成・削除が SCOPE_MISSING で断られたときに付け、ページを読み直すまで保つ（gmailFilters.ts の afterFilterLoad）。作るのは送り直さない（二重にできるため。失敗・結果が分からないときは一覧を読み直して確かめる）
import { useEffect, useRef, useState } from "react";
import type { Session } from "next-auth";
import { gatedFetch } from "../lib/requestGate";
import { logWarn } from "../lib/safeLog";
import {
  afterFilterLoad, criteriaSearchQuery, markScopeMissing,
  type AccountFilters, type GmailFilter, type GmailFilterAction, type GmailFilterCriteria, type NewGmailFilter,
} from "../lib/gmailFilters";

export type { AccountFilters, FilterLoadStatus } from "../lib/gmailFilters";
export type ForwardingState = { status: "loading" | "ok" | "scope" | "reauth" | "error"; addresses: { email: string; verified: boolean }[] };
export type FilterWriteResult = { created: number; failed: number; scope: boolean };

export function useGmailFilters({ session, accounts, enabled }: {
  session: Session | null;
  // ログインしているアカウント（主アドレス）
  accounts: string[];
  // 一覧を読み始めてよいか（連携アカウントの一覧を読み終えてから）
  enabled: boolean;
}) {
  const [byAccount, setByAccount] = useState<Record<string, AccountFilters>>({});
  const loadingRef = useRef(new Set<string>());
  // 作成・削除で SCOPE_MISSING を返されたアカウント（小文字）
  const scopeMissingRef = useRef(new Set<string>());
  const markScope = (account: string) => {
    scopeMissingRef.current.add(account.toLowerCase());
    setByAccount(prev => ({ ...prev, [account]: markScopeMissing(prev[account]) }));
  };
  const me = session?.user?.email || "";
  const acctParam = (account: string) => (account && account !== me ? `&accountEmail=${encodeURIComponent(account)}` : "");

  const loadFilters = async (account: string): Promise<AccountFilters> => {
    const key = account.toLowerCase();
    loadingRef.current.add(key);
    setByAccount(prev => ({ ...prev, [account]: { status: "loading", filters: prev[account]?.filters || [] } }));
    let next: AccountFilters;
    try {
      // 一覧は裏の取得（利用量の配分で待つことがある。requestGate.ts）
      const res = await gatedFetch(`/api/emails?filters=1${acctParam(account)}`, { cache: "no-store" }, "low");
      if (res.ok) {
        const data = (await res.json()) as { filters?: GmailFilter[] };
        next = { status: "ok", filters: Array.isArray(data.filters) ? data.filters : [] };
      } else {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        next = { status: res.status === 403 && data?.error === "SCOPE_MISSING" ? "scope" : res.status === 401 ? "reauth" : "error", filters: [] };
        logWarn("filters.load", { status: res.status });
      }
    } catch (e) {
      logWarn("filters.load", {}, e);
      next = { status: "error", filters: [] };
    } finally {
      loadingRef.current.delete(key);
    }
    next = afterFilterLoad(next, scopeMissingRef.current.has(key));
    setByAccount(prev => ({ ...prev, [account]: next }));
    return next;
  };

  // ログインしているアカウントの一覧を、順に一度だけ読む（アカウントが増えたらその分を読む）
  const accountsKey = accounts.join(",");
  useEffect(() => {
    if (!enabled || !session) return;
    let cancelled = false;
    void (async () => {
      for (const a of accounts) {
        if (cancelled) return;
        if (byAccount[a] || loadingRef.current.has(a.toLowerCase())) continue;
        await loadFilters(a);
      }
    })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- アカウントの顔ぶれが変わったときだけ（読み終えた分は読み直さない）
  }, [enabled, accountsKey, session]);

  const post = async (body: Record<string, unknown>, signal?: AbortSignal): Promise<{ ok: boolean; status: number; data: Record<string, unknown> | null }> => {
    try {
      const res = await fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body), signal });
      return { ok: res.ok, status: res.status, data: (await res.json().catch(() => null)) as Record<string, unknown> | null };
    } catch {
      return { ok: false, status: 0, data: null };
    }
  };

  // フィルターを作る（1つずつ順に）。作り終えたら一覧を読み直す
  const createFilters = async (account: string, items: NewGmailFilter[]): Promise<FilterWriteResult> => {
    let created = 0, failed = 0, scope = false;
    for (const f of items) {
      const r = await post({ action: "filterCreate", accountEmail: account, filter: f });
      if (r.ok) created++;
      else { failed++; if (r.status === 403 && r.data?.error === "SCOPE_MISSING") scope = true; }
    }
    if (items.length > 0) await loadFilters(account);
    if (scope) markScope(account);
    return { created, failed, scope };
  };

  const deleteFilter = async (account: string, id: string): Promise<{ ok: boolean; scope: boolean }> => {
    const r = await post({ action: "filterDelete", accountEmail: account, id });
    const scope = r.status === 403 && r.data?.error === "SCOPE_MISSING";
    if (scope) markScope(account);
    await loadFilters(account);
    return { ok: r.ok, scope };
  };

  // 既存のメールを探す（保存の確認モーダルを開いた時点で始める。全件をページングして集める。上限は置かない。
  // 迷惑メール・ゴミ箱・下書きは含めない。打ち切り（signal）で止めたら aborted）
  const searchExistingMail = async (account: string, criteria: GmailFilterCriteria, signal: AbortSignal, onProgress?: (count: number) => void): Promise<{ ok: boolean; aborted?: boolean; ids: string[] }> => {
    const query = criteriaSearchQuery(criteria);
    if (!query) return { ok: false, ids: [] };
    const ids: string[] = [];
    const seen = new Set<string>();
    let pageToken = "";
    for (;;) {
      if (signal.aborted) return { ok: false, aborted: true, ids };
      const r = await post({ action: "searchFilterExisting", accountEmail: account, query, pageToken }, signal);
      if (signal.aborted) return { ok: false, aborted: true, ids };
      if (!r.ok || !Array.isArray(r.data?.ids)) return { ok: false, ids };
      for (const id of r.data.ids) if (typeof id === "string" && !seen.has(id)) { seen.add(id); ids.push(id); }
      onProgress?.(ids.length);
      pageToken = typeof r.data.nextPageToken === "string" ? r.data.nextPageToken : "";
      if (!pageToken) return { ok: true, ids };
    }
  };

  // 探し終えた既存のメールへ一回だけ当てる（1000件ごとに送る。途中で失敗しても残りは試し、できた件数を返す）
  const applyToExistingMail = async (account: string, ids: string[], action: GmailFilterAction): Promise<{ ok: boolean; count: number }> => {
    let count = 0, failed = false;
    for (let i = 0; i < ids.length; i += 1000) {
      const chunk = ids.slice(i, i + 1000);
      const r = await post({ action: "applyFilterIds", accountEmail: account, ids: chunk, addLabelIds: action.addLabelIds || [], removeLabelIds: action.removeLabelIds || [] });
      if (r.ok) count += typeof r.data?.count === "number" ? r.data.count : chunk.length;
      else failed = true;
    }
    return { ok: !failed, count };
  };

  // 転送先のアドレス（フィルターの「転送する」。確認済み〔verified〕のものだけ選べる）。アカウントごとに、フィルターの実行の画面を開いたときに読む
  const [forwardingByAccount, setForwardingByAccount] = useState<Record<string, ForwardingState>>({});
  const loadForwarding = async (account: string) => {
    setForwardingByAccount(prev => ({ ...prev, [account]: { status: "loading", addresses: prev[account]?.addresses || [] } }));
    let next: ForwardingState;
    try {
      const res = await gatedFetch(`/api/emails?forwarding=1${acctParam(account)}`, { cache: "no-store" }, "normal");
      if (res.ok) {
        const data = (await res.json()) as { addresses?: { email: string; verified: boolean }[] };
        next = { status: "ok", addresses: Array.isArray(data.addresses) ? data.addresses : [] };
      } else {
        const data = (await res.json().catch(() => null)) as { error?: string } | null;
        logWarn("forwarding.load", { status: res.status });
        next = { status: res.status === 403 && data?.error === "SCOPE_MISSING" ? "scope" : res.status === 401 ? "reauth" : "error", addresses: [] };
      }
    } catch (e) {
      logWarn("forwarding.load", {}, e);
      next = { status: "error", addresses: [] };
    }
    setForwardingByAccount(prev => ({ ...prev, [account]: next }));
  };

  return { filtersByAccount: byAccount, loadFilters, createFilters, deleteFilter, searchExistingMail, applyToExistingMail, forwardingByAccount, loadForwarding };
}
