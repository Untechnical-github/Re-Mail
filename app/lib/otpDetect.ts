// 「OTP」タブ（README §14.3）：ワンタイムパスワード・確認コード・確認リンクのメールか。
// 1つの弱い手がかり（「確認」「code」という語・数字・リンクだけ）では判定しない。組み合わせ：
//   A. 強い語（確認コード・認証コード・verification code など）＋ その近くに数字のコードの形
//   B. 件名に強い語 ＋ 本文に数字のコードの形
//   C. 確認の文（メールアドレスの確認・verify your email・ログイン用リンクなど）＋ 確認らしい URL（verify・confirm・token など）
// 注文番号・金額・電話番号・日付・郵便番号・予約番号など、コードに見えるが違う数字は除く。
// 正規表現は後戻りが膨らまない形だけにし、見る長さに上限を置く（ルール3）
import type { Email } from "../types/email";

const TEXT_MAX = 6000;
const NEAR = 90;

// 強い語（これだけでは判定しない。コードの形と組み合わせる）
const STRONG: readonly RegExp[] = [
  /確認コード/, /認証コード/, /認証番号/, /承認コード/, /検証コード/, /認証キー/, /確認用コード/, /認証用コード/,
  /セキュリティ\s?コード/, /ワンタイム\s?(?:パスワード|コード|キー|PIN)/i, /ログイン\s?コード/, /サインイン\s?コード/, /パスコード/,
  /本人確認(?:用)?(?:の)?コード/, /ログイン(?:用)?の?(?:確認)?コード/, /PIN\s?コード/i,
  /verification\s+code/i, /security\s+code/i, /one[-\s]?time\s+(?:pass(?:word|code)|code|pin|key)/i, /\botp\b/i, /\bpasscode\b/i,
  /(?:log[-\s]?in|sign[-\s]?in)\s+code/i, /authentication\s+code/i, 
  /verify(?:ing)?\s+(?:it'?s\s+)?(?:you|your\s+identity)/i, /your\s+code\s+is/i, /code\s+(?:is|:)\s*$/im,
  /验证码/, /驗證碼/, /인증\s?(?:번호|코드)/,
];
// 話題として出てくるだけの語（「2段階認証を設定しました」）。コードの近くに「入力」「番号」「code」などの手がかりがあるときだけ強い語として数える
const TOPIC: readonly RegExp[] = [/(?:2|二)段階認証/, /\b2fa\b/i, /two[-\s]?(?:factor|step)/i, /\b2-step\b/i];
const TOPIC_CLUE = /入力|番号|コード|\bcode\b|\benter\b|\buse\b|\bis\b|[:：]/i;
// 予約・注文の文脈で「確認番号」「confirmation code」と言うことがあるので、これらは強い語に入れず、時間の手がかりと組むときだけ使う
const MEDIUM: readonly RegExp[] = [/確認番号/, /confirmation\s+code/i, /\bcode\b/i, /コード/];
// 有効期限・時間の手がかり（コードのメールによくある）
const EXPIRY = /有効期限|有効期間|(?:\d{1,2})\s?分(?:間|以内|後)|\bexpires?\b|\bvalid\s+for\b|\b\d{1,2}\s?(?:minutes?|mins?)\b|do\s+not\s+share|誰にも(?:教え|伝え)|共有しないで/i;
// コードに見えても違う数字の文脈（コードのすぐ前を見る）
const NOT_CODE_BEFORE = /(?:クーポン|coupon|promo|プロモ|割引|discount|注文|オーダー|order|invoice|請求|領収|合計|小計|total|金額|価格|料金|price|amount|税込|税抜|電話|tel|phone|fax|携帯|追跡|伝票|tracking|配送|お問(?:い)?合(?:わ)?せ|ticket|チケット|予約|reservation|booking|会員|member|口座|郵便|〒|zip|postal|ポイント|points?|残高|balance|部屋|room|座席|seat|便名|flight|no\.|#|№)[^\n]{0,14}$/i;
// コードの形：4〜8桁の数字か「123 456」「123-456」。前後が数字・英字・通貨・小数点・桁区切り・ハイフン・スラッシュ・コロンならコードではない（文の終わりの句点は可）
const CODE_RE = /(?<![\w¥$€£₩.,:/\-+])(\d{3}[-\s]\d{3}|\d{4,8})(?![\w円%/:\-]|[.,]\d)/g;
// 英数字まじりのコード（大文字と数字が両方ある6〜8文字）。強い語のすぐ近くのときだけ使う
const ALNUM_CODE_RE = /(?<![\w.\-/])(?=[A-Z0-9]{6,8}(?![\w.\-/]))(?=[A-Z]*\d)(?=\d*[A-Z])[A-Z0-9]{6,8}(?![\w.\-/])/g;
// 確認の文（リンクと組み合わせる）
const VERIFY_PHRASES: readonly RegExp[] = [
  /メール\s?アドレス(?:の|を)?(?:ご)?(?:確認|認証)/, /本人確認/, /(?:ログイン|サインイン)用(?:の)?(?:リンク|URL)/i, /(?:ログイン|サインイン)リンク/i, /(?:確認|認証)(?:用の?|の)?(?:リンク|URL)/i,
  /アカウント(?:を|の)?有効化/, /(?:登録|申し込み|申込)(?:を|の)?(?:完了|確認)(?:する|して|させ)/, /パスワード(?:の)?再設定/,
  /verify\s+(?:your\s+)?(?:email|e-mail|account|address|identity)/i, /confirm\s+(?:your\s+)?(?:email|e-mail|account|address|sign[-\s]?up|registration|subscription)/i,
  /(?:magic|sign[-\s]?in|log[-\s]?in|verification)\s+link/i, /activate\s+your\s+account/i, /reset\s+(?:your\s+)?password/i,
];
// 確認らしい URL（ドメインではなく、パスと問い合わせ部分で見る）
// 通常のログイン・設定ページ（login・sign-in・auth・password だけのパス）は確認リンクではないので入れない
const VERIFY_URL_PATH = /(?:verif|confirm|activat|magic[-_]?link|one[-_]?time|\botp\b|token=|code=|reset)/i;
const URL_RE = /https?:\/\/[^\s<>"'()]{1,600}/g;

export type OtpInput = Pick<Email, "subject"> & Partial<Pick<Email, "body" | "snippet" | "htmlLinks" | "labelIds">>;

const yearLike = (s: string) => /^(?:19|20)\d{2}$/.test(s);
// 日付・時刻の一部（2026/12/14・12:30）は CODE_RE の前後の判定で除く。年だけの4桁はここで除く
function codesIn(text: string): { index: number; value: string }[] {
  const out: { index: number; value: string }[] = [];
  CODE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = CODE_RE.exec(text)) && out.length < 50) {
    const v = m[1];
    if (yearLike(v)) continue;
    const before = text.slice(Math.max(0, m.index - 24), m.index);
    if (NOT_CODE_BEFORE.test(before)) continue;
    out.push({ index: m.index, value: v });
  }
  return out;
}
function alnumCodesIn(text: string): number[] {
  const out: number[] = [];
  ALNUM_CODE_RE.lastIndex = 0;
  let m: RegExpExecArray | null;
  while ((m = ALNUM_CODE_RE.exec(text)) && out.length < 50) {
    const before = text.slice(Math.max(0, m.index - 24), m.index);
    if (!NOT_CODE_BEFORE.test(before)) out.push(m.index);
  }
  return out;
}
function matchIndexes(text: string, res: readonly RegExp[]): number[] {
  const out: number[] = [];
  for (const re of res) {
    const g = new RegExp(re.source, re.flags.includes("g") ? re.flags : `${re.flags}g`);
    let m: RegExpExecArray | null;
    let n = 0;
    while ((m = g.exec(text)) && n++ < 20) { out.push(m.index); if (m[0].length === 0) g.lastIndex++; }
  }
  return out;
}
const near = (a: number[], b: number[]) => a.some(x => b.some(y => Math.abs(x - y) <= NEAR));

export function isOtpEmail(e: OtpInput): boolean {
  const subject = (e.subject || "").slice(0, 500);
  const body = (e.body || e.snippet || "").slice(0, TEXT_MAX);
  // 件名と本文を1つの文にして近さを見る（件名の語と本文の冒頭のコードも近いとみなせるよう、間は改行1つ）
  const text = `${subject}\n${body}`;
  const strong = matchIndexes(text, STRONG);
  const codes = codesIn(text).map(c => c.index);
  // A. 強い語の近くに数字（または英数字）のコード
  if (strong.length > 0 && (near(strong, codes) || near(strong, alnumCodesIn(text)))) return true;
  // A'. 話題の語（2段階認証など）は、コードの近くに入力・番号などの手がかりもあるときだけ
  const topic = matchIndexes(text, TOPIC);
  if (topic.length > 0 && codes.some(c => topic.some(t => Math.abs(t - c) <= NEAR) && TOPIC_CLUE.test(text.slice(Math.max(0, c - 40), c + 40)))) return true;
  // B. 件名に強い語、本文にコード
  if (matchIndexes(subject, STRONG).length > 0 && codesIn(body).length > 0) return true;
  // 確認番号・confirmation code・「コード」だけは、時間の手がかりもあるときだけ（予約・注文の確認番号を除く）
  const medium = matchIndexes(text, MEDIUM);
  if (medium.length > 0 && near(medium, codes) && EXPIRY.test(text) && !/予約|reservation|booking|itinerary|搭乗|flight|注文|order/i.test(text)) return true;
  // C. 確認の文 ＋ 確認らしい URL
  if (VERIFY_PHRASES.some(re => re.test(text))) {
    const urls = [...(e.htmlLinks || []).map(l => l.href), ...(body.match(URL_RE) || [])].slice(0, 100);
    if (urls.some(isVerifyUrl)) return true;
  }
  return false;
}

export function isVerifyUrl(href: string): boolean {
  try {
    const u = new URL(href.slice(0, 2000));
    if (u.protocol !== "https:" && u.protocol !== "http:") return false;
    return VERIFY_URL_PATH.test(`${u.pathname}${u.search}`);
  } catch {
    return false;
  }
}

// 「OTP」タブに出すメールか（ゴミ箱・迷惑メールと送ったメールを除く）
export function isListedOtp(e: OtpInput & Pick<Email, "id">): boolean {
  if (e.id.startsWith("fake-") || e.labelIds?.includes("TRASH") || e.labelIds?.includes("SPAM") || e.labelIds?.includes("SENT")) return false;
  return isOtpEmail(e);
}
// 「プロモーション」タブに出すメールか（Gmail のカテゴリがプロモーション。ゴミ箱・迷惑メールを除く）
export function isListedPromotion(e: Pick<Email, "id" | "labelIds">): boolean {
  return !!e.labelIds?.includes("CATEGORY_PROMOTIONS") && !e.id.startsWith("fake-") && !e.labelIds.includes("TRASH") && !e.labelIds.includes("SPAM");
}

// 判定の結果を覚えておく（一覧が変わるたびに全メールの本文を見直さない）。本文を取ったら（partial が外れたら）見直す。上限を超えたら忘れる
const cache = new Map<string, boolean>();
const CACHE_MAX = 20_000;
export function isListedOtpCached(e: OtpInput & Pick<Email, "id"> & Partial<Pick<Email, "accountId" | "partial">>): boolean {
  const key = `${e.accountId || ""}|${e.id}|${e.partial ? 1 : 0}|${(e.labelIds || []).length}`;
  const hit = cache.get(key);
  if (hit !== undefined) return hit;
  const v = isListedOtp(e);
  if (cache.size >= CACHE_MAX) cache.clear();
  cache.set(key, v);
  return v;
}
