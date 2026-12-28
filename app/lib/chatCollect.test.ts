import { describe, it, expect } from "vitest";
import {
  collectScopeOf, withArchive, ADDRESSES_PER_QUERY, MAX_LIST_PAGES, extraBoxesOf, inCollectScope, scopeSearch, collectQueries, candidateRooms, collectChatMail, listAllIds, unloadedOf, dedupeMail,
  COLLECT_LIST_PAGE, COLLECT_DETAIL_CHUNK, APPLY_CHUNK, type CollectDeps, type CollectRoom,
} from "./chatCollect";
import { resolveBoxes } from "./visibleBoxes";
import { buildOwnAddressBook } from "./ownAddresses";
import { asLocalKey, encodeRoomKey, type LocalKey, type RoomKeyStr } from "./roomKey";
import { groupEmailsByOwnAddress, autoGroupKey } from "./groupEmails";
import { chunkIds } from "./mailboxOps";
import type { ChatConfig } from "../types/mail";
import type { Email } from "../types/email";

const ME = "me@example.com";
const OTHER_ACCOUNT = "me2@example.com";
const A = "a@example.com";
const B = "b@example.com";
const mk = (o: Partial<Email> & { id: string }): Email => ({ threadId: o.id, subject: "件名", from: `A <${A}>`, to: ME, date: "2026-01-02T00:00:00.000Z", body: "", snippet: "", labelIds: ["INBOX"], accountId: ME, ...o });
const book = (a = ME) => buildOwnAddressBook(a, null, []);
const noConfigs = {} as Record<LocalKey, ChatConfig>;
const scopeButton = collectScopeOf(resolveBoxes({}), []);

describe("表示範囲（collectScopeOf）", () => {
  it("受信箱・送信済みは常に。アーカイブ・迷惑メール・ゴミ箱は表示設定が「表示」のときだけ", () => {
    expect([...scopeButton.boxes].sort()).toEqual(["inbox", "sent"]);
    const shown = collectScopeOf(resolveBoxes({ archiveDisplay: "show", spamDisplay: "button", trashDisplay: "hidden" }), []);
    expect([...shown.boxes].sort()).toEqual(["archive", "inbox", "sent"]);
    expect(shown.hidden).toEqual({ trash: true });
  });
  it("その場所のタブ・検索でその場所を指定したときは、非表示の場所も入れる", () => {
    const tab = collectScopeOf(resolveBoxes({ trashDisplay: "hidden" }), extraBoxesOf(["trash"]));
    expect(tab.boxes.has("trash")).toBe(true);
    expect(tab.hidden).toEqual({});
    expect(extraBoxesOf(["inbox", "sent", "spam", "starred"])).toEqual(["spam"]);
  });
  it("読み込み済みのメール：表示範囲の場所のもの、ボタンで読み込んだもの（非表示の場所は除く）。仮 ID・下書きは入れない", () => {
    const arch = mk({ id: "1", labelIds: [] });
    expect(inCollectScope(arch, scopeButton, new Set())).toBe(false);
    expect(inCollectScope(arch, scopeButton, new Set(["1"]))).toBe(true);
    const hidden = collectScopeOf(resolveBoxes({ archiveDisplay: "hidden" }), []);
    expect(inCollectScope(arch, hidden, new Set(["1"]))).toBe(false);
    expect(inCollectScope(mk({ id: "fake-1" }), scopeButton, new Set())).toBe(false);
    expect(inCollectScope(mk({ id: "2", labelIds: ["DRAFT"] }), scopeButton, new Set())).toBe(false);
    expect(inCollectScope(mk({ id: "3", labelIds: ["SENT"] }), scopeButton, new Set())).toBe(true);
  });
});

