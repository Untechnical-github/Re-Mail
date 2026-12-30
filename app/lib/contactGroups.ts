// Google コンタクトのラベル（People API の連絡先グループ）をグループとして使う（README §13.19。2026-12-21 本人指示）。
// 作成画面・宛先の画面でラベルを選ぶとそのラベルの全員が宛先に入り、設定のアカウントの中でラベルの追加・編集・削除をする。
// Google が正。値はメモリにだけ持ち、D1・端末・ログに置かない（名前・アドレスは個人情報）。ここは応答の読み取りと上限の確かめだけの純粋関数
import type { CheckState } from "./uiKit";
import { MAX_RECIPIENTS, isValidRecipientAddress } from "./composeRecipients";
import { gmailErrorReason, isRateLimitReason } from "./sendVerify";

// ラベル（連絡先グループ）。id は People API の resourceName（contactGroups/xxxx）
export type ContactGroup = { id: string; name: string; memberCount: number };
// ラベルのメンバー・連絡先の検索結果。メールアドレスの無い人は持たない（宛先に入れられないため）
export type ContactPerson = { resourceName: string; address: string; name?: string };

// 入力の上限（ルール3）。名前は Google の上限が公表されていないので、作成画面の入力欄と同じく短めに切る
export const CONTACT_GROUP_NAME_MAX = 100;
// 1つのラベルから宛先に入れる人数の上限（1通の宛先の上限と同じ）。これより多いラベルは宛先に入れない
export const CONTACT_GROUP_MEMBER_LIMIT = MAX_RECIPIENTS;
// ラベルの一覧は1ページ（People API の上限 1000 件）だけ読む
export const CONTACT_GROUPS_LIMIT = 1000;
// people:batchGet は1回 200 件まで
export const PEOPLE_BATCH_SIZE = 200;
// 連絡先の検索（people:searchContacts）は1回 30 件まで。検索語は短く切る
export const CONTACT_SEARCH_LIMIT = 30;
export const CONTACT_SEARCH_QUERY_MAX = 100;
// 編集画面の候補（検索語が空のときに出す連絡先。people.connections.list の1ページ）
export const CONTACT_CANDIDATES_LIMIT = 30;
// 1回の保存で、連絡先にないアドレスから新しく連絡先を作って足せる数（作るのは送り直せないので、一度に作る数を絞る）
export const CONTACT_NEW_ADDRESS_MAX = 20;

// API の URL に入れる値の形（パスに入るので、形の違うものは送らない）
export const isContactGroupId = (v: unknown): v is string => typeof v === "string" && /^contactGroups\/[A-Za-z0-9_-]{1,64}$/.test(v);
export const isPersonResourceName = (v: unknown): v is string => typeof v === "string" && /^people\/[A-Za-z0-9_-]{1,64}$/.test(v);

// ラベルの名前（前後の空白を除く）。空・長すぎる・改行を含むものは使わない
export function cleanContactGroupName(raw: unknown): string | null {
  if (typeof raw !== "string") return null;
  const name = raw.trim();
  if (!name || name.length > CONTACT_GROUP_NAME_MAX || /[\r\n]/.test(name)) return null;
  return name;
}

// 同じ名前（大文字・小文字の違いは同じとみなす）のラベルがほかにあるか。あれば追加・保存ボタンを押せなくする（2026-12-28 本人指示）
export function contactGroupNameTaken(groups: readonly ContactGroup[], raw: string, exceptId?: string): boolean {
  const name = raw.trim().toLowerCase();
  return !!name && groups.some(g => g.id !== exceptId && g.name.toLowerCase() === name);
}

const collator = new Intl.Collator("ja");
export const sortContactGroups = (groups: ContactGroup[]): ContactGroup[] => [...groups].sort((a, b) => collator.compare(a.name, b.name));

