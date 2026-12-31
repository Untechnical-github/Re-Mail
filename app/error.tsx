"use client";
// 画面のどこかで例外が起きたときの受け皿（エラーバウンダリ）。確認画面を出さず自動で読み込み直す（2026-12-31 本人指示）。
// 何度も続くときは読み込み直し続けず、「画面の読み込みに失敗しました」と「再試行」を出す（components/AutoReload.tsx・lib/autoReload.ts）
import { useEffect } from "react";
import { logError } from "./lib/safeLog";
import { AutoReload } from "./components/AutoReload";

export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    // エラーの中身（メッセージ）は個人情報を含みうるので、safeLog が種類だけを残す
    logError("ui.errorBoundary", {}, error);
  }, [error]);

  return <AutoReload />;
}
