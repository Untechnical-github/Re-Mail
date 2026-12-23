// 本文が省略・非表示のとき、開いているチャットの partial なメールのうち添付のあるものだけ本文を取る（README §14.4）。
// 添付の有無は Gmail の検索 has:attachment（チャットの相手・日付の範囲に絞る）で知る。確認したメール（添付なしと分かったものを含む）は
// 覚えておき、新しく出たメールだけ確かめる。取得は loadBodies（本文の端末キャッシュ・失敗の待ち・利用上限の扱いはそのまま。通知は足さない）
import { useEffect, useRef, useState } from "react";
import type { Session } from "next-auth";
import type { Email } from "../types/email";
import type { RoomKeyStr } from "../lib/roomKey";
import { logWarn } from "../lib/safeLog";
import { attachmentProbeQuery, attachmentProbeTargets, probeKey, PROBE_MAX_PAGES, PROBE_PAGE } from "../lib/attachmentProbe";
import type { BodyLoadResult } from "./useBodyLoader";

const RETRY_MS = 30_000;

export function useAttachmentProbe({ session, enabled, room, emails, addressesOf, loadBodies }: {
  session: Session | null;
  enabled: boolean;
  room: RoomKeyStr | null;
  emails: Email[];
  addressesOf: (room: RoomKeyStr) => string[];
  loadBodies: (emails: Email[]) => Promise<BodyLoadResult>;
}) {
  const checkedRef = useRef(new Set<string>());
  const withAttachmentRef = useRef(new Set<string>());
  const runningRef = useRef(false);
  const retryRef = useRef<ReturnType<typeof setTimeout> | null>(null);
  const [tick, setTick] = useState(0);

  useEffect(() => {
    if (!enabled || !room || runningRef.current) return;
    const myEmail = session?.user?.email || "";
    const targets = attachmentProbeTargets(emails, checkedRef.current, myEmail);
    // 添付があると分かっていて、まだ本文を取れていないもの（前の取得の失敗の取り直し）
    const pending = emails.filter(e => e.partial && !e.id.startsWith("fake-") && withAttachmentRef.current.has(probeKey(e, myEmail)));
    if (targets.length === 0 && pending.length === 0) return;
    runningRef.current = true;
    let retry = false;
    void (async () => {
      try {
        const found: Email[] = [...pending];
        const byAccount = new Map<string, Email[]>();
        for (const e of targets) { const a = e.accountId || myEmail; byAccount.set(a, [...(byAccount.get(a) || []), e]); }
        const query = byAccount.size > 0 ? attachmentProbeQuery(addressesOf(room), Math.min(...targets.map(e => e.internalDate ?? (new Date(e.date).getTime() || 0)))) : null;
        for (const [account, list] of query ? byAccount : []) {
          const ids = new Set<string>();
          let pageToken = "";
          let complete = false;
          let ok = true;
          for (let page = 0; page < PROBE_MAX_PAGES; page++) {
            const acc = account !== myEmail ? `&accountEmail=${encodeURIComponent(account)}` : "";
            const res = await fetch(`/api/emails?idsOnly=1&maxResults=${PROBE_PAGE}&q=${encodeURIComponent(query!)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}${acc}`);
            if (!res.ok) { logWarn("attachmentProbe.list", { status: res.status }); ok = false; break; }
            const data = await res.json() as { ids?: string[]; nextPageToken?: string | null };
            (data.ids || []).forEach(id => ids.add(id));
            if (!data.nextPageToken) { complete = true; break; }
            pageToken = data.nextPageToken;
          }
          if (!ok) { retry = true; continue; }
          for (const e of list) {
            const k = probeKey(e, myEmail);
            if (ids.has(e.id)) { checkedRef.current.add(k); withAttachmentRef.current.add(k); found.push(e); }
            else if (complete) checkedRef.current.add(k);
            else retry = true;
          }
        }
        if (found.length > 0) {
          const { failed } = await loadBodies(found);
          if (failed.length > 0) retry = true;
        }
      } catch (e) {
        logWarn("attachmentProbe", {}, e);
        retry = true;
      } finally {
        runningRef.current = false;
        if (retry) {
          if (!retryRef.current) retryRef.current = setTimeout(() => { retryRef.current = null; setTick(t => t + 1); }, RETRY_MS);
        } else setTick(t => t + 1); // 取っているあいだに増えたメールを確かめる
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いているチャット・そのメール・設定が変わったときだけ（関数は描画ごとに作り直されるため入れない）
  }, [enabled, room, emails, tick]);

  useEffect(() => () => { if (retryRef.current) clearTimeout(retryRef.current); }, []);
}
