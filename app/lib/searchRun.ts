// 検索モーダルの「対象」「含む／含まない」と、検索ボタンを押した時点の条件（README §14.7）。画面から切り離した判定。
// キーワードの欄は1つ。対象はチェックボックスで複数選び（既定は全部。2026-12-16）、選んだ対象のどれかに含む（含まないなら、どれにも含まない）ものを出す。
// 検索ボタン（か Enter）を押すまで結果は出さず、押した時点の条件（AppliedSearch）で結果を決める。
import type { FindBarBoxKey } from "./filterMatch";
import type { AdvancedCriteria } from "./advancedConditions";

export type SearchTarget = "recipientName" | "recipientAddress" | "from" | "to" | "subject" | "body" | "attachmentName";
export type SearchMode = "contains" | "not_contains";
export const SEARCH_TARGETS: readonly SearchTarget[] = ["recipientName", "recipientAddress", "from", "to", "subject", "body", "attachmentName"];
export const SEARCH_TARGET_LABELS: Record<SearchTarget, string> = {
  recipientName: "相手の名前", recipientAddress: "相手のアドレス", from: "差出人", to: "宛先", subject: "件名", body: "本文", attachmentName: "添付ファイル",
};
// 選べる対象。添付ファイル（ファイル名と中身）は添付ファイルを「あり」にしなくても選べる（2026-12-16）
export const searchTargetChoices = (_hasAttachment?: boolean): readonly SearchTarget[] => SEARCH_TARGETS;
export const SEARCH_MODE_LABELS: Record<SearchMode, string> = { contains: "含む", not_contains: "含まない" };
// チャット（相手）を見る対象と、メールを見る対象
const ROOM_TARGETS = ["recipientName", "recipientAddress"] as const;
const MAIL_TARGETS = ["from", "to", "subject", "body", "attachmentName"] as const;
type MailTarget = typeof MAIL_TARGETS[number];
const mailTargetsOf = (targets: readonly SearchTarget[]): MailTarget[] => MAIL_TARGETS.filter(t => targets.includes(t));

// 結果の区分。チャット（相手）の一覧は recipient / address / room、メールの一覧は subject / body / from / to / mail
export type SearchSection = "recipient" | "address" | "room" | "subject" | "body" | "from" | "to" | "attachmentName" | "mail";
export const isRoomSection = (s: SearchSection): boolean => s === "recipient" || s === "address" || s === "room";
export function sectionTitle(s: SearchSection, hasKeyword: boolean): string {
  switch (s) {
    case "recipient": return "相手の名前";
    case "address": return "相手のアドレス";
    case "room": return "チャット";
    case "subject": return "件名";
    case "body": return "本文";
    case "from": return "差出人";
    case "to": return "宛先";
    case "attachmentName": return "添付ファイル";
    case "mail": return hasKeyword ? "メール" : "条件に合うメール";
  }
}

// 検索ボタンを押した時点の条件。結果はこれだけで決まる（押した後に画面の入力を変えても、次に押すまで変わらない）
export type AppliedSearch = {
  keyword: string; // 前後の空白を除いたもの
  targets: SearchTarget[]; // 選んだ対象（全部選んだときも全部を入れる。1つ以上）
  mode: SearchMode;
  advanced: AdvancedCriteria; // searchAdvanced() を通したもの
  tabs: string[]; // 検索のタブの条件（lib/searchTab.ts。[] は絞らない＝全部選んだとき）
  addrFilter: string[];
  boxes: FindBarBoxKey[];
};

// 出す区分。キーワードが空なら対象・含む／含まないは効かず、詳細条件に合うメールだけを出す。
// キーワードがあれば、チャットの区分（相手の名前・アドレスの両方なら「チャット」）とメールの区分（差出人・宛先・件名・本文・添付ファイルの2つ以上なら「メール」）を1つずつまで
export function searchSections(targets: readonly SearchTarget[], hasKeyword: boolean): SearchSection[] {
  if (!hasKeyword) return ["mail"];
  const out: SearchSection[] = [];
  const rooms = ROOM_TARGETS.filter(t => targets.includes(t));
  if (rooms.length === 2) out.push("room");
  else if (rooms.length === 1) out.push(rooms[0] === "recipientName" ? "recipient" : "address");
  const mails = mailTargetsOf(targets);
  if (mails.length >= 2) out.push("mail");
  else if (mails.length === 1) out.push(mails[0]);
  return out;
}

