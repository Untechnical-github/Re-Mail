// 返信メールの件名・References・差出人エイリアス・署名・引用を、純正 Gmail と同じ形で組み立てる純粋関数。
// 相手から見て Gmail 純正で送ったものと区別がつかないようにする（絶対ルール2）
import { splitAddressList, parseAddress } from "./mime";
import { isPlusAliasOf } from "./ownAddresses";

// Gmail の sendAs 設定（users.settings.sendAs）のうち使うものだけ
export type SendAsInfo = {
  sendAsEmail: string;
  displayName?: string;
  signature?: string; // HTML
  replyToAddress?: string;
  isDefault?: boolean;
  isPrimary?: boolean;
};

// 「Re: 元の件名」。すでに Re: で始まっていれば付け足さない（大文字小文字は問わない）
export function replySubjectFor(original: string): string {
  // 「(件名なし)」は件名が空のときに画面用に入れている文字なので、元の件名としては空として扱う
  const s = (original || "").trim() === "(件名なし)" ? "" : (original || "").trim();
  if (/^re\s*:/i.test(s)) return s;
  return s ? `Re: ${s}` : "Re: ";
}

// 返信で送る件名。返信元を選ぶと件名の欄に「Re: 元の件名」が入り、書き換えたらその件名で送る（純正 Gmail の「件名を編集」と同じ。2026-12-20 本人指示）。
// 欄が空（空白だけ）なら「Re: 元の件名」（以前の下書きは返信のとき件名を空で持っているため）
export function outgoingReplySubject(typed: string, originalSubject: string): string {
  return (typed || "").trim() ? typed : replySubjectFor(originalSubject);
}

// 件名を「Re: 元の件名」から書き換えたか（前後の空白・空白の数の違いは同じとみなす）。書き換えると Gmail では別のスレッドとして表示されることがあるので、欄の下で伝える
export function replySubjectEdited(typed: string, originalSubject: string): boolean {
  const norm = (s: string) => s.replace(/\s+/g, " ").trim();
  return !!norm(typed || "") && norm(typed) !== norm(replySubjectFor(originalSubject));
}

// 返信の References は「元のメールの References ＋ 元のメールの Message-ID」（RFC 5322）。
// 長いスレッドで際限なく伸びないよう、純正 Gmail と同じく直近のものだけ残す
export function buildReferences(originalReferences: string | undefined, originalMessageId: string | undefined, max = 20): string {
  const ids = `${originalReferences || ""} ${originalMessageId || ""}`.match(/<[^<>\s]+>/g) || [];
  const unique: string[] = [];
  for (const id of ids) if (!unique.includes(id)) unique.push(id);
  return unique.slice(-max).join(" ");
}

// 返信に使う差出人。元のメールが自分のエイリアス宛てに届いていたらそのエイリアスから、
// そうでなければ既定の差出人から送る（純正 Gmail の「メールを受信したアドレスから返信する」と同じ）。
// ownFrom は、元のメールが自分の送ったメールのときのその From（受け取ったメールなら渡さない）。自分の送ったメールは送ったアドレスから送り、
// 宛先は見ない（宛先が sendAs のアドレス〔相互に sendAs 登録した連携アカウントなど〕だと、送り先のアドレスを差出人にしていた。
// backup から the.takazawas あてに送ったメールの転送が the.takazawas の From になり、相手側で自分自身のチャット・送信済みに入っていた。2026-12-11 本番）
export function pickSendAs(list: SendAsInfo[], originalRecipients: string, accountEmail: string, ownFrom?: string): SendAsInfo | null {
  if (list.length === 0) return null;
  const fallback = () => list.find(s => s.isDefault) || list.find(s => s.isPrimary) || list.find(s => s.sendAsEmail.toLowerCase() === accountEmail.toLowerCase()) || null;
  if (ownFrom !== undefined) {
    const from = parseAddress(ownFrom).address.trim().toLowerCase();
    return (from && list.find(s => s.sendAsEmail.toLowerCase() === from)) || fallback();
  }
  const received = new Set(splitAddressList(originalRecipients || "").map(e => parseAddress(e).address.toLowerCase()));
  const matched = list.find(s => received.has(s.sendAsEmail.toLowerCase()));
  if (matched) return matched;
  return fallback();
}

