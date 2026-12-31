// ログインのセッション（next-auth の useSession）を、混んでいるときの読み込みの失敗でログアウト扱いにしない（2026-12-31 本人報告：
// 自動翻訳で混んでいると「再ログインが必要です」が出た）。next-auth の useSession は、画面に戻ったときなどに /api/auth/session を
// 取れなかった（5xx・通信できない）だけでもセッションを null にし、そのあとは取り直さないので、ログイン画面が出たままになる。
// null になったら自分で確かめ（lib/relogin.ts の fetchSessionCheck）、
// - ログインがある → useSession を取り直す（それまでは前のセッションのまま）
// - サーバーがログインが無いと答えた → ログアウトとして扱う（ログイン画面）
// - 確かめられない → 前のセッションのまま、少しあけて確かめ直す。最初の読み込みで一度もセッションが無いまま確かめられなければ "failed"（画面を読み込み直す）
import { useEffect, useRef, useState } from "react";
import { useSession } from "next-auth/react";
import type { Session } from "next-auth";
import { fetchSessionCheck } from "../lib/relogin";

const CHECK_DELAYS = [0, 2_000, 5_000, 15_000];

export type StableSessionStatus = "loading" | "authenticated" | "unauthenticated" | "failed";

export function useStableSession(): { data: Session | null; status: StableSessionStatus; update: ReturnType<typeof useSession>["update"] } {
  const { data, status, update } = useSession();
  // 最後に取れたセッション（取れなかっただけのときに使う）
  const [last, setLast] = useState<Session | null>(null);
  if (data && data !== last) setLast(data);
  // セッションが null になってから取り直せるまで true（取り直している間の "loading" では変えない。確かめが1度で済むように）
  const [lost, setLost] = useState(false);
  const nextLost = data ? false : status === "unauthenticated" ? true : lost;
  if (nextLost !== lost) setLost(nextLost);
  // 確かめた結果（lost の間だけ使う）。"out"：ログインが無いと分かった、"failed"：確かめられなかった
  const [check, setCheck] = useState<"checking" | "out" | "failed">("checking");
  if (!nextLost && check !== "checking") setCheck("checking");
  const updateRef = useRef(update);
  useEffect(() => { updateRef.current = update; });
  const lastRef = useRef(last);
  useEffect(() => { lastRef.current = last; });

  useEffect(() => {
    if (!lost) return;
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | null = null;
    const run = (attempt: number) => {
      timer = setTimeout(async () => {
        const r = await fetchSessionCheck();
        if (cancelled) return;
        if (r !== "unknown") {
          // ログインがある（トークンを更新できないと分かった場合も含む）なら useSession を取り直す（取れたら lost が戻る）
          const s = await updateRef.current().catch(() => null);
          if (cancelled || s) return;
          if (r === "expired") { setCheck("out"); return; }
        }
        if (attempt + 1 < CHECK_DELAYS.length) { run(attempt + 1); return; }
        // 確かめられないまま：前のセッションがあればそのまま使う（本当に切れていれば、メールの取得の 401 で確かめ直す）
        if (!lastRef.current) setCheck("failed");
      }, CHECK_DELAYS[attempt]);
    };
    run(0);
    return () => { cancelled = true; if (timer) clearTimeout(timer); };
  }, [lost]);

  if (data) return { data, status: "authenticated", update };
  if (lost && check === "out") return { data: null, status: "unauthenticated", update };
  if (lost && check === "failed") return { data: null, status: "failed", update };
  // 読み込み中・確かめている途中：前のセッションがあればそのまま、無ければ読み込み中
  return { data: last, status: last ? "authenticated" : "loading", update };
}
