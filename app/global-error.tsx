"use client";
// レイアウトそのもので例外が起きたときの受け皿（app/error.tsx では受け止められない場合）。error.tsx と同じく自動で読み込み直す。
// このときは layout.tsx も使えないので、html と body をここで書く
import { useEffect } from "react";
import { logError } from "./lib/safeLog";
import { planAutoReload } from "./lib/autoReload";

export default function GlobalError({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    logError("ui.globalErrorBoundary", {}, error);
    const timer = window.setTimeout(() => window.location.reload(), planAutoReload(Date.now()));
    return () => window.clearTimeout(timer);
  }, [error]);

  return (
    <html lang="ja">
      <body style={{ margin: 0, background: "#24212E", color: "#DEDAE9", fontFamily: "-apple-system, BlinkMacSystemFont, 'Hiragino Sans', 'Segoe UI', sans-serif" }}>
        <div role="status" style={{ minHeight: "100dvh", display: "flex", alignItems: "center", justifyContent: "center", fontSize: 14 }}>
          読み込み直しています…
        </div>
      </body>
    </html>
  );
}