// チャットの差出人（README §7.7）。チャットの自分のアドレスが差出人に使える sendAs（list は確認済みのものだけ）ならそれで固定する。
// 使えない（受信専用アドレス・確認待ち）ときは主アドレスから送る（入力欄にその旨を出す）。署名はこの sendAs の署名。
// 例外：主アドレスのプラスエイリアスは sendAs に無くてもそのアドレスを From に書く（署名は入れない・表示名はアカウントの名前 accountName）
export function chatSendAs(list: SendAsInfo[], ownAddress: string, accountEmail: string, accountName?: string): SendAsInfo | null {
  const norm = (a: string) => (a || "").trim().toLowerCase();
  const own = norm(ownAddress || accountEmail);
  // sendAs が読めていなくても（list が空）、プラスエイリアスのチャットはそのアドレスから送る
  if (list.length === 0 && !isPlusAliasOf(own, accountEmail)) return null;
  const hit = list.find(s => norm(s.sendAsEmail) === own);
  if (hit) return hit;
  const primary = list.find(s => s.isPrimary) || list.find(s => norm(s.sendAsEmail) === norm(accountEmail)) || null;
  if (isPlusAliasOf(own, accountEmail)) return { sendAsEmail: own, displayName: accountName?.trim() || primary?.displayName || undefined, isPrimary: false, isDefault: false };
  return list.find(s => s.isPrimary)
    || list.find(s => norm(s.sendAsEmail) === norm(accountEmail))
    || null;
}

export function escapeHtml(s: string): string {
  return s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");
}

function textToHtml(text: string): string {
  return escapeHtml(text).replace(/\r?\n/g, "<br>");
}

// 署名（HTML）をテキスト版の本文に入れるための文字列にする
export function signatureToText(html: string): string {
  return (html || "")
    .replace(/<br\s*\/?>/gi, "\n")
    // ブロック要素の始まりと終わりで改行する（入れ子の div でも行がつながらないように）
    .replace(/<\/?(div|p|li|tr)\b[^>]*>/gi, "\n")
    .replace(/<[^>]+>/g, "")
    .replace(/&nbsp;/g, " ").replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&")
    .split("\n").map(l => l.trimEnd()).join("\n")
    .replace(/\n{2,}/g, "\n")
    .trim();
}

// 引用の見出しや転送の見出しに出す宛先の書き方。純正 Gmail は表示名を引用符で囲まず
// 「山田 太郎 <a@example.com>」、表示名が無ければ「<a@example.com>」と書く
export function displayAddress(entry: string): string {
  const { name, address } = parseAddress(entry);
  return name ? `${name} <${address}>` : `<${address}>`;
}

export function displayAddressList(list: string): string {
  return splitAddressList(list || "").map(displayAddress).join(", ");
}

export type QuoteTimeSource = { date?: string; internalDate?: number; receivedAt?: number };
const usableMs = (ms: number | undefined): ms is number => typeof ms === "number" && Number.isFinite(ms) && ms > 0;

// 引用・転送の見出しに出す時刻（分で切り捨てて出す）。純正 Gmail は実際に届いた時刻（一番上の Received の日付）を使う
// （実機で9通確かめた。Web から送られたメールは送信取り消しの待ち時間の分だけ Date ヘッダーや internalDate より遅く、
// Date が :58 秒なら次の分になる）。Received が無い・読めない（端末のキャッシュにある古いメールなど）ときは internalDate、
// 次に Date ヘッダー。どれも使えなければ null（見出しは時刻なし）。fresh は元のメールを取り直した値で、あればそちらを優先する
export function quoteTimeOf(m: QuoteTimeSource, fresh?: QuoteTimeSource): Date | null {
  const received = usableMs(fresh?.receivedAt) ? fresh.receivedAt : m.receivedAt;
  if (usableMs(received)) return new Date(received);
  const internal = usableMs(fresh?.internalDate) ? fresh.internalDate : m.internalDate;
  if (usableMs(internal)) return new Date(internal);
  const d = new Date(m.date || "");
  return Number.isNaN(d.getTime()) ? null : d;
}

