// チャットのアーカイブ（README §13.10）。Re:Mail 独自の非表示の代わりに、Gmail のアーカイブに同期させる。
// - アーカイブ：そのチャットの受信箱のメールをすべて Gmail でアーカイブし、これから届くメールも自動でアーカイブする継続ルールを登録する
//   （継続ルールは継続フィルターの仕組みをそのまま使う：filterAction "archive"・filterContinuous・filterArchiveRoom）
// - 解除：継続ルールを消し、そのチャットのアーカイブ済みのメールをすべて受信箱に戻す
// 迷惑メール・ゴミ箱のメールはアーカイブの軸に乗らないので、どちらでも動かさない。
// このファイルは純粋関数だけ（Gmail の検索式・チャットに属するかの判定・継続ルールの読み取り）
import type { Email } from "../types/email";
import type { ChatConfig } from "../types/mail";
import { type LocalKey, type RoomKeyStr, decodeRoomKey, encodeRoomKey, keysOf } from "./roomKey";
import { isOwnMail, mailPartnerOf, participantsOf } from "./groupEmails";
import { resolveOwnAddress, ownAddressList, receivingAddresses, participantSelfAddresses, type OwnAddressBook } from "./ownAddresses";

// 1回の操作で動かすメールの上限（壊れた・巨大なチャットで止まらないように。超えた分はもう一度操作すると続きを動かせる）
export const MAX_CHAT_ARCHIVE_IDS = 5000;
// Gmail の一覧（ID だけ）を1回に取る数の上限（messages.list の上限）
export const ARCHIVE_LIST_PAGE = 500;

// どのメールがそのチャットのものか（Gmail の検索で候補を集め、ここで確かめる）
export type ChatArchiveSpec =
  | { kind: "personal"; partner: string; ownAddress: string }
  | { kind: "group"; members: string[]; ownAddress: string };

// Gmail の検索式に入れてよいアドレス（空白・引用符・括弧・波括弧を含まない、@ のあるもの）
const SAFE_ADDRESS = /^[^\s"(){}]{1,320}@[^\s"(){}]{1,255}$/;
const safe = (a: string): string | null => {
  const v = (a || "").trim().toLowerCase();
  return SAFE_ADDRESS.test(v) ? v : null;
};
const involves = (a: string) => `(from:${a} OR to:${a} OR cc:${a})`;

// 候補を集める Gmail の検索式。アーカイブは受信箱のメール、解除はアーカイブ済み（受信箱でも送信済みでもない）メール。
// 個人はその相手から届いたメール（from:）、グループはメンバー全員が差出人か宛先にいるメール。
// 迷惑メール・ゴミ箱は includeSpamTrash を付けないので含まれない。使えないアドレスがあれば null（検索しない）
export function chatArchiveQuery(spec: ChatArchiveSpec, mode: "archive" | "unarchive"): string | null {
  const base = mode === "archive" ? "in:inbox" : "-in:inbox -in:sent";
  if (spec.kind === "personal") {
    const p = safe(spec.partner);
    return p ? `${base} from:${p}` : null;
  }
  const members = spec.members.map(safe);
  if (members.length === 0 || members.some(m => !m)) return null;
  return `${base} ${(members as string[]).map(involves).join(" ")}`;
}

// 検索の結果をそのまま信じてよいか（詳細を取って確かめなくてよいか）。個人チャットで、アカウントの自分のアドレスが1つだけのとき。
// グループは検索がメンバーより多い組み合わせも拾うので、必ず確かめる
export function needsVerification(spec: ChatArchiveSpec, book: OwnAddressBook): boolean {
  return spec.kind === "group" || ownAddressList(book).length > 1;
}

// 受け取ったメールがそのチャットのものか。個人＝その相手（Reply-To 優先。チャットへの分け方と同じ mailPartnerOf）、
// グループ＝参加者の組み合わせがメンバーと同じ（Bcc で受け取ったものは除く）。どちらも、そのチャットの自分のアドレスに届いたものだけ
export function belongsToArchivedChat(email: Email, spec: ChatArchiveSpec, accountEmail: string, book: OwnAddressBook): boolean {
  const mine = [accountEmail, ...ownAddressList(book).filter(a => a !== book.primary)];
  const own = isOwnMail(email, mine, receivingAddresses(book));
  if (own) return false;
  if (resolveOwnAddress(email, book, false) !== spec.ownAddress.toLowerCase()) return false;
  if (spec.kind === "personal") return mailPartnerOf(email, mine).address === spec.partner.trim().toLowerCase();
  // 参加者から除く自分は、このアカウントに届くアドレスとこのチャットの自分のアドレス（チャットへの分け方と同じ。sendAs の連携アカウントは相手）
  const participants = participantsOf(email, participantSelfAddresses(book, spec.ownAddress), false);
  if (!participants) return false;
  const want = [...new Set(spec.members.map(m => m.trim().toLowerCase()))].sort();
  const got = participants.map(p => p.address);
  return got.length === want.length && got.every((a, i) => a === want[i]);
}

// 継続ルール（チャットのアーカイブ）の行か
export function isChatArchiveRule(cfg: ChatConfig | undefined): boolean {
  return !!cfg && cfg.filterAction === "archive" && !!cfg.filterContinuous && typeof cfg.filterArchiveRoom === "string" && !!cfg.filterArchiveRoom;
}

// アーカイブしているチャット（複合キー）→ その継続ルールの行（複合キー）。ルールは対象のチャットと同じアカウントに置く
export function archivedRoomsOf(configs: Record<RoomKeyStr, ChatConfig>): Map<RoomKeyStr, RoomKeyStr> {
  const out = new Map<RoomKeyStr, RoomKeyStr>();
  keysOf(configs).forEach(ruleKey => {
    const cfg = configs[ruleKey];
    if (!isChatArchiveRule(cfg)) return;
    try {
      const { accountEmail } = decodeRoomKey(ruleKey);
      out.set(encodeRoomKey(accountEmail, cfg.filterArchiveRoom as LocalKey), ruleKey);
    } catch { /* 複合キーでない古いデータは無視する */ }
  });
  return out;
}

// 継続ルールが新しく届いたメールに当てる対象：そのチャットのメールのうち、最後に当てた時刻より新しい受信箱のメール
export function newArchiveTargets(chatEmails: Email[], cutoffMs: number): string[] {
  return chatEmails
    .filter(e => {
      const t = new Date(e.date).getTime();
      return !isNaN(t) && t > cutoffMs && !!e.labelIds?.includes("INBOX") && !e.id.startsWith("fake-");
    })
    .map(e => e.id);
}
