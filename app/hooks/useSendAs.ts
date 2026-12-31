// 差出人の設定（自分のアドレスとエイリアス・署名）。useMailApp.ts から分けた（動きは変えない）。
// アカウントごとの sendAs を取りにいき、読めた分を sendAsByAccount に持つ
import { gatedFetch } from "../lib/requestGate";
import { useState, useEffect, useRef, useMemo } from "react";
import type { SendAsInfo } from "../lib/replyCompose";
import { logWarn } from "../lib/safeLog";
import type { AccountSettings } from "../lib/syncedSettings";
import { type OwnAddressBook, buildOwnAddressBook, ownAddressList } from "../lib/ownAddresses";
import { type SendAsCacheEntry, readSendAsCaches, saveSendAsCache, pruneSendAsCaches, toSendAsEntry } from "../lib/sendAsCache";
import { DEVICE_OWNER_KEY } from "../lib/deviceData";

// sessionEmail: ログインのセッションを持つアカウント / openRoomAccount: 開いているチャットのアカウント（無ければ ""）/
// sendAsAccountsKey: ログイン中のすべてのアカウント（カンマ区切り）
// accountSettings: アカウント設定（受信専用アドレスを自分のアドレスに足すのに使う）
// linkedAccountsLoaded: 連携アカウントの一覧を読み終えたか（読むまでは、ほかのアカウントの主アドレスが分からないので、受け取るアドレスを広げない。ownAddresses.ts の receivingAddresses）
export function useSendAs({ sessionEmail, openRoomAccount, sendAsAccountsKey, accountSettings, linkedAccountsLoaded }: { sessionEmail: string; openRoomAccount: string; sendAsAccountsKey: string; accountSettings: Record<string, AccountSettings>; linkedAccountsLoaded: boolean }) {
  // アカウントごとの差出人（自分のアドレスとエイリアス）。開いたチャットのアカウントの分だけ取りにいく（下の getSendAs）
  const [sendAsByAccount, setSendAsByAccount] = useState<Record<string, SendAsInfo[]>>({});
  const sendAsByAccountRef = useRef(sendAsByAccount);
  useEffect(() => { sendAsByAccountRef.current = sendAsByAccount; }, [sendAsByAccount]);
  // 自分のアドレスとエイリアス（読み込めている分）。返信の宛先・Reply-To・受け取った立場の判定で「自分」を除くのに使う
  // 返信の宛先から除くのは純正 Gmail と同じく sendAs だけ（受信専用アドレスは Gmail が知らないので、全員に返信の宛先から除かない）
  const myAddressesFor = (account: string): string[] => [account, ...(sendAsByAccount[account] || []).map(s => s.sendAsEmail)].filter(Boolean);
  // 確認待ちも含めた sendAs のすべてのアドレス（受け取ったメールがどの自分のアドレスのものかの判定にだけ使う）。メモリにだけ持つ
  const [receiveAddressesByAccount, setReceiveAddressesByAccount] = useState<Record<string, string[]>>({});
  // 前回読めた sendAs の端末キャッシュ（アドレスだけ。sendAsCache.ts）。まだ読めていないアカウントの自分のアドレスの判定にだけ使い、
  // 署名などを持つ sendAsByAccount には入れない（読めたら上の値で置き換わる）
  const [cachedSendAs, setCachedSendAs] = useState<Record<string, SendAsCacheEntry>>({});
  useEffect(() => {
    const accounts = sendAsAccountsKey ? sendAsAccountsKey.split(",") : [];
    let cancelled = false;
    (async () => {
      let ownerOk = false;
      try { ownerOk = !!sessionEmail && localStorage.getItem(DEVICE_OWNER_KEY) === sessionEmail; } catch { /* 読めなければ使わない */ }
      if (!ownerOk) return;
      const found = await readSendAsCaches(sessionEmail, accounts);
      // ログインしていないアカウント（ほかの端末で連携を解除したなど）の分は消す
      void pruneSendAsCaches(accounts);
      if (!cancelled) setCachedSendAs(prev => ({ ...found, ...prev }));
    })();
    return () => { cancelled = true; };
  }, [sessionEmail, sendAsAccountsKey]);
  // アカウントごとの自分のアドレス（README §7.7）。sendAs が読めていないアカウントは、端末キャッシュがあればそれで、なければ主アドレスと受信専用アドレスだけで動かす
  const ownBooks = useMemo(() => {
    const out: Record<string, OwnAddressBook> = {};
    const accounts = sendAsAccountsKey ? sendAsAccountsKey.split(",") : [];
    for (const account of accounts) {
      const live = sendAsByAccount[account];
      const cached = cachedSendAs[account];
      const sendable = live ? live.map(s => s.sendAsEmail) : cached?.sendable;
      const all = live ? receiveAddressesByAccount[account] || [] : cached?.receive || [];
      const list = sendable
        ? [...sendable.map(a => ({ sendAsEmail: a, canSend: true })), ...all.map(a => ({ sendAsEmail: a, canSend: false }))]
        : null;
      out[account] = buildOwnAddressBook(account, list, accountSettings[account]?.receiveOnlyAddresses || [], linkedAccountsLoaded ? accounts.filter(a => a !== account) : null);
    }
    return out;
  }, [sendAsAccountsKey, sendAsByAccount, receiveAddressesByAccount, cachedSendAs, accountSettings, linkedAccountsLoaded]);
  const ownBookFor = (account: string): OwnAddressBook => ownBooks[account] || buildOwnAddressBook(account, null, accountSettings[account]?.receiveOnlyAddresses || [], null);
  // 自分のメールか（isMineEmail）の判定に使う、そのアカウントの自分のアドレスすべて（主アドレス・sendAs・受信専用アドレス）
  const ownAddressesFor = (account: string): string[] => ownAddressList(ownBookFor(account));

  // 差出人（自分のアドレスとエイリアス）と署名の設定。アカウントごとに一度だけ取りにいく（送信のたびに API を呼ばない）。
  // 読めなかったときは null を返し、次の送信で取り直す
  const sendAsCacheRef = useRef(new Map<string, { promise: Promise<SendAsInfo[] | null>; at: number }>());
  // 読みにいって読めなかったアカウント（読めるまで残す。取り直すたびに戻すと、起動時の取り直し・作成や差出人の切り替えを開いたときの読み直しのたびに
  // 「読み込み中」に戻り、エイリアスの指定が止まっていた。2026-12-11 本番）。作成・差出人の切り替えに「読み込み中」「読めなかった」を出すのに使う
  const [sendAsFailed, setSendAsFailed] = useState<Record<string, boolean>>({});
  const getSendAs = (account: string): Promise<SendAsInfo[] | null> => {
    // Gmail で署名を変えたときに、再読み込みしなくても反映されるよう10分で取り直す
    const cached = sendAsCacheRef.current.get(account);
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.promise;
    const myEmail = sessionEmail;
    const params = new URLSearchParams({ sendAs: "1" });
    if (account !== myEmail) params.append("accountEmail", account);
    const loadOnce = async (): Promise<SendAsInfo[] | null> => {
      try {
        // 署名・差出人は一覧・本文より後に流す（requestGate.ts。送るときは getSendAs が結果を待つ）
        const res = await gatedFetch(`/api/emails?${params.toString()}`, undefined, "low");
        if (!res.ok) { logWarn("sendAs.load", { status: res.status }); return null; }
        const data = (await res.json()) as { sendAs?: SendAsInfo[]; receiveAddresses?: string[] };
        const receive = Array.isArray(data.receiveAddresses) ? data.receiveAddresses.filter((a): a is string => typeof a === "string") : null;
        if (receive) setReceiveAddressesByAccount(prev => ({ ...prev, [account]: receive }));
        const sendAs = data.sendAs || [];
        // 読めたら端末キャッシュを更新する（アドレスだけ置く。次の起動から最初の描画で自分のアドレスの判定に使う）
        if (sendAs.length > 0 && sessionEmail) {
          const entry = toSendAsEntry(sessionEmail, account, sendAs.map(s => s.sendAsEmail), receive || sendAs.map(s => s.sendAsEmail));
          setCachedSendAs(prev => ({ ...prev, [account]: entry }));
          void saveSendAsCache(entry);
        }
        return sendAs;
      } catch (e) {
        logWarn("sendAs.load", {}, e);
        return null;
      }
    };
    // 開いた直後はメールの一括取得で Gmail のレート制限に触れやすく、実機テストでもここが失敗した。
    // すぐ「署名なしで送りますか」と聞かないよう、少し待ってから1回だけ取り直す
    const promise = (async () => {
      const first = await loadOnce();
      if (first !== null) return first;
      await new Promise(r => setTimeout(r, 4000));
      return loadOnce();
    })();
    sendAsCacheRef.current.set(account, { promise, at: Date.now() });
    // 読めたら（送信のときに読んだ分も）自分のアドレスに足す。読めなかったら失敗として出す（次に読みにいくまで）
    void promise.then(v => {
      if (v === null) sendAsCacheRef.current.delete(account);
      else setSendAsByAccount(prev => (prev[account] ? prev : { ...prev, [account]: v }));
      setSendAsFailed(prev => (!!prev[account] === (v === null) ? prev : { ...prev, [account]: v === null }));
    });
    return promise;
  };

  // 返信欄に出す「差出人」：送るときと同じ決め方（元のメールが自分のエイリアス宛てならそのエイリアス）で、実際の From を出す。
  // 差出人の設定はアカウントごとに10分に1回だけ取る（getSendAs のキャッシュ）。開いた直後の一括取得とぶつからないよう少し待つ
  // チャットのまとめ方（Reply-To が自分のエイリアスなら無視する）と返信の宛先（自分のエイリアスを除く）に要るので、
  // 起動時にログイン中のすべてのアカウントの分を1回ずつ取る（開いているチャットのアカウントを先に。1件ずつ間をあけて、
  // 開いた直後のメールの一括取得と Gmail のレート制限でぶつからないようにする）。読めなかった分は、チャットを開いたときに取り直す
  useEffect(() => {
    const all = sendAsAccountsKey ? sendAsAccountsKey.split(",") : [];
    const order = [openRoomAccount, ...all.filter(a => a !== openRoomAccount)].filter(a => a && !sendAsByAccountRef.current[a]);
    if (order.length === 0) return;
    let cancelled = false;
    const timer = setTimeout(async () => {
      // 読めなかった分は、Gmail の利用上限が戻るのを待って取り直す（最大3回。署名を入力欄に入れるのに要るため）
      let pending = order;
      for (let round = 0; round < 3 && pending.length; round++) {
        if (round > 0) await new Promise(r => setTimeout(r, 20_000 * round));
        const failed: string[] = [];
        for (const account of pending) {
          if (cancelled) return;
          const list = await getSendAs(account);
          if (cancelled) return;
          if (list) setSendAsByAccount(prev => ({ ...prev, [account]: list }));
          else failed.push(account);
          await new Promise(r => setTimeout(r, 1500));
        }
        pending = failed;
      }
    }, 1500);
    return () => { cancelled = true; clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- アカウントの顔ぶれ・開いているチャットのアカウントが変わったときだけ取りにいく（関数は描画ごとに作り直されるため入れない）
  }, [openRoomAccount, sendAsAccountsKey]);

  // まだ sendAs を読めていないアカウントの分を読みにいき、読めたら自分のアドレス（エイリアス）に足す。
  // フィルターツールの「受け取ったアドレス」の選択肢に使う（getSendAs のキャッシュがあれば API は呼ばない。読めなければ今のまま）
  const ensureSendAs = (account: string): void => {
    if (!account || sendAsByAccountRef.current[account]) return;
    void getSendAs(account).then(list => {
      if (list) setSendAsByAccount(prev => (prev[account] ? prev : { ...prev, [account]: list }));
    });
  };
  // 設定画面で Gmail の差出人の名前・署名を書き換えたあと、保存された値を持っている一覧と10分のキャッシュに入れる
  // （作成画面の署名は sendAsByAccount から決まるので、開いている入力欄の署名もこれで入れ替わる。useCompose.ts）
  const applySendAsPatch = (account: string, sendAsEmail: string, patch: { displayName?: string; signature?: string }) => {
    const update = (list: SendAsInfo[]) => list.map(s => (s.sendAsEmail.toLowerCase() === sendAsEmail.toLowerCase() ? { ...s, ...patch } : s));
    setSendAsByAccount(prev => (prev[account] ? { ...prev, [account]: update(prev[account]) } : prev));
    const cached = sendAsCacheRef.current.get(account);
    if (cached) sendAsCacheRef.current.set(account, { promise: cached.promise.then(v => (v ? update(v) : v)), at: cached.at });
  };
  return { sendAsByAccount, setSendAsByAccount, sendAsFailed, applySendAsPatch, myAddressesFor, getSendAs, ensureSendAs, ownBooks, ownBookFor, ownAddressesFor };
}
