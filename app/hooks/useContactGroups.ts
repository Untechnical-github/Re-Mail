// Google コンタクトのラベル（連絡先グループ）をグループとして使う（README §13.19。2026-12-21）。
// ラベルの一覧は、起動時に裏で（優先度 low）1回と、設定のコンタクトのラベルの画面・作成画面・宛先の画面を開いたときに読む（種類タブに出すため。2026-12-21）。
// メンバーはラベルを選んだとき・編集を開いたとき・そのラベルの種類タブを開いたときに読む。
// 値はメモリにだけ持つ（Google が正。端末にも D1 にも置かない）。権限（contacts）に同意する前のアカウントは "scope" にして再ログインを促し、
// ほかの機能・ほかのアカウントは止めない。書き込みは送り直さない（失敗・結果が分からないときは一覧を読み直して確かめる）
import { fetchUntilLoaded, loadFailed } from "../lib/loadRetry";
import { useRef, useState } from "react";
import type { Session } from "next-auth";
import { gatedFetch, type GatePriority } from "../lib/requestGate";
import { logWarn } from "../lib/safeLog";
import { CONTACTS_UNAVAILABLE } from "../lib/noticeText";
import { findGroupByName, groupRenamed, groupDeleted, membersChanged } from "../lib/writeVerify";
import { CONTACT_GROUP_MEMBER_LIMIT, cleanContactGroupName, sortContactGroups, type ContactGroup, type ContactPerson } from "../lib/contactGroups";

export type ContactGroupsStatus = "loading" | "ok" | "scope" | "reauth" | "apiDisabled" | "error";
export type AccountContactGroups = { status: ContactGroupsStatus; groups: ContactGroup[] };
// retryable：同じ操作をもう一度行えば通るかもしれない失敗（トーストに「再試行」を付ける。名前・人数の上限・ラベルが無い・People API が無効は付けない）
export type ContactMembersResult = { ok: true; members: ContactPerson[]; noAddress: number } | { ok: false; message: string; retryable?: boolean };
export type ContactGroupResult = { ok: true; group?: ContactGroup } | { ok: false; message: string; retryable?: boolean };
export type ContactSearchResult = { ok: true; people: ContactPerson[] } | { ok: false; message: string };

type ApiResult = { ok: boolean; status: number; data: Record<string, unknown> | null };
const statusOf = (r: ApiResult): ContactGroupsStatus =>
  r.status === 401 ? "reauth" : r.status === 403 && r.data?.error === "SCOPE_MISSING" ? "scope" : r.data?.error === "API_DISABLED" ? "apiDisabled" : "error";
// 失敗の文（次の行動を添える）
// 読み込みの失敗の文（取り直しても読めなかったとき）。ログイン切れ・権限なしは空（ログイン画面で案内する）、People API が無効なら取り直しても直らないのでそう伝える
const loadFailureMessage = (r: ApiResult, target: string): string =>
  r.data?.error === "API_DISABLED" || r.status === 401 || (r.status === 403 && r.data?.error === "SCOPE_MISSING") ? failureMessage(r, "読め") : loadFailed(target);
// もう一度行っても同じ結果になる失敗か（API が無効・名前が重なる・使えない名前・ラベルが無い・人数の上限）
const retryableFailure = (r: ApiResult): boolean =>
  !["API_DISABLED", "CONFLICT", "INVALID_NAME", "NOT_FOUND", "TOO_MANY"].includes(String(r.data?.error ?? ""));
// 書き込みの結果が分からないときは読み直して確かめ、済んでいなければこの文（lib/writeVerify.ts）
const failureMessage = (r: ApiResult, doing: string): string => {
  // ログイン切れ・権限なしは文を出さない（noteFailure がログイン画面で案内する。2026-12-27 本人指示）
  if (r.status === 401 || (r.status === 403 && r.data?.error === "SCOPE_MISSING")) return "";
  if (r.data?.error === "API_DISABLED") return CONTACTS_UNAVAILABLE;
  if (r.data?.error === "CONFLICT") return "同じ名前のラベルがすでにあります";
  if (r.data?.error === "INVALID_NAME") return "この名前は使えません";
  if (r.data?.error === "NOT_FOUND") return "このラベルが見つかりません";
  if (r.data?.error === "TOO_MANY") return `ラベルは${CONTACT_GROUP_MEMBER_LIMIT}人までです`;
  return `${doing}ませんでした`;
};