function formatJaDateTime(date: Date): string {
  const weekday = ["日", "月", "火", "水", "木", "金", "土"][date.getDay()];
  return `${date.getFullYear()}年${date.getMonth() + 1}月${date.getDate()}日(${weekday}) ${date.getHours()}:${String(date.getMinutes()).padStart(2, "0")}`;
}

const validDate = (date: Date | null): date is Date => !!date && !Number.isNaN(date.getTime());

// 日本語版 Gmail の引用の見出し「2026年1月1日(木) 9:05 山田 太郎 <a@example.com>:」。
// 時は0で埋めない（純正から送ったソースで「0:52」を確かめた）。秒は切り捨てる。
// 時刻が分からないときは「NaN年…」にせず、時刻を出さずに「山田 太郎 <a@example.com>:」だけにする
export function formatQuoteHeader(date: Date | null, from: string): string {
  return validDate(date) ? `${formatJaDateTime(date)} ${displayAddress(from)}:` : `${displayAddress(from)}:`;
}

export type ReplyComposeInput = {
  text: string; // 利用者が書いた本文
  signatureHtml?: string; // sendAs の署名（無ければ付けない）
  quote?: { header: string; originalText: string; originalHtml?: string };
};

// 署名の HTML。純正 Gmail が付けるものと同じ形
function signatureHtmlBlock(sig: string): string {
  return `<div><br clear="all"></div><div><br></div><span class="gmail_signature_prefix">-- </span><br><div dir="ltr" class="gmail_signature" data-smartmail="gmail_signature">${sig}</div>`;
}

// テキスト版と HTML 版の本文を作る。並びは純正 Gmail の既定（「返信で元のメッセージの前に署名を挿入」がオフ）と
// 同じ「本文 → 引用 → 署名（-- の後）」。実際に純正 Gmail から送ったメールのソースと比べて合わせてある
export function composeReplyBodies(input: ReplyComposeInput): { text: string; html: string } {
  const sig = (input.signatureHtml || "").trim();
  const sigText = sig ? signatureToText(sig) : "";

  let text = input.text;
  if (input.quote) {
    const quoted = input.quote.originalText.replace(/\s+$/, "").split(/\r?\n/).map(l => (l ? `> ${l}` : ">")).join("\n");
    text += `\n\n\n${input.quote.header}\n\n${quoted}\n>\n`;
  }
  if (sigText) text += `\n\n-- \n${sigText}\n`;

  let html = `<div dir="ltr">${textToHtml(input.text)}</div>`;
  if (input.quote) {
    const original = input.quote.originalHtml?.trim() ? input.quote.originalHtml : textToHtml(input.quote.originalText);
    html += `<br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">${escapeHtml(input.quote.header)}<br></div>`
      + `<blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex">${original}</blockquote></div>`;
  }
  if (sig) html += signatureHtmlBlock(sig);
  return { text, html };
}

// 元の HTML メールは <html><head>…</head><body>…</body></html> の完全な文書であることが多い。
// 別の HTML の中に入れ子にすると構造が壊れ、背景色などが正しく出なくなるため、body の中身と属性だけを取り出す
export function extractHtmlBodyInner(html: string): { inner: string; attrs: string } {
  const bodyMatch = html.match(/<body([^>]*)>([\s\S]*)<\/body>/i);
  if (bodyMatch) return { inner: bodyMatch[2], attrs: bodyMatch[1] };
  const htmlMatch = html.match(/<html[^>]*>([\s\S]*)<\/html>/i);
  if (htmlMatch) return { inner: htmlMatch[1], attrs: "" };
  return { inner: html, attrs: "" };
}

// 「Fwd: 元の件名」。すでに Fwd: / Fw: で始まっていれば付け足さない
export function forwardSubjectFor(original: string): string {
  const s = (original || "").trim() === "(件名なし)" ? "" : (original || "").trim();
  if (/^fwd?\s*:/i.test(s)) return s;
  return `Fwd: ${s}`;
}

