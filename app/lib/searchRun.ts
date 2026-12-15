// 検索モーダルの「対象」「含む／含まない」と、検索ボタンを押した時点の条件（README §14.7）。画面から切り離した判定。
// キーワードの欄は1つ、対象の選択は1つ。検索ボタン（か Enter）を押すまで結果は出さず、押した時点の条件（AppliedSearch）で結果を決める。
import type { FindBarBoxKey } from "./filterMatch";
import type { AdvancedCriteria } from "./advancedConditions";
import type { SearchMarks } from "./searchMarks";

export type SearchTarget = "all" | "recipientName" | "recipientAddress" | "from" | "to" | "subject" | "body";
export type SearchMode = "contains" | "not_contains";
export const SEARCH_TARGETS: readonly SearchTarget[] = ["all", "recipientName", "recipientAddress", "from", "to", "subject", "body"];
export const SEARCH_TARGET_LABELS: Record<SearchTarget, string> = {
  all: "すべて", recipientName: "相手の名前", recipientAddress: "相手のアドレス", from: "差出人", to: "宛先", subject: "件名", body: "本文",
};
export const SEARCH_MODE_LABELS: Record<SearchMode, string> = { contains: "含む", not_contains: "含まない" };

// 結果の区分。チャット（相手）の一覧は recipient / address / room、メールの一覧は subject / body / from / to / mail
export type SearchSection = "recipient" | "address" | "room" | "subject" | "body" | "from" | "to" | "mail";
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
    case "mail": return hasKeyword ? "メール" : "条件に合うメール";
  }
}

// 検索ボタンを押した時点の条件。結果はこれだけで決まる（押した後に画面の入力を変えても、次に押すまで変わらない）
export type AppliedSearch = {
  keyword: string; // 前後の空白を除いたもの
  target: SearchTarget;
  mode: SearchMode;
  advanced: AdvancedCriteria; // searchAdvanced() を通したもの
  marks: SearchMarks;
  addrFilter: string[];
  boxes: FindBarBoxKey[];
};

// 出す区分。キーワードが空なら対象・含む／含まないは効かず、詳細条件に合うメールだけを出す。
// 「すべて」の「含む」はこれまでのすべてのタブと同じ区分、「含まない」はどの区分にも含まないもの（チャットとメールの2つ）
export function searchSections(target: SearchTarget, mode: SearchMode, hasKeyword: boolean): SearchSection[] {
  if (!hasKeyword) return ["mail"];
  switch (target) {
    case "all": return mode === "contains" ? ["recipient", "address", "subject", "body"] : ["room", "mail"];
    case "recipientName": return ["recipient"];
    case "recipientAddress": return ["address"];
    case "from": return ["from"];
    case "to": return ["to"];
    case "subject": return ["subject"];
    case "body": return ["body"];
  }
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

type MailText = { subject?: string; body?: string; from?: string; to?: string; cc?: string };
// メールが区分に合うか。本文を取っていないメールは、「含まない」では一致させない（含むか分からないため。README §11.1 と同じ）
export function emailMatchesSection(e: MailText, section: SearchSection, mode: SearchMode, kwLower: string): boolean {
  if (section === "mail" && !kwLower) return true;
  if (!kwLower) return false;
  const bodyKnown = !!e.body;
  let hit: boolean;
  let known = true;
  switch (section) {
    case "subject": hit = has(e.subject, kwLower); break;
    case "body": hit = has(e.body, kwLower); known = bodyKnown; break;
    case "from": hit = has(e.from, kwLower); break;
    case "to": hit = has(e.to, kwLower) || has(e.cc, kwLower); break;
    default: hit = has(e.subject, kwLower) || has(e.body, kwLower); known = hit || bodyKnown; break;
  }
  if (mode === "contains") return hit;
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
