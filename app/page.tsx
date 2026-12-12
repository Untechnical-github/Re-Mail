// トップページ。中身はブラウザで動くアプリ（HomePage.tsx）で、サーバーで描くものに人ごとの内容は無い（ログインの判定もブラウザ）。
// そのためビルドのときに一度だけ描いて、静的なファイルとして配る（README §15.1）。CSP は nonce ではなく、
// ページの中のインラインスクリプトのハッシュ（script/build-static-root.mjs が作る _headers）で許す
import HomePage from "./HomePage";

export const dynamic = "force-static";

export default function Page() {
  return <HomePage />;
}
