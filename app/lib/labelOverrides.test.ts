import { describe, it, expect } from "vitest";
import type { Email } from "../types/email";
import { applyLabelOverrides, recordStarOverrides, recordLabelOverrides, clearLabelOverrides, loadLabelOverrides, saveLabelOverrides, LABEL_OVERRIDE_MS, LABEL_OVERRIDES_STORAGE_KEY, type LabelOverrides } from "./labelOverrides";
import { stillUnloaded } from "./historySync";
import { applySyncResult } from "./historySync";

const ME = "me@example.com", B = "b@example.com";
const mail = (id: string, labelIds: string[], accountId = ME): Email => ({ id, threadId: id, subject: "s", from: "a@example.com", to: ME, date: "", body: "", snippet: "", labelIds, accountId });
const NOW = 1_800_000_000_000;
const memStorage = () => { const m = new Map<string, string>(); return { m, getItem: (k: string) => m.get(k) ?? null, setItem: (k: string, v: string) => { m.set(k, v); }, removeItem: (k: string) => { m.delete(k); } }; };

describe("スターの操作の記録（古い取得の結果で付けたスターを戻さない）", () => {
  it("付けた直後に、スターの無い古いラベルが届いても、スターを重ね直す（差分同期・本文の取得・一覧の取り直しの結果）", () => {
    const map: LabelOverrides = new Map();
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], true, ME, NOW);
    const stale = [mail("a1", ["INBOX"]), mail("a2", ["INBOX"])];
    const out = applyLabelOverrides(stale, map, ME, NOW + 1000);
    expect(out[0].labelIds).toEqual(["INBOX", "STARRED"]);
    expect(out[1]).toBe(stale[1]);
  });
  it("外した直後に、スターの付いた古いラベルが届いても、外れた状態にする", () => {
    const map: LabelOverrides = new Map();
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], false, ME, NOW);
    expect(applyLabelOverrides([mail("a1", ["INBOX", "STARRED"])], map, ME, NOW + 1)[0].labelIds).toEqual(["INBOX"]);
  });
  it("別のアカウントの同じ ID のメールには効かせない。アカウントが無いメールは既定のアカウントとして見る", () => {
    const map: LabelOverrides = new Map();
    recordStarOverrides(map, [{ id: "x1", accountId: B }], true, ME, NOW);
    const out = applyLabelOverrides([mail("x1", [], ME), mail("x1", [], B)], map, ME, NOW);
    expect(out[0].labelIds).toEqual([]);
    expect(out[1].labelIds).toEqual(["STARRED"]);
    const m2: LabelOverrides = new Map();
    recordStarOverrides(m2, [{ id: "y1" }], true, ME, NOW);
    expect(applyLabelOverrides([{ ...mail("y1", []), accountId: undefined }], m2, ME, NOW)[0].labelIds).toEqual(["STARRED"]);
  });
  it("すでにその状態なら同じ配列を返す（無駄に描き直さない）。記録が無くても同じ", () => {
    const map: LabelOverrides = new Map();
    const list = [mail("a1", ["STARRED"])];
    expect(applyLabelOverrides(list, map, ME, NOW)).toBe(list);
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], true, ME, NOW);
    expect(applyLabelOverrides(list, map, ME, NOW)).toBe(list);
  });
  it("時間が過ぎた記録は捨てる（そのあとは Gmail の値が使われる）。失敗したら記録を消して画面を戻せる", () => {
    const map: LabelOverrides = new Map();
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], true, ME, NOW);
    const list = [mail("a1", ["INBOX"])];
    expect(applyLabelOverrides(list, map, ME, NOW + LABEL_OVERRIDE_MS + 1)).toBe(list);
    expect(map.size).toBe(0);
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], true, ME, NOW);
    clearLabelOverrides(map, [{ id: "a1", accountId: ME }], ME);
    expect(applyLabelOverrides(list, map, ME, NOW)).toBe(list);
  });
  it("差分同期で古いラベルの更新が届いても、記録を重ねればスターは残る（実際の流れ）", () => {
    const map: LabelOverrides = new Map();
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], true, ME, NOW);
    const flags = { inbox: true, archive: false, spam: false, trash: false, sent: true };
    const before = [mail("a1", ["INBOX", "STARRED"])];
    // 星を付ける前の時点のラベル（UNREAD を外した記録）が届く
    const synced = applySyncResult(before, { messages: [], labelUpdates: [{ id: "a1", labelIds: ["INBOX"] }], deleted: [] }, flags, ME, ME);
    expect(synced[0].labelIds).toEqual(["INBOX"]);
    expect(applyLabelOverrides(synced, map, ME, NOW + 5000)[0].labelIds).toEqual(["INBOX", "STARRED"]);
  });
});

describe("重要マーク・ラベルの操作の記録", () => {
  it("スター・重要マーク・ユーザーのラベルを、記録のあいだは操作の結果で重ねる。同じメールの記録は重ねてまとめる", () => {
    const map: LabelOverrides = new Map();
    recordLabelOverrides(map, [{ id: "a1", accountId: ME }], { IMPORTANT: true, Label_1: true }, ME, NOW);
    recordLabelOverrides(map, [{ id: "a1", accountId: ME }], { Label_2: false }, ME, NOW + 10);
    const out = applyLabelOverrides([mail("a1", ["INBOX", "Label_2"])], map, ME, NOW + 20);
    expect([...(out[0].labelIds || [])].sort()).toEqual(["IMPORTANT", "INBOX", "Label_1"]);
  });
  it("失敗した操作のラベルだけ記録を消す（ほかの操作の記録は残す）", () => {
    const map: LabelOverrides = new Map();
    recordLabelOverrides(map, [{ id: "a1", accountId: ME }], { IMPORTANT: true, Label_1: true }, ME, NOW);
    clearLabelOverrides(map, [{ id: "a1", accountId: ME }], ME, ["Label_1"]);
    expect(map.get(`${ME}|a1`)?.labels).toEqual({ IMPORTANT: true });
    clearLabelOverrides(map, [{ id: "a1", accountId: ME }], ME, ["IMPORTANT"]);
    expect(map.size).toBe(0);
  });
  it("再読み込みをまたいで読み戻すのは、付け外しできるラベルだけ", () => {
    const st = memStorage();
    const map: LabelOverrides = new Map();
    recordLabelOverrides(map, [{ id: "a1", accountId: ME }], { IMPORTANT: false, Label_9: true }, ME, NOW);
    saveLabelOverrides(st, map, NOW);
    expect(loadLabelOverrides(st, NOW + 1).get(`${ME}|a1`)?.labels).toEqual({ IMPORTANT: false, Label_9: true });
  });
});

