// メールの翻訳（共通設定 uiPrefs.translate / translateLang。既定はオフ。README §13.21）の、画面とサーバーで共通の決まり（純粋関数）。
// 翻訳は Microsoft Azure Translator（サーバーの /api/translate が呼ぶ）。送るのは翻訳する文字だけで、HTML のタグ・URL・画像は送らない。
// 結果はサーバーにも端末にも保存しない（タブのメモリーだけ）

export type TranslateMode = "auto" | "button" | "off";
export const TRANSLATE_MODE_CHOICES: readonly { value: TranslateMode; label: string }[] = [
  { value: "auto", label: "自動で翻訳" }, { value: "button", label: "ボタンを押して翻訳" }, { value: "off", label: "オフ" },
];

// 翻訳先に選べる言語（Azure Translator の言語コード）。"system" は「デフォルト」＝端末の言語
export const TRANSLATE_LANGS: readonly { value: string; label: string }[] = [
  { value: "ja", label: "日本語" }, { value: "en", label: "英語" }, { value: "zh-Hans", label: "簡体字中国語" }, { value: "zh-Hant", label: "繁体字中国語" },
  { value: "ko", label: "韓国語" }, { value: "fr", label: "フランス語" }, { value: "de", label: "ドイツ語" }, { value: "es", label: "スペイン語" },
  { value: "pt", label: "ポルトガル語" }, { value: "it", label: "イタリア語" }, { value: "ru", label: "ロシア語" }, { value: "uk", label: "ウクライナ語" },
  { value: "pl", label: "ポーランド語" }, { value: "nl", label: "オランダ語" }, { value: "sv", label: "スウェーデン語" }, { value: "tr", label: "トルコ語" },
  { value: "ar", label: "アラビア語" }, { value: "hi", label: "ヒンディー語" }, { value: "th", label: "タイ語" }, { value: "vi", label: "ベトナム語" },
  { value: "id", label: "インドネシア語" }, { value: "ms", label: "マレー語" }, { value: "fil", label: "フィリピン語" },
];
export const TRANSLATE_LANG_CHOICES: readonly { value: string; label: string }[] = [{ value: "system", label: "デフォルト" }, ...TRANSLATE_LANGS];
export const isTranslateLang = (v: unknown): v is string => typeof v === "string" && TRANSLATE_LANGS.some(l => l.value === v);
const FALLBACK_LANG = "en";

// 設定の言語から翻訳先を決める。「デフォルト」（未設定も同じ）は端末の言語の並び（navigator.languages）の先頭から選べるものを探し、無ければ英語
export function resolveTranslateLang(pref: string | undefined, systemLanguages: readonly string[] = []): string {
  if (isTranslateLang(pref)) return pref;
  for (const raw of systemLanguages.slice(0, 20)) {
    const tag = String(raw).toLowerCase();
    const [primary, ...rest] = tag.split("-");
    if (primary === "zh") return rest.some(s => s === "hant" || s === "tw" || s === "hk" || s === "mo") ? "zh-Hant" : "zh-Hans";
    if (primary === "tl") return "fil";
    const hit = TRANSLATE_LANGS.find(l => l.value === primary);
    if (hit) return hit.value;
  }
  return FALLBACK_LANG;
}

// 上限。1通（1回の要求）は文字5万・まとまり3000まで、1人（ログインの本人。連携したアカウントも合わせて）は月50万文字まで
export const MAX_TRANSLATE_CHARS = 50_000;
export const MAX_TRANSLATE_SEGMENTS = 3000;
export const MONTHLY_TRANSLATE_CHARS = 500_000;
// Azure Translator の1回の要求の上限（配列1000件・合わせて5万文字）
export const AZURE_MAX_ELEMENTS = 1000;
export const AZURE_MAX_CHARS = 50_000;

export const TRANSLATE_FAILED = "翻訳に失敗しました";
export const TRANSLATE_UNAVAILABLE = "翻訳が使えません";
export const TRANSLATE_MAIL_LIMIT = "翻訳は1通5万文字までです";
export const TRANSLATE_MONTH_LIMIT = "翻訳は月50万文字までです";

