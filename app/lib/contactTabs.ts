// Google コンタクトのラベルごとの種類タブ（README §14.3・§13.19。2026-12-21 本人指示）。
// コンタクトのラベル1つにつき1タブ。ラベルはアカウントごとなので、タブの値はアカウントとラベルのIDで決める（labelTabs.ts と同じ形）。
// 出すのはそのアカウントのラベルの一覧が読めたときだけで、コンタクトの権限が無い・People API が使えないアカウントでは出さない。
// タブに出すチャットは、そのアカウントのチャットのうち、相手のアドレスがラベルのメンバー（主のアドレス）に当たるもの
import type { ContactGroup, ContactPerson } from "./contactGroups";

export type ContactTab = { value: string; account: string; groupId: string; name: string };
// useContactGroups.ts の AccountContactGroups と同じ形（lib からフックを読まないため、ここで受ける形だけを書く）
type GroupsState = { status: string; groups: ContactGroup[] };

const GROUP_PREFIX = "contactGroups/";
const CONTACT_TAB_RE = /^contact:([^:]+):([A-Za-z0-9_-]{1,64})$/;
export const contactTabValue = (account: string, groupId: string): string =>
  `contact:${encodeURIComponent(account.toLowerCase())}:${groupId.startsWith(GROUP_PREFIX) ? groupId.slice(GROUP_PREFIX.length) : groupId}`;
export function parseContactTab(value: string | null | undefined): { account: string; groupId: string } | null {
  if (typeof value !== "string") return null;
  const m = CONTACT_TAB_RE.exec(value);
  if (!m) return null;
  try { return { account: decodeURIComponent(m[1]), groupId: `${GROUP_PREFIX}${m[2]}` }; } catch { return null; }
}
export const isContactTabValue = (value: string | null | undefined): boolean => !!parseContactTab(value);

// ラベルを出せる状態か。読み直し中（loading）・一時的な失敗（error）は前に読めた一覧のまま出し、
// 権限が無い（scope）・ログイン切れ（reauth）・People API が無効（apiDisabled）のアカウントは出さない
export const contactTabsShown = (st: GroupsState | undefined): boolean =>
  !!st && (st.status === "ok" || st.status === "loading" || st.status === "error");

const stateOf = (byAccount: Readonly<Record<string, GroupsState | undefined>>, account: string): GroupsState | undefined => {
  const key = account.toLowerCase();
  return byAccount[account] || byAccount[key] || Object.entries(byAccount).find(([a]) => a.toLowerCase() === key)?.[1];
};

// アカウントの並び順に、そのアカウントのコンタクトのラベル（名前順。一覧は sortContactGroups 済み）をタブにする
export function contactTabsOf(byAccount: Readonly<Record<string, GroupsState | undefined>>, accounts: readonly string[]): ContactTab[] {
  const out: ContactTab[] = [];
  const seen = new Set<string>();
  for (const account of accounts) {
    const key = account.toLowerCase();
    if (!account || seen.has(key)) continue;
    seen.add(key);
    const st = stateOf(byAccount, account);
    if (!contactTabsShown(st)) continue;
    for (const g of st?.groups || []) out.push({ value: contactTabValue(account, g.id), account, groupId: g.id, name: g.name });
  }
  return out;
}

// 読み終えて、そのアカウントのラベルとして無くなったか（選んでいたタブをメインへ戻す判断）。
// まだ読んでいない・読み直し中・一時的な失敗のときは無くなったとしない
export function contactTabGone(byAccount: Readonly<Record<string, GroupsState | undefined>>, ref: { account: string; groupId: string }): boolean {
  const st = stateOf(byAccount, ref.account);
  if (!st || st.status === "loading" || st.status === "error") return false;
  if (!contactTabsShown(st)) return true;
  return !st.groups.some(g => g.id === ref.groupId);
}

// 表示名。同じ名前のコンタクトのラベルが別アカウントにあればアカウントを添え、
// Gmail のラベルのタブに同じ名前があれば「・コンタクト」を添えて見分ける（括弧書きにしない。2026-12-27 本人指示）
export function contactTabDisplayName(tab: ContactTab, tabs: readonly ContactTab[], gmailLabelNames: readonly string[] = []): string {
  const name = gmailLabelNames.includes(tab.name) ? `${tab.name}・コンタクト` : tab.name;
  return tabs.some(t => t.value !== tab.value && t.name === tab.name) ? `${name}・${tab.account}` : name;
}

// メンバーの主のアドレス（小文字）
export const contactMemberAddresses = (members: readonly ContactPerson[] | undefined): Set<string> =>
  new Set((members || []).map(m => m.address.toLowerCase()).filter(Boolean));

// タブに出すチャット：rooms（一覧に出すチャット。ピン留めが先の並びのまま）のうち、ラベルのアカウントのチャットで、相手のアドレスがメンバーに当たるもの
export function contactTabRooms<K extends string>(
  rooms: readonly K[],
  tab: { account: string },
  memberAddresses: ReadonlySet<string>,
  roomOf: (room: K) => { account: string; address: string | null } | null,
): K[] {
  if (memberAddresses.size === 0) return [];
  const account = tab.account.toLowerCase();
  return rooms.filter(room => {
    const r = roomOf(room);
    return !!r && !!r.address && r.account.toLowerCase() === account && memberAddresses.has(r.address.toLowerCase());
  });
}
