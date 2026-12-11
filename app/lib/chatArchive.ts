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

// チャットのアーカイブ・解除の結果（1回の操作の全チャット分をまとめる）。
// moved＝Gmail で動かせた数、failed＝Gmail が受け付けなかった数、listFailed＝読み込んでいないメールを Gmail で探せなかった、
// errored＝途中で例外が起きた、truncated＝上限で打ち切った
export type ChatMoveResult = { moved: number; failed: number; listFailed: boolean; errored: boolean; truncated: boolean };
export const EMPTY_CHAT_MOVE_RESULT: Readonly<ChatMoveResult> = Object.freeze({ moved: 0, failed: 0, listFailed: false, errored: false, truncated: false });
export function addChatMoveResult(a: ChatMoveResult, b: ChatMoveResult): ChatMoveResult {
  return { moved: a.moved + b.moved, failed: a.failed + b.failed, listFailed: a.listFailed || b.listFailed, errored: a.errored || b.errored, truncated: a.truncated || b.truncated };
}

// 結果をどう伝えるか。失敗が無いときだけ成功を伝え、失敗があるときは、何がどれだけできなかったかを1つのトーストで伝える
// （以前は画面に読み込み済みのメールの移動を別に送っていて、成功と失敗のトーストが同時に出ることがあった）
export function chatMoveResultToast(mode: "archive" | "unarchive", r: ChatMoveResult): { kind: "error" | "info"; message: string } {
  const verb = mode === "archive" ? "アーカイブ" : "受信箱に戻";
  if (r.failed > 0 || r.listFailed || r.errored) {
    const parts: string[] = [];
    if (r.failed > 0) {
      parts.push(mode === "archive"
        ? `${r.failed}件のメールを Gmail でアーカイブできませんでした（画面では移って見えても、再読み込みすると受信箱に戻ります）。`
        : `${r.failed}件のメールを受信箱に戻せませんでした（画面では移って見えても、再読み込みするとアーカイブに戻ります）。`);
    }
    if (r.listFailed) parts.push(`読み込んでいないメールを Gmail で探せなかったため、その分は${mode === "archive" ? "アーカイブしていません" : "受信箱に戻していません"}。`);
    if (r.errored) parts.push(`途中で失敗したため、${mode === "archive" ? "アーカイブできていない" : "受信箱に戻せていない"}メールがあります。`);
    if (r.moved > 0) parts.push(`${r.moved}件は${mode === "archive" ? "アーカイブしました" : "受信箱に戻しました"}。`);
    parts.push(mode === "archive" ? "時間をおいてもう一度アーカイブするか、純正 Gmail で操作してください。" : "時間をおいてもう一度お試しいただくか、純正 Gmail で操作してください。");
    return { kind: "error", message: parts.join("") };
  }
  if (r.truncated) {
    return { kind: "info", message: mode === "archive"
      ? `メールが多いため、${MAX_CHAT_ARCHIVE_IDS}件ずつアーカイブしています。もう一度アーカイブすると続きをアーカイブします。`
      : `メールが多いため、${MAX_CHAT_ARCHIVE_IDS}件だけ${verb}しました。残りは純正 Gmail で受信箱に移してください。` };
  }
  return { kind: "info", message: mode === "archive"
    ? `${r.moved}件のメールをアーカイブしました。これから届くメールも自動でアーカイブします（フィルターの一覧から解除できます）`
    : `アーカイブを解除し、${r.moved}件のメールを受信箱に戻しました` };
}
