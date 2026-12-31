"use client";
// レイアウトそのもので例外が起きたときの受け皿（app/error.tsx では受け止められない場合）。error.tsx と同じく確認画面を出さず自動で読み込み直し、
// 何度も続くときだけ「画面の読み込みに失敗しました」と「再試行」を出す（lib/autoReload.ts）。
// このときは layout.tsx も使えないので、html と body をここで書く
import { useEffect, useState } from "react";
import { logError } from "./lib/safeLog";
import { loadFailed, RETRY } from "./lib/loadRetry";
import { tryAutoReload } from "./lib/autoReload";

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    logError("ui.globalErrorBoundary", {}, error);
  }, [error]);
  useEffect(() => {
    let storage: Storage | null = null;
    try { storage = window.sessionStorage; } catch { /* 使えなければ読み込み直さない */ }
    // eslint-disable-next-line react-hooks/set-state-in-effect -- 読み込み直すかは端末の記録を読んで1度だけ決める（サーバーの描画では決められない）
    if (!tryAutoReload(storage, Date.now(), () => window.location.reload())) setFailed(true);
  }, []);

  return (
    <html lang="ja">
      <body style={{ margin: 0, background: "#24212E", color: "#DEDAE9", fontFamily: "-apple-system, BlinkMacSystemFont, 'Hiragino Sans', 'Segoe UI', sans-serif" }}>
        {failed && <div role="alert" style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", gap: 4, fontSize: 14 }}>
          <span>{loadFailed("画面")}</span>
          <button type="button" onClick={() => window.location.reload()} style={{ minHeight: 44, padding: "0 12px", border: 0, background: "none", color: "inherit", font: "inherit", fontWeight: 700, cursor: "pointer" }}>{RETRY}</button>
        </div>}
      </body>
    </html>
  );
}
