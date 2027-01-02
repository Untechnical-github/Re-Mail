// 検索モーダルの「対象」「含む／含まない」と、検索ボタンを押した時点の条件（README §14.7）。画面から切り離した判定。
// キーワードの欄は＋で増やせる（2027-01-02。空の欄は数えず、すべてに当てはまるもの＝AND）。1つ目の欄（空なら最初に入力のある欄）を今までどおり区分・検索式に使い、
// 2つ目からも Gmail の検索式に足し（searchQuery.ts の extraKeywordsQuery）、結果には手元の判定を当てる（searchKeywordTerms・emailMatchesKeywords・roomMatchesKeywords）。対象はチェックボックスで複数選び（既定は全部。2026-12-16）、選んだ対象のどれかに含む（含まないなら、どれにも含まない）ものを出す。
// 検索ボタン（か Enter）を押すまで結果は出さず、押した時点の条件（AppliedSearch）で結果を決める。
import type { FindBarBoxKey } from "./filterMatch";
import type { AdvancedCriteria, AdvancedSet } from "./advancedConditions";
import { pickedOf } from "./searchPick";

export type SearchTarget = "recipientName" | "recipientAddress" | "to" | "subject" | "body" | "attachmentName";
export type SearchMode = "contains" | "not_contains";
export const SEARCH_TARGETS: readonly SearchTarget[] = ["recipientName", "recipientAddress", "to", "subject", "body", "attachmentName"];
export const SEARCH_TARGET_LABELS: Record<SearchTarget, string> = {
  recipientName: "相手の名前", recipientAddress: "相手のアドレス", to: "宛先", subject: "件名", body: "本文", attachmentName: "添付ファイル名",
};
// 選べる対象。添付ファイル名は添付ファイルを「あり」にしなくても選べる（2026-12-16）
export const searchTargetChoices = (_hasAttachment?: boolean): readonly SearchTarget[] => SEARCH_TARGETS;
export const SEARCH_MODE_LABELS: Record<SearchMode, string> = { contains: "含む", not_contains: "含まない" };
// チャット（相手）を見る対象と、メールを見る対象
const ROOM_TARGETS = ["recipientName", "recipientAddress"] as const;
const MAIL_TARGETS = ["to", "subject", "body", "attachmentName"] as const;
type MailTarget = typeof MAIL_TARGETS[number];
const mailTargetsOf = (targets: readonly SearchTarget[]): MailTarget[] => MAIL_TARGETS.filter(t => targets.includes(t));

