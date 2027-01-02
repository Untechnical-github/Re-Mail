// 条件セットの日本語の要約（フィルターの画面と、「タブを編集」のタブの名前で共通に使う。README §14.8・§14.3）。
// フィルターの条件の種類が増えたら、ここに足せばフィルターの画面にもタブの名前にも出る
import { keywordSearchesOf, type ConditionSet, type KeywordTarget, type TextField } from "./filterMatch";

export const TEXT_FIELD_LABELS: Record<TextField, string> = {
  from: "差出人", to: "宛先", subject: "件名", body: "本文", attachmentName: "添付ファイル名", recipientName: "相手の名前", recipientAddress: "相手のアドレス",
};

export const KEYWORD_TARGET_LABELS: Record<KeywordTarget, string> = TEXT_FIELD_LABELS;

const ROLE: Record<"to" | "cc" | "bcc", string> = { to: "To", cc: "Cc", bcc: "Bcc" };
const CATEGORY: Record<string, string> = { primary: "メイン", promotions: "プロモーション", social: "ソーシャル", updates: "新着", forums: "フォーラム" };
const PRESET: Record<string, string> = { today: "今日", yesterday: "昨日", "7d": "直近7日", "30d": "直近30日", thisWeek: "今週", thisMonth: "今月", thisYear: "今年" };
const KIND: Record<string, string> = { image: "画像", pdf: "PDF", document: "文書", spreadsheet: "表計算", presentation: "プレゼン", archive: "圧縮", audio: "音声", video: "動画", calendar: "ics" };
// 2026-12-13 に足した条件の短い表現（long は要約、short はタブの名前）
function extraLabels(set: ConditionSet, long: boolean): string[] {
  const p: string[] = [];
  if (set.category) p.push(long ? `カテゴリ: ${CATEGORY[set.category]}` : CATEGORY[set.category]);
  if (set.fromDomain) p.push(long ? `差出人のドメインが「${set.fromDomain}」` : set.fromDomain);
  if (set.hasLink !== undefined) p.push(set.hasLink ? "リンクあり" : "リンクなし");
  if (set.recipientRole) p.push(long ? `宛先の役割: ${ROLE[set.recipientRole]}` : ROLE[set.recipientRole]);
  if (set.datePreset) p.push(PRESET[set.datePreset]);
  if (set.attachmentType) p.push(long ? `添付の種類: ${KIND[set.attachmentType]}` : KIND[set.attachmentType]);
  if (set.attachmentName) p.push(long ? `添付の名前に「${set.attachmentName}」` : set.attachmentName);
  if (set.isStarred !== undefined) p.push(set.isStarred ? "スター付き" : "スターなし");
  if (set.isImportant !== undefined) p.push(set.isImportant ? "重要" : "重要でない");
  if (set.isGroup !== undefined) p.push(set.isGroup ? "グループ宛て" : "個人宛て");
  if (set.isMailingList !== undefined) p.push(set.isMailingList ? "メーリングリスト" : "メーリングリスト以外");
  if (set.isCalendarInvite !== undefined) p.push(set.isCalendarInvite ? "招待" : "招待以外");
  const roles = (set.recipientRoles || []).map(r => ROLE[r]).join("・");
  if (roles) p.push(long ? `宛先の役割: ${roles}` : roles);
  const kinds = (set.attachmentTypes || []).map(k => KIND[k]).join("・");
  if (kinds) p.push(long ? `添付の種類: ${kinds}` : kinds);
  if (set.recipientCount) p.push(`宛先${set.recipientCount.min ?? 0}〜${set.recipientCount.max ?? "…"}人`);
  return p;
}

// OR一覧画面で、各条件セットの中身を短い日本語で要約する
export function summarizeConditionSet(set: ConditionSet): string {
  const parts: string[] = [];
  if (set.direction) parts.push(set.direction === "sent" ? "送信メールのみ" : "受信メールのみ");
  (set.textRules || []).forEach(r => {
    if (!r.keyword.trim()) return;
    const modeLabel = r.mode === "contains" ? "含む" : "含まない";
    parts.push(`${TEXT_FIELD_LABELS[r.field]}が「${r.keyword}」を${modeLabel}`);
  });
  for (const k of keywordSearchesOf(set)) {
    if (!k.keyword.trim()) continue;
    parts.push(`${k.targets.length > 0 ? k.targets.map(t => KEYWORD_TARGET_LABELS[t]).join("・") : "すべての対象"}が「${k.keyword}」を${k.mode === "contains" ? "含む" : "含まない"}`);
  }
  if (set.dateRange) {
    const { from, to } = set.dateRange;
    parts.push(`期間: ${from || "…"}〜${to || "…"}`);
  }
  if (set.hasAttachment !== undefined) parts.push(`添付${set.hasAttachment ? "あり" : "なし"}`);
  if (set.isReply !== undefined) parts.push(`返信メール${set.isReply ? "" : "でない"}`);
  if (set.isForward !== undefined) parts.push(`転送メール${set.isForward ? "" : "でない"}`);
  if (set.format !== undefined) parts.push(set.format === "html" ? "HTMLメール" : "テキストメール");
  if (set.isUnread !== undefined) parts.push(set.isUnread ? "未読" : "既読");
  parts.push(...extraLabels(set, true));
  return parts.length > 0 ? parts.join("、") : "条件なし";
}

// タブの名前に使う、1つの条件セットの短い表現（「請求書」「田中・添付あり」「受信・未読」）。語は「含む」ならそのまま、「含まない」なら「〜以外」
export function conditionSetLabel(set: ConditionSet): string {
  const parts: string[] = [];
  if (set.direction) parts.push(set.direction === "sent" ? "送信" : "受信");
  (set.textRules || []).forEach(r => {
    const k = (r.keyword || "").trim();
    if (k) parts.push(r.mode === "not_contains" ? `${k}以外` : k);
  });
  for (const k of keywordSearchesOf(set)) if (k.keyword.trim()) parts.push(k.mode === "not_contains" ? `${k.keyword.trim()}以外` : k.keyword.trim());
  if (set.dateRange) {
    const { from, to } = set.dateRange;
    parts.push(`${from || "…"}〜${to || "…"}`);
  }
  if (set.hasAttachment !== undefined) parts.push(set.hasAttachment ? "添付あり" : "添付なし");
  if (set.isReply !== undefined) parts.push(set.isReply ? "返信" : "返信以外");
  if (set.isForward !== undefined) parts.push(set.isForward ? "転送" : "転送以外");
  if (set.format !== undefined) parts.push(set.format === "html" ? "HTML" : "テキスト");
  if (set.isUnread !== undefined) parts.push(set.isUnread ? "未読" : "既読");
  parts.push(...extraLabels(set, false));
  return parts.join("・");
}

// フィルターの条件1つ（条件セット＋受け取ったアドレス）の短い表現。条件ごとの見出しと、一覧の名前（複数の条件は「または」でつなぐ）に使う（2027-01-02）
export function filterConditionLabel(set: ConditionSet, ownAddresses: readonly string[]): string {
  return [conditionSetLabel(set), ...ownAddresses.map(a => `受け取り:${a}`)].filter(Boolean).join("・");
}
