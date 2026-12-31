// Microsoft Azure Translator を呼ぶ（README §13.21）。鍵はサーバーの環境変数（AZURE_TRANSLATOR_KEY）だけで受け取り、ログにも応答にも出さない。
// 送った文字・訳は保存もログもしない。翻訳は書き込みではないが、同じ文字を二重に数えないよう自動では送り直さない
import { azureBatches, parseAzureResponse } from "./translate";

const ENDPOINT = "https://api.cognitive.microsofttranslator.com/translate?api-version=3.0";
const TIMEOUT_MS = 20_000;

export type AzureConfig = { key: string; region?: string; fetch?: typeof fetch };
export type AzureResult = { ok: true; texts: string[]; from: string[] } | { ok: false; status: number };

export async function translateWithAzure(texts: readonly string[], to: string, cfg: AzureConfig): Promise<AzureResult> {
  const doFetch = cfg.fetch || fetch;
  const outTexts: string[] = [], outFrom: string[] = [];
  for (const batch of azureBatches(texts)) {
    const headers: Record<string, string> = { "Content-Type": "application/json", "Ocp-Apim-Subscription-Key": cfg.key };
    // 地域のリソース（グローバル以外）は地域の指定が要る
    if (cfg.region) headers["Ocp-Apim-Subscription-Region"] = cfg.region;
    const res = await doFetch(`${ENDPOINT}&to=${encodeURIComponent(to)}`, {
      method: "POST", headers, body: JSON.stringify(batch.map(Text => ({ Text }))), signal: AbortSignal.timeout(TIMEOUT_MS),
    });
    if (!res.ok) return { ok: false, status: res.status };
    const parsed = parseAzureResponse(await res.json().catch(() => null), batch.length);
    if (!parsed) return { ok: false, status: 502 };
    outTexts.push(...parsed.texts); outFrom.push(...parsed.from);
  }
  return { ok: true, texts: outTexts, from: outFrom };
}