// 結果の区分。チャット（相手）の一覧は recipient / address / room、メールの一覧は subject / body / to / mail
export type SearchSection = "recipient" | "address" | "room" | "subject" | "body" | "to" | "attachmentName" | "mail";
export const isRoomSection = (s: SearchSection): boolean => s === "recipient" || s === "address" || s === "room";
export function sectionTitle(s: SearchSection, hasKeyword: boolean): string {
  switch (s) {
    case "recipient": return "相手の名前";
    case "address": return "相手のアドレス";
    case "room": return "チャット";
    case "subject": return "件名";
    case "body": return "本文";
    case "to": return "宛先";
    case "attachmentName": return "添付ファイル名";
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
  extra?: SearchKeywordTerm[]; // 2つ目からのキーワード（2027-01-02。無い古い保存は無し＝1つだけ）
};

// キーワードの欄1つ分（入力中）。targetPick は null が全部（既定）
export type SearchKeywordInput = { keyword: string; targetPick: SearchTarget[] | null; mode: SearchMode };
// 検索に使うキーワード1つ分（前後の空白を除いた語と、選んだ対象。1つ以上）
export type SearchKeywordTerm = { keyword: string; targets: SearchTarget[]; mode: SearchMode };
// キーワードの欄の上限（1つ目を含む）
export const MAX_SEARCH_KEYWORDS = 10;
export const emptySearchKeyword = (): SearchKeywordInput => ({ keyword: "", targetPick: null, mode: "contains" });

// ＋を押せるか：最後の欄に入力があり、上限に達していないとき（フィルターのキーワードと同じ）
export function canAddSearchKeyword(inputs: readonly SearchKeywordInput[]): boolean {
  return inputs.length > 0 && inputs.length < MAX_SEARCH_KEYWORDS && inputs[inputs.length - 1].keyword.trim().length > 0;
}

// 検索に使うキーワード（空の欄は除く。上限より後ろは使わない）
export function searchKeywordTerms(inputs: readonly SearchKeywordInput[]): SearchKeywordTerm[] {
  return inputs.slice(0, MAX_SEARCH_KEYWORDS).filter(k => k.keyword.trim())
    .map(k => ({ keyword: k.keyword.trim(), targets: pickedOf(k.targetPick, SEARCH_TARGETS), mode: k.mode }));
}

// 残した2つ目からの欄を読み戻す（無い古い形は []。形の崩れたものは落とす）
export function extraKeywordsOf(v: unknown): SearchKeywordInput[] {
  if (!Array.isArray(v)) return [];
  return v.slice(0, MAX_SEARCH_KEYWORDS - 1).flatMap((k): SearchKeywordInput[] => {
    if (!k || typeof k !== "object" || typeof (k as SearchKeywordInput).keyword !== "string") return [];
    const o = k as SearchKeywordInput;
    const targetPick = Array.isArray(o.targetPick) ? SEARCH_TARGETS.filter(t => o.targetPick!.includes(t)) : null;
    return [{ keyword: o.keyword, targetPick: targetPick && targetPick.length > 0 ? targetPick : null, mode: o.mode === "not_contains" ? "not_contains" : "contains" }];
  });
}

// 出す区分。キーワードが空なら対象・含む／含まないは効かず、詳細条件に合うメールだけを出す。
// キーワードがあれば、チャットの区分（相手の名前・アドレスの両方なら「チャット」）とメールの区分（宛先・件名・本文・添付ファイル名の2つ以上なら「メール」）を1つずつまで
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
const mailFieldHit = (e: MailText, f: MailTarget, kwLower: string) => f === "subject" ? has(e.subject, kwLower) : f === "body" ? has(e.body, kwLower)
  : f === "attachmentName" ? (e.attachments || []).some(a => has(a.filename, kwLower)) : has(e.to, kwLower) || has(e.cc, kwLower);
// メールが区分に合うか。「メール」の区分は選んだ対象（宛先・件名・本文。無ければ件名・本文）のどれかに含むか。
// 本文を取っていないメールは、本文を見る「含まない」では一致させない（含むか分からないため。README §11.1 と同じ）
export function emailMatchesSection(e: MailText, section: SearchSection, mode: SearchMode, kwLower: string, targets: readonly SearchTarget[] = ["subject", "body"]): boolean {
  if (section === "mail" && !kwLower) return true;
  if (!kwLower) return false;
  const picked = mailTargetsOf(targets);
  const fields: MailTarget[] = section === "mail" ? (picked.length > 0 ? picked : ["subject", "body"]) : (MAIL_TARGETS as readonly string[]).includes(section) ? [section as MailTarget] : [];
  const hit = fields.some(f => mailFieldHit(e, f, kwLower));
  if (mode === "contains") return hit;
  // 本文・添付が分からない（本文を取っていない）メールは「含まない」では一致させない。
  // 本文を取ったメールは、本文が空でも「含まない」と判定できる（partial で見る）
  const known = hit || !e.partial || (!fields.includes("body") && !fields.includes("attachmentName"));
  return known && !hit;
}

// 2つ目からのキーワードの判定（AND）。対象のどれかに語があれば当たり、「含まない」はどれにも無いこと。
// 相手の名前・アドレスはメールの入ったチャットで、宛先・件名・本文・添付ファイル名はメールで見る。
// 本文・添付を取っていないメールは分からないので、含む・含まないのどちらでも一致させない
type RoomText = { label: string; originalName: string; address: string | null };
const roomHit = (room: RoomText | undefined, kwLower: string, targets: readonly SearchTarget[]) => !!room && (
  (targets.includes("recipientName") && (has(room.label, kwLower) || has(room.originalName, kwLower)))
  || (targets.includes("recipientAddress") && has(room.address || "", kwLower)));
const mailHit = (e: MailText, kwLower: string, targets: readonly SearchTarget[]): boolean | null => {
  const fields = mailTargetsOf(targets);
  if (fields.some(f => mailFieldHit(e, f, kwLower))) return true;
  return e.partial && (fields.includes("body") || fields.includes("attachmentName")) ? null : false;
};
export function emailMatchesKeywords(e: MailText, room: RoomText | undefined, terms: readonly SearchKeywordTerm[] | undefined): boolean {
  return (terms || []).every(t => {
    const kw = t.keyword.toLowerCase();
    const hit = roomHit(room, kw, t.targets) || mailHit(e, kw, t.targets);
    if (hit === null) return false;
    return t.mode === "contains" ? hit : !hit;
  });
}
// チャットは、相手の名前・アドレスか、読み込み済みのメールのどれかに語があれば当たり（「含まない」はどれにも無く、すべて分かること）
export function roomMatchesKeywords(room: RoomText, mails: readonly MailText[], terms: readonly SearchKeywordTerm[] | undefined): boolean {
  return (terms || []).every(t => {
    const kw = t.keyword.toLowerCase();
    if (roomHit(room, kw, t.targets)) return t.mode === "contains";
    const hits = mails.map(e => mailHit(e, kw, t.targets));
    return t.mode === "contains" ? hits.includes(true) : hits.every(h => h === false);
  });
}

// 「検索」を押せるか（README §14.7）。キーワードか、条件を1つでも選んでいれば押せる（2026-12-17 本人指示で制限を全部外した）。
// アドレス・タブ・場所・方向を変えただけでも、対象が多い条件（宛先の役割で To を含む選択、メーリングリスト経由、
// 未読・既読、形式、返信・転送、添付ファイル「なし」、リンク、宛先の人数など）だけでも押せる。
// キーワードも条件も何も無い初期状態では押せない（全件検索にはしない）。数字の範囲が逆のときも押せない。
// 場所は初期値から変わっていれば条件として数える。廃止したサイズ条件は、古い入力に残っていても条件にしない。
export function canRunSearch(input: {
  keyword: string;
  set: AdvancedSet | undefined;
  boxes: readonly FindBarBoxKey[];
  defaultBoxes?: readonly FindBarBoxKey[];
  addrFilter?: readonly string[];
  tabs?: readonly string[];
  rangeError?: boolean;
}): boolean {
  if (input.rangeError) return false;
  if (input.keyword.trim()) return true;
  if ((input.addrFilter?.length ?? 0) > 0 || (input.tabs?.length ?? 0) > 0) return true;
  const defaultBoxes = input.defaultBoxes ?? input.boxes;
  if (input.boxes.length !== defaultBoxes.length || input.boxes.some(box => !defaultBoxes.includes(box))) return true;
  const set: AdvancedSet & { size?: unknown; sizeRangeMb?: unknown } = { ...(input.set || {}) };
  // 廃止したサイズ条件（復元された古い入力に残っていても、検索の理由にしない。2026-12-17）
  delete set.size;
  delete set.sizeRangeMb;
  return Object.keys(set).length > 0;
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
