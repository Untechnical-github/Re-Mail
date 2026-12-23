"use client";
// 画面のどこかで例外が起きたときの受け皿（エラーバウンダリ）。エラー画面は出さず、自動で読み込み直す（2026-12-24）。
// 直らないときに無限に読み込み直さないよう、直近の回数が増えるほど待ち時間を延ばす（autoReload.ts）。その間は小さな表示だけ
import { useEffect } from "react";
import { logError } from "./lib/safeLog";
import { planAutoReload } from "./lib/autoReload";

export default function ErrorPage({ error }: { error: Error & { digest?: string } }) {
  useEffect(() => {
    // エラーの中身（メッセージ）は個人情報を含みうるので、safeLog が種類だけを残す
    logError("ui.errorBoundary", {}, error);
    const timer = window.setTimeout(() => window.location.reload(), planAutoReload(Date.now()));
    return () => window.clearTimeout(timer);
  }, [error]);

  return (
    <div role="status" className="flex h-[100dvh] w-full items-center justify-center bg-app text-sm text-fg-3">
      読み込み直しています…
    </div>
  );
}
