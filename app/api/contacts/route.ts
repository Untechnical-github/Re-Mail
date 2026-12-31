// Google コンタクトのラベル（People API の連絡先グループ）の読み書き（README §9.11・§13.19。2026-12-21）。権限は contacts（googleScopes.ts）。
// - GET  ?kind=groups[&accountEmail=]：ラベルの一覧
// - GET  ?kind=members&group=contactGroups/x：ラベルのメンバー（アドレスのある人だけ。500人を超えるラベルは 400 TOO_MANY）
// - GET  ?kind=search&q=：連絡先の検索（ラベルにメンバーを足すとき。q が空なら検索の準備〔People API の warmup〕だけ）
// - POST { action: "create", name } / { action: "rename", group, name } / { action: "delete", group } / { action: "members", group, add, remove }
// 値はどこにも保存せず、ログにも出さない（名前・アドレスは個人情報。safeLog には処理名と HTTP ステータス・理由コードだけ）。
// 書き込みは送り直さない（作成は二重にできるため。画面は失敗を伝え、一覧を読み直して確かめる）
import { NextResponse } from "next/server";
import { auth } from "../../../auth";
import { resolveAccessToken } from "../../lib/serverAccessToken";
import { fetchWithRetry } from "../../lib/gmailFetch";
import { logError, logWarn } from "../../lib/safeLog";
import { isValidRecipientAddress } from "../../lib/composeRecipients";
import { gmailErrorReason } from "../../lib/sendVerify";
import {
  CONTACT_CANDIDATES_LIMIT, CONTACT_GROUP_MEMBER_LIMIT, CONTACT_GROUPS_LIMIT, CONTACT_NEW_ADDRESS_MAX, CONTACT_SEARCH_LIMIT, CONTACT_SEARCH_QUERY_MAX, PEOPLE_BATCH_SIZE,
  classifyPeopleFailure, cleanContactGroupName, isContactGroupId, isPersonResourceName, parseBatchPeople, parseContactGroup, parseContactGroups,
  countMemberFailures, filterByPrimary, parseConnections, parseMemberIds, parseSearchPeople, personFromPeople, type ContactPerson,
} from "../../lib/contactGroups";

const BASE = "https://people.googleapis.com/v1";
const PERSON_FIELDS = "names,emailAddresses";

