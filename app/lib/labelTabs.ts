// ラベルごとの種類タブ（README §14.3。2026-12-17）。
// Gmail のユーザーラベル1つにつき1タブ。ラベルはアカウントごとなので、タブの値はアカウントとラベルIDで決める
// （同じ名前のラベルが別アカウントにあっても別のタブ）。ラベルの一覧は既存の labels.list の結果を使い、取得は増やさない
import type { Email } from "../types/email";
import { selectableLabels, type GmailLabel } from "./gmailLabels";

export type LabelTab = { value: string; account: string; labelId: string; name: string };

const LABEL_TAB_RE = /^label:([^:]+):(Label_[0-9]{1,20})$/;
export const labelTabValue = (account: string, labelId: string): string =>
  `label:${encodeURIComponent(account.toLowerCase())}:${labelId}`;
export function parseLabelTab(value: string | null | undefined): { account: string; labelId: string } | null {
  if (typeof value !== "string") return null;
  const m = LABEL_TAB_RE.exec(value);
  if (!m) return null;
  try { return { account: decodeURIComponent(m[1]), labelId: m[2] }; } catch { return null; }
}
export const isLabelTabValue = (value: string | null | undefined): boolean => !!parseLabelTab(value);

// アカウントの並び順に、そのアカウントのユーザーラベル（名前順）をタブにする
export function labelTabsOf(
  labelsByAccount: Readonly<Record<string, { labels?: GmailLabel[] } | undefined>>,
  accounts: readonly string[],
): LabelTab[] {
  const out: LabelTab[] = [];
  const seen = new Set<string>();
  for (const account of accounts) {
    const key = account.toLowerCase();
    if (!account || seen.has(key)) continue;
    seen.add(key);
    const st = labelsByAccount[account] || labelsByAccount[key] ||
      Object.entries(labelsByAccount).find(([a]) => a.toLowerCase() === key)?.[1];
    for (const l of selectableLabels(st?.labels || [])) {
      out.push({ value: labelTabValue(account, l.id), account, labelId: l.id, name: l.name });
    }
  }
  return out;
}

// 表示名。同じ名前のラベルが複数のタブにあるときだけ、アカウントを添えて見分ける
export function labelTabDisplayName(tab: LabelTab, tabs: readonly LabelTab[]): string {
  return tabs.some(t => t.value !== tab.value && t.name === tab.name) ? `${tab.name}（${tab.account}）` : tab.name;
}

// そのラベルタブの対象メールか。スター付き・重要と同じく、ゴミ箱・迷惑メールは出さない。
// アカウントが合わないメール（別アカウントの同名ラベル等）は対象にしない。accountId が無いメールは既定アカウントのもの
export function isListedLabel(e: Pick<Email, "labelIds" | "id" | "accountId">, tab: { account: string; labelId: string }, defaultAccount: string): boolean {
  const account = (e.accountId || defaultAccount).toLowerCase();
  return account === tab.account.toLowerCase() && !!e.labelIds?.includes(tab.labelId) &&
    !e.id.startsWith("fake-") && !e.labelIds?.includes("TRASH") && !e.labelIds?.includes("SPAM");
}
