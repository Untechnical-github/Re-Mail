// 自分のアドレス（アカウントごと）。Gmail の sendAs（主アドレス・エイリアス・プラスアドレス・Workspace の別名）と、
// 受信専用アドレス（Email Routing などで転送されてくる、sendAs に無いアドレス。送受信から自動で見分けたもの。
// discoverOwnAddresses）をまとめて扱う。手で登録する画面は 2026-12-17 に廃止した。
// チャットと一覧の上のタブは自分のアドレスごとに分け、設定とフィルターはアカウント単位のまま（README §7.7）。
// sendAs の取得結果はメモリにだけ持ち、どこにも保存しない。比較はすべて小文字にそろえた完全一致
import type { Email } from "../types/email";
import { splitAddressList, parseAddress } from "./mime";

export type OwnAddressBook = {
  // アカウントのアドレス（主アドレス・小文字）
  primary: string;
  // sendAs のすべて（確認待ちも含む・小文字）。受信の判定に使う
  sendAs: string[];
  // 差出人に使えるアドレス（主アドレスと、確認が済んだ sendAs と、登録した主アドレスのプラスエイリアス・小文字）
  sendable: string[];
  // 受信専用アドレス（自動で見分けて保存したもの・小文字。sendAs と重なるものは除いてある）
  receiveOnly: string[];
  // ログインしているほかのアカウントの主アドレス（小文字）。sendAs のうちこれに当たるものは別の受信箱なので、このアカウントに届くアドレスから除く。
  // null は、ほかのアカウントの一覧がまだ読めていない（起動直後など）。そのあいだは、主アドレスのプラスエイリアス以外の sendAs を除く（誤って相手のタブに入れない）
  linked: string[] | null;
  // sendAs の一覧を読み終えたか。読めていないあいだは、sendAs にあるほかの人のアドレスを
  // 自動の見分けで自分のものにしないよう、主アドレスのプラスエイリアス以外は見分けない
  sendAsLoaded: boolean;
};