async function sessionToken(accountEmail: string | null): Promise<{ token: string } | { res: NextResponse }> {
  const session = await auth();
  if (!session || !session.user?.email || session.error === "RefreshAccessTokenError") {
    return { res: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
  }
  try {
    const token = await resolveAccessToken(session, accountEmail);
    if (!token) return { res: NextResponse.json({ error: "Unauthorized" }, { status: 401 }) };
    return { token };
  } catch (e) {
    logError("token.resolve", {}, e);
    return { res: NextResponse.json({ error: "Internal Server Error" }, { status: 500 }) };
  }
}

// People API の失敗を画面向けの形にする（extra は失敗した段階など。401 は再ログイン、権限不足は SCOPE_MISSING、People API が無効なら API_DISABLED）
async function failure(name: string, res: Response, extra: Record<string, string> = {}): Promise<NextResponse> {
  const body = await res.json().catch(() => null);
  const kind = classifyPeopleFailure(res.status, body);
  if (kind === "unauthorized") return NextResponse.json({ error: "Unauthorized", ...extra }, { status: 401 });
  if (kind === "scope") return NextResponse.json({ error: "SCOPE_MISSING", ...extra }, { status: 403 });
  logWarn(name, { status: res.status, reason: gmailErrorReason(body) });
  if (kind === "apiDisabled") return NextResponse.json({ error: "API_DISABLED", ...extra }, { status: 503 });
  if (kind === "notFound") return NextResponse.json({ error: "NOT_FOUND", ...extra }, { status: 404 });
  if (kind === "conflict") return NextResponse.json({ error: "CONFLICT", ...extra }, { status: 409 });
  if (kind === "rejected") return NextResponse.json({ error: "REJECTED", ...extra }, { status: 400 });
  return NextResponse.json({ error: "FAILED", ...extra }, { status: 502 });
}

export async function GET(request: Request) {
  const { searchParams } = new URL(request.url);
  const got = await sessionToken(searchParams.get("accountEmail"));
  if ("res" in got) return got.res;
  const headers = { Authorization: `Bearer ${got.token}` };
  const kind = searchParams.get("kind");
  try {
    if (kind === "groups") {
      const res = await fetchWithRetry(`${BASE}/contactGroups?pageSize=${CONTACT_GROUPS_LIMIT}&groupFields=name,groupType,memberCount`, { headers });
      if (!res.ok) return failure("contacts.groups.list", res);
      return NextResponse.json({ groups: parseContactGroups(await res.json()) });
    }
    if (kind === "members") {
      const group = searchParams.get("group");
      if (!isContactGroupId(group)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
      // 上限より1人多く取り、超えていれば宛先に入れない（途中までだけ入れると、全員に送ったつもりで漏れるため）
      const res = await fetchWithRetry(`${BASE}/${group}?maxMembers=${CONTACT_GROUP_MEMBER_LIMIT + 1}&groupFields=name,memberCount`, { headers });
      if (!res.ok) return failure("contacts.members.group", res);
      const ids = parseMemberIds(await res.json());
      if (ids.tooMany) return NextResponse.json({ error: "TOO_MANY", count: ids.total }, { status: 400 });
      const people: ContactPerson[] = [];
      let noAddress = 0;
      for (let i = 0; i < ids.ids.length; i += PEOPLE_BATCH_SIZE) {
        const q = ids.ids.slice(i, i + PEOPLE_BATCH_SIZE).map(r => `resourceNames=${encodeURIComponent(r)}`).join("&");
        const r = await fetchWithRetry(`${BASE}/people:batchGet?${q}&personFields=${PERSON_FIELDS}`, { headers });
        if (!r.ok) return failure("contacts.members.people", r);
        const parsed = parseBatchPeople(await r.json());
        people.push(...parsed.people);
        noAddress += parsed.noAddress;
      }
      return NextResponse.json({ members: people, noAddress });
    }
    if (kind === "candidates") {
      // 編集画面の候補（検索語が空のとき）。最近変えた連絡先から30件
      const res = await fetchWithRetry(`${BASE}/people/me/connections?pageSize=${CONTACT_CANDIDATES_LIMIT}&sortOrder=LAST_MODIFIED_DESCENDING&personFields=${PERSON_FIELDS}`, { headers });
      if (!res.ok) return failure("contacts.candidates", res);
      return NextResponse.json({ people: parseConnections(await res.json()) });
    }
    if (kind === "search") {
      const q = (searchParams.get("q") || "").trim().slice(0, CONTACT_SEARCH_QUERY_MAX);
      // 空の検索は People API の検索の準備（warmup。最初の検索の前に送るよう求められている）。結果は返さない
      const res = await fetchWithRetry(`${BASE}/people:searchContacts?query=${encodeURIComponent(q)}&pageSize=${CONTACT_SEARCH_LIMIT}&readMask=${PERSON_FIELDS}`, { headers });
      if (!res.ok) return failure("contacts.search", res);
      return NextResponse.json({ people: q ? filterByPrimary(parseSearchPeople(await res.json()), q) : [] });
    }
  } catch (e) {
    logError("contacts.get", {}, e);
    return NextResponse.json({ error: "FAILED" }, { status: 500 });
  }
  return NextResponse.json({ error: "Invalid request" }, { status: 400 });
}

const personList = (v: unknown): string[] | null => {
  if (v === undefined) return [];
  if (!Array.isArray(v) || v.length > CONTACT_GROUP_MEMBER_LIMIT || !v.every(isPersonResourceName)) return null;
  return [...new Set(v)];
};

export async function POST(request: Request) {
  let body: Record<string, unknown>;
  try {
    const raw = await request.json();
    if (!raw || typeof raw !== "object") return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    body = raw as Record<string, unknown>;
  } catch {
    return NextResponse.json({ error: "Invalid request" }, { status: 400 });
  }
  const got = await sessionToken(typeof body.accountEmail === "string" ? body.accountEmail : null);
  if ("res" in got) return got.res;
  const headers = { Authorization: `Bearer ${got.token}`, "Content-Type": "application/json" };
  try {
    if (body.action === "create") {
      const name = cleanContactGroupName(body.name);
      if (!name) return NextResponse.json({ error: "INVALID_NAME" }, { status: 400 });
      const res = await fetch(`${BASE}/contactGroups`, { method: "POST", headers, body: JSON.stringify({ contactGroup: { name } }) });
      if (!res.ok) return failure("contacts.groups.create", res);
      const group = parseContactGroup(await res.json());
      return group ? NextResponse.json({ group }) : NextResponse.json({ error: "FAILED" }, { status: 502 });
    }
    const group = body.group;
    if (!isContactGroupId(group)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
    if (body.action === "rename") {
      const name = cleanContactGroupName(body.name);
      if (!name) return NextResponse.json({ error: "INVALID_NAME" }, { status: 400 });
      // 名前の変更には今の etag が要るので、先に読む
      const cur = await fetchWithRetry(`${BASE}/${group}?groupFields=name`, { headers: { Authorization: headers.Authorization } });
      if (!cur.ok) return failure("contacts.groups.get", cur);
      const etag = ((await cur.json()) as { etag?: unknown }).etag;
      const res = await fetch(`${BASE}/${group}`, { method: "PUT", headers, body: JSON.stringify({ contactGroup: { name, ...(typeof etag === "string" ? { etag } : {}) }, updateGroupFields: "name", readGroupFields: "name,groupType,memberCount" }) });
      if (!res.ok) return failure("contacts.groups.rename", res);
      const updated = parseContactGroup(await res.json());
      return updated ? NextResponse.json({ group: updated }) : NextResponse.json({ error: "FAILED" }, { status: 502 });
    }
    if (body.action === "delete") {
      // 連絡先そのものは消さない（ラベルだけを消す。純正の Google コンタクトの「ラベルのみを削除」と同じ）
      const res = await fetch(`${BASE}/${group}?deleteContacts=false`, { method: "DELETE", headers: { Authorization: headers.Authorization } });
      if (!res.ok) return failure("contacts.groups.delete", res);
      return NextResponse.json({ ok: true });
    }
    if (body.action === "members") {
      const add = personList(body.add);
      const remove = personList(body.remove);
      // 連絡先にないアドレス：連絡先を作ってから足す（作るのは送り直さない。作った連絡先は名前なし・アドレスだけ）
      const addrs = body.addAddresses === undefined ? [] : body.addAddresses;
      if (!Array.isArray(addrs) || addrs.length > CONTACT_NEW_ADDRESS_MAX || !addrs.every(isValidRecipientAddress)) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
      if (!add || !remove || add.length + remove.length + addrs.length === 0) return NextResponse.json({ error: "Invalid request" }, { status: 400 });
      let createFailed = 0;
      let lastCreate: Response | null = null;
      const newAddresses = [...new Set(addrs.map(a => a.toLowerCase()))];
      let created = 0;
      for (const address of newAddresses) {
        const c = await fetch(`${BASE}/people:createContact?personFields=${PERSON_FIELDS}`, { method: "POST", headers, body: JSON.stringify({ emailAddresses: [{ value: address }] }) });
        const person = c.ok ? personFromPeople(await c.json().catch(() => null)) : null;
        if (person) { add.push(person.resourceName); created++; continue; }
        createFailed = newAddresses.length - created;
        lastCreate = c;
        break;
      }
      if (lastCreate && add.length + remove.length === 0) return failure("contacts.create", lastCreate, { stage: "create" });
      if (add.length + remove.length === 0) return NextResponse.json({ addFailed: createFailed, removeFailed: 0 });
      const res = await fetch(`${BASE}/${group}/members:modify`, { method: "POST", headers, body: JSON.stringify({ resourceNamesToAdd: add, resourceNamesToRemove: remove }) });
      if (!res.ok) return failure("contacts.members.modify", res);
      const data = (await res.json().catch(() => null)) as { notFoundResourceNames?: unknown; canNotRemoveLastContactGroupResourceNames?: unknown } | null;
      return NextResponse.json(countMemberFailures(data, add, remove, createFailed));
    }
  } catch (e) {
    logError("contacts.post", {}, e);
    return NextResponse.json({ error: "FAILED" }, { status: 500 });
  }
  return NextResponse.json({ error: "Invalid request" }, { status: 400 });
}