// 1つのラベル（作成・名前の変更の応答も同じ形）。ユーザーが作ったラベルだけ（「マイコンタクト」「スター付き」などシステムのものは除く）
export function parseContactGroup(raw: unknown): ContactGroup | null {
  if (!raw || typeof raw !== "object") return null;
  const g = raw as { resourceName?: unknown; groupType?: unknown; name?: unknown; formattedName?: unknown; memberCount?: unknown };
  if (!isContactGroupId(g.resourceName)) return null;
  if (g.groupType !== undefined && g.groupType !== "USER_CONTACT_GROUP") return null;
  const name = typeof g.formattedName === "string" && g.formattedName ? g.formattedName : typeof g.name === "string" ? g.name : "";
  if (!name) return null;
  const count = typeof g.memberCount === "number" && Number.isFinite(g.memberCount) && g.memberCount > 0 ? Math.floor(g.memberCount) : 0;
  return { id: g.resourceName, name: name.slice(0, 200), memberCount: count };
}

// contactGroups.list の応答
export function parseContactGroups(data: unknown): ContactGroup[] {
  const list = (data as { contactGroups?: unknown } | null)?.contactGroups;
  if (!Array.isArray(list)) return [];
  const groups = list.slice(0, CONTACT_GROUPS_LIMIT).map(parseContactGroup).filter((g): g is ContactGroup => !!g);
  return sortContactGroups(groups);
}

// contactGroups.get（maxMembers 付き）の応答のメンバー。上限を超えるときは tooMany（宛先に入れない）
export function parseMemberIds(data: unknown, limit = CONTACT_GROUP_MEMBER_LIMIT): { ids: string[]; tooMany: boolean; total: number } {
  const d = data as { memberResourceNames?: unknown; memberCount?: unknown } | null;
  const ids = Array.isArray(d?.memberResourceNames) ? d.memberResourceNames.filter(isPersonResourceName) : [];
  const total = Math.max(ids.length, typeof d?.memberCount === "number" && Number.isFinite(d.memberCount) ? d.memberCount : 0);
  if (total > limit) return { ids: [], tooMany: true, total };
  return { ids: [...new Set(ids)], tooMany: false, total };
}

type Field = { value?: unknown; displayName?: unknown; metadata?: { primary?: unknown } };
const primaryFirst = (list: unknown): Field[] => {
  if (!Array.isArray(list)) return [];
  const fields = list.filter((f): f is Field => !!f && typeof f === "object");
  return [...fields.filter(f => f.metadata?.primary === true), ...fields.filter(f => f.metadata?.primary !== true)];
};

// People API の person。アドレスは主のもの（無ければ最初の形の正しいもの）を1つだけ使う（純正 Gmail でラベルを宛先に入れたときと同じ）
export function personFromPeople(raw: unknown): ContactPerson | null {
  if (!raw || typeof raw !== "object") return null;
  const p = raw as { resourceName?: unknown; names?: unknown; emailAddresses?: unknown };
  if (!isPersonResourceName(p.resourceName)) return null;
  const address = primaryFirst(p.emailAddresses).map(e => (typeof e.value === "string" ? e.value.trim() : "")).find(isValidRecipientAddress);
  if (!address) return null;
  const name = primaryFirst(p.names).map(n => (typeof n.displayName === "string" ? n.displayName.trim().replace(/[\r\n]+/g, " ") : "")).find(Boolean);
  return name ? { resourceName: p.resourceName, address, name: name.slice(0, 200) } : { resourceName: p.resourceName, address };
}

// people:batchGet の応答。アドレスの無い人の数も返す（画面で「〇人はアドレスが無いため入れませんでした」と伝える）
export function parseBatchPeople(data: unknown): { people: ContactPerson[]; noAddress: number } {
  const list = (data as { responses?: unknown } | null)?.responses;
  if (!Array.isArray(list)) return { people: [], noAddress: 0 };
  const people: ContactPerson[] = [];
  let noAddress = 0;
  for (const r of list) {
    const person = personFromPeople((r as { person?: unknown } | null)?.person);
    if (person) people.push(person); else noAddress++;
  }
  return { people, noAddress };
}

// people.connections.list の応答（編集画面の候補。アドレスの無い人は出さない）
export function parseConnections(data: unknown): ContactPerson[] {
  const list = (data as { connections?: unknown } | null)?.connections;
  if (!Array.isArray(list)) return [];
  return list.slice(0, CONTACT_CANDIDATES_LIMIT).map(personFromPeople).filter((p): p is ContactPerson => !!p);
}