export function useContactGroups({ session, onRelogin }: {
  session: Session | null;
  // ログイン切れ（401）・権限なし（SCOPE_MISSING）のとき。ログイン画面で案内する（useMailApp.ts の requestRelogin）
  onRelogin: (account: string, reason: "expired" | "scope") => void;
}) {
  const me = session?.user?.email || "";
  const acct = (account: string) => (account && account !== me ? `&accountEmail=${encodeURIComponent(account)}` : "");
  const [byAccount, setByAccount] = useState<Record<string, AccountContactGroups>>({});
  // 読み終えたラベルのメンバー（キーは「アカウント ラベルのID」）。作成画面のチェックの状態に使う
  const [members, setMembers] = useState<Record<string, ContactPerson[]>>({});
  const loadingRef = useRef(new Set<string>());
  const scopeMissingRef = useRef(new Set<string>());
  const memberKey = (account: string, groupId: string) => `${account.toLowerCase()} ${groupId}`;

  const get = async (query: string, priority: GatePriority = "normal"): Promise<ApiResult> => {
    try {
      // 読み込みは読めるまで少しあけて取り直す（lib/loadRetry.ts。通信できなければ null）
      const res = await fetchUntilLoaded(() => gatedFetch(`/api/contacts?${query}`, { cache: "no-store" }, priority));
      if (!res) throw new Error("offline");
      return { ok: res.ok, status: res.status, data: (await res.json().catch(() => null)) as Record<string, unknown> | null };
    } catch (e) {
      logWarn("contacts.get", {}, e);
      return { ok: false, status: 0, data: null };
    }
  };
  const post = async (account: string, body: Record<string, unknown>): Promise<ApiResult> => {
    try {
      const res = await fetch("/api/contacts", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ ...body, accountEmail: account }) });
      return { ok: res.ok, status: res.status, data: (await res.json().catch(() => null)) as Record<string, unknown> | null };
    } catch (e) {
      logWarn("contacts.post", {}, e);
      return { ok: false, status: 0, data: null };
    }
  };
  // 権限が無いと分かったアカウントは、ページを読み直すまで "scope" のまま（一覧の表示はそのまま）
  const noteFailure = (account: string, r: ApiResult) => {
    const st = statusOf(r);
    if (st === "scope" || st === "reauth") onRelogin(account, st === "scope" ? "scope" : "expired");
    if (st === "scope") {
      scopeMissingRef.current.add(account.toLowerCase());
      setByAccount(prev => ({ ...prev, [account]: { status: "scope", groups: prev[account]?.groups || [] } }));
    } else if (st === "reauth" || st === "apiDisabled") {
      setByAccount(prev => ({ ...prev, [account]: { status: st, groups: prev[account]?.groups || [] } }));
    }
  };
  const setGroups = (account: string, f: (groups: ContactGroup[]) => ContactGroup[]) =>
    setByAccount(prev => ({ ...prev, [account]: { status: prev[account]?.status || "ok", groups: sortContactGroups(f(prev[account]?.groups || [])) } }));

  // priority は起動時の裏の読み込みだけ low（最初の表示のメールの取得を待たせない）
  // 読めた一覧を返す（読めなかった・読み込み中なら null）。force は書き込みの結果を確かめるとき（読み込み中でも読み直す）
  const loadContactGroups = async (account: string, priority: GatePriority = "normal", force = false): Promise<ContactGroup[] | null> => {
    const key = account.toLowerCase();
    if (!account || (!force && loadingRef.current.has(key))) return null;
    loadingRef.current.add(key);
    setByAccount(prev => ({ ...prev, [account]: { status: "loading", groups: prev[account]?.groups || [] } }));
    const r = await get(`kind=groups${acct(account)}`, priority);
    loadingRef.current.delete(key);
    const groups = Array.isArray(r.data?.groups) ? (r.data.groups as ContactGroup[]) : null;
    if (r.ok && groups) {
      setByAccount(prev => ({ ...prev, [account]: { status: scopeMissingRef.current.has(key) ? "scope" : "ok", groups } }));
      return groups;
    }
    logWarn("contacts.groups.load", { status: r.status });
    if (statusOf(r) === "scope") scopeMissingRef.current.add(key);
    // 読めなかったときは、前に読めた一覧を残す
    setByAccount(prev => ({ ...prev, [account]: { status: statusOf(r), groups: prev[account]?.groups || [] } }));
    return null;
  };

  // ラベルのメンバー（アドレスのある人だけ）。force でなければ読み終えた分をそのまま返す
  const loadContactMembers = async (account: string, groupId: string, force = false): Promise<ContactMembersResult> => {
    const key = memberKey(account, groupId);
    if (!force && members[key]) return { ok: true, members: members[key], noAddress: 0 };
    const r = await get(`kind=members&group=${encodeURIComponent(groupId)}${acct(account)}`);
    if (r.ok && Array.isArray(r.data?.members)) {
      const list = r.data.members as ContactPerson[];
      setMembers(prev => ({ ...prev, [key]: list }));
      return { ok: true, members: list, noAddress: typeof r.data.noAddress === "number" ? r.data.noAddress : 0 };
    }
    logWarn("contacts.members.load", { status: r.status });
    noteFailure(account, r);
    if (r.status === 404) void loadContactGroups(account);
    return { ok: false, message: loadFailureMessage(r, "メンバー"), retryable: retryableFailure(r) };
  };

  // 連絡先の検索（ラベルにメンバーを足すとき）。空の検索は People API の検索の準備だけ
  const searchContacts = async (account: string, query: string): Promise<ContactSearchResult> => {
    const r = await get(`kind=search&q=${encodeURIComponent(query)}${acct(account)}`);
    if (r.ok && Array.isArray(r.data?.people)) return { ok: true, people: r.data.people as ContactPerson[] };
    logWarn("contacts.search", { status: r.status });
    noteFailure(account, r);
    return { ok: false, message: failureMessage(r, "連絡先を検索でき") };
  };

  // 編集画面の候補（検索語が空のとき）。最近変えた連絡先から
  const loadContactCandidates = async (account: string): Promise<ContactSearchResult> => {
    const r = await get(`kind=candidates${acct(account)}`);
    if (r.ok && Array.isArray(r.data?.people)) return { ok: true, people: r.data.people as ContactPerson[] };
    logWarn("contacts.candidates", { status: r.status });
    noteFailure(account, r);
    return { ok: false, message: loadFailureMessage(r, "連絡先") };
  };

  const createContactGroup = async (account: string, rawName: string): Promise<ContactGroupResult> => {
    const name = cleanContactGroupName(rawName);
    if (!name) return { ok: false, message: failureMessage({ ok: false, status: 400, data: { error: "INVALID_NAME" } }, "") };
    const r = await post(account, { action: "create", name });
    const group = r.data?.group as ContactGroup | undefined;
    if (r.ok && group) {
      setGroups(account, gs => [...gs.filter(g => g.id !== group.id), group]);
      return { ok: true, group };
    }
    logWarn("contacts.groups.create", { status: r.status });
    noteFailure(account, r);
    // 作れたか分からないときは一覧を読み直して確かめる（作れていればそれを使う。送り直さない）
    // 作れたのにラベルが返らなかったときも同じ
    if (r.ok || r.status === 0 || r.status >= 500) {
      const found = findGroupByName((await loadContactGroups(account, "normal", true)) || [], name);
      if (found) return { ok: true, group: found };
    }
    return { ok: false, message: failureMessage(r, "ラベルを作れ") };
  };

  const renameContactGroup = async (account: string, groupId: string, rawName: string): Promise<ContactGroupResult> => {
    const name = cleanContactGroupName(rawName);
    if (!name) return { ok: false, message: failureMessage({ ok: false, status: 400, data: { error: "INVALID_NAME" } }, "") };
    const r = await post(account, { action: "rename", group: groupId, name });
    const group = r.data?.group as ContactGroup | undefined;
    if (r.ok && group) {
      setGroups(account, gs => gs.map(g => (g.id === groupId ? { ...g, name: group.name } : g)));
      return { ok: true, group };
    }
    logWarn("contacts.groups.rename", { status: r.status });
    noteFailure(account, r);
    if (r.status === 0) {
      // 変えられたか分からない：一覧を読み直して確かめる
      const renamed = groupRenamed((await loadContactGroups(account, "normal", true)) || [], groupId, name);
      if (renamed) return { ok: true, group: renamed };
    } else if (r.status !== 401 && r.status !== 403) void loadContactGroups(account);
    return { ok: false, message: failureMessage(r, "ラベルの名前を変えられ") };
  };

  const deleteContactGroup = async (account: string, groupId: string): Promise<ContactGroupResult> => {
    const r = await post(account, { action: "delete", group: groupId });
    if (r.ok || r.status === 404) {
      setGroups(account, gs => gs.filter(g => g.id !== groupId));
      setMembers(prev => { const next = { ...prev }; delete next[memberKey(account, groupId)]; return next; });
      return { ok: true };
    }
    logWarn("contacts.groups.delete", { status: r.status });
    noteFailure(account, r);
    if (r.status === 0) {
      // 消せたか分からない：一覧を読み直して確かめる（読み直せなければ失敗として伝える）
      const groups = await loadContactGroups(account, "normal", true);
      if (groups && groupDeleted(groups, groupId)) {
        setMembers(prev => { const next = { ...prev }; delete next[memberKey(account, groupId)]; return next; });
        return { ok: true };
      }
    }
    return { ok: false, message: failureMessage(r, "ラベルを削除でき"), retryable: retryableFailure(r) };
  };

  // メンバーの付け外し。終わったらメンバーと人数を読み直す（付け外しできなかった人があれば数を返す）
  const modifyContactMembers = async (account: string, groupId: string, add: string[], remove: string[], addAddresses: string[] = []): Promise<ContactGroupResult & { skipped?: number }> => {
    if (add.length + remove.length + addAddresses.length === 0) return { ok: true };
    const r = await post(account, { action: "members", group: groupId, add, remove, addAddresses });
    if (r.ok) {
      const num = (v: unknown) => (typeof v === "number" ? v : 0);
      const skipped = num(r.data?.notFound) + num(r.data?.cannotRemove) + num(r.data?.createFailed);
      await loadContactMembers(account, groupId, true);
      void loadContactGroups(account);
      return { ok: true, skipped };
    }
    logWarn("contacts.members.modify", { status: r.status });
    noteFailure(account, r);
    if (r.status === 0) {
      // 変えられたか分からない：メンバーを読み直して確かめる（読み直せなければ失敗として伝える）
      const now = await loadContactMembers(account, groupId, true);
      if (now.ok && membersChanged(now.members, add, remove, addAddresses)) {
        void loadContactGroups(account);
        return { ok: true, skipped: 0 };
      }
    } else if (r.status !== 401 && r.status !== 403) void loadContactMembers(account, groupId, true);
    return { ok: false, message: failureMessage(r, addAddresses.length ? "連絡先を作って足せ" : "メンバーを変えられ") };
  };

  return {
    contactGroupsByAccount: byAccount, contactMembers: members, contactMemberKey: memberKey,
    loadContactGroups, loadContactMembers, searchContacts, loadContactCandidates, createContactGroup, renameContactGroup, deleteContactGroup, modifyContactMembers,
  };
}