describe("検索式（scopeSearch・collectQueries）", () => {
  it("場所の条件と includeSpamTrash", () => {
    expect(scopeSearch(scopeButton)).toEqual({ term: "{in:inbox in:sent}", includeSpamTrash: false });
    expect(scopeSearch(collectScopeOf(resolveBoxes({ spamDisplay: "show" }), []))).toEqual({ term: "{in:inbox in:sent in:spam}", includeSpamTrash: true });
    expect(scopeSearch(collectScopeOf(resolveBoxes({ archiveDisplay: "show" }), []))).toEqual({ term: "", includeSpamTrash: false });
    expect(scopeSearch(collectScopeOf(resolveBoxes({ archiveDisplay: "show" }), ["trash"]))).toEqual({ term: "-in:spam", includeSpamTrash: true });
  });
  it("個人は相手と読み込み済みの差出人のどれか、グループはメンバー全員", () => {
    expect(collectQueries({ kind: "personal", addresses: ["A@example.com", "form@example.com"] }, scopeButton)?.[0]?.q)
      .toBe(`{from:${A} to:${A} cc:${A} bcc:${A} from:form@example.com to:form@example.com cc:form@example.com bcc:form@example.com} {in:inbox in:sent}`);
    expect(collectQueries({ kind: "group", members: [A, B] }, scopeButton)?.[0]?.q)
      .toBe(`{from:${A} to:${A} cc:${A} bcc:${A}} {from:${B} to:${B} cc:${B} bcc:${B}} {in:inbox in:sent}`);
  });
  it("検索式を壊すアドレスは使わない（相手・メンバーなら検索しない）", () => {
    expect(collectQueries({ kind: "personal", addresses: ["a b@example.com"] }, scopeButton)).toBeNull();
    expect(collectQueries({ kind: "personal", addresses: [A, "x}@example.com"] }, scopeButton)?.[0]?.q).not.toContain("x}");
    expect(collectQueries({ kind: "group", members: [A, "田中"] }, scopeButton)).toBeNull();
    expect(collectQueries({ kind: "group", members: [] }, scopeButton)).toBeNull();
  });
});

// Gmail の代わり：検索式ごとの ID の一覧と、ID ごとの詳細
function fakeGmail(byQuery: (q: string, includeSpamTrash: boolean) => string[], mails: Map<string, Email>, opts: { failList?: boolean; failDetail?: boolean } = {}) {
  const calls = { list: 0, details: 0, detailIds: [] as string[], pageSizes: [] as number[] };
  const list: CollectDeps["list"] = async (_account, q, inc, pageToken) => {
    calls.list++;
    if (opts.failList) return null;
    const all = byQuery(q, inc);
    const start = pageToken ? Number(pageToken) : 0;
    const ids = all.slice(start, start + COLLECT_LIST_PAGE);
    calls.pageSizes.push(ids.length);
    const next = start + COLLECT_LIST_PAGE < all.length ? String(start + COLLECT_LIST_PAGE) : null;
    return { ids, nextPageToken: next };
  };
  const details: CollectDeps["details"] = async (_account, ids) => {
    calls.details++;
    calls.detailIds.push(...ids);
    if (ids.length > COLLECT_DETAIL_CHUNK) throw new Error("too many");
    if (opts.failDetail) return null;
    return ids.map(id => mails.get(id)).filter((e): e is Email => !!e);
  };
  return { list, details, calls };
}

function setup(loaded: Email[], configs: Record<LocalKey, ChatConfig> = noConfigs, scope = scopeButton, revealed: string[] = []) {
  const byAccount = (a: string) => loaded.filter(e => (e.accountId || ME) === a);
  const groups = (a: string) => groupEmailsByOwnAddress(byAccount(a), a, book(a), configs);
  const deps = (g: ReturnType<typeof fakeGmail>): CollectDeps => ({
    list: g.list, details: g.details, accountEmails: byAccount, book: (a) => book(a), configs: () => configs,
    scope: () => scope, revealed: new Set(revealed), fallbackAccount: ME,
  });
  const room = (account: string, local: string, spec: CollectRoom["spec"]): CollectRoom => {
    const r = encodeRoomKey(account, asLocalKey(local));
    return { room: r, account, spec, loaded: groups(account)[asLocalKey(local)] || [] };
  };
  return { deps, room };
}