// people:searchContacts の応答（アドレスの無い人は出さない）
export function parseSearchPeople(data: unknown): ContactPerson[] {
  const list = (data as { results?: unknown } | null)?.results;
  if (!Array.isArray(list)) return [];
  return list.slice(0, CONTACT_SEARCH_LIMIT).map(r => personFromPeople((r as { person?: unknown } | null)?.person)).filter((p): p is ContactPerson => !!p);
}

// 検索結果を、実際に送られる主のアドレスと名前に当たるものだけにする（主でないアドレスで見つかると、送られないのに候補に出て誤解を招くため）。
// 検索語は空白で分け、すべての語が「名前 アドレス」に含まれる人だけ（大文字小文字は区別しない）
export function filterByPrimary(people: readonly ContactPerson[], query: string): ContactPerson[] {
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean);
  if (words.length === 0) return [...people];
  return people.filter(p => {
    const hay = `${p.name || ""} ${p.address}`.toLowerCase();
    return words.every(w => hay.includes(w));
  });
}

// People API の失敗の分け方。scope は権限（contacts）に同意する前のアカウント（再ログインを促す）。
// apiDisabled は Google Cloud のプロジェクトで People API が有効になっていない（再ログインしても直らないので、再ログインを促さない）
export type PeopleFailure = "unauthorized" | "scope" | "apiDisabled" | "notFound" | "conflict" | "rejected" | "failed";
export function classifyPeopleFailure(status: number, body: unknown): PeopleFailure {
  if (status === 401) return "unauthorized";
  const err = (body as { error?: { status?: unknown; details?: { reason?: unknown }[] } } | null)?.error;
  const reason = gmailErrorReason(body);
  const details = Array.isArray(err?.details) ? err.details.map(d => d?.reason) : [];
  if (status === 403) {
    if (details.includes("SERVICE_DISABLED") || reason === "accessNotConfigured") return "apiDisabled";
    if (isRateLimitReason(reason)) return "failed";
    if (reason === "insufficientPermissions" || details.includes("ACCESS_TOKEN_SCOPE_INSUFFICIENT") || err?.status === "PERMISSION_DENIED") return "scope";
    return "rejected";
  }
  if (status === 404) return "notFound";
  if (status === 409) return "conflict";
  if (status === 400) return "rejected";
  return "failed";
}

// 作成画面：ラベルを選んだときに宛先の上限（MAX_RECIPIENTS）に収まるか。収まらなければラベルを選べなくする（2026-12-28 本人指示）。
// メンバーを読んであればまだ選んでいない人の数で、読んでいなければラベルの人数（多めに見積もる）で数える
export function contactGroupFits(selectedCount: number, members: readonly ContactPerson[] | undefined, memberCount: number, isSelected: (address: string) => boolean, myAddresses: readonly string[]): boolean {
  const adding = members ? membersToAdd(members, isSelected, myAddresses).length : Math.max(0, memberCount);
  return selectedCount + adding <= MAX_RECIPIENTS;
}

// 作成画面：ラベルのメンバーのうち、まだ選んでいない人（自分のアドレスとアドレスの重なりは除く）
export function membersToAdd(members: readonly ContactPerson[], isSelected: (address: string) => boolean, myAddresses: readonly string[]): ContactPerson[] {
  const mine = new Set(myAddresses.map(a => a.toLowerCase()));
  const seen = new Set<string>();
  const out: ContactPerson[] = [];
  for (const m of members) {
    const key = m.address.toLowerCase();
    if (!isValidRecipientAddress(m.address) || mine.has(key) || seen.has(key) || isSelected(m.address)) continue;
    seen.add(key);
    out.push(m);
  }
  return out;
}

