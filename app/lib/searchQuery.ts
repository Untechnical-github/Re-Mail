// 検索モーダルの「検索」ボタン（README §14.7）：押せるかと、Gmail で何を探すかを同じ入力から決める（食い違わないように）。
// 詳細条件と場所は、Gmail の検索式にできるものだけを足す。取り込んだメールには手元の判定（messageMatchesFilter）をもう一度当てるので、
// 検索式は「当てはまるメールを落とさない」ことを優先し、落とすおそれのある条件（受信・返信・転送・形式・リンク・グループ宛て・
// メーリングリスト・宛先の役割など）は式にしない。キーワードの「含まない」は targetQuery が除外検索の式にする（2026-12-16）
import { datePresetRange, normalizeDomain, type ConditionSet, type FindBarBoxKey, type MailCategory } from "./filterMatch";
import { matchesBoxes, sameBoxes } from "./advancedConditions";
import { hasSearchMarks, type SearchMarks } from "./searchMarks";

const ALL_BOXES: readonly FindBarBoxKey[] = ["inbox", "archive", "sent", "spam", "trash"];
const BOX_TERMS: Record<FindBarBoxKey, string> = {
  inbox: "in:inbox", sent: "in:sent", spam: "in:spam", trash: "in:trash", archive: "(-in:inbox -in:sent -in:spam -in:trash)",
};
const CATEGORY_TERMS: Record<MailCategory, string> = {
  primary: "category:primary", promotions: "category:promotions", social: "category:social", updates: "category:updates", forums: "category:forums",
};

