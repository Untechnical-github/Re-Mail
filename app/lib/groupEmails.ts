// useMailApp.ts の groupedEmails useMemo から抽出した、副作用のない純粋関数版。
// 規則：受け取ったメールは相手（Reply-To に自分以外があればそのアドレス、無ければ From）のルームへ。
// 自分が送ったメールは To / Cc / Bcc に入っている相手の個人チャットすべてへ。アドレスだけのルームは、
// 同じアドレスの表示名ルームがあればそちらへまとめる。グループは宛先の集合がメンバーと完全一致する送信メールと、メンバーからの受信メール
// 「1アカウント分のメール配列 + そのアカウントのchatConfigs」を受け取り、ローカルなroomキー
// （相手の表示名やアドレス、group:xxxx など）でグルーピングしたものを返す。
// 複数アカウント分の結果をマージする場合は mergeAccountGroups を使う（そちらで
// encodeRoomKey による複合キー化を行う）。

import { ChatConfig } from "../types/mail";
import { Email } from "../types/email";
import { isMineEmail } from "./filterMatch";
import { LocalKey, RoomKeyStr, encodeRoomKey, keysOf, localKeyFor, splitLocalKey } from "./roomKey";
import { splitAddressList, parseAddress } from "./mime";
import { type OwnAddressBook, assignOwnAddresses, ownAddressList, receivingAddresses, participantSelfAddresses, isPlusAliasOf } from "./ownAddresses";
import { compareNewestFirst } from "./mailOrder";

// グループのメンバーの実メールアドレス集合。作成時に確定させて保存した値（groupMemberAddresses）だけを使う。
// 保存が無い・メンバーの数と合わない（壊れた）グループは空にする（受信メールから推定した相手に送らない。送信は呼び出し側で止める）
export function groupMemberAddresses(cfg: ChatConfig): Set<string> {
  const members = cfg.groupMembers || [];
  const addresses = cfg.groupMemberAddresses;
  if (!Array.isArray(addresses) || addresses.length !== members.length) return new Set();
  return new Set(addresses.filter((a): a is string => typeof a === "string").map(a => a.trim().toLowerCase()).filter(Boolean));
}

// 自分が送ったメールか。myAddresses の先頭がそのアカウントのアドレス、残りがエイリアス（Gmail の「別のアドレスから送信」）。
// エイリアスが別のアカウント（連携しているほかのアカウントなど）のアドレスのとき、そこから届いたメールにも Gmail は「送信済み」を付ける。
// エイリアスからのメールでも、このアカウントに届いたもの（受信箱にある・To / Cc にこのアカウントに届くアドレスがある）は受け取ったメールとする（主アドレスのプラスエイリアスからのメールは除く）。
// receiving はこのアカウントに届くアドレス（ownAddresses.ts の receivingAddresses）。省くと主アドレスとそのプラスエイリアス
export function isOwnMail(email: Pick<Email, "from" | "to" | "cc" | "labelIds" | "isMe">, myAddresses: string[], receiving?: string[]): boolean {
  if (email.isMe) return true;
  const [primary = "", ...rest] = myAddresses;
  if (isMineEmail(email, primary)) return true;
  // 主アドレスのプラスエイリアスは主アドレスと同じ受信箱のアドレスなので、そこからのメールは受信箱にあってもこのアカウントから送ったもの
  // （宛先が sendAs の別アカウントのアドレスで、そのアドレスあてのメールがこのアカウントにも届くと、Gmail は送ったメールに INBOX も付ける。
  // 受信箱にあるから受け取ったメールとしていたため、5e3f271 の後もエイリアスのチャットから消えていた。2026-12-11 本番）
  if (isPlusAliasOf(parseAddress(email.from || "").address, primary)) return true;
  const aliases = rest.filter(a => a && a.trim().toLowerCase() !== primary.trim().toLowerCase());
  if (aliases.length === 0 || !isMineEmail(email, aliases)) return false;
  if ((email.labelIds || []).includes("INBOX")) return false;
  // To / Cc に、差出人とは別の、このアカウントに届くアドレス（主アドレス・受信専用アドレスなど）があれば、このアカウントに届いたメール。
  // sendAs のほかのアドレス（連携しているほかのアカウントなど）は数えない。別の受信箱なので、そのアドレスあてに送ったメールはこのアカウントに届かない
  // （数えていたため、プラスエイリアスから連携アカウントへ送ったメールが受け取ったメールになり、送信済みが外れてチャットから消えていた。2026-12-11 本番）
  const from = parseAddress(email.from || "").address.trim().toLowerCase();
  const me = new Set((receiving ?? [primary, ...rest.filter(a => isPlusAliasOf(a, primary))]).filter(Boolean).map(a => a.trim().toLowerCase()).filter(a => a !== from));
  me.add(primary.trim().toLowerCase());
  const toMe = [email.to, email.cc].some(h => splitAddressList((h || "").slice(0, 200_000)).some(e => me.has(parseAddress(e).address.trim().toLowerCase())));
  return !toMe;
}

