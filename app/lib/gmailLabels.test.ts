import { describe, it, expect } from "vitest";
import {
  sanitizeLabels, selectableLabels, cleanLabelName, labelState, cycleLabelPending, displayedLabelState, labelChangeFromSelection, applyLabelChange, labelChangeAffects,
  restoreLabels, messageUserLabels, upsertCreatedLabel, mergeCreatedLabels, isEditableLabelId, isListLabelId, isImportant, LABEL_NAME_MAX,
} from "./gmailLabels";

const m = (labelIds: string[]) => ({ labelIds });

describe("Gmail のラベルの一覧", () => {
  it("形の正しいものだけ。システムラベルは選べる一覧に出さず、ユーザーのラベルは名前の順", () => {
    const labels = sanitizeLabels([
      { id: "INBOX", name: "INBOX", type: "system" },
      { id: "CATEGORY_SOCIAL", name: "CATEGORY_SOCIAL", type: "system" },
      { id: "Label_2", name: "仕事", type: "user", color: { backgroundColor: "#16a766", textColor: "#ffffff" } },
      { id: "Label_1", name: "家族", type: "user", color: { backgroundColor: "red;background:url(x)" } },
      { id: "bad id", name: "x", type: "user" },
      null, "x",
    ]);
    expect(labels.map(l => l.id)).toEqual(["INBOX", "CATEGORY_SOCIAL", "Label_2", "Label_1"]);
    expect(labels[3].color).toBeUndefined();
    expect(selectableLabels(labels).map(l => l.name)).toEqual(["仕事", "家族"].sort((a, b) => a.localeCompare(b, "ja")));
    expect(sanitizeLabels("x")).toEqual([]);
  });
  it("新しいラベルの名前：前後の空白・改行を整え、空・長すぎ・システムラベルの名前は作らない", () => {
    expect(cleanLabelName("  取引先 /  A社\n")).toBe("取引先 / A社");
    expect(cleanLabelName("   ")).toBeNull();
    expect(cleanLabelName("Inbox")).toBeNull();
    expect(cleanLabelName("a".repeat(LABEL_NAME_MAX))).toHaveLength(LABEL_NAME_MAX);
    expect(cleanLabelName("a".repeat(LABEL_NAME_MAX + 1))).toBeNull();
  });
});

describe("ラベルの付け外し", () => {
  it("複数選んだときの状態（全部／一部／無し）と、押したときに揃える向き", () => {
    const sel = [m(["STARRED"]), m([])];
    expect(labelState(sel, "STARRED")).toBe("some");
    expect(labelState([m(["IMPORTANT"]), m(["IMPORTANT"])], "IMPORTANT")).toBe("all");
    expect(labelState(sel, "Label_1")).toBe("none");
    expect(labelState([], "STARRED")).toBe("none");
    // 一部だけ → 全部 → 無し → 一部だけ（元のまま）
    let p = cycleLabelPending("some", undefined);
    expect(p).toBe(true);
    p = cycleLabelPending("some", p);
    expect(p).toBe(false);
    expect(displayedLabelState("some", p)).toBe("none");
    expect(cycleLabelPending("some", p)).toBeUndefined();
    // 全部・無しから始まるものは、付ける／外すを行き来する（元と同じなら「変えない」）
    expect(cycleLabelPending("all", undefined)).toBe(false);
    expect(cycleLabelPending("all", false)).toBeUndefined();
    expect(cycleLabelPending("none", undefined)).toBe(true);
    expect(cycleLabelPending("none", true)).toBeUndefined();
  });
  it("選んだ付け外しを Gmail の付け外しにする。場所（受信箱・ゴミ箱など）やカテゴリは送らない", () => {
    expect(labelChangeFromSelection({ STARRED: true, IMPORTANT: false, Label_3: true, INBOX: false, TRASH: true, CATEGORY_SOCIAL: true }))
      .toEqual({ addLabelIds: ["STARRED", "Label_3"], removeLabelIds: ["IMPORTANT"] });
    expect(isEditableLabelId("Label_12")).toBe(true);
    expect(isEditableLabelId("SPAM")).toBe(false);
    expect(isEditableLabelId(3)).toBe(false);
    // 一覧の labelIds では場所・カテゴリも絞れる（付け外しはできないまま）
    expect(isListLabelId("SPAM")).toBe(true);
    expect(isListLabelId("TRASH")).toBe(true);
    expect(isListLabelId("CATEGORY_PROMOTIONS")).toBe(true);
    expect(isListLabelId("UNREAD")).toBe(true);
    expect(isEditableLabelId("UNREAD")).toBe(false);
    expect(isListLabelId("INBOX")).toBe(false);
    expect(isListLabelId("SENT")).toBe(false);
  });
  it("画面に先に当て、変わらないメールは送らない。失敗したら触ったラベルだけ元に戻す", () => {
    const change = { addLabelIds: ["Label_1", "IMPORTANT"], removeLabelIds: ["STARRED"] };
    const before = m(["INBOX", "STARRED"]);
    const after = applyLabelChange(before, change);
    expect([...after.labelIds].sort()).toEqual(["IMPORTANT", "INBOX", "Label_1"]);
    expect(labelChangeAffects(after, change)).toBe(false);
    expect(labelChangeAffects(before, change)).toBe(true);
    const same = m(["Label_1", "IMPORTANT"]);
    expect(applyLabelChange(same, change)).toBe(same);
    // そのあいだに既読になった（UNREAD が外れた）変化は残す
    const later = { labelIds: after.labelIds.filter(l => l !== "UNREAD") };
    expect([...restoreLabels(later, ["INBOX", "STARRED", "UNREAD"], change).labelIds].sort()).toEqual(["INBOX", "STARRED"]);
  });
  it("吹き出しに出すラベル：ユーザーのラベルを名前で（一覧に無い ID は出さない）。重要マーク", () => {
    const labels = sanitizeLabels([{ id: "Label_1", name: "B", type: "user" }, { id: "Label_2", name: "A", type: "user" }]);
    expect(messageUserLabels(m(["INBOX", "Label_1", "Label_2", "Label_9"]), labels).map(l => l.name)).toEqual(["A", "B"]);
    expect(messageUserLabels(m(["Label_1"]), undefined)).toEqual([]);
    expect(isImportant(m(["IMPORTANT"]))).toBe(true);
    expect(isImportant(m([]))).toBe(false);
  });
});

describe("ラベルを作った直後の一覧", () => {
  const made = { id: "Label_5", name: "新規", type: "system" as const };
  it("作ったラベルはすぐ選べる一覧に入る（レスポンスに type が無くてもユーザーのラベル）。同じ ID は重ならない", () => {
    const list = upsertCreatedLabel(sanitizeLabels([{ id: "Label_1", name: "既存", type: "user" }]), made);
    expect(selectableLabels(list).map(l => l.name)).toEqual(["既存", "新規"].sort((a, b) => a.localeCompare(b, "ja")));
    expect(upsertCreatedLabel(list, made).filter(l => l.id === "Label_5")).toHaveLength(1);
  });
  it("作る前に始めた取得の古い結果に重ねても、作ったラベルは消えない。取得に含まれていれば二重にしない", () => {
    const stale = sanitizeLabels([{ id: "Label_1", name: "既存", type: "user" }]);
    expect(selectableLabels(mergeCreatedLabels(stale, [made])).map(l => l.id)).toContain("Label_5");
    const fresh = sanitizeLabels([{ id: "Label_5", name: "新規", type: "user" }]);
    expect(mergeCreatedLabels(fresh, [made])).toHaveLength(1);
  });
});