describe("アーカイブ解除の表示範囲・検索式の分割・打ち切りの失敗", () => {
  it("withArchive：アーカイブを足す（重複させない・ほかの場所は広げない）", () => {
    expect(withArchive([])).toEqual(["archive"]);
    expect(withArchive(["trash"])).toEqual(["trash", "archive"]);
    expect(withArchive(["archive"])).toEqual(["archive"]);
  });
  it("アーカイブが「ボタンを押して表示」「非表示」でも、withArchive の範囲ではアーカイブ済みが入り、検索式もアーカイブを含む", () => {
    for (const archiveDisplay of ["button", "hidden"] as const) {
      const resolved = resolveBoxes({ archiveDisplay });
      const plain = collectScopeOf(resolved, []);
      const scope = collectScopeOf(resolved, withArchive([]));
      const archived = { id: "a1", labelIds: ["CATEGORY_UPDATES"], isMe: false };
      expect(inCollectScope(archived, plain, new Set())).toBe(false);
      expect(inCollectScope(archived, scope, new Set())).toBe(true);
      expect(scopeSearch(scope).term).toBe("");
      expect(scope.boxes.has("spam")).toBe(false);
      expect(scope.boxes.has("trash")).toBe(false);
    }
  });
  it("個人のアドレスが多くても落とさず、検索式を分けてすべて含める（重複は除く）", () => {
    const addrs = Array.from({ length: ADDRESSES_PER_QUERY * 2 + 5 }, (_, i) => `s${i}@example.com`);
    const qs = collectQueries({ kind: "personal", addresses: [A, ...addrs, A, addrs[0]] }, scopeButton);
    expect(qs?.length).toBe(3);
    const joined = (qs || []).map(q => q.q).join(" ");
    for (const a of [A, ...addrs]) expect(joined.split(`from:${a} `).length - 1).toBe(1);
    expect(qs?.every(q => q.q.endsWith("{in:inbox in:sent}"))).toBe(true);
    // ちょうど上限は1つ、1つ超えると2つ
    expect(collectQueries({ kind: "personal", addresses: [A, ...addrs.slice(0, ADDRESSES_PER_QUERY - 1)] }, scopeButton)?.length).toBe(1);
    expect(collectQueries({ kind: "personal", addresses: [A, ...addrs.slice(0, ADDRESSES_PER_QUERY)] }, scopeButton)?.length).toBe(2);
  });
  it("分けた検索式の結果は、重複を除いてすべて集める", async () => {
    const addrs = Array.from({ length: ADDRESSES_PER_QUERY + 3 }, (_, i) => `s${i}@example.com`);
    const mails = new Map<string, Email>([["x1", mk({ id: "x1" })], ["x2", mk({ id: "x2" })]]);
    const g = fakeGmail(q => (q.includes(`from:${addrs[ADDRESSES_PER_QUERY]} `) ? ["x2", "x1"] : ["x1"]), mails);
    const { deps, room } = setup([mk({ id: "l1" })]);
    const r = await collectChatMail([room(ME, "A", { kind: "personal", addresses: [A, ...addrs] })], deps(g));
    expect(r.ok).toBe(true);
    if (r.ok) expect(r.emails.map(e => e.id).sort()).toEqual(["l1", "x1", "x2"]);
    expect(g.calls.list).toBe(2);
  });
  it("ページ数の安全弁を超えたら部分結果を成功にせず、収集の失敗にする（ちょうど上限は成功）", async () => {
    const page = (n: number) => ({ ids: ["p"], nextPageToken: n < MAX_LIST_PAGES ? String(n) : null });
    let n = 0;
    expect((await listAllIds({ list: async () => page(++n) }, ME, "q", false))?.length).toBe(MAX_LIST_PAGES);
    expect(await listAllIds({ list: async () => ({ ids: ["p"], nextPageToken: "more" }) }, ME, "q", false)).toBeNull();
    const { deps, room } = setup([mk({ id: "l1" })]);
    const g = fakeGmail(() => ["l1"], new Map());
    const endless = { ...deps(g), list: async () => ({ ids: ["p"], nextPageToken: "more" }) };
    expect(await collectChatMail([room(ME, "A", { kind: "personal", addresses: [A] })], endless)).toEqual({ ok: false });
  });
});