// 受け取ったメールとして画面に出すときのコピー（エイリアスから届いたメールに Gmail が付けた「送信済み」を外す）
function asReceived(email: Email): Email {
  return email.labelIds?.includes("SENT") ? { ...email, labelIds: email.labelIds.filter(l => l !== "SENT"), sentHidden: true } : email;
}

// そのアカウントが送ったメールか（チャットへの分け方 groupEmailsByOwnAddress と同じ isOwnMail）
type SideEmail = Pick<Email, "from" | "to" | "cc" | "labelIds" | "isMe" | "sentHidden">;
export function isOwnMailOf(email: SideEmail, book: OwnAddressBook): boolean {
  return isOwnMail(email, [book.primary, ...ownAddressList(book).filter(a => a !== book.primary)], receivingAddresses(book));
}

// チャットの吹き出しをどちら側で組み立てるか。チャットへの分け方と同じ決め方（isOwnMailOf）で、見ているチャットのアカウントから見て決める。
// 以前は sendAs のすべて（ownAddressList）と From を比べていたため、相互に sendAs 登録した連携アカウントから届いたメール（このアカウントでは受け取ったメール）が、
// sendAs（端末キャッシュを含む）を読むまでは相手側、読んだあとは自分側に切り替わっていた（2026-12-31 本人報告）。
// 連携アカウント同士のメールは、送ったアカウントのチャットでは自分側、受け取ったアカウントのチャットでは相手側（純正 Gmail で各アカウントを開いたときと同じ）。
// sendAs を読む前（端末キャッシュも無いあいだ）は、送信済みの付いた（付いていて外した）メールが別名から送ったものか連携アカウントから届いたものか分からないので、
// "pending"（出さずに待つ）。読めたら pending にしない。
// 読めなかった（sendAsFailed）ときも出さないままにはしない：Gmail は From がそのアカウントの sendAs のときだけ送信済みを付けるので、
// 送信済みの付いたメールは From をそのアカウントの別名とみなして同じ決め方をする（別名から送ったメールを相手側に出さない）。
// 「読み込み中か」は読み込み中のアカウントの一覧に無いことでは決めない（連携アカウントの一覧を読む前は、そのアカウントが一覧に無く、
// 読み終えたものとして相手側に出してから自分側へ切り替わっていた。2026-12-31 本人報告）
export type BubbleSide = "own" | "partner" | "pending";
export function bubbleSideOf(email: SideEmail, book: OwnAddressBook, sendAsFailed: boolean): BubbleSide {
  if (isOwnMailOf(email, book)) return "own";
  if (book.sendAsLoaded) return "partner";
  const sent = email.labelIds?.includes("SENT");
  if (!sent && !email.sentHidden) return "partner";
  if (!sendAsFailed) return "pending";
  if (!sent) return "partner";
  const from = parseAddress(email.from || "").address.trim().toLowerCase();
  return isOwnMail(email, [book.primary, from], receivingAddresses(book)) ? "own" : "partner";
}

// 画面全体（検索・削除・場所の判定など）で使うメール一覧のための整え方。差出人がエイリアス（別のアカウントのアドレス）で、
// このアカウントに届いたメール（isOwnMail が false）は、Gmail が付けた「送信済み」を外す。
// エイリアスがまだ分からない（読み込み前）・差出人がアカウント自身のときは何もしない（自分あての自分のメールは送信済みのまま）
export function normalizeAliasReceived(email: Email, account: string, aliases: string[], receiving?: string[]): Email {
  if (!email.labelIds?.includes("SENT")) return email;
  const others = aliases.filter(a => a && a.trim().toLowerCase() !== account.trim().toLowerCase());
  if (others.length === 0 || !isMineEmail(email, others)) return email;
  return isOwnMail(email, [account, ...others], receiving) ? email : asReceived(email);
}

