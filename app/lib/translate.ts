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
// 時刻だけの行（Gmail と同じく、単独行の時刻だけは訳さずに残す。例 10:30・9:05:00・10:30 AM）
const TIME_ONLY = /^[0-9０-９]{1,2}[:：][0-9０-９]{2}(?:[:：][0-9０-９]{2})?(?:\s?[AaPp]\.?[Mm]\.?)?$/;
export const isTimeOnly = (s: string) => s.length <= 16 && TIME_ONLY.test(s);

// まとまりを、時刻だけの行の前後で分ける（行は分けずにまとめて送り、前後の文脈ごと訳す）
function splitAtTimeLines(s: string): string[] {
  if (!s.includes("\n")) return [s];
  const out: string[] = [];
  let cur = "";
  for (const line of s.split(/(?<=\n)/)) {
    if (isTimeOnly(line.trim())) { if (cur) out.push(cur); out.push(line); cur = ""; } else cur += line;
  }
  if (cur) out.push(cur);
  return out;
}

export type TranslatePlan = { cores: string[]; apply: (translated: readonly string[]) => string[] };
// 文字のまとまりの並びから、送る中身の並びと、訳を元の並びに戻す関数を作る。
// Gmail と同じく、短い単語・略語（空港コードなど）も訳す。訳さないのは文字の無いもの・時刻だけの行だけ
export function planTranslation(texts: readonly string[]): TranslatePlan {
  const pieces = texts.map(t => splitAtTimeLines(t).map(splitSpace));
  const idx: [number, number][] = [];
  pieces.forEach((ps, i) => ps.forEach((p, j) => { if (hasWords(p.core) && !isTimeOnly(p.core)) idx.push([i, j]); }));
  return {
    cores: idx.map(([i, j]) => pieces[i][j].core),
    apply: (translated) => {
      const out = pieces.map(ps => ps.map(p => p.lead + p.core + p.trail));
      idx.forEach(([i, j], k) => { const t = translated[k]; if (typeof t === "string") out[i][j] = pieces[i][j].lead + t + pieces[i][j].trail; });
      return out.map(ps => ps.join(""));
    },
  };
}

// 件名は置き換えず、原文の後ろに括弧付きで訳を並べる（Gmail と同じ）。訳が無い・原文と同じなら原文だけ
export function subjectWithTranslation(subject: string, translated: string | null | undefined): string {
  const s = subject.trim(), t = (translated ?? "").trim();
  return !t || t === s ? s : `${s} (${t})`;
}

// 訳した HTML の文字を、数字・時刻・日付の途中で改行されないまとまりに分ける（訳が長くなって表の幅が狭いときの乱れを抑える）。
// 例 10:30 AM・2026-12-31・12月31日・午後3時30分・1,000円。数字だけのもの（もともと途中で折れない）は分けない
const NUM_RUN = /(?:(?:午前|午後)\s?)?[0-9０-９]+(?:[:：.,/\-][0-9０-９]+)*(?:\s?[AaPp]\.?[Mm]\.?(?![A-Za-z]))?(?:[年月日時分秒円][0-9０-９]*)*/gu;
export function nowrapRuns(s: string): { text: string; nowrap: boolean }[] {
  const out: { text: string; nowrap: boolean }[] = [];
  let last = 0;
  for (const m of s.matchAll(NUM_RUN)) {
    if (/^[0-9０-９]+$/.test(m[0])) continue;
    const at = m.index ?? 0;
    if (at > last) out.push({ text: s.slice(last, at), nowrap: false });
    out.push({ text: m[0], nowrap: true });
    last = at + m[0].length;
  }
  if (last < s.length) out.push({ text: s.slice(last), nowrap: false });
  return out;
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

// 短いまとまり（単独行の単語・略語など）は、1つだけでは元の言語を見分けにくい。長いまとまりで見分けた、メールの主な言語から訳す
export const CONTEXT_MIN_CHARS = 30;
const LANG_CODE = /^[A-Za-z]{2,3}(?:-[A-Za-z]{2,4})?$/;
// 長いまとまりの元の言語のうち、文字数がいちばん多いもの（見分けられなければ ""）
export function mainLang(texts: readonly string[], from: readonly string[]): string {
  const chars = new Map<string, number>();
  texts.forEach((t, i) => { const f = from[i]; if (f && LANG_CODE.test(f)) chars.set(f, (chars.get(f) ?? 0) + t.length); });
  let best = "", n = 0;
  for (const [f, c] of chars) if (c > n) { best = f; n = c; }
  return best;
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
// 中国語は簡体字と繁体字を分ける
export const sameLang = (a: string, b: string) => {
  const base = (s: string) => { const l = s.toLowerCase(); return l.startsWith("zh") ? l : l.split("-")[0]; };
  return base(a) === base(b);
};
export function alreadyInLang(from: readonly string[], to: string): boolean {
  return from.length > 0 && from.every(f => sameLang(f, to));
}

// 訳が原文とまったく同じなら訳は無い（null）。元の言語の見分けがまとまりごとに割れても（日本語の中の英字の行など）、文字が変わらなければ
// 訳を出さず「原文」ボタンも出さない（押しても見た目が変わらないボタンを出さない）
export function changedTranslation(original: readonly string[], translated: readonly string[]): string[] | null {
  if (translated.length !== original.length) return null;
  return translated.some((t, i) => t !== original[i]) ? [...translated] : null;
}

// 月の上限を数える単位（UTC の年月）
export function monthKey(now: number): string {
  return new Date(now).toISOString().slice(0, 7);
}
