"use client";
// レイアウトそのもので例外が起きたときの受け皿（app/error.tsx では受け止められない場合）。error.tsx と同じく「画面の読み込みに失敗しました」と「再試行」。
// このときは layout.tsx も使えないので、html と body をここで書く
import { useEffect } from "react";
import { logError } from "./lib/safeLog";
import { loadFailed, RETRY } from "./lib/loadRetry";

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    logError("ui.globalErrorBoundary", {}, error);
  }, [error]);

  return (
    <html lang="ja">
      <body style={{ margin: 0, background: "#24212E", color: "#DEDAE9", fontFamily: "-apple-system, BlinkMacSystemFont, 'Hiragino Sans', 'Segoe UI', sans-serif" }}>
        <div role="alert" style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", gap: 4, fontSize: 14 }}>
          <span>{loadFailed("画面")}</span>
          <button type="button" onClick={() => window.location.reload()} style={{ minHeight: 44, padding: "0 12px", border: 0, background: "none", color: "inherit", font: "inherit", fontWeight: 700, cursor: "pointer" }}>{RETRY}</button>
        </div>
      </body>
    </html>
  );
}