export const countChars = (texts: readonly string[]) => texts.reduce((n, t) => n + t.length, 0);

// 文字のまとまりを、前後の空白と中身に分ける（空白は送らずに残し、訳を中身の位置に戻す）。後戻りする正規表現は使わない
export function splitSpace(s: string): { lead: string; core: string; trail: string } {
  let a = 0, b = s.length;
  while (a < b && /\s/.test(s[a])) a++;
  while (b > a && /\s/.test(s[b - 1])) b--;
  return { lead: s.slice(0, a), core: s.slice(a, b), trail: s.slice(b) };
}
// 訳す意味のあるまとまり（文字を1つでも含む。数字・記号・空白だけは送らない）
export const hasWords = (s: string) => /\p{L}/u.test(s);

export type TranslatePlan = { cores: string[]; apply: (translated: readonly string[]) => string[] };
// 文字のまとまりの並びから、送る中身の並びと、訳を元の並びに戻す関数を作る
export function planTranslation(texts: readonly string[]): TranslatePlan {
  const parts = texts.map(splitSpace);
  const idx: number[] = [];
  parts.forEach((p, i) => { if (hasWords(p.core)) idx.push(i); });
  return {
    cores: idx.map(i => parts[i].core),
    apply: (translated) => {
      const out = [...texts];
      idx.forEach((i, k) => { const t = translated[k]; if (typeof t === "string") out[i] = parts[i].lead + t + parts[i].trail; });
      return out;
    },
  };
}

export type TranslateRequest = { texts: string[]; to: string };
// サーバーで受け取る要求を確かめる（形・言語・上限）。上限を超えたものは null（画面は先に同じ判定をして送らない）
export function parseTranslateRequest(v: unknown): TranslateRequest | null {
  if (!v || typeof v !== "object") return null;
  const o = v as { texts?: unknown; to?: unknown };
  if (!isTranslateLang(o.to) || !Array.isArray(o.texts) || o.texts.length === 0 || o.texts.length > MAX_TRANSLATE_SEGMENTS) return null;
  if (!o.texts.every((t): t is string => typeof t === "string")) return null;
  const texts = o.texts as string[];
  if (countChars(texts) > MAX_TRANSLATE_CHARS) return null;
  return { texts, to: o.to };
}

// Azure の1回の要求に収まるように分ける（件数・文字数）。1つで上限を超えるものは要求の検証で先に弾いている
export function azureBatches(texts: readonly string[]): string[][] {
  const out: string[][] = [];
  let cur: string[] = [], chars = 0;
  for (const t of texts) {
    if (cur.length > 0 && (cur.length >= AZURE_MAX_ELEMENTS || chars + t.length > AZURE_MAX_CHARS)) { out.push(cur); cur = []; chars = 0; }
    cur.push(t); chars += t.length;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

// Azure の応答（[{ detectedLanguage: { language }, translations: [{ text }] }]）から訳と元の言語を取り出す。形が違えば null
export function parseAzureResponse(v: unknown, count: number): { texts: string[]; from: string[] } | null {
  if (!Array.isArray(v) || v.length !== count) return null;
  const texts: string[] = [], from: string[] = [];
  for (const item of v as { detectedLanguage?: { language?: unknown }; translations?: { text?: unknown }[] }[]) {
    const text = item?.translations?.[0]?.text;
    if (typeof text !== "string") return null;
    texts.push(text);
    const lang = item.detectedLanguage?.language;
    from.push(typeof lang === "string" ? lang : "");
  }
  return { texts, from };
}

// 訳す前から翻訳先の言語だったか（すべてのまとまりの元の言語が翻訳先と同じ）。そのときは訳を出さず、元に戻すボタンも出さない
export function alreadyInLang(from: readonly string[], to: string): boolean {
  // 中国語は簡体字と繁体字を分ける
  const base = (s: string) => { const l = s.toLowerCase(); return l.startsWith("zh") ? l : l.split("-")[0]; };
  return from.length > 0 && from.every(f => base(f) === base(to));
}

// 月の上限を数える単位（UTC の年月）
export function monthKey(now: number): string {
  return new Date(now).toISOString().slice(0, 7);
}
