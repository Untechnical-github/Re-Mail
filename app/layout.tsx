import type { Metadata, Viewport } from "next";
import Providers from "./providers";
import "./globals.css";

// 描き方はページごとに決める（README §15.1）。トップページ（page.tsx）はビルドのときに描いて静的なファイルで配り、CSP はハッシュで許す。
// そのほかのページ（/privacy など）は開くたびにサーバーで描き、worker.ts が作る nonce を起動用のスクリプトに付ける
// （ビルド時に作った HTML〔nonce が無い〕を nonce の CSP で返すと、スクリプトが止まって画面が動かなくなるため。各ページの force-dynamic）

// viewport-fit=cover：Safariの下部バーのエリアにもコンテンツを表示する（操作要素は safe-area と
// 本体の中の操作要素は --rm-browser-bottom の分だけ内側に置く。globals.css）
export const viewport: Viewport = {
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

// iPhone でホーム画面に追加したときに、アプリとして開く（新着通知はホーム画面に追加したときだけ使える。README §13.16）
export const metadata: Metadata = {
  title: "Re:Mail",
  appleWebApp: { capable: true, title: "Re:Mail", statusBarStyle: "black-translucent" },
  // ブラウザの翻訳（Chrome など）をさせない（下の translate="no" と同じ。README §13.21）
  other: { google: "notranslate" },
};

export default function RootLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    // translate="no"：英語のメールが並ぶチャットでブラウザがページを英語と見て訳すと、React の文字が書き換わって、
    // アプリの翻訳の「原文」を押しても戻らず、訳されて見えるのに「原文」が出ない（2026-12-31 本人報告）。翻訳はアプリの翻訳だけにする
    <html lang="ja" translate="no">
      <body>
        <Providers>{children}</Providers>
      </body>
    </html>
  );
}