// 検索式に入れる語：引用符・括弧は空白にする（式の形を壊さない）
const clean = (s: string) => s.replace(/["(){}]/g, " ").replace(/\s+/g, " ").trim().slice(0, 200);

// 場所の選択 → 検索式。すべて（何も選ばない・5つ全部）なら ""
export function boxQueryTerm(boxes: readonly FindBarBoxKey[]): string {
  const on = ALL_BOXES.filter(b => matchesBoxes(b, boxes));
  if (on.length === ALL_BOXES.length) return "";
  if (sameBoxes(on, ["inbox", "archive", "sent"])) return "-in:spam -in:trash";
  return on.length === 1 ? BOX_TERMS[on[0]] : `(${on.map(b => BOX_TERMS[b]).join(" OR ")})`;
}

// 'YYYY-MM-DD'（閲覧している端末の時刻でのその日）の始まり
const dayStart = (s: string, plusDays = 0): number => {
  const [y, m, d] = s.split("-").map(Number);
  return new Date(y, (m || 1) - 1, (d || 1) + plusDays).getTime();
};

export function conditionQueryTerms(set: ConditionSet | undefined, now: number): string[] {
  if (!set) return [];
  const out: string[] = [];
  const domain = set.fromDomain ? clean(normalizeDomain(set.fromDomain)) : "";
  if (domain) out.push(`from:${domain}`);
  if (set.category) out.push(CATEGORY_TERMS[set.category]);
  if (set.direction === "sent") out.push("from:me");
  for (const r of set.textRules || []) {
    const k = r.mode === "contains" ? clean(r.keyword || "") : "";
    if (!k) continue;
    if (r.field === "from" || r.field === "to" || r.field === "subject") out.push(`${r.field}:("${k}")`);
    else if (r.field === "body") out.push(`"${k}"`);
  }
  // 期間（秒で指定する。after / before はその時刻を含まないので1秒広げる）
  const starts: number[] = [], ends: number[] = [];
  if (set.datePreset) { const r = datePresetRange(set.datePreset, now); starts.push(r.start); ends.push(r.end); }
  if (set.dateRange?.from) starts.push(dayStart(set.dateRange.from));
  if (set.dateRange?.to) ends.push(dayStart(set.dateRange.to, 1) - 1);
  if (starts.length) out.push(`after:${Math.floor(Math.max(...starts) / 1000) - 1}`);
  if (ends.length) out.push(`before:${Math.floor(Math.min(...ends) / 1000) + 1}`);
  if (set.hasAttachment === true) out.push("has:attachment");
  const name = clean(set.attachmentName || "");
  if (name) out.push(`filename:"${name}"`);
  if (set.isCalendarInvite === true || set.attachmentType === "calendar" || (set.attachmentTypes?.length === 1 && set.attachmentTypes[0] === "calendar")) out.push("filename:ics");
  if (set.size) out.push(`${set.size.comparison}:${set.size.bytes}`);
  // 添付のサイズの範囲（larger / smaller は境目を含まないので1バイト広げる）
  if (set.sizeRangeMb?.min) out.push(`larger:${set.sizeRangeMb.min * 1024 * 1024 - 1}`);
  if (set.sizeRangeMb?.max !== undefined) out.push(`smaller:${set.sizeRangeMb.max * 1024 * 1024 + 1}`);
  if (set.isUnread !== undefined) out.push(set.isUnread ? "is:unread" : "is:read");
  if (set.isStarred === false) out.push("-is:starred");
  if (set.isImportant === false) out.push("-is:important");
  return out;
}

// 対象から Gmail に送る語（2026-12-16 に対象を複数選べるようにした）。
// 「含む」：件名か本文を選んでいれば語のまま（Gmail の語の検索。差出人・宛先も見るので広めに取り込み、手元で絞る）、
// 差出人・宛先・添付ファイルだけなら from:(語) / to:(語) / filename:(語)（複数なら OR）。
// 「含まない」（2026-12-16。メール側の対象を正確にする）：差出人・宛先・件名・添付ファイルは Gmail の除外検索
// （-from:(語) など）で、読み込まれていない古いメールも対象にする。本文だけを指定する除外は Gmail に無いので、
// 本文を選んだときは2つに分けて合わせる。1つ目（term）は語全体の除外 -"語"（本文にも件名にも語が無いことが保証される）。
// 2つ目（branchTerms）は件名・差出人・宛先・添付ファイルのどれかに語があるメールで、本文を取り寄せて手元で確かめ、
// 本文に無いものだけ残す（取り込んだメールには手元の判定をもう一度当てる）。
// 相手の名前・アドレス（チャット側。2026-12-16 20:42）も Gmail で探す（roomTerm。詳細条件・場所の式は付けない＝
// チャットの検索にはかからないため、呼ぶ側で分ける）。「含む」は差出人・宛先（Cc・Bcc も）のどれかに語があるメールを
// 取り込み、既存のチャット振り分け（groupEmails）でチャットを作る。「含まない」はそのマイナス検索で取り込む。
// 名前変更したチャット名・手動グループ名などヘッダーに無い名前は Gmail で探せないので、読み込み済みチャットの
// 手元の判定（roomMatchesSection）も併用する。取り込んだメールから作ったチャットにも手元の判定を当て直すので、
// 同名の別人・グループの参加者など、対象に合わないチャットは混ざらない
const FIELD_HEADS = { from: ["from"], to: ["to", "cc"], subject: ["subject"], attachmentName: ["filename"] } as const;
type FieldTarget = keyof typeof FIELD_HEADS;
const headsOf = (picked: readonly FieldTarget[], k: string) => picked.flatMap(t => FIELD_HEADS[t].map(h => `${h}:("${k}")`));
// 「含む」は候補を広く取り込む：引用符のフレーズ一致に加え、引用符なし・語ごとに分けた形も OR で足す
// （Gmail は語の単位で当てるため、部分文字列の一致を取りこぼすことがある。広く取り込んで手元の部分文字列判定で絞るので混ざりは出ない）。
// 「含まない」の除外は広げない（広く除くと、部分文字列では含まないメールまで消えて漏れるため。残った候補は手元で除く）
const containsHeadsOf = (heads: readonly string[], k: string) => {
  const tokens = [...new Set(k.split(" ").filter(Boolean))];
  return heads.flatMap(h => [`${h}:("${k}")`, ...(tokens.length > 1 ? tokens.map(t => `${h}:(${t})`) : [`${h}:(${k})`])]);
};
export function targetQuery(targets: readonly string[], mode: string, keyword: string): { keyword: string; term: string; branchTerms: string[]; roomTerm: string; attachmentBranch: string } {
  const k = clean(keyword);
  if (!k) {
    // 引用符・括弧だけの語は式にできない。新しいメールを広く取り込んで手元の部分文字列判定で絞る
    if (!keyword.trim()) return { keyword: "", term: "", branchTerms: [], roomTerm: "", attachmentBranch: "" };
    const room = targets.includes("recipientName") || targets.includes("recipientAddress");
    return { keyword: keyword.trim(), term: "", branchTerms: ["-in:drafts"], roomTerm: room ? "-in:drafts" : "", attachmentBranch: "" };
  }
  const room = targets.includes("recipientName") || targets.includes("recipientAddress");
  // 相手は Reply-To も見る（チャット振り分けが Reply-To を優先するため。replyto: は Gmail の検索で使える）
  const roomHeads = ["from", "to", "cc", "bcc", "replyto"].map(h => `${h}:("${k}")`);
  const roomTerm = !room ? "" : mode === "contains"
    ? `(${containsHeadsOf(["from", "to", "cc", "bcc", "replyto"], k).join(" OR ")})`
    : roomHeads.map(h => `-${h}`).join(" ");
  // 添付ファイルの中身（2026-12-16）：Gmail の語の検索は添付の中身にも当たる。添付があり、件名・差出人・宛先・Reply-To に語が無いメールを取り込み、
  // 本文とファイル名にも語が無ければ中身の当たりと判定する（呼ぶ側）。本文・ファイル名に語がある場合は中身か分からない（unknown）
  const attachmentBranch = targets.includes("attachmentName")
    ? ["has:attachment", `("${k}")`, ...["subject", "from", "to", "cc", "bcc", "replyto"].map(h => `-${h}:("${k}")`)].join(" ")
    : "";
  if (mode === "contains") {
    // 件名だけで本文を選んでいなければ subject: の式だけ（本文の語の検索で上限を食わない）。
    // 本文を選んでいれば語のまま。添付ファイルも選んでいれば filename: の検索を足す（語の検索ではファイル名に当たらないことがある）
    if (targets.includes("body")) return { keyword: keyword.trim(), term: "", branchTerms: targets.includes("attachmentName") ? [`(${containsHeadsOf(["filename"], k).join(" OR ")})`] : [], roomTerm, attachmentBranch };
    const picked = (Object.keys(FIELD_HEADS) as FieldTarget[]).filter(t => targets.includes(t) && (t !== "subject" || targets.includes("subject")));
    const heads = containsHeadsOf(picked.flatMap(t => FIELD_HEADS[t]), k);
    return { keyword: "", term: heads.length >= 2 ? `(${heads.join(" OR ")})` : heads[0] || "", branchTerms: [], roomTerm, attachmentBranch };
  }
  const picked = (Object.keys(FIELD_HEADS) as FieldTarget[]).filter(t => targets.includes(t));
  if (picked.length === 0 && !targets.includes("body")) return { keyword: "", term: "", branchTerms: [], roomTerm, attachmentBranch };
  const exclusions = headsOf(picked, k).map(h => `-${h}`);
  if (!targets.includes("body")) return { keyword: "", term: exclusions.join(" "), branchTerms: [], roomTerm, attachmentBranch };
  // 2つ目には Reply-To と、添付のあるメールも入れる（添付ファイルの中身にだけ語があるメールは語全体の除外で消えるため、
  // 本文を取り寄せて確かめる候補に入れる）
  const anywhere = `(${[...headsOf(Object.keys(FIELD_HEADS) as FieldTarget[], k), `replyto:("${k}")`, "has:attachment"].join(" OR ")})`;
  return {
    keyword: "",
    term: [...exclusions, `-"${k}"`].join(" "),
    branchTerms: [[...exclusions, anywhere].join(" ")],
    roomTerm,
    attachmentBranch,
  };
}

export type ServerSearchPlan = {
  // 「検索」を押せるか（語・印・詳細条件があるか、場所を初期値から変えた）
  enabled: boolean;
  // 語に足す検索式
  terms: string;
  // Gmail 側で絞れているか。false なら条件を式にできないので、新しいメールを取り込んで手元で当てるだけ
  narrowed: boolean;
};
export function planServerSearch(input: {
  keyword: string; marks: SearchMarks; set: ConditionSet | undefined; boxes: readonly FindBarBoxKey[]; defaultBoxes: readonly FindBarBoxKey[]; now?: number;
}): ServerSearchPlan {
  const { keyword, marks, set, boxes, defaultBoxes } = input;
  const boxesChanged = !sameBoxes(boxes, defaultBoxes);
  const enabled = !!keyword.trim() || hasSearchMarks(marks) || !!set || boxesChanged;
  const conditionTerms = conditionQueryTerms(set, input.now ?? Date.now());
  const boxTerm = boxQueryTerm(boxes);
  const terms = [...conditionTerms, boxTerm].filter(Boolean).join(" ");
  // 初期値の場所（迷惑メール・ゴミ箱を除く）だけでは、条件を絞ったことにしない
  const narrowed = !!keyword.trim() || hasSearchMarks(marks) || conditionTerms.length > 0 || (boxesChanged && !!boxTerm);
  return { enabled, terms, narrowed };
}
