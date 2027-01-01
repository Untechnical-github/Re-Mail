import { describe, it, expect } from "vitest";
import {
  CONTACT_GROUP_MEMBER_LIMIT, CONTACT_GROUP_NAME_MAX, CONTACT_SEARCH_LIMIT, classifyPeopleFailure, cleanContactGroupName, contactGroupNameTaken, contactGroupCheckState,
  CONTACT_CANDIDATES_LIMIT, CONTACT_NEW_ADDRESS_MAX, isContactGroupId, isPersonResourceName, memberChanges, filterByPrimary, parseConnections, personKey, membersToAdd, contactGroupFits, parseBatchPeople, parseContactGroups, parseMemberIds, parseSearchPeople,
  personFromPeople, splitByContact, type ContactPerson,
} from "./contactGroups";
import { GOOGLE_OAUTH_SCOPE } from "./googleScopes";

const person = (id: string, address: string, name?: string): ContactPerson => (name ? { resourceName: `people/${id}`, address, name } : { resourceName: `people/${id}`, address });

describe("権限", () => {
  it("コンタクトの読み書き（contacts）・カレンダーの予定の読み書き（calendar.events）・カレンダーの一覧の読み取り（calendar.readonly）・Picker で選んだドライブのファイル（drive.file）を求める。ほかの権限はそのまま", () => {
    expect(GOOGLE_OAUTH_SCOPE.split(" ")).toEqual([
      "openid", "email", "profile", "https://www.googleapis.com/auth/gmail.modify", "https://www.googleapis.com/auth/gmail.settings.basic", "https://www.googleapis.com/auth/contacts",
      "https://www.googleapis.com/auth/calendar.events", "https://www.googleapis.com/auth/calendar.readonly",
      "https://www.googleapis.com/auth/drive.file",
    ]);
  });
});

describe("ID の形", () => {
  it("URL のパスに入るので、決まった形だけを通す", () => {
    expect(isContactGroupId("contactGroups/abc_123-X")).toBe(true);
    expect(isContactGroupId("contactGroups/../people")).toBe(false);
    expect(isContactGroupId("contactGroups/")).toBe(false);
    expect(isContactGroupId(`contactGroups/${"a".repeat(64)}`)).toBe(true);
    expect(isContactGroupId(`contactGroups/${"a".repeat(65)}`)).toBe(false);
    expect(isContactGroupId(1)).toBe(false);
    expect(isPersonResourceName("people/c123")).toBe(true);
    expect(isPersonResourceName("people/c1?x=1")).toBe(false);
    expect(isPersonResourceName("contactGroups/a")).toBe(false);
  });
});

describe("ラベルの名前", () => {
  it("前後の空白を除き、空・改行・長すぎるものは使わない（境界値）", () => {
    expect(cleanContactGroupName("  家族 ")).toBe("家族");
    expect(cleanContactGroupName("   ")).toBeNull();
    expect(cleanContactGroupName("a\nb")).toBeNull();
    expect(cleanContactGroupName(1)).toBeNull();
    expect(cleanContactGroupName("あ".repeat(CONTACT_GROUP_NAME_MAX))).toBe("あ".repeat(CONTACT_GROUP_NAME_MAX));
    expect(cleanContactGroupName("あ".repeat(CONTACT_GROUP_NAME_MAX + 1))).toBeNull();
  });
  it("同じ名前のラベルがほかにあるか（大文字・小文字・前後の空白は同じ。自分自身は除く）", () => {
    const groups = [{ id: "contactGroups/a", name: "Family", memberCount: 1 }, { id: "contactGroups/b", name: "仕事", memberCount: 0 }];
    expect(contactGroupNameTaken(groups, " family ")).toBe(true);
    expect(contactGroupNameTaken(groups, "仕事")).toBe(true);
    expect(contactGroupNameTaken(groups, "仕事2")).toBe(false);
    expect(contactGroupNameTaken(groups, "FAMILY", "contactGroups/a")).toBe(false);
    expect(contactGroupNameTaken(groups, "  ")).toBe(false);
    expect(contactGroupNameTaken([], "家族")).toBe(false);
  });
});

describe("ラベルの一覧", () => {
  it("ユーザーが作ったラベルだけを名前の順に。システムのもの・形の違うものは除く", () => {
    const groups = parseContactGroups({ contactGroups: [
      { resourceName: "contactGroups/myContacts", groupType: "SYSTEM_CONTACT_GROUP", name: "myContacts", formattedName: "マイコンタクト", memberCount: 10 },
      { resourceName: "contactGroups/b", groupType: "USER_CONTACT_GROUP", name: "仕事", memberCount: 3 },
      { resourceName: "contactGroups/a", groupType: "USER_CONTACT_GROUP", name: "家族" },
      { resourceName: "bad", groupType: "USER_CONTACT_GROUP", name: "x" },
      { resourceName: "contactGroups/c", groupType: "USER_CONTACT_GROUP", name: "" },
      null,
    ] });
    expect(groups).toEqual([{ id: "contactGroups/b", name: "仕事", memberCount: 3 }, { id: "contactGroups/a", name: "家族", memberCount: 0 }].sort((x, y) => new Intl.Collator("ja").compare(x.name, y.name)));
    expect(parseContactGroups(null)).toEqual([]);
    expect(parseContactGroups({ contactGroups: "x" })).toEqual([]);
  });
});

