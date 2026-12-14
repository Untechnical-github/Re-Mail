"use client";
// 画面のどこかで例外が起きたときに出す画面（エラーバウンダリ）。真っ白な画面や「This page couldn't load」で止めず、
// 何が起きたかと、次にできること（読み込み直す・純正 Gmail で開く）を出す（絶対ルール3）
import { useEffect } from "react";
import { logError } from "./lib/safeLog";
import { gmailOpenUrl } from "./lib/gmailLink";
import { Button } from "./components/kit";

export default function ErrorPage({ error, reset }: { error: Error & { digest?: string }; reset: () => void }) {
  useEffect(() => {
    // エラーの中身（メッセージ）は個人情報を含みうるので、safeLog が種類だけを残す
    logError("ui.errorBoundary", {}, error);
  }, [error]);

  return (
    <div className="flex h-[100dvh] w-full items-center justify-center bg-app p-4 text-fg-2">
      <div role="alert" className="w-full max-w-sm rounded-card border border-line bg-surface p-6 text-center shadow-pop">
        <h1 className="mb-2 text-lg font-bold text-fg">画面の表示で問題が起きました</h1>
        <p className="mb-5 text-sm leading-relaxed text-fg-3">
          読み込み直すと直ることがあります。急ぎのメールは、純正の Gmail で確認・送信できます。
        </p>
        <div className="flex flex-col gap-2">
          <Button onClick={() => reset()}>もう一度表示する</Button>
          <Button variant="secondary" onClick={() => window.location.reload()}>ページを読み込み直す</Button>
          <a href={gmailOpenUrl()} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-tap items-center justify-center px-4 text-sm text-primary hover:underline">
            純正 Gmail で開く
          </a>
        </div>
      </div>
    </div>
  );
}
