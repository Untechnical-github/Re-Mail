"use client";
// 画面のどこかで例外が起きたときの受け皿（エラーバウンダリ）。自動で読み込み直すのはやめ、「画面の読み込みに失敗しました」と
// 「再試行」（押したら読み込み直す）を出す（2026-12-28 本人指示。以前は直るまで読み込み直していた）
import { useEffect } from "react";
import { logError } from "./lib/safeLog";
import { LoadFailed } from "./components/kit";

export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    // エラーの中身（メッセージ）は個人情報を含みうるので、safeLog が種類だけを残す
    logError("ui.errorBoundary", {}, error);
  }, [error]);

  return (
    <div role="alert" className="flex h-[100dvh] w-full items-center justify-center bg-app">
      <LoadFailed target="画面" onRetry={() => window.location.reload()} />
    </div>
  );
}
