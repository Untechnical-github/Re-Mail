// ページの CSP とスクリプトが合っているかを確かめる（README §15.1。デプロイ後の動作確認 health-check.sh と、ローカルの確認で使う）。
// CSP が合わないとスクリプトが止まって画面が動かないのに、ページ自体は 200 を返すため、ここで見る。
// - トップページ（/）：静的アセット。CSP のハッシュに、ページのインラインスクリプトすべてのハッシュが入っていて、nonce を使っていないこと
// - /privacy：開くたびに描く。CSP に nonce があり、インラインスクリプトがすべて同じ nonce を持っていること
// 使い方：node script/ci/check-csp.mjs <サイトの URL>
import { createHash } from "node:crypto";
import { extractInlineScripts } from "../../app/lib/staticPage.ts";

const base = (process.argv[2] || "").replace(/\/$/, "");
if (!base) { process.stderr.write("使い方：node script/ci/check-csp.mjs <サイトの URL>\n"); process.exit(2); }

async function get(path) {
  const res = await fetch(`${base}${path}`, { headers: { accept: "text/html" }, redirect: "manual" });
  if (res.status !== 200) throw new Error(`${path} が ${res.status} を返しました`);
  return { csp: res.headers.get("content-security-policy") || "", html: await res.text() };
}
const scriptSrc = (csp) => (csp.split(";").map(s => s.trim()).find(s => s.startsWith("script-src ")) || "").split(/\s+/).slice(1);

async function checkRoot() {
  const { csp, html } = await get("/");
  const src = scriptSrc(csp);
  if (src.length === 0) throw new Error("/ の CSP に script-src がありません");
  if (src.some(s => s === "'unsafe-inline'" || s.startsWith("'nonce-"))) throw new Error("/ の CSP に 'unsafe-inline' か nonce があります（静的に配る形になっていない）");
  const scripts = extractInlineScripts(html);
  if (scripts.length === 0) throw new Error("/ にインラインスクリプトが見つかりません（ページの形が変わった可能性）");
  const missing = scripts.filter(s => !src.includes(`'sha256-${createHash("sha256").update(s.content, "utf8").digest("base64")}'`));
  if (missing.length > 0) throw new Error(`/ のインラインスクリプト ${missing.length} 個のハッシュが CSP にありません`);
  return `/ はハッシュの CSP で、インラインスクリプト ${scripts.length} 個がすべて許されています`;
}

async function checkPrivacy() {
  const { csp, html } = await get("/privacy");
  const nonce = scriptSrc(csp).find(s => s.startsWith("'nonce-"))?.slice(7, -1);
  if (!nonce) throw new Error("/privacy の CSP に nonce がありません");
  const scripts = extractInlineScripts(html);
  if (scripts.length === 0) throw new Error("/privacy にインラインスクリプトが見つかりません");
  const bad = scripts.filter(s => !s.attrs.includes(`nonce="${nonce}"`));
  if (bad.length > 0) throw new Error(`/privacy の nonce の合わないインラインスクリプトが ${bad.length} 個あります`);
  return `/privacy は nonce の CSP で、インラインスクリプト ${scripts.length} 個がすべて同じ nonce です`;
}

try {
  process.stdout.write(`${await checkRoot()}\n`);
  process.stdout.write(`${await checkPrivacy()}\n`);
} catch (e) {
  process.stderr.write(`${e instanceof Error ? e.message : String(e)}\n`);
  process.exit(1);
}