describe("再読み込みをまたぐ記録（sessionStorage）", () => {
  it("保存して読み戻せる。古い・壊れたものは捨てる", () => {
    const st = memStorage();
    const map: LabelOverrides = new Map();
    recordStarOverrides(map, [{ id: "a1", accountId: ME }], true, ME, NOW);
    saveLabelOverrides(st, map, NOW);
    const back = loadLabelOverrides(st, NOW + 1000);
    expect(back.get(`${ME}|a1`)).toEqual({ labels: { STARRED: true }, at: NOW });
    expect(loadLabelOverrides(st, NOW + LABEL_OVERRIDE_MS + 1).size).toBe(0);
    st.m.set(LABEL_OVERRIDES_STORAGE_KEY, "{broken");
    expect(loadLabelOverrides(st, NOW).size).toBe(0);
    st.m.set(LABEL_OVERRIDES_STORAGE_KEY, JSON.stringify([["k", { labels: { STARRED: "x" }, at: NOW }], "z", ["k2", { labels: { STARRED: false }, at: NOW + 10 * 60_000 }], ["k3", { labels: { INBOX: true }, at: NOW }], ["k4", { starred: true, at: NOW }]]));
    expect(loadLabelOverrides(st, NOW).size).toBe(0);
  });
  it("空になったら消す。storage が無い環境でも落ちない", () => {
    const st = memStorage();
    saveLabelOverrides(st, new Map([["k", { labels: { STARRED: true }, at: NOW }]]), NOW);
    expect(st.m.has(LABEL_OVERRIDES_STORAGE_KEY)).toBe(true);
    saveLabelOverrides(st, new Map(), NOW);
    expect(st.m.has(LABEL_OVERRIDES_STORAGE_KEY)).toBe(false);
    expect(loadLabelOverrides(null, NOW).size).toBe(0);
    expect(() => saveLabelOverrides(null, new Map(), NOW)).not.toThrow();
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

describe("既読・未読の操作の記録（未読に戻したメールを古い差分で既読に戻さない。2026-12-15）", () => {
  it("未読に戻した直後に、既読のときの古いラベル（差分同期）が届いても未読のまま。既読にした直後の古い未読も既読のまま", () => {
    const map: LabelOverrides = new Map();
    recordLabelOverrides(map, [{ id: "s1", accountId: ME }], { UNREAD: true }, ME, NOW);
    const synced = applySyncResult([mail("s1", ["SENT", "UNREAD"])], { messages: [], labelUpdates: [{ id: "s1", labelIds: ["SENT"] }], deleted: [] }, { inbox: true, archive: false, spam: false, trash: false, sent: true }, ME, ME);
    expect(applyLabelOverrides(synced, map, ME, NOW + 5000)[0].labelIds).toContain("UNREAD");
    recordLabelOverrides(map, [{ id: "s1", accountId: ME }], { UNREAD: false }, ME, NOW + 6000);
    expect(applyLabelOverrides([mail("s1", ["SENT", "UNREAD"])], map, ME, NOW + 7000)[0].labelIds).toEqual(["SENT"]);
  });
  it("記録の時間を過ぎたら Gmail の状態に従う（境界：ちょうどまでは効く）", () => {
    const map: LabelOverrides = new Map();
    recordLabelOverrides(map, [{ id: "s1", accountId: ME }], { UNREAD: true }, ME, NOW);
    expect(applyLabelOverrides([mail("s1", ["SENT"])], map, ME, NOW + LABEL_OVERRIDE_MS)[0].labelIds).toContain("UNREAD");
    expect(applyLabelOverrides([mail("s1", ["SENT"])], map, ME, NOW + LABEL_OVERRIDE_MS + 1)[0].labelIds).toEqual(["SENT"]);
  });
  it("失敗したら UNREAD の記録だけ消す。再読み込みをまたいで UNREAD の記録も読める（ほかのシステムのラベルは読まない）", () => {
    const map: LabelOverrides = new Map();
    recordLabelOverrides(map, [{ id: "s1", accountId: ME }], { UNREAD: true, STARRED: true }, ME, NOW);
    const st = memStorage();
    saveLabelOverrides(st, map, NOW);
    expect(loadLabelOverrides(st, NOW + 1).get(`${ME}|s1`)?.labels).toEqual({ UNREAD: true, STARRED: true });
    st.setItem(LABEL_OVERRIDES_STORAGE_KEY, JSON.stringify([[`${ME}|s2`, { labels: { INBOX: false, TRASH: true }, at: NOW }]]));
    expect(loadLabelOverrides(st, NOW + 1).size).toBe(0);
    clearLabelOverrides(map, [{ id: "s1", accountId: ME }], ME, ["UNREAD"]);
    expect(map.get(`${ME}|s1`)?.labels).toEqual({ STARRED: true });
  });
});
