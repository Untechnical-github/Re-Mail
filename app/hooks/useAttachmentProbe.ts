// 本文が省略・非表示のとき、開いているチャットの partial なメールのうち添付のあるものだけ本文を取る（README §14.4）。
// 添付の有無は Gmail の検索 has:attachment（チャットの相手・日付の範囲に絞る）で知る。確認したメール（添付なしと分かったものを含む）は
// 覚えておき、新しく出たメールだけ確かめる。取得は loadBodies（本文の端末キャッシュ・失敗の待ち・利用上限の扱いはそのまま）。
// 確かめられなかったら繰り返さず、「添付の読み込みに失敗しました」と「再試行」を出す（2026-12-28 本人指示）
import { useEffect, useRef, useState } from "react";
import type { Session } from "next-auth";
import type { Email } from "../types/email";
import type { RoomKeyStr } from "../lib/roomKey";
import { logWarn } from "../lib/safeLog";
import { loadFailed } from "../lib/loadRetry";
import { attachmentProbeQuery, attachmentProbeTargets, probeKey, PROBE_MAX_PAGES, PROBE_PAGE } from "../lib/attachmentProbe";
import type { BodyLoadResult } from "./useBodyLoader";

export function useAttachmentProbe({ session, enabled, room, emails, addressesOf, loadBodies, showErrorToast }: {
  session: Session | null;
  enabled: boolean;
  room: RoomKeyStr | null;
  emails: Email[];
  addressesOf: (room: RoomKeyStr) => string[];
  loadBodies: (emails: Email[]) => Promise<BodyLoadResult>;
  showErrorToast: (message: string, onRetry?: () => void) => void;
}) {
  const checkedRef = useRef(new Set<string>());
  const withAttachmentRef = useRef(new Set<string>());
  const runningRef = useRef(false);
  const [tick, setTick] = useState(0);
  const roomRef = useRef(room);
  useEffect(() => { roomRef.current = room; }, [room]);

  useEffect(() => {
    if (!enabled || !room || runningRef.current) return;
    const myEmail = session?.user?.email || "";
    const targets = attachmentProbeTargets(emails, checkedRef.current, myEmail);
    // 添付があると分かっていて、まだ本文を取れていないもの（前の取得の失敗の取り直し）
    const pending = emails.filter(e => e.partial && !e.id.startsWith("fake-") && withAttachmentRef.current.has(probeKey(e, myEmail)));
    if (targets.length === 0 && pending.length === 0) return;
    runningRef.current = true;
    // failed：確かめられなかった（通信・本文の取得の失敗）。more：1回で見る上限を超えた（次に開いたときなどにまた確かめる）
    let failed = false;
    let more = false;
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
          if (!ok) { failed = true; continue; }
          for (const e of list) {
            const k = probeKey(e, myEmail);
            if (ids.has(e.id)) { checkedRef.current.add(k); withAttachmentRef.current.add(k); found.push(e); }
            else if (complete) checkedRef.current.add(k);
            else more = true;
          }
        }
        if (found.length > 0) {
          const r = await loadBodies(found);
          if (r.failed.length > 0) failed = true;
        }
      } catch (e) {
        logWarn("attachmentProbe", {}, e);
        failed = true;
      } finally {
        runningRef.current = false;
        // 再試行はそのチャットを開いているときだけ（取っているあいだに増えたメールも確かめる）
        if (failed) showErrorToast(loadFailed("添付"), () => { if (roomRef.current === room) setTick(t => t + 1); });
        else if (!more) setTick(t => t + 1); // 取っているあいだに増えたメールを確かめる
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いているチャット・そのメール・設定が変わったときだけ（関数は描画ごとに作り直されるため入れない）
  }, [enabled, room, emails, tick]);

}