const has = (text: string | undefined, kwLower: string) => (text || "").toLowerCase().includes(kwLower);

// チャット（相手）が区分に合うか。kwLower は小文字にした語（空なら何も合わない）
export function roomMatchesSection(room: { label: string; originalName: string; address: string | null }, section: SearchSection, mode: SearchMode, kwLower: string): boolean {
  if (!kwLower) return false;
  const name = has(room.label, kwLower) || has(room.originalName, kwLower);
  const addr = has(room.address || "", kwLower);
  const hit = section === "recipient" ? name : section === "address" ? addr : name || addr;
  return mode === "contains" ? hit : !hit;
}

type MailText = { subject?: string; body?: string; from?: string; to?: string; cc?: string; partial?: boolean; attachments?: { filename?: string }[] };
// 添付ファイルの中身の当たり：Gmail の語検索で当たり、件名・本文・差出人・宛先・ファイル名では説明できないメール（SearchModal が判定して渡す）
export type AttachmentContentState = "hit" | "unknown";
// メールが区分に合うか。「メール」の区分は選んだ対象（差出人・宛先・件名・本文。無ければ件名・本文）のどれかに含むか。
// 本文を取っていないメールは、本文を見る「含まない」では一致させない（含むか分からないため。README §11.1 と同じ）
export function emailMatchesSection(e: MailText, section: SearchSection, mode: SearchMode, kwLower: string, targets: readonly SearchTarget[] = ["subject", "body"], attachmentContent?: AttachmentContentState): boolean {
  if (section === "mail" && !kwLower) return true;
  if (!kwLower) return false;
  const picked = mailTargetsOf(targets);
  const fields: MailTarget[] = section === "mail" ? (picked.length > 0 ? picked : ["subject", "body"]) : (MAIL_TARGETS as readonly string[]).includes(section) ? [section as MailTarget] : [];
  const hitOf = (f: MailTarget) => f === "subject" ? has(e.subject, kwLower) : f === "body" ? has(e.body, kwLower) : f === "from" ? has(e.from, kwLower) : f === "attachmentName" ? attachmentContent === "hit" || (e.attachments || []).some(a => has(a.filename, kwLower)) : has(e.to, kwLower) || has(e.cc, kwLower);
  const hit = fields.some(hitOf);
  if (mode === "contains") return hit;
  // 本文・添付が分からない（本文を取っていない）メールは「含まない」では一致させない。
  // 本文を取ったメールは、本文が空でも「含まない」と判定できる（partial で見る）
  const known = (hit || !e.partial || (!fields.includes("body") && !fields.includes("attachmentName"))) && !(fields.includes("attachmentName") && attachmentContent === "unknown");
  return known && !hit;
}

// 検索の画面は2つ：条件（キーワード・対象・詳細条件。常にすべて表示）と、結果専用画面（左上 ←・右上 ×。条件の項目は出さない）。
// 検索ボタンを押すと結果専用画面へ、← とブラウザバックは条件へ戻り（条件の入力は残る）、× は検索全体を閉じる。
export type SearchView = "conditions" | "results";

// 検索ボタン（か Enter）を押したときの動き（画面の状態を持たない）：押した時点の条件を結果にして、結果専用画面へ進む。
// 検索できる条件が無いとき（押せないとき）は何も変えない
export function pressSearch<S extends { applied: AppliedSearch | null; view: SearchView }>(state: S, draft: AppliedSearch, canSearch: boolean): S {
  if (!canSearch) return state;
  return { ...state, applied: draft, view: "results" };
}

// ← とブラウザバック：結果専用画面から条件の画面へ（結果は残る。条件の画面では何も変えない＝検索を閉じるのは呼ぶ側）
export function backToConditions<S extends { view: SearchView }>(state: S): S {
  return state.view === "results" ? { ...state, view: "conditions" } : state;
}
