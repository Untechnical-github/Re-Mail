// トップページを Workers の静的アセットとして配る準備（README §15.1）。`opennextjs-cloudflare build` のあとに実行する（npm run cf-build）。
// 1. Next.js がビルドのときに描いたトップページの HTML（.next/server/app/index.html）を、静的アセット（.open-next/assets/index.html）に置く。
//    静的アセットは Worker より先に返されるので、ページの応答に Worker の起動と Next.js の描画を待たない。
// 2. その HTML のインラインスクリプトの SHA-256 ハッシュを入れた CSP と、ほかのセキュリティヘッダーを _headers に書く
//    （nonce の代わり。'unsafe-inline' は使わない）。
// どれかができなければ失敗で止める（トップページが静的アセットに無いと、Worker が nonce の無い HTML を返し、画面が動かなくなるため）
import { readFileSync, writeFileSync, existsSync } from "node:fs";
import { createHash } from "node:crypto";
import { assertStaticPageHtml, buildHeadersFile } from "../app/lib/staticPage.ts";
import { buildContentSecurityPolicy, SECURITY_HEADERS, STATIC_PAGE_CACHE_CONTROL } from "../app/lib/securityHeaders.ts";

const SRC = ".next/server/app/index.html";
const ASSETS = ".open-next/assets";

if (!existsSync(SRC)) throw new Error(`${SRC} がありません（トップページがビルドのときに描かれていない。app/page.tsx の force-static を確かめる）`);
if (!existsSync(ASSETS)) throw new Error(`${ASSETS} がありません（先に opennextjs-cloudflare build を実行する）`);
if (existsSync(`${ASSETS}/_headers`)) throw new Error(`${ASSETS}/_headers がすでにあります（public/_headers は置かない。このスクリプトが作る）`);

const html = readFileSync(SRC, "utf8");
const scripts = assertStaticPageHtml(html);
const hashes = [...new Set(scripts.map(s => `sha256-${createHash("sha256").update(s.content, "utf8").digest("base64")}`))];
const csp = buildContentSecurityPolicy(undefined, hashes);
const headers = [
  { key: "Content-Security-Policy", value: csp },
  ...SECURITY_HEADERS,
  { key: "Cache-Control", value: STATIC_PAGE_CACHE_CONTROL },
];
writeFileSync(`${ASSETS}/index.html`, html);
writeFileSync(`${ASSETS}/_headers`, buildHeadersFile([{ path: "/", headers }, { path: "/index.html", headers }]));
process.stdout.write(`トップページを静的アセットにしました（インラインスクリプト ${scripts.length} 個・ハッシュ ${hashes.length} 個）\n`);
