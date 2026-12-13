import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import { applyStarOverrides, recordStarOverrides, clearStarOverrides, loadStarOverrides, saveStarOverrides, STAR_OVERRIDE_MS, STAR_OVERRIDES_STORAGE_KEY, type StarOverrides } from "./labelOverrides";
import { stillUnloaded } from "./historySync";
import { applySyncResult } from "./historySync";

const ME = "me@example.com", B = "b@example.com";
const mail = (id: string, labelIds: string[], accountId = ME): Email => ({ id, threadId: id, subject: "s", from: "a@example.com", to: ME, date: "", body: "", snippet: "", labelIds, accountId });
const NOW = 1_800_000_000_000;
const memStorage = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };

describe("スターの操作の記録（古い取得の結果で付けたスターを戻さない）", () => {
  it("付けた直後に、スターの無い古いラベルが届いても、スターを重ね直す（差分同期・本文の取得・一覧の取り直しの結果）", () => {
    const map: StarOverrides = new Map();
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], true, ME, NOW);
    const stale = [mail("a1", ["INBOX"]), mail("a2", ["INBOX"])];
    const out = applyStarOverrides(stale, map, ME, NOW + 1000);
    expect(out[0].labelIds).toEqual(["INBOX", "STARRED"]);
    expect(out[1]).toBe(stale[1]);
  });
  it("外した直後に、スターの付いた古いラベルが届いても、外れた状態にする", () => {
    const map: StarOverrides = new Map();
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], false, ME, NOW);
    expect(applyStarOverrides([mail("a1", ["INBOX", "STARRED"])], map, ME, NOW + 1)[0].labelIds).toEqual(["INBOX"]);
  });
  it("別のアカウントの同じ ID のメールには効かせない。アカウントが無いメールは既定のアカウントとして見る", () => {
    const map: StarOverrides = new Map();
    recordStarOverrides(map, [{ id: "x1", accountId: B }], true, ME, NOW);
    const out = applyStarOverrides([mail("x1", [], ME), mail("x1", [], B)], map, ME, NOW);
    expect(out[0].labelIds).toEqual([]);
    expect(out[1].labelIds).toEqual(["STARRED"]);
    const m2: StarOverrides = new Map();
    recordStarOverrides(m2, [{ id: "y1" }], true, ME, NOW);
    expect(applyStarOverrides([{ ...mail("y1", []), accountId: undefined }], m2, ME, NOW)[0].labelIds).toEqual(["STARRED"]);
  });
  it("すでにその状態なら同じ配列を返す（無駄に描き直さない）。記録が無くても同じ", () => {
    const map: StarOverrides = new Map();
    const list = [mail("a1", ["STARRED"])];
    expect(applyStarOverrides(list, map, ME, NOW)).toBe(list);
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], true, ME, NOW);
    expect(applyStarOverrides(list, map, ME, NOW)).toBe(list);
  });
  it("時間が過ぎた記録は捨てる（そのあとは Gmail の値が使われる）。失敗したら記録を消して画面を戻せる", () => {
    const map: StarOverrides = new Map();
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], true, ME, NOW);
    const list = [mail("a1", ["INBOX"])];
    expect(applyStarOverrides(list, map, ME, NOW + STAR_OVERRIDE_MS + 1)).toBe(list);
    expect(map.size).toBe(0);
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], true, ME, NOW);
    clearStarOverrides(map, [{ id: "a1", accountId: ME }], ME);
    expect(applyStarOverrides(list, map, ME, NOW)).toBe(list);
  });
  it("差分同期で古いラベルの更新が届いても、記録を重ねればスターは残る（実際の流れ）", () => {
    const map: StarOverrides = new Map();
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], true, ME, NOW);
    const flags = { inbox: true, archive: false, spam: false, trash: false, sent: true };
    const before = [mail("a1", ["INBOX", "STARRED"])];
    // 星を付ける前の時点のラベル（UNREAD を外した記録）が届く
    const synced = applySyncResult(before, { messages: [], labelUpdates: [{ id: "a1", labelIds: ["INBOX"] }], deleted: [] }, flags, ME, ME);
    expect(synced[0].labelIds).toEqual(["INBOX"]);
    expect(applyStarOverrides(synced, map, ME, NOW + 5000)[0].labelIds).toEqual(["INBOX", "STARRED"]);
  });
});

describe("再読み込みをまたぐ記録（sessionStorage）", () => {
  it("保存して読み戻せる。古い・壊れたものは捨てる", () => {
    const st = memStorage();
    const map: StarOverrides = new Map();
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], true, ME, NOW);
    saveStarOverrides(st, map, NOW);
    const back = loadStarOverrides(st, NOW + 1000);
    expect(back.get(`${ME}|a1`)).toEqual({ starred: true, at: NOW });
    expect(loadStarOverrides(st, NOW + STAR_OVERRIDE_MS + 1).size).toBe(0);
    st.m.set(STAR_OVERRIDES_STORAGE_KEY, "{broken");
    expect(loadStarOverrides(st, NOW).size).toBe(0);
    st.m.set(STAR_OVERRIDES_STORAGE_KEY, JSON.stringify([["k", { starred: "x", at: NOW }], "z", ["k2", { starred: false, at: NOW + 10 * 60_000 }]]));
    expect(loadStarOverrides(st, NOW).size).toBe(0);
  });
  it("空になったら消す。storage が無い環境でも落ちない", () => {
    const st = memStorage();
    saveStarOverrides(st, new Map([["k", { starred: true, at: NOW }]]), NOW);
    expect(st.m.has(STAR_OVERRIDES_STORAGE_KEY)).toBe(true);
    saveStarOverrides(st, new Map(), NOW);
    expect(st.m.has(STAR_OVERRIDES_STORAGE_KEY)).toBe(false);
    expect(loadStarOverrides(null, NOW).size).toBe(0);
    expect(() => saveStarOverrides(null, new Map(), NOW)).not.toThrow();
  });
});

describe("stillUnloaded（読み込めなかったメールの表示の残りを出さない）", () => {
  it("いまの一覧に入ったメールは数えない。アカウントごとに見る（同じ ID のほかのアカウントのメールでは消えない）。重なりは1つ", () => {
    const unloaded = { [ME]: ["a1", "a2", "a2"], [B]: ["a1", "b9"] };
    const emails = [mail("a1", [], ME), mail("b9", [], B)];
    expect(stillUnloaded(unloaded, emails, ME)).toEqual({ [ME]: ["a2"], [B]: ["a1"] });
  });
  it("全部読み込めたら空（バナーが消える）", () => {
    expect(stillUnloaded({ [ME]: ["a1"] }, [mail("a1", [])], ME)).toEqual({});
    expect(stillUnloaded({}, [], ME)).toEqual({});
  });
});
