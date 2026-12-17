// 種類タブ（アーカイブ・迷惑メール・ゴミ箱・カテゴリ・スター付き・重要・未読・添付・ラベル）を開いたとき,
// 読み込み範囲の外にある対象メールも見つけて一覧に当てる（README §14.3。計画は lib/tabFetch.ts）。
// 表示に必要な取得なので優先度は normal（一覧・検索と同じ。裏の low では利用量の配分で待たされる）。
// 最初のページ（30通）を先に当てて表示を速くし、残りは後から足す（合計200通まで）。
// アカウントは並行して取る（同時実行数は requestGate の上限に従う）。
// 同じアカウントは TAB_FETCH_REFRESH_MS のあいだ取り直さない。失敗しても一覧は止めない
import { useEffect, useRef } from "react";
import type { Session } from "next-auth";
import type { Email } from "../types/email";
import { gatedFetch } from "../lib/requestGate";
import { mergeEmails } from "../lib/historySync";
import { logWarn } from "../lib/safeLog";
import { TAB_FETCH_PAGE_SIZES, TAB_FETCH_REFRESH_MS, tabFetchKey, type TabFetchPlan } from "../lib/tabFetch";
import type { SetState } from "./mailAppTypes";

export function useStarredFetch({ session, plan, accounts, setEmails }: {
  session: Session | null;
  // 開いているタブの取得計画（追加取得しないタブは null）
  plan: TabFetchPlan | null;
  // いま見ているアドレスのタブのアカウント（このアカウントの分だけ取る）
  accounts: string[];
  setEmails: SetState<Email[]>;
}) {
  const fetchedAtRef = useRef<Record<string, number>>({});
  const accountsKey = accounts.join(",");
  const planKey = plan ? tabFetchKey(plan, "") : "";
  useEffect(() => {
    if (!plan || !session) return;
    const myEmail = session.user?.email || "";
    let cancelled = false;
    const run = async (account: string) => {
      const now = Date.now();
      const key = tabFetchKey(plan, account);
      if (now - (fetchedAtRef.current[key] || 0) < TAB_FETCH_REFRESH_MS) return;
      fetchedAtRef.current[key] = now;
      let pageToken = "";
      for (const size of TAB_FETCH_PAGE_SIZES) {
        if (cancelled) return;
        const params = new URLSearchParams({ maxResults: String(size), lite: "1" });
        if (plan.labelId) params.append("labelIds", plan.labelId);
        else if (plan.query) params.append("q", plan.query);
        if (plan.includeSpamTrash) params.append("includeTrash", "true");
        if (account !== myEmail) params.append("accountEmail", account);
        if (pageToken) params.append("pageToken", pageToken);
        try {
          const res = await gatedFetch(`/api/emails?${params.toString()}`, undefined, "normal");
          if (!res.ok) { logWarn("tab.fetch", { status: res.status }); fetchedAtRef.current[key] = 0; return; }
          const data = (await res.json()) as { messages?: Email[]; nextPageToken?: string | null };
          const messages = (data.messages || []).map(m => ({ ...m, accountId: account, ...(plan.markAttachment ? { hasAttachment: true } : {}) }));
          if (messages.length > 0 && !cancelled) setEmails(prev => mergeEmails(prev, messages, myEmail));
          pageToken = data.nextPageToken || "";
          if (!pageToken) return;
        } catch (e) {
          logWarn("tab.fetch", {}, e);
          fetchedAtRef.current[key] = 0;
          return;
        }
      }
    };
    // アカウントは並行して取る（同時に流す数は requestGate が決める）
    void Promise.all(accounts.map(a => run(a)));
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- タブを開いたとき・見るアカウントが変わったときだけ
  }, [planKey, accountsKey, session]);
}