// 作成画面のラベルのチェックの状態（メンバーを読み終えていなければ none）。全員選んでいれば all、一部なら some
export function contactGroupCheckState(members: readonly ContactPerson[] | undefined, isSelected: (address: string) => boolean, myAddresses: readonly string[]): CheckState {
  if (!members) return "none";
  const mine = new Set(myAddresses.map(a => a.toLowerCase()));
  const others = members.filter(m => !mine.has(m.address.toLowerCase()));
  if (others.length === 0) return "none";
  const n = others.filter(m => isSelected(m.address)).length;
  return n === 0 ? "none" : n === others.length ? "all" : "some";
}

// 設定のラベルの編集：人の見分け。連絡先にないアドレス（resourceName が空）はアドレス（小文字）で見分ける
export const personKey = (p: ContactPerson): string => p.resourceName || `address:${p.address.toLowerCase()}`;

// 設定のラベルの編集：メンバーの付け外しの差分（残す人と、足した人）。連絡先にないアドレスは addAddresses（連絡先を作ってから足す。
// すでにメンバーのアドレス・重なりは除き、上限 CONTACT_NEW_ADDRESS_MAX まで）
export function memberChanges(current: readonly ContactPerson[], keep: ReadonlySet<string>, added: readonly ContactPerson[]): { add: string[]; addAddresses: string[]; remove: string[] } {
  const now = new Set(current.map(m => m.resourceName));
  const nowAddr = new Set(current.map(m => m.address.toLowerCase()));
  const remove = current.filter(m => !keep.has(m.resourceName)).map(m => m.resourceName);
  const add = [...new Set(added.filter(m => m.resourceName).map(m => m.resourceName))].filter(r => !now.has(r));
  const addAddresses = [...new Set(added.filter(m => !m.resourceName).map(m => m.address.toLowerCase()))].filter(a => !nowAddr.has(a)).slice(0, CONTACT_NEW_ADDRESS_MAX);
  return { add, addAddresses, remove };
}

// 作成画面の「コンタクトのラベルに追加」（2026-12-21 本人指示）：選んだ宛先のアドレスを、連絡先のある人（resourceName。known の主のアドレスで照らす）と
// 連絡先の無いアドレス（連絡先を作ってから足す）に分ける。自分のアドレス・重なり・形の正しくないアドレスは除く
export function splitByContact(addresses: readonly string[], known: readonly ContactPerson[], myAddresses: readonly string[]): { add: string[]; addAddresses: string[] } {
  const mine = new Set(myAddresses.map(a => a.toLowerCase()));
  const byAddress = new Map<string, string>();
  for (const p of known) if (p.resourceName && !byAddress.has(p.address.toLowerCase())) byAddress.set(p.address.toLowerCase(), p.resourceName);
  const add: string[] = [];
  const addAddresses: string[] = [];
  const seen = new Set<string>();
  for (const raw of addresses) {
    const key = raw.trim().toLowerCase();
    if (!isValidRecipientAddress(key) || mine.has(key) || seen.has(key)) continue;
    seen.add(key);
    const rn = byAddress.get(key);
    if (rn) { if (!add.includes(rn)) add.push(rn); } else addAddresses.push(key);
  }
  return { add, addAddresses };
}

/** members:modify の結果から、追加・削除それぞれの失敗人数を数える。notFound は追加・削除対象の resourceName と照合し（どちらにも当たらないものは追加側）、cannotRemove は削除側、連絡先の作成失敗は追加側 */
export function countMemberFailures(data: { notFoundResourceNames?: unknown; canNotRemoveLastContactGroupResourceNames?: unknown } | null, add: string[], remove: string[], createFailed: number): { addFailed: number; removeFailed: number } {
  const names = (v: unknown) => new Set(Array.isArray(v) ? v.filter((x): x is string => typeof x === "string") : []);
  const addSet = new Set(add);
  const removeSet = new Set(remove);
  const cannot = names(data?.canNotRemoveLastContactGroupResourceNames);
  let addFailed = Math.max(0, createFailed);
  let removeFailed = cannot.size;
  for (const n of names(data?.notFoundResourceNames)) {
    if (cannot.has(n)) continue;
    if (!addSet.has(n) && removeSet.has(n)) removeFailed++;
    else addFailed++;
  }
  return { addFailed, removeFailed };
}
