// 通知文の一覧（notices-<名前>.html と、画像にするための分割の -1・-2・-3）を、登録簿（app/lib/uiTextRegistry.testutil.ts）から作る。
// 使い方：node script/notices-html.mjs <出力先のフォルダ> <名前> <日付>（例：node script/notices-html.mjs ~/screenshots final-2026-12-31 2026-12-31）
// 一覧は登録簿の写しなので、通知文を足す・消すときは登録簿を直してから作り直す
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { NOTICES } from "../app/lib/uiTextRegistry.testutil.ts";

const [outDir, name, date] = process.argv.slice(2);
if (!outDir || !name || !date) {
  process.stderr.write("usage: node script/notices-html.mjs <outDir> <name> <date>\n");
  process.exit(1);
}
// 分割のページごとの見出しの範囲（NOTICES の並びの位置）
const PAGES = [[0, 2], [2, 6], [6, NOTICES.length]];

const esc = (s) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
const total = NOTICES.reduce((n, g) => n + g.items.length, 0);
const style = "body{font-family:sans-serif;background:#111;color:#eee;margin:0;padding:28px}h1{font-size:26px;margin:0 0 4px}h2{font-size:19px;color:#b79cff;margin:18px 0 6px}ul{margin:0;padding-left:24px}li{font-size:17px;line-height:1.55}.note{color:#aaa;font-size:14px}";
const page = (groups) => `<!doctype html><html lang=ja><head><meta charset=utf-8><style>${style}</style></head><body>`
  + `<h1>Re:Mail 通知文一覧（${esc(date)}）</h1><div class=note>全${total}件・重複除去・○は動的部分。確認画面・設定項目名・ボタン名は除外。レプリカ一覧で、実画面ではありません。</div>`
  + groups.map(g => `<h2>${esc(g.group)}（${g.items.length}件）</h2><ul>${g.items.map(i => `<li>${esc(i.text)}</li>`).join("")}</ul>`).join("")
  + "</body></html>";

writeFileSync(join(outDir, `notices-${name}.html`), page(NOTICES));
PAGES.forEach(([from, to], i) => writeFileSync(join(outDir, `notices-${name}-${i + 1}.html`), page(NOTICES.slice(from, to))));
process.stdout.write(`${total}\n`);