// 受け取ったメールの「相手」。Reply-To に自分（エイリアスを含む）以外のアドレスがあれば、その最初のものを相手にする
// （問い合わせフォームのように From が共通で Reply-To が人ごとに違うメールを、返信先の人のチャットにまとめるため）。
// Reply-To が無ければ From。roomName は Reply-To の表示名、無ければ Reply-To のアドレス（From の表示名は使わない）
export type MailPartner = { name: string; address: string; roomName: string; viaReplyTo: boolean };

export function mailPartnerOf(email: Pick<Email, "from" | "replyTo">, myAddresses: string[]): MailPartner {
  const me = new Set(myAddresses.filter(Boolean).map(a => a.trim().toLowerCase()));
  // 壊れた・巨大なヘッダーで固まらないよう、見る長さに上限を置く
  const replyTo = splitAddressList((email.replyTo || "").slice(0, 20_000))
    .map(parseAddress)
    .find(a => a.address.includes("@") && !me.has(a.address.trim().toLowerCase()));
  if (replyTo) {
    const address = replyTo.address.trim().toLowerCase();
    return { name: replyTo.name, address, roomName: replyTo.name || replyTo.address.trim() || "Unknown", viaReplyTo: true };
  }
  const from = email.from || "";
  const { name, address } = parseAddress(from);
  return { name, address: address.trim().toLowerCase(), roomName: from.split("<")[0].replace(/"/g, "").trim() || "Unknown", viaReplyTo: false };
}

// 自分が送ったメールの宛先（To / Cc / Bcc）。アドレス（小文字）と表示名
function sentRecipients(email: Pick<Email, "to" | "cc" | "bcc">): { addresses: Set<string>; names: Set<string>; first: string } {
  const addresses = new Set<string>();
  const names = new Set<string>();
  let first = "";
  for (const header of [email.to, email.cc, email.bcc]) {
    for (const entry of splitAddressList((header || "").slice(0, 200_000))) {
      const { name, address } = parseAddress(entry);
      const addr = address.trim().toLowerCase();
      if (addr) addresses.add(addr);
      if (name) names.add(name.trim());
      // 新しいルームの名前：To の最初の宛先の表示名（無ければアドレス）。To が無ければ Cc、Cc も無ければ Bcc の最初
      if (!first) first = name.trim() || address.trim();
    }
  }
  return { addresses, names, first };
}

// ---- グループの参加者（README §12.1 の 5・§13.8）----
// 自動で作るグループのローカルキーの頭。手動のグループは group:（filter: は継続フィルターの行）
export const AUTO_GROUP_PREFIX = "auto:";
// 参加者のアドレスを並べたキーがこれより長くなるときは、並べたものの代わりにハッシュをキーにする
export const AUTO_GROUP_KEY_MAX = 200;
// 1通から数える参加者の上限（壊れた・巨大なヘッダーで固まらないため。人数の制限ではなく、見る量の上限）
const MAX_PARTICIPANT_ENTRIES = 1000;

export function isAutoGroupKey(key: string): boolean {
  return typeof key === "string" && key.startsWith(AUTO_GROUP_PREFIX);
}

// 32ビットの FNV-1a を種を変えて2回かけ、16桁の16進にする（同じ集合なら必ず同じ値。暗号用ではなく、キーを短くするためだけ）
function fnv1a(text: string, seed: number): string {
  let h = seed >>> 0;
  for (let i = 0; i < text.length; i++) {
    h ^= text.charCodeAt(i);
    h = Math.imul(h, 0x01000193) >>> 0;
  }
  return h.toString(16).padStart(8, "0");
}

// 参加者（小文字のアドレス）の集合から、自動のグループのローカルキーを作る。並び順・重なりには左右されない
export function autoGroupKey(addresses: string[]): string {
  const sorted = [...new Set(addresses.map(a => a.trim().toLowerCase()).filter(Boolean))].sort();
  const joined = sorted.join(",");
  const plain = `${AUTO_GROUP_PREFIX}${joined}`;
  if (plain.length <= AUTO_GROUP_KEY_MAX) return plain;
  return `${AUTO_GROUP_PREFIX}#${fnv1a(joined, 0x811c9dc5)}${fnv1a(joined, 0x01000193)}`;
}

// キーに参加者のアドレスが並んでいれば、それを返す（ハッシュのキーは空。メールから求める）
export function autoGroupAddressesFromKey(key: string): string[] {
  if (!isAutoGroupKey(key)) return [];
  const body = key.slice(AUTO_GROUP_PREFIX.length);
  if (body.startsWith("#")) return [];
  return body.split(",").filter(a => a.includes("@"));
}

export type Participant = { address: string; name: string };

// 1通のメールの参加者（自分を除く。アドレスの順に並べる）。送ったメールは To＋Cc、受け取ったメールは差出人＋To＋Cc。
// Bcc は数えない。受け取ったメールで To・Cc に自分（どの自分のアドレスでも）がいなければ、Bcc などで受け取ったものとして null
export function participantsOf(email: Pick<Email, "from" | "to" | "cc">, myAddresses: string[], isOwn: boolean): Participant[] | null {
  const me = new Set(myAddresses.filter(Boolean).map(a => a.trim().toLowerCase()));
  const listed = [email.to, email.cc].flatMap(h => splitAddressList((h || "").slice(0, 200_000))).slice(0, MAX_PARTICIPANT_ENTRIES).map(parseAddress);
  if (!isOwn && !listed.some(a => me.has(a.address.trim().toLowerCase()))) return null;
  const entries = isOwn ? listed : [parseAddress(email.from || ""), ...listed];
  const byAddress = new Map<string, Participant>();
  for (const { name, address } of entries) {
    const addr = address.trim().toLowerCase();
    if (!addr || !addr.includes("@") || me.has(addr)) continue;
    const prev = byAddress.get(addr);
    if (!prev || (!prev.name && name)) byAddress.set(addr, { address: addr, name: (name || "").trim() });
  }
  return [...byAddress.values()].sort((a, b) => (a.address < b.address ? -1 : a.address > b.address ? 1 : 0));
}

// 自動のグループの名前：参加者の名前（無ければアドレスの @ の前）を並べる。あとから名前変更できる
export function autoGroupName(participants: Participant[]): string {
  return participants.map(p => p.name || p.address.split("@")[0]).join("、") || "グループ";
}

// 自動のグループの参加者を、そのグループのメール（どれも同じ組み合わせ）から求める。名前は表示名のあるものを優先する。
// self は参加者から除く自分のアドレス（ownAddresses.ts の participantSelfAddresses）。省くと myAddresses すべて
export function autoGroupParticipants(emails: Email[], myAddresses: string[], receiving?: string[], self: string[] = myAddresses): Participant[] {
  const names = new Map<string, string>();
  let addresses: string[] = [];
  for (const e of emails) {
    const own = isOwnMail(e, myAddresses, receiving);
    const list = participantsOf(e, self, own);
    if (!list) continue;
    if (addresses.length === 0) addresses = list.map(p => p.address);
    list.forEach(p => { if (p.name && !names.get(p.address)) names.set(p.address, p.name); });
  }
  return addresses.map(address => ({ address, name: names.get(address) || "" }));
}

// 受け取ったメールの相手のアドレス → ルーム名。同じアドレスで表示名が複数あるときだけ入れる。
// 設定のあるルーム名（chatConfigs にある名前）を優先し、無ければいちばん新しいメールの表示名にする
// （どちらも同じなら今までと同じ名前のまま。アドレスだけのルーム名は表示名があればそちらに負ける）
export function canonicalRoomNames(
  emails: Email[],
  myAddresses: string[],
  chatConfigs: Record<LocalKey, ChatConfig>,
  receiving?: string[],
): Map<string, string> {
  const names = new Map<string, { name: string; time: number }[]>();
  for (const email of emails) {
    if (email.senderRoom || isOwnMail(email, myAddresses, receiving)) continue;
    const partner = mailPartnerOf(email, myAddresses);
    if (!partner.address) continue;
    const list = names.get(partner.address) || [];
    const time = new Date(email.date).getTime() || 0;
    const found = list.find(n => n.name === partner.roomName);
    if (found) found.time = Math.max(found.time, time);
    else list.push({ name: partner.roomName, time });
    names.set(partner.address, list);
  }
  const isAddressName = (n: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(n.trim());
  const out = new Map<string, string>();
  names.forEach((list, address) => {
    if (list.length < 2) return;
    const withConfig = list.filter(n => !!chatConfigs[n.name as LocalKey] && !chatConfigs[n.name as LocalKey]?.isGroup);
    const pool = withConfig.length > 0 ? withConfig : (list.some(n => !isAddressName(n.name)) ? list.filter(n => !isAddressName(n.name)) : list);
    const best = pool.reduce((a, b) => (b.time > a.time ? b : a));
    out.set(address, best.name);
  });
  return out;
}

// 1アカウント分のメールを、ローカルなroomキーでグルーピングする。
// 返り値のキーはローカルキー（例: "田中太郎", "group:xxxx"）で、
// アカウントをまたいだ複合キー化は行わない（それは mergeAccountGroups の責務）。
// myAliases は自分のエイリアス（Reply-To が自分宛てかどうかの判定にだけ使う）。receiving はこのアカウントに届くアドレス（isOwnMail）。
// self はグループの参加者・メンバーから除く自分のアドレス（ownAddresses.ts の participantSelfAddresses）。省くと myAddress と myAliases すべて
export function groupEmailsByRoom(
  emails: Email[],
  myAddress: string,
  chatConfigs: Record<LocalKey, ChatConfig>,
  myAliases: string[] = [],
  receiving?: string[],
  self?: string[],
): Record<LocalKey, Email[]> {
  const groups: Record<string, Email[]> = {};
  const tempSentEmails: Email[] = [];
  const myAddresses = [myAddress, ...myAliases];
  // ルームの相手のアドレス（Reply-To を優先）。最初に見つかった受信メールで決める
  const roomPartner: Record<string, string> = {};
  // 同じ相手（アドレス）なのに表示名がメールごとに違う（「高澤悠樹」と「髙澤家」など）と、チャットが表示名ごとに分かれてしまう。
  // 相手のアドレスごとにルーム名を1つに決める：設定（ピン留め・名前の変更など）があるルーム名を優先し、無ければいちばん新しいメールの表示名
  const canonicalRoom = canonicalRoomNames(emails, myAddresses, chatConfigs, receiving);
  emails.forEach((email) => {
    if (email.senderRoom) { if (!groups[email.senderRoom]) groups[email.senderRoom] = []; groups[email.senderRoom].push(email); return; }
    const isMe = isOwnMail(email, myAddresses, receiving);
    if (!isMe) {
      const partner = mailPartnerOf(email, myAddresses);
      const roomName = (partner.address && canonicalRoom.get(partner.address)) || partner.roomName;
      if (!groups[roomName]) groups[roomName] = [];
      // エイリアスから届いたメールに Gmail が付けた「送信済み」は、画面では外す（受け取ったメールとして受信箱などに出す）。
      // Gmail のラベルそのものは変えない（一覧の元のデータ allUniqueEmails には残る）
      groups[roomName].push(asReceived(email));
      if (!roomPartner[roomName] && partner.address) roomPartner[roomName] = partner.address;
    } else { tempSentEmails.push(email); }
  });

  // 自分が送ったメールは、To / Cc / Bcc のどれかに相手のアドレス（またはルーム名）が入っている個人チャットすべてに入れる
  // （グループのメールを各メンバーのチャットに入れるのと同じ考え方）。グループのルームは対象外
  const individualRooms = Object.keys(groups).filter(room => !chatConfigs[room as LocalKey]?.isGroup && !room.startsWith("group:") && !isAutoGroupKey(room));
  tempSentEmails.forEach((email) => {
    // 実行中メモリ上でも送信済みメールからINBOXを強制剥奪する
    if (email.labelIds?.includes("INBOX")) {
      email.labelIds = email.labelIds.filter((l: string) => l !== "INBOX");
    }
    const { addresses, names, first } = sentRecipients(email);
    const matched = individualRooms.filter(room => {
      const partnerAddr = roomPartner[room] || "";
      return (partnerAddr && addresses.has(partnerAddr)) || names.has(room) || addresses.has(room.trim().toLowerCase());
    });
    if (matched.length > 0) {
      matched.forEach(room => groups[room].push({ ...email, isMe: true }));
      return;
    }
    const newRoomName = first || "Unknown";
    if (!groups[newRoomName]) {
      groups[newRoomName] = [];
      // 送ったメールだけで作ったルームも、あとの送ったメールの照合先にする（相手は最初の宛先）
      if (!chatConfigs[newRoomName as LocalKey]?.isGroup && !newRoomName.startsWith("group:")) individualRooms.push(newRoomName);
      // To が「undisclosed-recipients:;」（純正 Gmail で Bcc だけ）のときも Cc・Bcc の最初の人を相手にする
      const firstAddress = parseAddress(splitAddressList([email.to, email.cc, email.bcc].filter(Boolean).join(",").slice(0, 200_000))[0] || "").address.trim().toLowerCase();
      if (firstAddress && !roomPartner[newRoomName]) roomPartner[newRoomName] = firstAddress;
    }
    if (!groups[newRoomName].some(e => e.id === email.id)) groups[newRoomName].push({ ...email, isMe: true });
  });

  // まだ返信がなく表示名が分からないうちは「アドレスそのもの」がルームキーになるが、
  // 後から返信が来ると差出人の表示名で別のルームが作られてしまい、同じ相手なのに
  // チャットが2つに分裂する（過去に送信しただけのやり取りが宛先アドレス名義のまま
  // 取り残される）。表示名ルームが実在する場合は、アドレス名義のルームをそちらへ
  // 統合する（グループのルームキーは対象外）
  const emailLikeRoom = (room: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(room.trim());
  const resolveRoomPartnerAddr = (room: string): string => {
    const msgs = groups[room];
    if (!msgs || msgs.length === 0) return "";
    const partner = msgs.find((e: Email) => !isOwnMail(e, myAddresses, receiving));
    if (partner) return mailPartnerOf(partner, myAddresses).address;
    const raw = (msgs.find((e: Email) => e.to)?.to || "").split(",")[0];
    const match = (raw || "").match(/<([^>]+)>/);
    return ((match ? match[1] : raw) || "").trim().toLowerCase();
  };
  Object.keys(groups).forEach(room => {
    if (!emailLikeRoom(room)) return;
    const addr = room.trim().toLowerCase();
    const displayRoom = Object.keys(groups).find(other =>
      other !== room && !emailLikeRoom(other) && !chatConfigs[other as LocalKey]?.isGroup && resolveRoomPartnerAddr(other) === addr
    );
    if (displayRoom) {
      const existingIds = new Set(groups[displayRoom].map((e: Email) => e.id));
      groups[room].forEach((e: Email) => { if (!existingIds.has(e.id)) { groups[displayRoom].push(e); existingIds.add(e.id); } });
      delete groups[room];
    }
  });

  // グループチャット（README §12.1 の 5）：参加者の組み合わせで集める。メールごとに「自分を除く参加者の集合」
  // （送ったメールは To＋Cc、受け取ったメールは差出人＋To＋Cc。Bcc は数えない）を求め、
  // - その集合とメンバーがちょうど同じ手動のグループ（作成時に確定した groupMemberAddresses）があれば、そのグループに入れる
  // - 無ければどのグループにも入れない（自動のグループは 2026-12-14 に作るのをやめた。個人チャットへの振り分け〔上の 1〜4〕だけ）。
  //   以前に名前変更・ピン留めで保存した自動のグループ（autoGroup の印・auto: のキー）は、保存したメンバーで通常のグループとして集める
  // 自分が Bcc で受け取った（To・Cc に自分がいない）メールはどのグループにも入れない（全員に返信すると Bcc だったことが漏れるため）。
  // D1 には何も書かず、毎回メールのヘッダーから判定する。個人チャットへの振り分け（上の 1〜4）はそのまま残す（両方に出る）
  // メンバーに自分のアドレス（エイリアスなど）があるグループは、それを除いたメンバーとメールの参加者（自分を除く）を比べ、
  // 除いた自分のアドレスがメールの To・Cc（受け取ったメールは差出人も）にいることを条件にする
  // （除かずに比べていたため、相手1人と自分のエイリアスのグループから送ったメールがグループに入らなかった。2026-12-11 本番）
  // 「自分」は self（このアカウントに届くアドレスと、このチャットの自分のアドレス）。sendAs に入っている連携アカウントのアドレスは相手として数える
  const selfAddresses = self ?? myAddresses;
  const me = new Set(selfAddresses.filter(Boolean).map(a => a.trim().toLowerCase()));
  const manualBySet = new Map<string, { room: string; selfMembers: string[] }[]>();
  keysOf(chatConfigs).forEach(room => {
    const cfg = chatConfigs[room];
    if (!cfg?.isGroup) return;
    // グループは、メールが無くても空のチャットとして出す（作ったばかりのグループをグループタブに出し続けるため。以前の自動のグループも同じ）
    if (!groups[room]) groups[room] = [];
    const members = [...groupMemberAddresses(cfg)];
    const others = members.filter(a => !me.has(a)).sort();
    if (others.length === 0) return;
    const key = others.join(",");
    manualBySet.set(key, [...(manualBySet.get(key) || []), { room, selfMembers: members.filter(a => me.has(a)) }]);
  });
  const listedAddresses = (email: Email, own: boolean): Set<string> => new Set(
    [...(own ? [] : [email.from]), email.to, email.cc]
      .flatMap(h => splitAddressList((h || "").slice(0, 200_000))).slice(0, MAX_PARTICIPANT_ENTRIES)
      .map(e => parseAddress(e).address.trim().toLowerCase()),
  );
  const pushOnce = (room: string, e: Email) => {
    if (!groups[room]) groups[room] = [];
    if (!groups[room].some(x => x.id === e.id)) groups[room].push(e);
  };
  emails.forEach((email) => {
    if (email.senderRoom) return;
    const own = isOwnMail(email, myAddresses, receiving);
    const participants = participantsOf(email, selfAddresses, own);
    if (!participants || participants.length === 0) return;
    const addresses = participants.map(p => p.address);
    const shown = own ? email : asReceived(email);
    const candidates = manualBySet.get(addresses.join(",")) || [];
    const listed = candidates.some(c => c.selfMembers.length > 0) ? listedAddresses(email, own) : null;
    const manualRooms = candidates.filter(c => c.selfMembers.every(a => listed?.has(a))).map(c => c.room);
    if (manualRooms.length > 0) {
      manualRooms.forEach(room => {
        pushOnce(room, shown);
        // 手動のグループから送ったメールは、各メンバーの個人チャットにも出す（以前からの動き）。
        // 自動のグループ（名前変更などで保存したもの）のメンバーはアドレスなので、個人チャットへの振り分け（上の 3）に任せる
        if (own && !chatConfigs[room as LocalKey]?.autoGroup) (chatConfigs[room as LocalKey]?.groupMembers || []).forEach(member => pushOnce(member, email));
      });
      return;
    }
  });

  Object.keys(groups).forEach(sender => groups[sender].sort(compareNewestFirst));
  // groups の内部実装は素の文字列キーのまま（Phase3のロジックを一切変更しないため）。
  // 「このRecordのキーはこの関数のローカルroom空間に閉じている」という保証だけ、公開シグネチャで型として表す
  return groups as Record<LocalKey, Email[]>;
}

// 1アカウント分のメールを、自分のアドレスごと・相手ごとのチャットに分ける（README §7.7）。
// メールごとに自分のアドレスを決め（ownAddresses.ts の assignOwnAddresses）、自分のアドレスごとに groupEmailsByRoom で分けてから、
// ローカルキーに自分のアドレスを入れて返す（主アドレスのチャットは相手だけのローカルキーのまま）。
// chatConfigs はこのアカウントの分（自分のアドレス入りのローカルキー）。グループの設定は、そのグループの自分のアドレスの中だけで使う。
// ピン留めで残しているメール（senderRoom あり）は、senderRoom の自分のアドレスに入れる
export function groupEmailsByOwnAddress(
  emails: Email[],
  accountEmail: string,
  book: OwnAddressBook,
  chatConfigs: Record<LocalKey, ChatConfig>,
): Record<LocalKey, Email[]> {
  const others = ownAddressList(book).filter(a => a !== book.primary);
  const mine = [accountEmail, ...others];
  const receiving = receivingAddresses(book);
  const ownOf = assignOwnAddresses(emails.filter(e => !e.senderRoom), book, e => isOwnMail(e, mine, receiving));
  const parts = new Map<string, Email[]>();
  const push = (own: string, e: Email) => { const list = parts.get(own); if (list) list.push(e); else parts.set(own, [e]); };
  for (const e of emails) {
    if (e.senderRoom) {
      const { ownAddress, partnerKey } = splitLocalKey(e.senderRoom, accountEmail);
      push(ownAddress, partnerKey === e.senderRoom ? e : { ...e, senderRoom: partnerKey });
    } else push(ownOf.get(e.id) || book.primary, e);
  }
  const configsByOwn = new Map<string, Record<LocalKey, ChatConfig>>();
  keysOf(chatConfigs).forEach(key => {
    const { ownAddress, partnerKey } = splitLocalKey(key, accountEmail);
    const map = configsByOwn.get(ownAddress) || ({} as Record<LocalKey, ChatConfig>);
    map[partnerKey] = chatConfigs[key];
    configsByOwn.set(ownAddress, map);
  });
  const out: Record<string, Email[]> = {};
  const owns = new Set([...parts.keys(), ...[...configsByOwn.entries()].filter(([, m]) => keysOf(m).some(k => m[k]?.isGroup)).map(([o]) => o)]);
  owns.forEach(own => {
    const groups = groupEmailsByRoom(parts.get(own) || [], accountEmail, configsByOwn.get(own) || ({} as Record<LocalKey, ChatConfig>), others, receiving, participantSelfAddresses(book, own));
    keysOf(groups).forEach(partner => { out[localKeyFor(partner, own, accountEmail)] = groups[partner]; });
  });
  return out as Record<LocalKey, Email[]>;
}

// 読み込み済みのチャットに無いメール（検索で見つけた古いメールなど）が入るチャットのローカルキー。
// チャットへの分け方と同じ判定にするため、そのアカウントの読み込み済みメールにこのメールを足して groupEmailsByOwnAddress で分け直す。
// 1通が複数のチャットに入るとき（送ったメール・グループのメール）は、最後に見つけたチャット（useRooms の roomOfEmail と同じ）
export function localRoomOfEmail(
  email: Email,
  accountEmails: Email[],
  accountEmail: string,
  book: OwnAddressBook,
  chatConfigs: Record<LocalKey, ChatConfig>,
): LocalKey | undefined {
  const groups = groupEmailsByOwnAddress([...accountEmails.filter(e => e.id !== email.id), email], accountEmail, book, chatConfigs);
  let found: LocalKey | undefined;
  keysOf(groups).forEach(key => { if (groups[key].some(e => e.id === email.id)) found = key; });
  return found;
}

// 複数アカウント分の groupEmailsByRoom の結果を、1つのroomKey空間へマージする。
// 各アカウントの結果をそのアカウントの encodeRoomKey で複合キー化してから合体するため、
// 別アカウントに同姓同名の相手がいてもキーが異なり、衝突・混在しない
export function mergeAccountGroups(
  perAccountGroups: { accountEmail: string; groups: Record<LocalKey, Email[]> }[],
): Record<RoomKeyStr, Email[]> {
  const merged: Record<RoomKeyStr, Email[]> = {};
  perAccountGroups.forEach(({ accountEmail, groups }) => {
    (Object.keys(groups) as LocalKey[]).forEach(localKey => {
      merged[encodeRoomKey(accountEmail, localKey)] = groups[localKey];
    });
  });
  return merged;
}

// ルームの相手（表示名とアドレス）。相手から届いたメールがあれば mailPartnerOf（Reply-To 優先）、
// 送ったメールしか無ければ、その宛先（To / Cc / Bcc）のうちルーム名（表示名かアドレス）に合うもの、無ければ最初の宛先
export function roomPartner(msgs: Email[], localKey: string, myAddress: string, myAliases: string[] = []): { name: string; address: string } {
  const partner = msgs.find(e => !isOwnMail(e, [myAddress, ...myAliases]));
  if (partner) {
    const p = mailPartnerOf(partner, [myAddress, ...myAliases]);
    return { name: p.name, address: p.address };
  }
  const room = (localKey || "").trim();
  let fallback: { name: string; address: string } | null = null;
  for (const e of msgs) {
    for (const header of [e.to, e.cc, e.bcc]) {
      for (const entry of splitAddressList((header || "").slice(0, 200_000))) {
        const { name, address } = parseAddress(entry);
        const addr = address.trim().toLowerCase();
        if (!addr) continue;
        if (addr === room.toLowerCase() || (name && name.trim() === room)) return { name: name.trim(), address: addr };
        if (!fallback) fallback = { name: name.trim(), address: addr };
      }
    }
  }
  return fallback || { name: "", address: "" };
}
