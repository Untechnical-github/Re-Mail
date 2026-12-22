// メッセージ画面の各メールの差出人名の下に出す「メールの表示」（設定の「メッセージ」の∨。2026-12-22 本人指示。README §13.10・§14.6）。
// 選ぶのは「転送元」「To/Cc/Bcc」のチェックボックス（どちらも既定オフ・送受信に関わらず出す）。
// 保存は共通設定：転送元は showForwardChain、To/Cc/Bcc は以前の showSentRecipients / showReceivedRecipients（2つまとめてオン・オフ）
import type { Email } from "../types/email";
import { splitAddressList, parseAddress } from "./mime";
import { isValidRecipientAddress } from "./composeRecipients";

export type MailMeta = "forward" | "recipients";
export const MAIL_META_CHOICES: readonly { value: MailMeta; label: string }[] = [
  { value: "forward", label: "転送元" },
  { value: "recipients", label: "To/Cc/Bcc" },
];
type MailMetaSettings = { showForwardChain?: boolean; showSentRecipients?: boolean; showReceivedRecipients?: boolean };

export function showsForwardChain(s: MailMetaSettings | undefined): boolean {
  return !!s?.showForwardChain;
}
// 以前の2つのトグル（送ったメールの人数・受け取ったメールの自分の欄）のどちらかがオンなら、To/Cc/Bcc を選んでいる扱い
export function showsRecipients(s: MailMetaSettings | undefined): boolean {
  return !!s?.showSentRecipients || !!s?.showReceivedRecipients;
}
export function mailMetaPicked(s: MailMetaSettings | undefined): MailMeta[] {
  return MAIL_META_CHOICES.map(c => c.value).filter(v => v === "forward" ? showsForwardChain(s) : showsRecipients(s));
}
// 押した1つだけを反転した保存値（To/Cc/Bcc は送受信の2つを揃える）
export function mailMetaToggle(s: MailMetaSettings | undefined, v: MailMeta): MailMetaSettings {
  if (v === "forward") return { showForwardChain: !showsForwardChain(s) };
  const on = !showsRecipients(s);
  return { showSentRecipients: on, showReceivedRecipients: on };
}

export type MailPerson = { name: string; address: string };

// 本文のうち転送の見出しを探す範囲・たどる転送の数・見出しの中で From: を探す長さ（長い本文・何重もの転送で固まらないように）
const FORWARD_SCAN_CHARS = 200_000;
export const MAX_FORWARD_CHAIN = 10;
const HEADER_WINDOW = 1000;
const HEADER_LIST_CHARS = 200_000;
const FORWARD_MARK = "forwarded message";

// 「&lt;a@example.com&gt;」のように文字参照のまま残った見出し（抜粋など）も読めるように
const decodeBasic = (s: string) => s.replace(/&lt;/gi, "<").replace(/&gt;/gi, ">").replace(/&quot;/gi, '"').replace(/&amp;/gi, "&");

// 本文の転送の見出し（純正 Gmail の「---------- Forwarded message ---------」と Apple の「Begin forwarded message:」。
// どちらも「forwarded message」を含む）ごとの From: の人を、本文に出てくる順（外側の転送が先）に返す。
// "> " で始まる引用行の見出しは数えない（messageParse.ts の looksLikeForward と同じ）。改行が詰められた抜粋でも、次の Date:・Subject:・To: の手前までを読む
export function forwardedSenders(body: string | undefined): MailPerson[] {
  const src = (body || "").slice(0, FORWARD_SCAN_CHARS);
  const lower = src.toLowerCase();
  const out: MailPerson[] = [];
  let from = 0;
  while (out.length < MAX_FORWARD_CHAIN) {
    const idx = lower.indexOf(FORWARD_MARK, from);
    if (idx === -1) break;
    from = idx + FORWARD_MARK.length;
    const lineStart = src.lastIndexOf("\n", idx) + 1;
    if (src.slice(lineStart, idx).trim().startsWith(">")) continue;
    const head = src.slice(from, from + HEADER_WINDOW);
    const m = /(?:^|\s)from:[ \t]*/i.exec(head);
    if (!m) continue;
    const rest = head.slice(m.index + m[0].length);
    const nl = rest.indexOf("\n");
    const next = rest.search(/\s(?:date|sent|subject|to|cc):/i);
    const ends = [nl, next].filter(n => n >= 0);
    const raw = decodeBasic(rest.slice(0, ends.length ? Math.min(...ends) : rest.length).trim());
    const p = parseAddress(raw);
    if (isValidRecipientAddress(p.address)) out.push({ name: p.name, address: p.address });
  }
  return out;
}

const lower = (a: string) => a.trim().toLowerCase();

// ヘッダーの並びから、自分のアドレスの人（最初の1人）
function findMine(lists: (string | undefined)[], mine: ReadonlySet<string>): MailPerson | null {
  for (const h of lists) {
    for (const e of splitAddressList((h || "").slice(0, HEADER_LIST_CHARS))) {
      const p = parseAddress(e);
      if (mine.has(lower(p.address))) return { name: p.name, address: p.address };
    }
  }
  return null;
}

// 転送の順番：元の差出人 → … → このメールの差出人（→ 受け取ったメールなら自分）。
// 転送メールでない・本文に転送の見出しが見つからないときは null（「〇〇から転送」を出さない）。
// 自分の名前がヘッダーに無いときは myName（アカウントのプロフィールの名前）を使う。同じアドレスが続くときは1つにまとめる
export function forwardChain(
  email: Pick<Email, "from" | "to" | "cc" | "deliveredTo" | "body" | "isForward">,
  myAddresses: readonly string[], isMe: boolean, myName?: string,
): MailPerson[] | null {
  if (!email.isForward) return null;
  const origins = forwardedSenders(email.body);
  if (origins.length === 0) return null;
  const sender = parseAddress(email.from || "");
  const chain: MailPerson[] = [...origins.reverse(), { name: sender.name, address: sender.address }];
  if (!isMe) {
    const mine = new Set(myAddresses.map(lower));
    mine.delete(lower(sender.address));
    const me = findMine([email.to, email.cc, email.deliveredTo], mine);
    if (me) chain.push({ name: me.name || myName || "", address: me.address });
  }
  return chain.filter((p, i) => i === 0 || lower(p.address) !== lower(chain[i - 1].address));
}

// To・Cc ごとの、自分以外の人（タップで開くモーダルの中身）。同じ欄の同じアドレスは1つにまとめる
export function otherRecipients(email: Pick<Email, "to" | "cc">, myAddresses: readonly string[]): { to: MailPerson[]; cc: MailPerson[] } {
  const mine = new Set(myAddresses.map(lower));
  const list = (h?: string) => {
    const seen = new Set<string>();
    const out: MailPerson[] = [];
    for (const e of splitAddressList((h || "").slice(0, HEADER_LIST_CHARS))) {
      const p = parseAddress(e);
      const k = lower(p.address);
      if (!k || mine.has(k) || seen.has(k)) continue;
      seen.add(k);
      out.push({ name: p.name, address: p.address });
    }
    return out;
  };
  return { to: list(email.to), cc: list(email.cc) };
}
