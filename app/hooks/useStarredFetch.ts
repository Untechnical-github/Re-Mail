// 「スター付き」「重要」タブを開いたとき、読み込み範囲の外にある印の付いたメールも見つけて一覧に当てる（README §13.10・§14.3）。
// Gmail の検索 is:starred / is:important を、そのタブのアカウントごとに本文なし（lite=1）で取る（1ページ100通・最大 STARRED_PAGES ページ）。
// 優先度は low（裏の取得。利用量の配分で、枠を超えそうなら待つ。lib/requestGate.ts）。同じアカウントは STARRED_REFRESH_MS のあいだ取り直さない。
// 失敗しても一覧は止めない（読めた分だけ当てる。次にタブを開いたときにもう一度取る）
import { useEffect, useRef } from "react";
import type { Session } from "next-auth";
import type { Email } from "../types/email";
import { gatedFetch } from "../lib/requestGate";
import { mergeEmails } from "../lib/historySync";
import { logWarn } from "../lib/safeLog";
import type { SetState } from "./mailAppTypes";

export const STARRED_PAGES = 2;
export const STARRED_REFRESH_MS = 60_000;

export function useStarredFetch({ session, active, query, labelId, accounts, setEmails }: {
  session: Session | null;
  // スター付き・重要タブを見ているか
  active: boolean;
  // 取る検索式（スター付きは is:starred、重要は is:important）
  query: string;
  // ラベルタブのとき、そのラベルID（Gmail の labelIds で絞る。検索式は使わない）
  labelId?: string;
  // いま見ているアドレスのタブのアカウント（このアカウントの分だけ取る）
  accounts: string[];
  setEmails: SetState<Email[]>;
}) {
  const fetchedAtRef = useRef<Record<string, number>>({});
  const accountsKey = accounts.join(",");
  useEffect(() => {
    if (!active || !session) return;
    const myEmail = session.user?.email || "";
    let cancelled = false;
    const run = async (account: string) => {
      const now = Date.now();
      const key = `${labelId ? `label:${labelId}` : query}|${account.toLowerCase()}`;
      if (now - (fetchedAtRef.current[key] || 0) < STARRED_REFRESH_MS) return;
      fetchedAtRef.current[key] = now;
      let pageToken = "";
      for (let page = 0; page < STARRED_PAGES && !cancelled; page++) {
        const params = new URLSearchParams({ maxResults: "100", lite: "1" });
        if (labelId) params.append("labelIds", labelId); else params.append("q", query);
        if (account !== myEmail) params.append("accountEmail", account);
        if (pageToken) params.append("pageToken", pageToken);
        try {
          const res = await gatedFetch(`/api/emails?${params.toString()}`, undefined, "low");
          if (!res.ok) { logWarn("starred.fetch", { status: res.status }); fetchedAtRef.current[key] = 0; return; }
          const data = (await res.json()) as { messages?: Email[]; nextPageToken?: string | null };
          const messages = (data.messages || []).map(m => ({ ...m, accountId: account }));
          if (messages.length > 0 && !cancelled) setEmails(prev => mergeEmails(prev, messages, myEmail));
          pageToken = data.nextPageToken || "";
          if (!pageToken) return;
        } catch (e) {
          logWarn("starred.fetch", {}, e);
          fetchedAtRef.current[key] = 0;
          return;
        }
      }
    };
    // アカウントは順に取る（同時に投げる数を増やさない）
    void (async () => { for (const a of accounts) { if (cancelled) return; await run(a); } })();
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- タブを開いたとき・見るアカウントが変わったときだけ
  }, [active, query, labelId, accountsKey, session]);
}
