"use client";
// 画面を読み込めなかったときの受け皿（app/error.tsx・ログインを確かめられなかったとき）。確認画面を出さず自動で読み込み直し、
// 直近に何度も読み込み直していたら（lib/autoReload.ts）「画面の読み込みに失敗しました」と「再試行」を出す（2026-12-31 本人指示）
import { useEffect, useState } from "react";
import { LoadFailed } from "./kit";
import { tryAutoReload } from "../lib/autoReload";

const sessionStore = (): Storage | null => { try { return window.sessionStorage; } catch { return null; } };

export function AutoReload() {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 読み込み直すかは端末の記録を読んで1度だけ決める（サーバーの描画では決められない）
    if (!tryAutoReload(sessionStore(), Date.now(), () => window.location.reload())) setFailed(true);
  }, []);
  return (
    <div role={failed ? "alert" : undefined} className="flex h-[100dvh] w-full items-center justify-center bg-app">
      {failed && <LoadFailed target="画面" onRetry={() => window.location.reload()} />}
    </div>
  );
}
