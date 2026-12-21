// Google コンタクトのラベル（連絡先グループ）をグループとして使う（README §13.19。2026-12-21）。
// ラベルの一覧は、起動時に裏で（優先度 low）1回と、設定のコンタクトのラベルの画面・作成画面・送信先の画面を開いたときに読む（種類タブに出すため。2026-12-21）。
// メンバーはラベルを選んだとき・編集を開いたとき・そのラベルの種類タブを開いたときに読む。
// 値はメモリにだけ持つ（Google が正。端末にも D1 にも置かない）。権限（contacts）に同意する前のアカウントは "scope" にして再ログインを促し、
// ほかの機能・ほかのアカウントは止めない。書き込みは送り直さない（失敗・結果が分からないときは一覧を読み直して確かめる）
import { useRef, useState } from "react";
import type { Session } from "next-auth";
import { gatedFetch, type GatePriority } from "../lib/requestGate";
import { logWarn } from "../lib/safeLog";
import { CONTACT_GROUP_MEMBER_LIMIT, cleanContactGroupName, sortContactGroups, type ContactGroup, type ContactPerson } from "../lib/contactGroups";

export type ContactGroupsStatus = "loading" | "ok" | "scope" | "reauth" | "apiDisabled" | "error";
export type AccountContactGroups = { status: ContactGroupsStatus; groups: ContactGroup[] };
export type ContactMembersResult = { ok: true; members: ContactPerson[]; noAddress: number } | { ok: false; message: string };
export type ContactGroupResult = { ok: true; group?: ContactGroup } | { ok: false; message: string };
export type ContactSearchResult = { ok: true; people: ContactPerson[] } | { ok: false; message: string };

type ApiResult = { ok: boolean; status: number; data: Record<string, unknown> | null };
const statusOf = (r: ApiResult): ContactGroupsStatus =>
  r.status === 401 ? "reauth" : r.status === 403 && r.data?.error === "SCOPE_MISSING" ? "scope" : r.data?.error === "API_DISABLED" ? "apiDisabled" : "error";
// 失敗の文（次の行動を添える）
const failureMessage = (r: ApiResult, doing: string): string => {
  if (r.status === 401) return `ログインが切れているため、${doing}ませんでした。設定のアカウントから再ログインしてから、もう一度お試しください。`;
  if (r.status === 403 && r.data?.error === "SCOPE_MISSING") return `Google コンタクトの権限にまだ同意していないため、${doing}ませんでした。設定のアカウントの「コンタクトのラベル」から再ログインしてください。`;
  if (r.data?.error === "API_DISABLED") return `Google コンタクト（People API）が使えない設定のため、${doing}ませんでした。管理者に People API を有効にしてもらってください。`;
  if (r.data?.error === "CONFLICT") return "同じ名前のラベルがすでにあります。別の名前にしてください。";
  if (r.data?.error === "INVALID_NAME") return `ラベルの名前を確かめてください（空・改行・長すぎる名前は使えません）。`;
  if (r.data?.error === "NOT_FOUND") return "このラベルが見つかりませんでした。一覧を読み直したので、確かめてもう一度お試しください。";
  if (r.data?.error === "TOO_MANY") return `このラベルは${CONTACT_GROUP_MEMBER_LIMIT}人を超えるため、Re:Mail では扱えません（1通の送信先は${CONTACT_GROUP_MEMBER_LIMIT}件まで）。純正の Google コンタクト・Gmail でお使いください。`;
  if (r.status === 0) return `${doing}たか確かめられませんでした。通信を確かめて、もう一度お試しください。`;
  return `${doing}ませんでした。時間をおいてもう一度お試しいただくか、純正の Google コンタクトでお試しください。`;
};

export function useContactGroups({ session }: { session: Session | null }) {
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
      const res = await gatedFetch(`/api/contacts?${query}`, { cache: "no-store" }, priority);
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
  const loadContactGroups = async (account: string, priority: GatePriority = "normal"): Promise<void> => {
    const key = account.toLowerCase();
    if (!account || loadingRef.current.has(key)) return;
    loadingRef.current.add(key);
    setByAccount(prev => ({ ...prev, [account]: { status: "loading", groups: prev[account]?.groups || [] } }));
    const r = await get(`kind=groups${acct(account)}`, priority);
    loadingRef.current.delete(key);
    const groups = Array.isArray(r.data?.groups) ? (r.data.groups as ContactGroup[]) : null;
    if (r.ok && groups) {
      setByAccount(prev => ({ ...prev, [account]: { status: scopeMissingRef.current.has(key) ? "scope" : "ok", groups } }));
      return;
    }
    logWarn("contacts.groups.load", { status: r.status });
    if (statusOf(r) === "scope") scopeMissingRef.current.add(key);
    // 読めなかったときは、前に読めた一覧を残す
    setByAccount(prev => ({ ...prev, [account]: { status: statusOf(r), groups: prev[account]?.groups || [] } }));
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
    return { ok: false, message: failureMessage(r, "ラベルのメンバーを読め") };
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
    return { ok: false, message: failureMessage(r, "連絡先を読め") };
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
    // 作れたか分からないときは一覧を読み直す（作れていれば一覧に出る。送り直さない）
    if (r.status === 0 || r.status >= 500) void loadContactGroups(account);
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
    if (r.status !== 401 && r.status !== 403) void loadContactGroups(account);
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
    if (r.status === 0) void loadContactGroups(account);
    return { ok: false, message: failureMessage(r, "ラベルを削除でき") };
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
    if (r.status !== 401 && r.status !== 403) void loadContactMembers(account, groupId, true);
    return { ok: false, message: failureMessage(r, addAddresses.length ? "連絡先を作って足せ" : "メンバーを変えられ") };
  };

  return {
    contactGroupsByAccount: byAccount, contactMembers: members, contactMemberKey: memberKey,
    loadContactGroups, loadContactMembers, searchContacts, loadContactCandidates, createContactGroup, renameContactGroup, deleteContactGroup, modifyContactMembers,
  };
}