describe("メンバー", () => {
  it("上限ちょうどは読み、1人でも超えたら tooMany（途中まで入れない）", () => {
    const ids = (n: number) => Array.from({ length: n }, (_, i) => `people/c${i}`);
    expect(parseMemberIds({ memberResourceNames: ids(CONTACT_GROUP_MEMBER_LIMIT), memberCount: CONTACT_GROUP_MEMBER_LIMIT })).toMatchObject({ tooMany: false, total: CONTACT_GROUP_MEMBER_LIMIT });
    expect(parseMemberIds({ memberResourceNames: ids(CONTACT_GROUP_MEMBER_LIMIT + 1), memberCount: CONTACT_GROUP_MEMBER_LIMIT + 1 })).toEqual({ ids: [], tooMany: true, total: CONTACT_GROUP_MEMBER_LIMIT + 1 });
    // 応答の名前が欠けていても、件数が上限を超えていれば入れない
    expect(parseMemberIds({ memberResourceNames: ids(2), memberCount: 9999 }).tooMany).toBe(true);
    expect(parseMemberIds({ memberResourceNames: ["people/c1", "people/c1", "bad"], memberCount: 2 }).ids).toEqual(["people/c1"]);
    expect(parseMemberIds(null)).toEqual({ ids: [], tooMany: false, total: 0 });
  });

  it("アドレスは主のもの（無ければ最初の正しいもの）を1つ。名前も主のもの", () => {
    expect(personFromPeople({ resourceName: "people/c1", names: [{ displayName: "別名" }, { displayName: "山田", metadata: { primary: true } }],
      emailAddresses: [{ value: "a@example.com" }, { value: "b@example.com", metadata: { primary: true } }] }))
      .toEqual({ resourceName: "people/c1", address: "b@example.com", name: "山田" });
    expect(personFromPeople({ resourceName: "people/c1", emailAddresses: [{ value: "bad" }, { value: " c@example.com " }] }))
      .toEqual({ resourceName: "people/c1", address: "c@example.com" });
    expect(personFromPeople({ resourceName: "people/c1", names: [{ displayName: "名前\nだけ" }] })).toBeNull();
    expect(personFromPeople({ resourceName: "x", emailAddresses: [{ value: "a@example.com" }] })).toBeNull();
    // ヘッダーを壊すアドレスは使わない
    expect(personFromPeople({ resourceName: "people/c1", emailAddresses: [{ value: "a@example.com, b@example.com" }] })).toBeNull();
  });

  it("batchGet：アドレスの無い人は数えて除く", () => {
    expect(parseBatchPeople({ responses: [
      { person: { resourceName: "people/c1", emailAddresses: [{ value: "a@example.com" }] } },
      { person: { resourceName: "people/c2", names: [{ displayName: "アドレスなし" }] } },
      { httpStatusCode: 404 },
    ] })).toEqual({ people: [{ resourceName: "people/c1", address: "a@example.com" }], noAddress: 2 });
    expect(parseBatchPeople({})).toEqual({ people: [], noAddress: 0 });
  });

  it("検索結果はアドレスのある人だけ・上限まで", () => {
    const results = Array.from({ length: CONTACT_SEARCH_LIMIT + 5 }, (_, i) => ({ person: { resourceName: `people/c${i}`, emailAddresses: [{ value: `u${i}@example.com` }] } }));
    expect(parseSearchPeople({ results })).toHaveLength(CONTACT_SEARCH_LIMIT);
    expect(parseSearchPeople({ results: [{ person: { resourceName: "people/c1" } }] })).toEqual([]);
  });
});