describe("集める（collectChatMail）", () => {
  it("5000件を超えても打ち切らない（ちょうど5000件・5001件。500件ずつのページ、詳細は50件ずつ）", async () => {
    for (const n of [5000, 5001]) {
      const mails = new Map<string, Email>();
      const ids = Array.from({ length: n }, (_, i) => `u${i.toString(16).padStart(6, "0")}`);
      ids.forEach(id => mails.set(id, mk({ id })));
      const loaded = [mk({ id: "l1" })];
      const { deps, room } = setup(loaded);
      const g = fakeGmail(() => ids, mails);
      const r = await collectChatMail([room(ME, "A", { kind: "personal", addresses: [A] })], deps(g));
      expect(r.ok).toBe(true);
      if (!r.ok) return;
      expect(r.emails.length).toBe(n + 1);
      expect(g.calls.list).toBe(Math.ceil(n / COLLECT_LIST_PAGE));
      expect(g.calls.pageSizes.every(s => s <= COLLECT_LIST_PAGE)).toBe(true);
      expect(g.calls.details).toBe(Math.ceil(n / COLLECT_DETAIL_CHUNK));
    }
  });
  it("ちょうど500件は1ページ、501件は2ページ", async () => {
    for (const [n, pages] of [[500, 1], [501, 2]] as const) {
      const g = fakeGmail(() => Array.from({ length: n }, (_, i) => `p${i}`), new Map());
      expect((await listAllIds(g, ME, "q", false))?.length).toBe(n);
      expect(g.calls.list).toBe(pages);
    }
  });
  it("読み込み済みのメールは確かめ直さない（別のチャットのものは入れない）", async () => {
    const loaded = [mk({ id: "l1" }), mk({ id: "l2", from: `B <${B}>`, cc: A })];
    const { deps, room } = setup(loaded);
    const g = fakeGmail(() => ["l1", "l2"], new Map());
    const r = await collectChatMail([room(ME, "A", { kind: "personal", addresses: [A] })], deps(g));
    expect(r.ok && r.emails.map(e => e.id)).toEqual(["l1"]);
    expect(g.calls.details).toBe(0);
  });
  it("Reply-To で相手が決まるメール：差出人が別でも Reply-To が相手なら入れ、差出人が相手でも Reply-To が別なら入れない", async () => {
    const loaded = [mk({ id: "l1" })];
    const mails = new Map<string, Email>([
      ["r1", mk({ id: "r1", from: "受付 <form@example.com>", replyTo: A })],
      ["r2", mk({ id: "r2", from: `A <${A}>`, replyTo: B })],
    ]);
    const { deps, room } = setup(loaded);
    const g = fakeGmail(() => ["r1", "r2"], mails);
    const r = await collectChatMail([room(ME, "A", { kind: "personal", addresses: [A] })], deps(g));
    expect(r.ok && r.emails.map(e => e.id).sort()).toEqual(["l1", "r1"]);
  });
  it("送信済み：相手に送ったメールも入れる。下書きは入れない", async () => {
    const loaded = [mk({ id: "l1" })];
    const mails = new Map<string, Email>([
      ["s1", mk({ id: "s1", from: ME, to: `A <${A}>`, labelIds: ["SENT"] })],
      ["d1", mk({ id: "d1", from: ME, to: `A <${A}>`, labelIds: ["DRAFT"] })],
    ]);
    const { deps, room } = setup(loaded);
    const r = await collectChatMail([room(ME, "A", { kind: "personal", addresses: [A] })], deps(fakeGmail(() => ["s1", "d1"], mails)));
    expect(r.ok && r.emails.map(e => e.id).sort()).toEqual(["l1", "s1"]);
  });
  it("グループ：参加者の組み合わせが同じものだけ（多い・少ないは入れない）", async () => {
    const cfg = { isGroup: true, groupMembers: ["A", "B"], groupMemberAddresses: [A, B] } as ChatConfig;
    const configs = { [asLocalKey("仲間")]: cfg } as Record<LocalKey, ChatConfig>;
    const loaded = [mk({ id: "l1", cc: B })];
    const mails = new Map<string, Email>([
      ["g1", mk({ id: "g1", from: `B <${B}>`, cc: A })],
      ["g2", mk({ id: "g2", cc: `${B}, c@example.com` })],
      ["g3", mk({ id: "g3" })],
    ]);
    const { deps, room } = setup(loaded, configs);
    const r = await collectChatMail([room(ME, "仲間", { kind: "group", members: [A, B] })], deps(fakeGmail(() => ["g1", "g2", "g3"], mails)));
    expect(r.ok && r.emails.map(e => e.id).sort()).toEqual(["g1", "l1"]);
  });
  it("自動のグループ（名前変更・ピン留めで保存したもの）も同じ判定", async () => {
    const loaded = [mk({ id: "l1", cc: B })];
    const key = autoGroupKey([A, B]);
    const configs = { [asLocalKey(key)]: { isGroup: true, autoGroup: true, isPinned: true, groupMembers: ["A", "B"], groupMemberAddresses: [A, B] } as ChatConfig } as Record<LocalKey, ChatConfig>;
    const mails = new Map<string, Email>([["g1", mk({ id: "g1", from: `B <${B}>`, cc: A })], ["g2", mk({ id: "g2" })]]);
    const { deps, room } = setup(loaded, configs);
    const r = await collectChatMail([room(ME, key, { kind: "group", members: [A, B] })], deps(fakeGmail(() => ["g1", "g2"], mails)));
    expect(r.ok && r.emails.map(e => e.id).sort()).toEqual(["g1", "l1"]);
  });
  it("表示されていない場所の読み込んでいないメールは入れない。ボタンで読み込んだメールは入れる", async () => {
    const loaded = [mk({ id: "l1" }), mk({ id: "l2", labelIds: [] }), mk({ id: "l3", labelIds: [] })];
    const mails = new Map<string, Email>([["a1", mk({ id: "a1", labelIds: [] })], ["t1", mk({ id: "t1", labelIds: ["TRASH"] })], ["i1", mk({ id: "i1" })]]);
    const { deps, room } = setup(loaded, noConfigs, scopeButton, ["l2"]);
    const g = fakeGmail((_q, inc) => (inc ? ["a1", "t1", "i1"] : ["a1", "i1"]), mails);
    const r = await collectChatMail([room(ME, "A", { kind: "personal", addresses: [A] })], deps(g));
    expect(r.ok && r.emails.map(e => e.id).sort()).toEqual(["i1", "l1", "l2"]);
  });
  it("場所のタブ・検索の場所の指定・表示設定で入れた場所は、読み込んでいないものも入れる", async () => {
    const loaded = [mk({ id: "l1" })];
    const mails = new Map<string, Email>([["a1", mk({ id: "a1", labelIds: [] })], ["t1", mk({ id: "t1", labelIds: ["TRASH"] })]]);
    for (const [scope, want] of [
      [collectScopeOf(resolveBoxes({ archiveDisplay: "show" }), []), ["a1", "l1"]],
      [collectScopeOf(resolveBoxes({}), ["trash"]), ["l1", "t1"]],
      [collectScopeOf(resolveBoxes({ trashDisplay: "hidden" }), ["trash", "archive"]), ["a1", "l1", "t1"]],
    ] as const) {
      const { deps, room } = setup(loaded, noConfigs, scope);
      const r = await collectChatMail([room(ME, "A", { kind: "personal", addresses: [A] })], deps(fakeGmail(() => ["a1", "t1"], mails)));
      expect(r.ok && r.emails.map(e => e.id).sort()).toEqual([...want]);
    }
  });
  it("複数のチャット・アカウント：同じ ID はアカウントごとに1通。別アカウントの同じ ID は別に数える", async () => {
    const loaded = [mk({ id: "l1" }), mk({ id: "l1", accountId: OTHER_ACCOUNT, to: OTHER_ACCOUNT })];
    const mails = new Map<string, Email>([["s1", mk({ id: "s1", from: ME, to: `A <${A}>`, labelIds: ["SENT"] })]]);
    const { deps, room } = setup([...loaded, mk({ id: "l2", from: `B <${B}>` })]);
    const r = await collectChatMail([
      room(ME, "A", { kind: "personal", addresses: [A] }),
      room(ME, "B", { kind: "personal", addresses: [B] }),
      room(OTHER_ACCOUNT, "A", { kind: "personal", addresses: [A] }),
    ], deps(fakeGmail(() => ["s1", "l1"], mails)));
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const keys = r.emails.map(e => `${e.accountId}|${e.id}`).sort();
    expect(keys.filter(k => k.endsWith("|l1")).length).toBe(2);
    // ほかのアカウントでは、me@example.com から届いたメールは A のチャットのものではない
    expect(keys.filter(k => k.endsWith("|s1"))).toEqual([`${ME}|s1`]);
  });
  it("一覧・詳細が読めなければ失敗（途中までの結果を使わない）", async () => {
    const loaded = [mk({ id: "l1" })];
    const { deps, room } = setup(loaded);
    const spec = { kind: "personal" as const, addresses: [A] };
    expect((await collectChatMail([room(ME, "A", spec)], deps(fakeGmail(() => ["x1"], new Map(), { failList: true })))).ok).toBe(false);
    expect((await collectChatMail([room(ME, "A", spec)], deps(fakeGmail(() => ["x1"], new Map(), { failDetail: true })))).ok).toBe(false);
  });
});

