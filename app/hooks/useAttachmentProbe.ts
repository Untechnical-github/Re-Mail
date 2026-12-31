// 本文が省略・非表示のとき、開いているチャットの partial なメールのうち添付のあるものだけ本文を取る（README §14.4）。
// 予定カードを出す設定のときは、添付が分かっているメール（端末のキャッシュ）も確かめる（招待は本文を取るまで分からないため）。
// 添付の有無は Gmail の検索 has:attachment（チャットの相手・日付の範囲に絞る）で知る。確認したメール（添付なしと分かったものを含む）は
// 覚えておき、新しく出たメールだけ確かめる。取得は loadBodies（本文の端末キャッシュ・失敗の待ち・利用上限の扱いはそのまま）。
// 確かめられなかったら、本文の自動取得と同じく 3・8・15・30秒あとに取り直し（取り直しは loadBodies の30秒の待ちを飛ばす）、それでも取れなければ
// 「添付の読み込みに失敗しました」と「再試行」を出す。同じメールの失敗は、チャットを開き直しても繰り返し知らせない（lib/attachmentProbe.ts の probeNextStep）
import { useEffect, useRef, useState } from "react";
import type { Session } from "next-auth";
import type { Email } from "../types/email";
import type { RoomKeyStr } from "../lib/roomKey";
import { logWarn } from "../lib/safeLog";
import { isRetryableStatus, loadFailed } from "../lib/loadRetry";
import { attachmentProbeQuery, attachmentProbeTargets, probeKey, probeNextStep, PROBE_MAX_PAGES, PROBE_PAGE } from "../lib/attachmentProbe";
import type { BodyLoadResult } from "./useBodyLoader";

type RetryState = { room: string | null; attempt: number; timer: ReturnType<typeof setTimeout> | null; force: boolean; gaveUp: boolean };