// 転送できるか。送信直後でまだ Gmail の ID が無い（fake-）メールの添付は取り直せないので、添付があれば転送ボタンを押せなくする
// （添付を落として送らない。「送信直後のメールの添付ファイルはまだ転送できません」の通知の代わり。2026-12-28 本人指示）
export const canForward = (m: { id: string; attachments?: readonly unknown[] }): boolean =>
  !(m.id.startsWith("fake-") && (m.attachments || []).length > 0);

// 日本語版 Gmail の転送の Date 行「2026年1月1日(木) 9:05」。時刻が分からないときは空（「Date: 」だけ）にする
export function formatForwardDate(date: Date | null): string {
  return validDate(date) ? formatJaDateTime(date) : "";
}

export type ForwardComposeInput = {
  // 転送に添える本文（Re:Mail の転送画面では今は書けないので、空のことが多い）
  text?: string;
  signatureHtml?: string;
  original: { from: string; date: Date | null; subject: string; to: string; cc?: string; text: string; html?: string };
};

// 転送の見出しの宛先（HTML）。純正 Gmail と同じく「表示名 &lt;アドレス&gt;」、表示名が無ければ「 &lt;アドレス&gt;」
function forwardAddressHtml(list: string): string {
  return splitAddressList(list || "").map(e => {
    const { name, address } = parseAddress(e);
    return `${escapeHtml(name)} &lt;${escapeHtml(address)}&gt;`;
  }).join(", ");
}

// 転送の本文を純正 Gmail と同じ並び（本文 →「---------- Forwarded message ---------」の見出し → 元の本文 → 署名）で作る。
// 見出しの文言は日本語版 Gmail でも英語のまま。実際に純正 Gmail から送ったメールのソースと比べて合わせてある
export function composeForwardBodies(input: ForwardComposeInput): { text: string; html: string } {
  const o = input.original;
  const sig = (input.signatureHtml || "").trim();
  const body = input.text || "";
  const headerLines = [
    "---------- Forwarded message ---------",
    `From: ${displayAddress(o.from)}`,
    `Date: ${formatForwardDate(o.date)}`,
    `Subject: ${o.subject}`,
    `To: ${displayAddressList(o.to)}`,
    ...(o.cc ? [`Cc: ${displayAddressList(o.cc)}`] : []),
  ];

  let text = `${body}\n\n\n${headerLines.join("\n")}\n\n\n${o.text.replace(/\s+$/, "")}\n`;
  if (sig) text += `\n\n-- \n${signatureToText(sig)}\n`;

  const from = parseAddress(o.from);
  const headerHtml = [
    "---------- Forwarded message ---------",
    `From: <strong class="gmail_sendername" dir="auto">${escapeHtml(from.name || from.address)}</strong> <span dir="auto">&lt;${escapeHtml(from.address)}&gt;</span>`,
    `Date: ${escapeHtml(formatForwardDate(o.date))}`,
    `Subject: ${escapeHtml(o.subject)}`,
    `To: ${forwardAddressHtml(o.to)}`,
    ...(o.cc ? [`Cc: ${forwardAddressHtml(o.cc)}`] : []),
  ].join("<br>");

  let original: string;
  if (o.html && o.html.trim()) {
    // <body> があるときだけ、その属性（背景色など）を残すために div で包む。無ければそのまま入れる（純正と同じ）
    const { inner, attrs } = extractHtmlBodyInner(o.html);
    original = /<body[\s>]/i.test(o.html) ? `<div${attrs}>${inner}</div>` : inner;
  } else {
    original = `<div dir="ltr">${textToHtml(o.text)}</div>`;
  }
  // 引用の外枠の class は純正 Gmail（2026-10 時点）と同じく gmail_quote_container も付ける（返信の引用と同じ）
  let html = `<div dir="ltr">${textToHtml(body)}<div><br><br><div class="gmail_quote gmail_quote_container"><div dir="ltr" class="gmail_attr">${headerHtml}<br></div><br><br>${original}\n</div>`;
  if (sig) html += signatureHtmlBlock(sig);
  html += "</div></div>";
  return { text, html };
}