describe("失敗の分け方", () => {
  it("権限不足は scope、People API が無効なら apiDisabled（再ログインを促さない）、レート制限は failed", () => {
    expect(classifyPeopleFailure(401, null)).toBe("unauthorized");
    expect(classifyPeopleFailure(403, { error: { status: "PERMISSION_DENIED", details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] } })).toBe("scope");
    expect(classifyPeopleFailure(403, { error: { errors: [{ reason: "insufficientPermissions" }] } })).toBe("scope");
    expect(classifyPeopleFailure(403, { error: { status: "PERMISSION_DENIED", details: [{ reason: "SERVICE_DISABLED" }] } })).toBe("apiDisabled");
    expect(classifyPeopleFailure(403, { error: { errors: [{ reason: "accessNotConfigured" }], status: "PERMISSION_DENIED" } })).toBe("apiDisabled");
    expect(classifyPeopleFailure(403, { error: { errors: [{ reason: "rateLimitExceeded" }], status: "PERMISSION_DENIED" } })).toBe("failed");
    expect(classifyPeopleFailure(403, null)).toBe("rejected");
    expect(classifyPeopleFailure(404, null)).toBe("notFound");
    expect(classifyPeopleFailure(409, null)).toBe("conflict");
    expect(classifyPeopleFailure(400, null)).toBe("rejected");
    expect(classifyPeopleFailure(500, null)).toBe("failed");
  });
});

describe("作成画面でラベルを選ぶ", () => {
  const members = [person("c1", "a@example.com", "A"), person("c2", "B@example.com"), person("c3", "me@example.com"), person("c4", "a@example.com")];
  it("まだ選んでいない人だけを足す（自分・重なりを除く。アドレスは大文字小文字を区別しない）", () => {
    const selected = new Set(["b@example.com"]);
    expect(membersToAdd(members, a => selected.has(a.toLowerCase()), ["ME@example.com"]).map(m => m.address)).toEqual(["a@example.com"]);
    expect(membersToAdd(members, () => false, [])).toHaveLength(3);
    expect(membersToAdd([person("1", "bad address"), person("2", "ok@example.com")], () => false, []).map(m => m.address)).toEqual(["ok@example.com"]);
  });
  it("チェックの状態：読み終えていない・自分だけなら none、全員なら all、一部なら some", () => {
    expect(contactGroupCheckState(undefined, () => true, [])).toBe("none");
    expect(contactGroupCheckState([person("c3", "me@example.com")], () => true, ["me@example.com"])).toBe("none");
    expect(contactGroupCheckState(members, a => a !== "me@example.com", ["me@example.com"])).toBe("all");
    expect(contactGroupCheckState(members, a => a === "a@example.com", ["me@example.com"])).toBe("some");
    expect(contactGroupCheckState(members, () => false, [])).toBe("none");
  });
});

describe("設定のラベルの編集", () => {
  it("外した人は remove、検索から足した人のうちまだいない人は add", () => {
    const current = [person("c1", "a@example.com"), person("c2", "b@example.com")];
    expect(memberChanges(current, new Set(["people/c1"]), [person("c2", "b@example.com"), person("c3", "c@example.com"), person("c3", "c@example.com")]))
      .toEqual({ add: ["people/c3"], addAddresses: [], remove: ["people/c2"] });
    expect(memberChanges(current, new Set(["people/c1", "people/c2"]), [])).toEqual({ add: [], addAddresses: [], remove: [] });
  });
  it("連絡先にないアドレスは addAddresses（小文字・重なりとすでにいる人は除く・20件まで）", () => {
    const current = [person("c1", "a@example.com")];
    const typed = (address: string) => ({ resourceName: "", address });
    expect(memberChanges(current, new Set(["people/c1"]), [typed("New@Example.com"), typed("new@example.com"), typed("A@example.com")]).addAddresses).toEqual(["new@example.com"]);
    const many = Array.from({ length: 25 }, (_, i) => typed(`u${i}@example.com`));
    expect(memberChanges([], new Set(), many).addAddresses).toHaveLength(CONTACT_NEW_ADDRESS_MAX);
    expect(memberChanges([], new Set(), [typed("x@example.com")]).add).toEqual([]);
  });
  it("personKey は連絡先があれば resourceName、なければアドレス（小文字）", () => {
    expect(personKey(person("c1", "a@example.com"))).toBe("people/c1");
    expect(personKey({ resourceName: "", address: "X@Example.com" })).toBe("address:x@example.com");
  });
  it("people.connections.list の応答：アドレスの無い人は出さず30件まで", () => {
    expect(parseConnections({ connections: [{ resourceName: "people/c1", emailAddresses: [{ value: "a@example.com" }] }, { resourceName: "people/c2" }] })).toHaveLength(1);
    expect(parseConnections({ connections: Array.from({ length: 40 }, (_, i) => ({ resourceName: `people/c${i}`, emailAddresses: [{ value: `u${i}@example.com` }] })) })).toHaveLength(CONTACT_CANDIDATES_LIMIT);
    expect(parseConnections(null)).toEqual([]);
  });
});

