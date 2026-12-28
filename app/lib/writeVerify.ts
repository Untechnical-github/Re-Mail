// 結果が分からない書き込み（通信が切れたなど）を、状態を読み直して確かめる（2026-12-28 本人指示）。
// 済んでいれば成功として扱い、済んでいない・読み直せなければ通常の失敗にする（「〜たか確かめられませんでした」は出さない）
import { chunkIds, type LabelChange } from "./mailboxOps";
import type { ContactGroup, ContactPerson } from "./contactGroups";

// メールの付け外しが済んでいるか。無いメール（missing）は付け外しする先が無いので確かめない
export function labelChangeDone(messages: { id: string; labelIds?: string[] }[], ids: string[], missing: string[], change: LabelChange): boolean {
  const byId = new Map(messages.map(m => [m.id, new Set(m.labelIds || [])] as const));
  const gone = new Set(missing);
  return ids.every(id => {
    if (gone.has(id)) return true;
    const labels = byId.get(id);
    if (!labels) return false;
    return change.addLabelIds.every(l => labels.has(l)) && change.removeLabelIds.every(l => !labels.has(l));
  });
}

// 一度に読み直すメールの数（/api/emails?ids= の上限）
export const VERIFY_CHUNK = 50;

// メールを読み直して付け外しが済んでいるか確かめる。true＝済んだ／false＝済んでいない・読み直せなかった
// accountQuery は「&accountEmail=…」（メインアカウントなら空）
export async function verifyLabelChange(fetcher: typeof fetch, ids: string[], change: LabelChange, accountQuery: string): Promise<boolean> {
  for (const chunk of chunkIds(ids, VERIFY_CHUNK)) {
    try {
      const res = await fetcher(`/api/emails?ids=${chunk.join(",")}&lite=1${accountQuery}`, { cache: "no-store" });
      if (!res.ok) return false;
      const data = (await res.json()) as { messages?: { id: string; labelIds?: string[] }[]; missing?: string[]; failedIds?: string[] };
      if (data.failedIds?.length) return false;
      if (!labelChangeDone(data.messages || [], chunk, data.missing || [], change)) return false;
    } catch {
      return false;
    }
  }
  return true;
}

// 連携を外したアカウントが一覧から消えているか
export function accountUnlinked(accounts: { account_email: string }[], accountEmail: string): boolean {
  const target = accountEmail.trim().toLowerCase();
  return !accounts.some(a => a.account_email.trim().toLowerCase() === target);
}

// コンタクトのラベル：作ったラベル（同じ名前）・名前を変えたラベル・消したラベル
export const findGroupByName = (groups: ContactGroup[], name: string): ContactGroup | undefined =>
  groups.find(g => g.name.toLowerCase() === name.toLowerCase());
export const groupRenamed = (groups: ContactGroup[], groupId: string, name: string): ContactGroup | undefined =>
  groups.find(g => g.id === groupId && g.name === name);
export const groupDeleted = (groups: ContactGroup[], groupId: string): boolean => !groups.some(g => g.id === groupId);

// メンバーの付け外しが済んでいるか（足した人・アドレスで作って足した人がいて、外した人がいない）
export function membersChanged(members: ContactPerson[], add: string[], remove: string[], addAddresses: string[]): boolean {
  const names = new Set(members.map(m => m.resourceName));
  const addresses = new Set(members.map(m => m.address.trim().toLowerCase()));
  return add.every(r => names.has(r)) && remove.every(r => !names.has(r)) && addAddresses.every(a => addresses.has(a.trim().toLowerCase()));
}