// 受信専用アドレスの件数とアドレスの長さの上限（壊れた・巨大な設定で固まらないため）
export const MAX_RECEIVE_ONLY_ADDRESSES = 100;
const MAX_ADDRESS_LENGTH = 254;
// 「ローカル部@ドメイン.トップレベル」。空白・山かっこ・カンマなど宛先の区切りになる文字は入れない
const OWN_ADDRESS_RE = /^[^\s@<>(),;:"]{1,64}@[^\s@<>(),;:".]+(\.[^\s@<>(),;:".]+)+$/;

export function normalizeAddress(a: string): string {
  return (a || "").trim().toLowerCase();
}

export function isValidOwnAddress(a: string): boolean {
  const v = normalizeAddress(a);
  return v.length > 0 && v.length <= MAX_ADDRESS_LENGTH && OWN_ADDRESS_RE.test(v);
}

function uniq(list: string[]): string[] {
  return [...new Set(list.map(normalizeAddress).filter(Boolean))];
}

// sendAs が読めなかった（null）ときは、主アドレスと受信専用アドレスだけで動かす
export function buildOwnAddressBook(
  account: string,
  sendAs: { sendAsEmail: string; canSend: boolean }[] | null,
  receiveOnly: string[] = [],
  linkedAccounts: string[] | null = null,
): OwnAddressBook {
  const primary = normalizeAddress(account);
  const all = uniq((sendAs || []).map(s => s.sendAsEmail)).filter(a => a !== primary);
  const verified = [primary, ...uniq((sendAs || []).filter(s => s.canSend).map(s => s.sendAsEmail)).filter(a => a !== primary)].filter(Boolean);
  const taken = new Set([primary, ...all]);
  const ro = uniq(receiveOnly).filter(a => !taken.has(a) && isValidOwnAddress(a)).slice(0, MAX_RECEIVE_ONLY_ADDRESSES);
  // 自動で見分けた主アドレスのプラスエイリアスは、sendAs に無くても From に書いて送る（README §7.7）
  const sendable = [...verified, ...ro.filter(a => isPlusAliasOf(a, primary))];
  const linked = linkedAccounts ? uniq(linkedAccounts).filter(a => a !== primary) : null;
  return { primary, sendAs: all, sendable, receiveOnly: ro, linked, sendAsLoaded: sendAs !== null };
}

// そのアカウントの自分のアドレスすべて（主アドレスが先頭。重なりなし・小文字）
export function ownAddressList(book: OwnAddressBook): string[] {
  return uniq([book.primary, ...book.sendAs, ...book.receiveOnly]);
}

// このアカウント（の受信箱）に届くアドレス（主アドレスが先頭・小文字）：主アドレス・受信専用アドレス・sendAs のうち、連携しているほかのアカウントの主アドレスでないもの
// （独自ドメインの別名など。Email Routing で転送されてきて、Send As にも登録してあるアドレスは、この受信箱に届く。2026-12-12 本人承認）。
// 連携しているほかのアカウントの主アドレスは、差出人に使えても別の受信箱なので入れない（groupEmails.ts の isOwnMail）。
// ほかのアカウントの一覧がまだ読めていない（book.linked が null）ときは、判断できないので主アドレスのプラスエイリアスだけを入れる（読めたら正しくなる）
export function receivingAddresses(book: OwnAddressBook): string[] {
  const linked = book.linked;
  const isReceiving = (a: string) => isPlusAliasOf(a, book.primary) || (linked !== null && !linked.includes(a));
  return uniq([book.primary, ...book.receiveOnly, ...book.sendAs.filter(isReceiving)]);
}

// グループの参加者から除く「自分」：このアカウントに届くアドレス（receivingAddresses）と、そのチャットの自分のアドレス（ownAddress）。
// sendAs のほかのアドレス（連携しているほかのアカウントなど）は、別の人の受信箱なので参加者（相手）として数える
// （sendAs すべてを除いていたため、相互に sendAs 登録した連携アカウントあてのメールでは相手まで除かれ、手動グループが0件のままだった。2026-12-11 本番）
export function participantSelfAddresses(book: OwnAddressBook, ownAddress: string): string[] {
  return uniq([...receivingAddresses(book), ownAddress]);
}

// 主アドレスのプラスエイリアス（主アドレスの @ の前に「+タグ」を付けたもの）か。タグは英数字と . _ - だけ
const PLUS_TAG_RE = /^[a-z0-9._-]{1,64}$/;
export function isPlusAliasOf(address: string, primary: string): boolean {
  const a = normalizeAddress(address);
  const p = normalizeAddress(primary);
  const at = p.lastIndexOf("@");
  if (at <= 0 || a.length > MAX_ADDRESS_LENGTH) return false;
  const prefix = `${p.slice(0, at)}+`;
  const domain = p.slice(at);
  if (!a.startsWith(prefix) || !a.endsWith(domain)) return false;
  const tag = a.slice(prefix.length, a.length - domain.length);
  return PLUS_TAG_RE.test(tag) && a.length - domain.length <= 64;
}

// プラスエイリアスの入力欄の固定部分（「ローカル部+」と「@ドメイン」）と、タグに入れられる最大の長さ（ローカル部全体が64文字まで）。
// 主アドレスの形でなければ null。入力欄にはタグだけを打たせる
export function plusAliasParts(primary: string): { prefix: string; suffix: string; maxTag: number } | null {
  const p = normalizeAddress(primary);
  const at = p.lastIndexOf("@");
  if (at <= 0) return null;
  const prefix = `${p.slice(0, at)}+`;
  return { prefix, suffix: p.slice(at), maxTag: Math.max(0, 64 - prefix.length) };
}

// 入力されたタグから、使えない文字（英数字と . _ - 以外）を除き、最大の長さで切る
export function sanitizePlusTag(input: string, maxTag: number): string {
  return input.replace(/[^A-Za-z0-9._-]/g, "").slice(0, maxTag);
}

// 差出人に指定するプラスエイリアスの確かめ。ログイン中のアカウント（accounts）の主アドレスのプラスエイリアスだけ受け付け、アカウントはアドレスから決まる
export function checkPlusAlias(input: string, accounts: string[]): { ok: true; address: string; account: string } | { ok: false; reason: string } {
  const address = normalizeAddress(input);
  if (!isValidOwnAddress(address)) return { ok: false, reason: "メールアドレスの形になっていません" };
  const account = accounts.find(a => isPlusAliasOf(address, a));
  if (account) return { ok: true, address, account };
  if (accounts.some(a => normalizeAddress(a) === address)) return { ok: false, reason: "主アドレスそのものです。@ の前に「+タグ」を付けてください" };
  const examples = accounts.slice(0, 2).map(a => { const p = normalizeAddress(a); const at = p.lastIndexOf("@"); return `${p.slice(0, at)}+タグ${p.slice(at)}`; });
  return { ok: false, reason: `指定できるのは、ログイン中のアカウントのアドレスの @ の前に「+タグ」（英数字と . _ -）を付けたアドレスだけです（例：${examples.join("、")}）` };
}

// 差出人の選択肢（作成と送信元の切り替え）。アカウントの順（accounts）に、そのアカウントの差出人に使えるアドレス（主アドレスが先頭）を並べる。
// ほかの連携アカウントの主アドレスは、エイリアスとしては出さず、そのアカウントの主アドレスとして1つだけ出す
// （先に出たエイリアス側が残り、あとのアカウントの主アドレス側が落ちていた。2026-12-11 本番）
export type SenderChoice = { account: string; address: string; isPrimary: boolean };
export function senderChoices(accounts: string[], books: Record<string, OwnAddressBook>): SenderChoice[] {
  const out: SenderChoice[] = [];
  const seen = new Set<string>();
  const bookOf = (account: string) => books[account] || buildOwnAddressBook(account, null);
  const primaries = new Set(accounts.map(a => bookOf(a).primary));
  for (const account of accounts) {
    const book = bookOf(account);
    for (const address of book.sendable) {
      if (seen.has(address)) continue;
      if (address !== book.primary && primaries.has(address)) continue;
      seen.add(address);
      out.push({ account, address, isPrimary: address === book.primary });
    }
  }
  return out;
}

// 送信元の表示／非表示（共通設定 uiPrefs.hiddenSenderAddresses。2026-12-17 本人指示）。
// キーはアカウントとアドレスの組（同じアドレスがほかのアカウントの sendAs にもあることがあるため）。
// 非表示にしたものは作成・送信元の切り替えの選択肢に出さない。全部非表示なら、送信元が無くならないよう全部出す
export function senderChoiceKey(choice: Pick<SenderChoice, "account" | "address">): string {
  return `${normalizeAddress(choice.account)} ${normalizeAddress(choice.address)}`;
}
export function visibleSenderChoices(choices: readonly SenderChoice[], hidden: readonly string[] = []): SenderChoice[] {
  const hiddenKeys = new Set(hidden.map(s => s.trim().toLowerCase()));
  const shown = choices.filter(c => !hiddenKeys.has(senderChoiceKey(c)));
  return shown.length > 0 ? shown : [...choices];
}

// sendAs（エイリアス）の読み込みの状態（作成と送信元の切り替えに出す）。loaded は読めたアカウント（useSendAs の sendAsByAccount）、
// failed は読みにいって読めなかったアカウント（読めるまで残す）、reauth は再ログインが必要なアカウント（読めないと分かっているので、読みにいく前から読めなかったものにする）。
// どれでもないアカウントは読み込み中（起動時に順に読みにいく途中）。
// 読み込み中は選択肢にエイリアスがまだ無いので、手でエイリアスを指定させない・作成の差出人の初期値を決めない
// （再ログインが必要なアカウントを読み込み中に数えていたため、読み込み中が消えずエイリアスを指定できなかった。2026-12-11 本番）
export type SendAsLoadStatus = { loading: string[]; failed: string[] };
export function sendAsLoadStatus(accounts: string[], loaded: Readonly<Record<string, unknown>>, failed: Readonly<Record<string, boolean>>, reauth: readonly string[] = []): SendAsLoadStatus {
  const out: SendAsLoadStatus = { loading: [], failed: [] };
  for (const account of new Set(accounts.filter(Boolean))) {
    if (loaded[account]) continue;
    (failed[account] || reauth.includes(account) ? out.failed : out.loading).push(account);
  }
  return out;
}

// 作成の差出人の初期値：選んでいるタブのアドレスが差出人に使えるならそれ、そうでなければそのタブのアカウントの既定の差出人
// （Gmail の isDefault。無ければ主アドレス）。タブのアカウントが無ければ先頭。
// タブのアドレスがほかの連携アカウントの主アドレス（選択肢ではそのアカウント側だけに出る。senderChoices）なら、そのアカウントの主アドレス
export function initialSender(choices: SenderChoice[], tabAccount: string, tabAddress: string, defaultAddress?: string): SenderChoice | null {
  const account = normalizeAddress(tabAccount);
  const inAccount = choices.filter(c => normalizeAddress(c.account) === account);
  const find = (a: string | undefined) => (a ? inAccount.find(c => c.address === normalizeAddress(a)) : undefined);
  const otherPrimary = tabAddress ? choices.find(c => c.isPrimary && c.address === normalizeAddress(tabAddress)) : undefined;
  return find(tabAddress) || otherPrimary || find(defaultAddress) || inAccount.find(c => c.isPrimary) || choices[0] || null;
}

// 作成の「〜から送ります」の文言。実際に選んでいる差出人のアドレスを出す（主アドレスを出していたため、エイリアスを選んでもチップと食い違っていた。2026-12-11 本番）
export function senderNotice(choice: SenderChoice, name: string | undefined): string {
  return `${name || choice.address}（${choice.address}）から送ります`;
}

export function isReceiveOnlyAddress(book: OwnAddressBook, address: string): boolean {
  return book.receiveOnly.includes(normalizeAddress(address));
}

export function canSendFrom(book: OwnAddressBook, address: string): boolean {
  return book.sendable.includes(normalizeAddress(address));
}

// 差出人に指定したプラスエイリアスを自分のアドレスに足せるかの確かめ。足せるならそのアドレス（小文字）、できなければ理由
export function checkReceiveOnlyAddress(input: string, book: OwnAddressBook): { ok: true; address: string } | { ok: false; reason: string } {
  const address = normalizeAddress(input);
  if (!isValidOwnAddress(address)) return { ok: false, reason: "メールアドレスの形になっていません（例：user@example.com）" };
  if (address === book.primary || book.sendAs.includes(address)) return { ok: false, reason: "このアドレスは Gmail の「他のアドレスからメールを送信」にあるので、足さなくても自分のアドレスになります" };
  if (book.receiveOnly.includes(address)) return { ok: false, reason: "このアドレスはもう自分のアドレスになっています" };
  if (book.receiveOnly.length >= MAX_RECEIVE_ONLY_ADDRESSES) return { ok: false, reason: `自動で見分けるアドレスは${MAX_RECEIVE_ONLY_ADDRESSES}件までです` };
  return { ok: true, address };
}

// ヘッダーに並ぶアドレス（小文字）。壊れた・巨大なヘッダーで固まらないよう、見る長さに上限を置く
function addressesOf(header: string | undefined): string[] {
  return splitAddressList((header || "").slice(0, 200_000)).map(e => normalizeAddress(parseAddress(e).address)).filter(Boolean);
}

type ResolvableEmail = Pick<Email, "from" | "to" | "cc"> & { deliveredTo?: string };

// 送受信で使われている、まだ自分のアドレスに無いアドレスを自動で見分ける（2026-12-17 本人指示）。
// 手で登録しなくてもタブ・チャットが分かれるよう、見つけた分は受信専用アドレスの保存先（receiveOnlyAddresses）に足して使う。
// 最優先は「ほかの人のアドレスを自分のものにしない」こと。そのうえで判定漏れを減らす（2026-12-17 本人指示）：
// - 主アドレスのプラスエイリアスは主アドレス由来が確実なので、Delivered-To のどこにあっても、To / Cc に書かれていても数える。
//   迷惑メール・ゴミ箱だけにあるものも数えるが、通常のメールで見えたものを上限の枠で先に取る
// - 送信：送信済み（SENT）で受信箱に無いメールの差出人。受信箱にもあるものは主アドレスのプラスエイリアスだけ
//   （連携アカウントなど別の受信箱から届いたメールにも Gmail は送信済みを付けるため）。ローカルで作った送信直後のメール（isMe）も数える
// - 受信（プラスエイリアス以外）：Delivered-To の**先頭**（最後に届いた先）にあるものだけ。Delivered-To は届くたびに
//   先頭へ足されるので、先頭がこの受信箱への最終の届け先で、2つ目以降は転送の途中経路。途中経路のアドレスは、
//   自分の転送用アドレスと、ほかの人が自分のアドレスから自動転送したものとを、ヘッダーだけでは見分けられない。
//   To / Cc にも書かれている・何通も見える、のどちらでも見分けは付かないので、途中経路は数えない
//   （自分の転送用アドレスが sendAs に無く、送信にも最終の届け先にも出てこない場合は主アドレスのタブに入る）
// - 先頭の Delivered-To でも、メーリングリスト経由（List-Id あり、または List-Id が分からない古いキャッシュ）と、
//   差出人・Reply-To と同じアドレスは数えない。迷惑メール・ゴミ箱にあるものは数えるが優先度を下げる
// - ほかのメールで差出人・Reply-To として現れるアドレスと、既知の自分のアドレスと一緒に宛先に並び、
//   最終の届け先が既知の自分のアドレスだったアドレスは、ほかの人のものとして数えない（プラスエイリアスは除く）
// - 連携アカウントの一覧と sendAs の一覧を読み終えるまでは、プラスエイリアス以外は見分けない
//   （ほかのアカウントの主アドレスや、sendAs にあるほかの人のアドレスを自分のものにしないため）
// - 件数は受信専用アドレスの上限（MAX_RECEIVE_ONLY_ADDRESSES）まで。送信で使われたもの、通常の受信でよく使われているもの、
//   迷惑メール・ゴミ箱だけのものの順に取る
// emails はそのアカウントのメールだけを渡す
type DiscoverableEmail = Pick<Email, "from" | "to" | "cc" | "replyTo" | "deliveredTo" | "labelIds" | "isMe" | "listId" | "date">;
export function discoverOwnAddresses(emails: DiscoverableEmail[], book: OwnAddressBook): string[] {
  const capacity = MAX_RECEIVE_ONLY_ADDRESSES - book.receiveOnly.length;
  if (capacity <= 0) return [];
  const known = new Set([...ownAddressList(book), ...(book.linked || [])]);
  const nonPlusAllowed = book.linked !== null && book.sendAsLoaded;
  // ほかの人のアドレスと分かるもの（プラスエイリアス以外を数えないため）
  const others = new Set<string>();
  for (const e of emails) {
    const labels = e.labelIds || [];
    const from = addressesOf(e.from)[0] || "";
    // 送信済みで受信箱に無いメールは自分の送信。それ以外の差出人・Reply-To は相手
    if (!e.isMe && !(labels.includes("SENT") && !labels.includes("INBOX"))) {
      if (from && !isPlusAliasOf(from, book.primary)) others.add(from);
      for (const addr of addressesOf(e.replyTo)) {
        if (!isPlusAliasOf(addr, book.primary)) others.add(addr);
      }
    }
    // 既知の自分のアドレスと一緒に宛先に並び、最終の届け先も既知の自分のアドレスなら、並んだ相手はほかの受信者
    const delivered = addressesOf(e.deliveredTo);
    const final = delivered[0] || "";
    if (final && known.has(final)) {
      const toCc = [...addressesOf(e.to), ...addressesOf(e.cc)];
      if (toCc.some(addr => known.has(addr))) {
        for (const addr of toCc) {
          if (!known.has(addr) && !isPlusAliasOf(addr, book.primary)) others.add(addr);
        }
      }
    }
  }
  // 優先度：3＝送信、2＝通常の受信、1＝迷惑メール・ゴミ箱だけ
  const found = new Map<string, { tier: number; count: number; latest: number }>();
  const add = (address: string, tier: number, date: string) => {
    if (!address || known.has(address) || !isValidOwnAddress(address)) return;
    if (!isPlusAliasOf(address, book.primary) && (!nonPlusAllowed || others.has(address))) return;
    const at = Date.parse(date) || 0;
    const prev = found.get(address);
    if (prev) { prev.tier = Math.max(prev.tier, tier); prev.count += 1; prev.latest = Math.max(prev.latest, at); }
    else found.set(address, { tier, count: 1, latest: at });
  };
  for (const e of emails) {
    const labels = e.labelIds || [];
    const from = addressesOf(e.from)[0] || "";
    const junk = labels.includes("SPAM") || labels.includes("TRASH");
    // 1通の中で同じアドレスを何度も数えない
    const perMail = new Map<string, number>();
    const offer = (address: string, tier: number) => {
      if (address) perMail.set(address, Math.max(perMail.get(address) || 0, tier));
    };
    if (e.isMe || labels.includes("SENT")) {
      if (e.isMe || !labels.includes("INBOX") || isPlusAliasOf(from, book.primary)) {
        offer(from, junk && !e.isMe ? 1 : 3);
      }
      // 送信済みでも受信箱にあるもの（別の受信箱から届いたもの）は、下の受信の判定にも回す
      if (!labels.includes("INBOX")) {
        // 自分あてに送ったプラスエイリアスも自分のアドレス
        for (const addr of [...addressesOf(e.to), ...addressesOf(e.cc)]) {
          if (isPlusAliasOf(addr, book.primary)) offer(addr, junk ? 1 : 2);
        }
        for (const [addr, tier] of perMail) add(addr, tier, e.date);
        continue;
      }
    }
    const delivered = addressesOf(e.deliveredTo);
    // プラスエイリアスは Delivered-To のどこにあっても、To / Cc に書かれていても自分のアドレス
    for (const addr of [...delivered, ...addressesOf(e.to), ...addressesOf(e.cc)]) {
      if (isPlusAliasOf(addr, book.primary)) offer(addr, junk ? 1 : 2);
    }
    // プラスエイリアス以外は、最終の届け先（Delivered-To の先頭）だけ
    const final = delivered[0] || "";
    const replyTo = new Set(addressesOf(e.replyTo));
    if (final && !isPlusAliasOf(final, book.primary) && e.listId === "" && final !== from && !replyTo.has(final)) {
      offer(final, junk ? 1 : 2);
    }
    for (const [addr, tier] of perMail) add(addr, tier, e.date);
  }
  return [...found.entries()]
    .sort((a, b) => b[1].tier - a[1].tier || b[1].count - a[1].count || b[1].latest - a[1].latest)
    .slice(0, capacity)
    .map(([addr]) => addr);
}

// メールがどの自分のアドレスのものか（小文字）。
// - 受け取ったメール：To → Cc → Delivered-To の順に見て、最初に出てくるこのアカウントに届くアドレス（receivingAddresses）。無ければ主アドレス
//   （自分の複数のアドレスに同時に届いたメールも、この順で最初の1つにだけ入れる）。sendAs のほかのアドレス（連携アカウント・Workspace の別名など）は
//   別の受信箱なので選ばない（sendAs すべてから選んでいたため、To「連携アカウント, 主アドレス」で届いたメールが連携アカウントのタブに入っていた。2026-12-11）
// - 送ったメール・下書き：From。From が一覧に無ければ主アドレス
export function resolveOwnAddress(email: ResolvableEmail, book: OwnAddressBook, isOwn: boolean): string {
  if (isOwn) {
    const from = addressesOf(email.from)[0] || "";
    return ownAddressList(book).includes(from) ? from : book.primary;
  }
  const receiving = new Set(receivingAddresses(book));
  for (const header of [email.to, email.cc, email.deliveredTo]) {
    const hit = addressesOf(header).find(a => receiving.has(a));
    if (hit) return hit;
  }
  return book.primary;
}

// 1アカウント分のメールそれぞれの自分のアドレス（メール ID → 小文字のアドレス）。
// 例外：送ったメールの From が主アドレスで、同じスレッドの受け取ったメールが受信専用アドレスに振り分けられているときは、
// その受信専用アドレスに入れる（受信専用アドレスからは送れないので主アドレスから返信する。その返信がチャットから消えないように）
export function assignOwnAddresses<E extends ResolvableEmail & Pick<Email, "id" | "threadId">>(
  emails: E[],
  book: OwnAddressBook,
  isOwn: (e: E) => boolean,
): Map<string, string> {
  const out = new Map<string, string>();
  const threadReceiveOnly = new Map<string, string>();
  const own: E[] = [];
  for (const e of emails) {
    if (isOwn(e)) { own.push(e); continue; }
    const addr = resolveOwnAddress(e, book, false);
    out.set(e.id, addr);
    if (e.threadId && book.receiveOnly.includes(addr) && !threadReceiveOnly.has(e.threadId)) threadReceiveOnly.set(e.threadId, addr);
  }
  for (const e of own) {
    let addr = resolveOwnAddress(e, book, true);
    if (addr === book.primary && e.threadId && threadReceiveOnly.has(e.threadId)) addr = threadReceiveOnly.get(e.threadId)!;
    out.set(e.id, addr);
  }
  return out;
}