describe("filterByPrimary", () => {
  const people = [
    { resourceName: "people/c1", address: "main@example.com", name: "Taro Yamada" },
    { resourceName: "people/c2", address: "other@example.org" },
  ];
  it("主のアドレスと名前に当たる人だけ残す（大文字小文字・複数語）", () => {
    expect(filterByPrimary(people, "MAIN@")).toEqual([people[0]]);
    expect(filterByPrimary(people, "taro yamada")).toEqual([people[0]]);
    expect(filterByPrimary(people, "taro other")).toEqual([]);
  });
  it("主でないアドレスだけに当たる人は出ない", () => {
    expect(filterByPrimary(people, "sub-address@example.net")).toEqual([]);
  });
  it("空の検索語はそのまま", () => {
    expect(filterByPrimary(people, "  ")).toEqual(people);
  });
});

describe("作成画面でラベルを作る（選んだ宛先を連絡先と新しいアドレスに分ける）", () => {
  const known: ContactPerson[] = [
    { resourceName: "people/c1", address: "a@example.com", name: "A" },
    { resourceName: "people/c2", address: "B@Example.com" },
    { resourceName: "people/c1", address: "a@example.com" },
  ];
  it("連絡先のある人は resourceName、無い人はアドレス（小文字）", () => {
    expect(splitByContact(["A@example.com", "b@example.com", "New@Example.com"], known, [])).toEqual({ add: ["people/c1", "people/c2"], addAddresses: ["new@example.com"] });
  });
  it("自分のアドレス・重なり・形の正しくないアドレスは除く", () => {
    expect(splitByContact(["me@example.com", "x@example.com", " X@example.com ", "not-an-address", ""], known, ["Me@example.com"])).toEqual({ add: [], addAddresses: ["x@example.com"] });
  });
  it("同じ連絡先を2回足さない", () => {
    expect(splitByContact(["a@example.com", "a@example.com"], known, []).add).toEqual(["people/c1"]);
  });
  it("空なら空", () => {
    expect(splitByContact([], known, [])).toEqual({ add: [], addAddresses: [] });
  });
  it("連絡先の無いアドレスの数は上限の判定に使える（ちょうど上限・上限+1）", () => {
    const at = Array.from({ length: CONTACT_NEW_ADDRESS_MAX }, (_, i) => `u${i}@example.com`);
    expect(splitByContact(at, [], []).addAddresses).toHaveLength(CONTACT_NEW_ADDRESS_MAX);
    expect(splitByContact([...at, "extra@example.com"], [], []).addAddresses).toHaveLength(CONTACT_NEW_ADDRESS_MAX + 1);
  });
});

describe("ラベルを選んだときに宛先の上限に収まるか（contactGroupFits）", () => {
  const members = [{ resourceName: "people/1", address: "a@example.com" }, { resourceName: "people/2", address: "b@example.com" }];
  it("読んだメンバーは、まだ選んでいない人だけを数える（境界値）", () => {
    expect(contactGroupFits(CONTACT_GROUP_MEMBER_LIMIT - 2, members, 2, () => false, [])).toBe(true);
    expect(contactGroupFits(CONTACT_GROUP_MEMBER_LIMIT - 1, members, 2, () => false, [])).toBe(false);
    expect(contactGroupFits(CONTACT_GROUP_MEMBER_LIMIT - 1, members, 2, a => a === "a@example.com", [])).toBe(true);
    expect(contactGroupFits(CONTACT_GROUP_MEMBER_LIMIT, members, 2, () => true, [])).toBe(true);
  });
  it("読んでいなければラベルの人数で数える", () => {
    expect(contactGroupFits(CONTACT_GROUP_MEMBER_LIMIT - 3, undefined, 3, () => false, [])).toBe(true);
    expect(contactGroupFits(CONTACT_GROUP_MEMBER_LIMIT - 3, undefined, 4, () => false, [])).toBe(false);
    expect(contactGroupFits(CONTACT_GROUP_MEMBER_LIMIT, undefined, 0, () => false, [])).toBe(true);
  });
});

import { countMemberFailures } from "./contactGroups";
describe("countMemberFailures", () => {
  it("追加・削除・作成失敗・削除不可を振り分ける", () => {
    expect(countMemberFailures(null, ["a"], ["b"], 0)).toEqual({ addFailed: 0, removeFailed: 0 });
    expect(countMemberFailures({ notFoundResourceNames: ["a"] }, ["a"], ["b"], 0)).toEqual({ addFailed: 1, removeFailed: 0 });
    expect(countMemberFailures({ notFoundResourceNames: ["b", "b"], canNotRemoveLastContactGroupResourceNames: ["c"] }, ["a"], ["b", "c"], 2)).toEqual({ addFailed: 2, removeFailed: 2 });
    expect(countMemberFailures({ notFoundResourceNames: ["x", 1] }, ["a"], ["b"], 0)).toEqual({ addFailed: 1, removeFailed: 0 });
  });
});