export function useAttachmentProbe({ session, enabled, invites, room, emails, addressesOf, loadBodies, showErrorToast }: {
  session: Session | null;
  enabled: boolean;
  // 予定カードを出す設定（招待のあるメールも本文を取る）
  invites: boolean;
  room: RoomKeyStr | null;
  emails: Email[];
  addressesOf: (room: RoomKeyStr) => string[];
  loadBodies: (emails: Email[], opts?: { force?: boolean }) => Promise<BodyLoadResult>;
  showErrorToast: (message: string, onRetry?: () => void) => void;
}) {
  const checkedRef = useRef(new Set<string>());
  const withAttachmentRef = useRef(new Set<string>());
  // 検索の範囲（招待を含めるか）が変わったら、確かめたものを忘れて確かめ直す
  const invitesRef = useRef(invites);
  // 知らせた失敗（probeKey）。取れたら・「再試行」を押したら外す
  const notifiedRef = useRef(new Set<string>());
  const runningRef = useRef(false);
  // 自動の取り直し（開いているチャットごと。チャットが変わったら回数を戻す）。force：次の取得で loadBodies の30秒の待ちを飛ばす。
  // gaveUp：取り直しを使い切った（そのチャットでは「再試行」か開き直すまで取りにいかない）
  const retryRef = useRef<RetryState>({ room: null, attempt: 0, timer: null, force: false, gaveUp: false });
  const [tick, setTick] = useState(0);
  const roomRef = useRef(room);
  const emailsRef = useRef(emails);
  useEffect(() => { roomRef.current = room; emailsRef.current = emails; }, [room, emails]);
  useEffect(() => () => { const t = retryRef.current.timer; if (t) clearTimeout(t); }, []);

  useEffect(() => {
    if (!enabled || !room) return;
    if (invitesRef.current !== invites) { invitesRef.current = invites; checkedRef.current.clear(); }
    if (retryRef.current.room !== room) {
      if (retryRef.current.timer) clearTimeout(retryRef.current.timer);
      retryRef.current = { room, attempt: 0, timer: null, force: false, gaveUp: false };
    }
    const retry = retryRef.current;
    // 取り直しを待っている間は、メールが変わっても取りにいかない（待ちが明けたら、そのとき確かめる）
    if (runningRef.current || retry.timer || retry.gaveUp) return;
    const myEmail = session?.user?.email || "";
    const targets = attachmentProbeTargets(emails, checkedRef.current, myEmail, invites);
    // 添付があると分かっていて、まだ本文を取れていないもの（前の取得の失敗の取り直し）
    const pending = emails.filter(e => e.partial && !e.id.startsWith("fake-") && withAttachmentRef.current.has(probeKey(e, myEmail)));
    if (targets.length === 0 && pending.length === 0) return;
    runningRef.current = true;
    const force = retry.force;
    retry.force = false;
    const startEmails = emails;
    // failedKeys：確かめられなかったメール（検索の失敗はそのアカウントの対象すべて、本文の失敗はそのメール）。
    // retryable：待てば取れるかもしれない。more：1回で見る上限を超えた（次に開いたときなどにまた確かめる）
    const failedKeys = new Set<string>();
    let retryable = true;
    let more = false;
    const tried = new Set<string>([...targets, ...pending].map(e => probeKey(e, myEmail)));
    void (async () => {
      try {
        const found: Email[] = [...pending];
        const byAccount = new Map<string, Email[]>();
        for (const e of targets) { const a = e.accountId || myEmail; byAccount.set(a, [...(byAccount.get(a) || []), e]); }
        const query = byAccount.size > 0 ? attachmentProbeQuery(addressesOf(room), Math.min(...targets.map(e => e.internalDate ?? (new Date(e.date).getTime() || 0))), invites) : null;
        for (const [account, list] of query ? byAccount : []) {
          const ids = new Set<string>();
          let pageToken = "";
          let complete = false;
          let status: number | null = null;
          for (let page = 0; page < PROBE_MAX_PAGES; page++) {
            const acc = account !== myEmail ? `&accountEmail=${encodeURIComponent(account)}` : "";
            const res = await fetch(`/api/emails?idsOnly=1&maxResults=${PROBE_PAGE}&q=${encodeURIComponent(query!)}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}${acc}`, { cache: "no-store" }).catch(() => null);
            if (!res?.ok) { status = res?.status ?? 0; break; }
            const data = await res.json() as { ids?: string[]; nextPageToken?: string | null };
            (data.ids || []).forEach(id => ids.add(id));
            if (!data.nextPageToken) { complete = true; break; }
            pageToken = data.nextPageToken;
          }
          if (status !== null) {
            logWarn("attachmentProbe.list", { status, count: list.length });
            list.forEach(e => failedKeys.add(probeKey(e, myEmail)));
            if (!isRetryableStatus(status)) retryable = false;
            continue;
          }
          for (const e of list) {
            const k = probeKey(e, myEmail);
            if (ids.has(e.id)) { checkedRef.current.add(k); withAttachmentRef.current.add(k); found.push(e); }
            else if (complete) checkedRef.current.add(k);
            else more = true;
          }
        }
        if (found.length > 0) {
          const r = await loadBodies(found, { force });
          if (r.failed.length > 0) {
            logWarn("attachmentProbe.bodies", { count: r.failed.length, reason: r.rateLimited ? "rateLimited" : undefined });
            r.failed.forEach(e => failedKeys.add(probeKey(e, myEmail)));
          }
        }
      } catch (e) {
        logWarn("attachmentProbe", {}, e);
        tried.forEach(k => failedKeys.add(k));
      } finally {
        runningRef.current = false;
        tried.forEach(k => { if (!failedKeys.has(k)) notifiedRef.current.delete(k); });
        const here = roomRef.current === room && retryRef.current === retry;
        if (!here) {
          // 別のチャットに移ったあとの失敗は知らせない（開き直したときに確かめ直す）。移った先のチャットを確かめる
          setTick(t => t + 1);
        } else if (failedKeys.size === 0) {
          retry.attempt = 0;
          // 取っているあいだに増えた・変わったメールを確かめる（変わっていなければ何もしない）
          if (!more && emailsRef.current !== startEmails) setTick(t => t + 1);
        } else {
          const step = probeNextStep(retry.attempt, { keys: [...failedKeys], retryable }, notifiedRef.current);
          if (step.kind === "retry") {
            retry.timer = setTimeout(() => { retry.timer = null; retry.attempt += 1; retry.force = true; setTick(t => t + 1); }, step.delayMs);
          } else {
            retry.gaveUp = true;
          }
          if (step.kind === "notify") {
            failedKeys.forEach(k => notifiedRef.current.add(k));
            // 「再試行」は、そのチャットを開いているときだけ、待たずに取り直す（本文の30秒の待ちも飛ばす）
            showErrorToast(loadFailed("添付"), () => {
              if (roomRef.current !== room || retryRef.current !== retry) return;
              failedKeys.forEach(k => notifiedRef.current.delete(k));
              if (retry.timer) { clearTimeout(retry.timer); retry.timer = null; }
              retry.gaveUp = false;
              retry.force = true;
              setTick(t => t + 1);
            });
          }
        }
      }
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いているチャット・そのメール・設定が変わったときだけ（関数は描画ごとに作り直されるため入れない）
  }, [enabled, invites, room, emails, tick]);

}