describe("candidateRooms・unloadedOf・dedupeMail", () => {
  it("足したメールでチャットの名前が変わっても、読み込み済みのメールを多く含むチャットをそのチャットとみなす", () => {
    const loaded = [mk({ id: "l1", from: `旧名 <${A}>`, date: "2026-01-01T00:00:00.000Z" })];
    const target = encodeRoomKey(ME, asLocalKey("旧名")) as RoomKeyStr;
    const cand = [mk({ id: "c1", from: `新名 <${A}>`, date: "2026-03-01T00:00:00.000Z" })];
    const map = candidateRooms(cand, loaded, ME, book(), noConfigs, [{ room: target, loaded }]);
    expect(map.get("c1")).toContain(target);
  });
  it("自分のアドレスの振り分け・エイリアス：プラスエイリアスに届いたものはそのアドレスのチャット、別アカウントの sendAs あては主アドレスのチャット", () => {
    const SALES = "me+sales@example.com";
    const alias = buildOwnAddressBook(ME, [{ sendAsEmail: SALES, canSend: true }], []);
    const primaryRoom = encodeRoomKey(ME, asLocalKey("A"));
    const salesRoom = encodeRoomKey(ME, asLocalKey("A"), SALES);
    const map = candidateRooms([mk({ id: "c1", to: SALES }), mk({ id: "c2" })], [], ME, alias, noConfigs);
    expect(map.get("c1")).toEqual([salesRoom]);
    expect(map.get("c2")).toEqual([primaryRoom]);
    const linked = buildOwnAddressBook(ME, [{ sendAsEmail: "sales@example.com", canSend: true }], []);
    expect(candidateRooms([mk({ id: "c3", to: "sales@example.com" })], [], ME, linked, noConfigs).get("c3")).toEqual([primaryRoom]);
  });
  it("読み込んでいない分はアカウント×ID で見る", () => {
    const collected = [mk({ id: "1" }), mk({ id: "1", accountId: OTHER_ACCOUNT }), mk({ id: "2" })];
    expect(unloadedOf(collected, [{ id: "1", accountId: ME }], ME).map(e => `${e.accountId}|${e.id}`)).toEqual([`${OTHER_ACCOUNT}|1`, `${ME}|2`]);
    expect(dedupeMail([...collected, mk({ id: "2" })], ME).length).toBe(3);
  });
  it("当てるのは1000件ずつ（ちょうど1000件は1回、1001件は2回）", () => {
    expect(APPLY_CHUNK).toBe(1000);
    expect(chunkIds(Array.from({ length: 1000 }, (_, i) => `${i}`), APPLY_CHUNK).length).toBe(1);
    expect(chunkIds(Array.from({ length: 1001 }, (_, i) => `${i}`), APPLY_CHUNK).map(c => c.length)).toEqual([1000, 1]);
  });
});
