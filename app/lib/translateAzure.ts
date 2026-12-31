// Microsoft Azure Translator を呼ぶ（README §13.21）。鍵はサーバーの環境変数（AZURE_TRANSLATOR_KEY）だけで受け取り、ログにも応答にも出さない。
// 送った文字・訳は保存もログもしない。短いまとまりはメールの主な言語から訳す。翻訳は書き込みではないが、同じ文字を二重に数えないよう自動では送り直さない
import { CONTEXT_MIN_CHARS, azureBatches, countChars, mainLang, parseAzureResponse, sameLang } from "./translate";

const ENDPOINT = "https://api.cognitive.microsofttranslator.com/translate?api-version=3.0";
const TIMEOUT_MS = 20_000;

export type AzureConfig = { key: string; region?: string; fetch?: typeof fetch };
// unsentChars は、メールがもともと翻訳先の言語だったため送らなかった短いまとまりの文字数（数えた分から戻す）
export type AzureResult = { ok: true; texts: string[]; from: string[]; unsentChars: number } | { ok: false; status: number };
type PassResult = { ok: true; texts: string[]; from: string[] } | { ok: false; status: number };

async function translatePass(texts: readonly string[], to: string, from: string, cfg: AzureConfig): Promise<PassResult> {
  const doFetch = cfg.fetch || fetch;
  const outTexts: string[] = [], outFrom: string[] = [];
  for (const batch of azureBatches(texts)) {
    const headers: Record<string, string> = { "Content-Type": "application/json", "Ocp-Apim-Subscription-Key": cfg.key };
    // 地域のリソース（グローバル以外）は地域の指定が要る
    if (cfg.region) headers["Ocp-Apim-Subscription-Region"] = cfg.region;
    const res = await doFetch(`${ENDPOINT}&to=${encodeURIComponent(to)}${from ? `&from=${encodeURIComponent(from)}` : ""}`, {
      method: "POST", headers, body: JSON.stringify(batch.map(Text => ({ Text }))), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, status: res.status };
    const parsed = parseAzureResponse(await res.json().catch(() => null), batch.length);
    if (!parsed) return { ok: false, status: 502 };
    // 元の言語を指定したときは応答に元の言語が無いので、指定した言語にする
    outTexts.push(...parsed.texts); outFrom.push(...parsed.from.map(f => f || from));
  }
  return { ok: true, texts: outTexts, from: outFrom };
}

// 長いまとまりを先に訳して、メールの主な言語を見分け、短いまとまりはその言語から訳す（Azure への要求は最大2回。送る文字数は増えない）。
// 主な言語が翻訳先と同じなら、短いまとまりは送らずに原文のまま（そのメールは訳さない）
export async function translateWithAzure(texts: readonly string[], to: string, cfg: AzureConfig): Promise<AzureResult> {
  const long: number[] = [], short: number[] = [];
  texts.forEach((t, i) => (t.length >= CONTEXT_MIN_CHARS ? long : short).push(i));
  if (long.length === 0 || short.length === 0) {
    const r = await translatePass(texts, to, "", cfg);
    return r.ok ? { ...r, unsentChars: 0 } : r;
  }
  const first = await translatePass(long.map(i => texts[i]), to, "", cfg);
  if (!first.ok) return first;
  const main = mainLang(long.map(i => texts[i]), first.from);
  const shortTexts = short.map(i => texts[i]);
  const skip = !!main && sameLang(main, to);
  const second: PassResult = skip ? { ok: true, texts: shortTexts, from: shortTexts.map(() => main) } : await translatePass(shortTexts, to, main, cfg);
  if (!second.ok) return second;
  const outTexts: string[] = [...texts], outFrom: string[] = texts.map(() => "");
  long.forEach((i, k) => { outTexts[i] = first.texts[k]; outFrom[i] = first.from[k]; });
  short.forEach((i, k) => { outTexts[i] = second.texts[k]; outFrom[i] = second.from[k]; });
  return { ok: true, texts: outTexts, from: outFrom, unsentChars: skip ? countChars(shortTexts) : 0 };
}
