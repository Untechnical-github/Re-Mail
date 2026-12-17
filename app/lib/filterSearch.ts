// フィルター一覧のキーワード検索（README §14.8。2026-12-17 にキーワード入力式へ戻した）。
// 条件の値（差出人・宛先・件名・本文の語、受け取ったアドレス等）だけでなく、
// 条件の名前（添付ファイル・未読・サイズ・チャットを除外等）とアクションの名前
// （アーカイブ・既読・スター・ラベル・削除・迷惑メールにしない・重要・カテゴリ等）、
// ラベル名、Gmail の形式の検索式でも探せる。空白で区切った複数の語はすべて含むもの（AND）。
import { CATEGORY_NAMES, describeFilterSize, describeGmailAction, type GmailFilter } from "./gmailFilters";

// 検索対象の文字列を作る。labelName はユーザーラベルのIDから名前を引く
export function filterSearchText(f: GmailFilter, labelName: (id: string) => string | undefined = () => undefined): string {
  const c = f.criteria || {};
  const parts: string[] = [];
  const q = (c.query || "").toLowerCase();
  if (c.from || /(^|[\s(])from:/.test(q)) parts.push("差出人 From");
  if (c.to || /(^|[\s(])to:/.test(q)) parts.push("宛先 To");
  if (c.subject || /(^|[\s(])subject:/.test(q)) parts.push("件名");
  if (c.query) parts.push("本文 含む");
  if (c.negatedQuery) parts.push("本文 含まない");
  if (q.includes("deliveredto:")) parts.push("受け取ったアドレス アドレス");
  if (c.hasAttachment !== undefined || q.includes("has:attachment")) parts.push("添付ファイル 添付", c.hasAttachment === false || q.includes("-has:attachment") ? "添付なし" : "添付あり");
  if (q.includes("is:unread")) parts.push(q.includes("-is:unread") ? "既読" : "未読");
  if (c.size !== undefined || /(^|[\s(])(larger|smaller):/.test(q)) parts.push("サイズ", describeFilterSize(c));
  if (c.excludeChats) parts.push("チャットを除外 チャット");
  // 条件の値と Gmail の形式の検索式そのもの
  parts.push(c.from || "", c.to || "", c.subject || "", c.query || "", c.negatedQuery || "");
  // アクションの名前（説明文に加え、探しやすい言い換えも入れる）
  parts.push(describeGmailAction(f.action || {}, labelName));
  const add = new Set(f.action?.addLabelIds || []);
  const rem = new Set(f.action?.removeLabelIds || []);
  if (rem.has("INBOX")) parts.push("アーカイブ 受信トレイをスキップ");
  if (rem.has("UNREAD")) parts.push("既読");
  if (add.has("UNREAD")) parts.push("未読");
  if (add.has("STARRED")) parts.push("スター");
  if (add.has("TRASH")) parts.push("削除 ゴミ箱");
  if (rem.has("SPAM")) parts.push("迷惑メールにしない 迷惑メール");
  if (add.has("IMPORTANT") || rem.has("IMPORTANT")) parts.push("重要 重要マーク");
  for (const id of add) {
    if (/^Label_[0-9]{1,20}$/.test(id)) parts.push("ラベル", labelName(id) || id);
    const cat = (CATEGORY_NAMES as Record<string, string>)[id];
    if (cat) parts.push("カテゴリ", cat);
  }
  if (f.action?.forward) parts.push("転送", f.action.forward);
  return parts.join(" ").toLowerCase();
}

// キーワードでフィルターを絞るか。空入力は全件。空白区切りの語はすべて含むもの
export function filterMatchesKeyword(f: GmailFilter, keyword: string, labelName: (id: string) => string | undefined = () => undefined): boolean {
  const terms = keyword.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (terms.length === 0) return true;
  const text = filterSearchText(f, labelName);
  return terms.every(t => text.includes(t));
}
