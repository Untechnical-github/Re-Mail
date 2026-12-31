import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { EMPTY_STASH, STASH_LIMIT, dropStash, isStashId, newStashId, pushStash, readStash, stashItemOf, stashedDraftIds, takeStash, type StashEntry, type StashState } from "./draftStash";
import type { ComposeDraft } from "./drafts";
import { EMPTY_LINK } from "./gmailDrafts";
import type { Email } from "../types/email";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const draft = (subject: string, extra: Partial<ComposeDraft> = {}): ComposeDraft => ({ subject, html: "<div>本文</div>", replyToMessage: null, attachments: [], updatedAt: 1, ...extra });
const entry = (id: string, subject = id): Omit<StashEntry, "forwarding"> => ({ id: `stash_${id}`, draft: draft(subject) });
const identity = (d: unknown) => (d && typeof d === "object" ? (d as ComposeDraft) : null);

describe("転送で退かした書きかけ（draftStash.ts。2026-12-31 本人指示）", () => {
  it("退かして、一番新しいものから戻す。戻したら forwarding はそれが転送の内容だったかで決まる", () => {
    let s: StashState = EMPTY_STASH;
    s = pushStash(s, entry("a"), true) as StashState;
    expect(s.forwarding).toBe(true);
    expect(s.entries[0].forwarding).toBeUndefined();
    // 転送の内容（forwarding）の上にさらに転送した：その入力も転送の内容として退かす
    s = pushStash(s, entry("f1"), true) as StashState;
    expect(s.entries[1].forwarding).toBe(true);
    const t1 = takeStash(s);
    expect(t1.entry?.id).toBe("stash_f1");
    expect(t1.rest.forwarding).toBe(true);
    const t2 = takeStash(t1.rest);
    expect(t2.entry?.id).toBe("stash_a");
    expect(t2.rest).toEqual({ entries: [], forwarding: false });
    expect(takeStash(t2.rest).entry).toBeNull();
  });
  it("選んで戻す・消す。見つからなければ何もしない", () => {
    const s = pushStash(pushStash(EMPTY_STASH, entry("a"), true) as StashState, entry("b"), false) as StashState;
    expect(takeStash(s, "stash_a").entry?.id).toBe("stash_a");
    expect(takeStash(s, "stash_x")).toEqual({ entry: null, rest: s });
    expect(dropStash(s, "stash_b").entries.map(e => e.id)).toEqual(["stash_a"]);
    expect(dropStash(dropStash(s, "stash_a"), "stash_b")).toEqual({ entries: [], forwarding: false });
  });
  it(`上限（${STASH_LIMIT}件）を超えたら退かさない（黙って古いものを捨てない）`, () => {
    let s: StashState = EMPTY_STASH;
    for (let i = 0; i < STASH_LIMIT - 1; i++) s = pushStash(s, entry(`e${i}`), true) as StashState;
    s = pushStash(s, entry("last"), true) as StashState;
    expect(s.entries).toHaveLength(STASH_LIMIT);
    expect(pushStash(s, entry("over"), true)).toBeNull();
  });
  it("端末から読んだ値は形を確かめる（壊れた分・上限を超えた分は捨てる）", () => {
    expect(readStash(null, identity)).toEqual(EMPTY_STASH);
    expect(readStash("x", identity)).toEqual(EMPTY_STASH);
    const v = { entries: [{ id: "stash_a", draft: draft("a"), forwarding: true }, { id: "bad id", draft: draft("b") }, { id: "stash_c" }, 1], forwarding: true };
    expect(readStash(v, identity)).toEqual({ entries: [{ id: "stash_a", draft: draft("a"), forwarding: true }], forwarding: true });
    expect(readStash({ entries: [], forwarding: true }, identity).forwarding).toBe(false);
    const many = { entries: Array.from({ length: STASH_LIMIT + 3 }, (_, i) => ({ id: `stash_${i}`, draft: draft(`${i}`) })) };
    expect(readStash(many, identity).entries).toHaveLength(STASH_LIMIT);
  });
  it("ID は決まりの形だけ（24文字まで）", () => {
    expect(newStashId(() => "0.abc-DEF9")).toBe("stash_0abc9");
    expect(newStashId(() => "")).toBe("stash_0");
    expect(newStashId(() => "z".repeat(40))).toBe(`stash_${"z".repeat(24)}`);
    expect(isStashId("stash_abc")).toBe(true);
    expect(isStashId("r-draft-1")).toBe(false);
    expect(isStashId(`stash_${"z".repeat(25)}`)).toBe(false);
  });
  it("一覧の1件：件名は送るときと同じ・本文の冒頭・宛先・つながっている Gmail の下書き", () => {
    const reply = { subject: "見積書" } as Email;
    const it1 = stashItemOf({ id: "stash_a", draft: draft("", { replyToMessage: reply, html: "<div>こんにちは\n  よろしく</div>", recipients: [{ address: "a@example.com", name: "", role: "to" }], updatedAt: 5, gmail: { ...EMPTY_LINK, draftId: "r1" } }) });
    expect(it1).toEqual({ id: "stash_a", draftId: "r1", subject: "Re: 見積書", snippet: "こんにちは よろしく", to: "a@example.com", date: 5 });
    expect(stashItemOf({ id: "stash_b", draft: draft("件名") })).toMatchObject({ draftId: null, subject: "件名", to: null });
    expect([...stashedDraftIds({ r: { items: [it1, stashItemOf({ id: "stash_b", draft: draft("x") })], forwarding: false } })]).toEqual(["r1"]);
  });
});

describe("退かした書きかけの使い方（画面）", () => {
  it("転送を送った・転送の入力を消したら一番新しいものを戻す。転送の引用だけ残っているあいだは戻さない", () => {
    const drafts = read("app/hooks/useDrafts.ts");
    expect(drafts).toContain("&& !hasForwardQuote(composeHtml);");
    expect(drafts).toContain("if (ok && cleared && stashSnapshot()[room]?.forwarding) void restoreStashedRef.current?.(room);");
    // 戻せてから退かした分を消す（途中で失わない）
    expect(drafts).toContain("if (!entry || !(await applyLocalDraft(room, entry.draft))) return false;\n      await updateStash(room, cur => takeStash(cur, entry.id).rest);");
    // 退かした分が残る下書きチャットは片付けない
    expect(drafts).toContain("if (stashSnapshot()[room]) return;");
  });
  it("次に開いたら「下書きを選択」に並べ、選んだら今の入力を退かして入れ替える。Gmail の下書きと二重に並べない", () => {
    const inbound = read("app/hooks/useGmailDraftInbound.ts");
    expect(inbound).toContain("const total = othersWithText.length + stashCount;");
    expect(inbound).toContain("onPick: (key: string) => (isStashId(key) ? pickStashed(room, key) : pickDraft(room, list, key)),");
    expect(inbound).toContain("const unknown = plan.unknown.filter(u => !stashed.has(u.draftId));");
    expect(inbound).toContain("(others[room] || []).filter(m => !stashedIds.has(m.draftId))");
    // 転送の内容を消したら戻す
    expect(inbound).toContain("if (stashSnapshot()[room]?.forwarding) { await stash.restoreStashed(room); return; }");
  });
  it("ログアウト・連携解除で消える（端末の下書きと同じ）", () => {
    const lib = read("app/lib/drafts.ts");
    expect(lib).toContain('storeName: "draftStash"');
    expect(lib).toContain("try { await stashStore.clear(); } catch");
    expect(lib).toContain("await Promise.all(keys.filter(ofAccount).map(k => stashStore.removeItem(k)));");
  });
});
