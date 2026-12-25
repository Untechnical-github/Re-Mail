import { describe, it, expect } from "vitest";
import { boxCountsText, moveConfirmText, inSelectedBoxes, boxSelectionKey, unarchiveConfirmText } from "./boxSummary";

const m = (id: string, labelIds: string[], accountId?: string) => ({ id, labelIds, accountId });

describe("moveConfirmText", () => {
  it("場所ごとの件数を受信箱・アーカイブ・送信済みの順に並べ、0件の場所は出さない", () => {
    const list = [m("a", ["INBOX"]), m("b", []), m("c", ["INBOX"]), m("d", []), m("e", [])];
    expect(moveConfirmText(list, "ゴミ箱")).toBe("受信箱2件、アーカイブ3件のメールをゴミ箱に移動します。");
    const sent = [m("a", ["INBOX"]), m("b", ["SENT"]), m("c", ["INBOX"]), m("d", ["SENT"]), m("e", ["SENT", "INBOX"])];
    expect(moveConfirmText(sent, "アーカイブ")).toBe("受信箱2件、送信済み3件のメールをアーカイブに移動します。");
  });
  it("1か所だけ・迷惑メール・ゴミ箱も数える。対象が無ければ空", () => {
    expect(moveConfirmText([m("a", ["SPAM"])], "アーカイブ")).toBe("迷惑メール1件のメールをアーカイブに移動します。");
    expect(boxCountsText([m("a", ["TRASH", "SENT"])])).toBe("ゴミ箱1件");
    expect(moveConfirmText([], "ゴミ箱")).toBe("");
  });
  it("同じメールは1件に数え、ほかのアカウントの同じ ID は別に数える", () => {
    expect(boxCountsText([m("a", ["INBOX"]), m("a", ["INBOX"]), m("a", ["INBOX"], "x@example.com")])).toBe("受信箱2件");
  });
});

describe("inSelectedBoxes", () => {
  const list = [m("a", ["INBOX"]), m("b", []), m("c", ["INBOX"], "x@example.com")];
  it("選んだアカウント×場所のメールだけ残す（アカウントが無いメールは主アカウント）", () => {
    expect(inSelectedBoxes(list, [boxSelectionKey("me@example.com", "INBOX")], "me@example.com").map(e => e.id)).toEqual(["a"]);
    expect(inSelectedBoxes(list, [boxSelectionKey("x@example.com", "INBOX"), boxSelectionKey("me@example.com", "ARCHIVE")], "me@example.com").map(e => e.id)).toEqual(["b", "c"]);
  });
  it("場所を渡さなければそのまま・空なら何も残さない", () => {
    expect(inSelectedBoxes(list, undefined, "me@example.com")).toHaveLength(3);
    expect(inSelectedBoxes(list, [], "me@example.com")).toHaveLength(0);
  });
});

describe("unarchiveConfirmText（アーカイブの解除の確認。2026-12-25 本人指示）", () => {
  it("受け取ったメールは受信箱、送ったメールは送信済みに数え、0件の行き先は出さない", () => {
    expect(unarchiveConfirmText([m("a", []), m("b", ["IMPORTANT"])])).toBe("2件のメールを受信箱に移動します。");
    expect(unarchiveConfirmText([m("a", []), m("b", ["SENT"]), m("c", ["SENT"])])).toBe("1件のメールを受信箱に、2件のメールを送信済みに移動します。");
    expect(unarchiveConfirmText([m("b", ["SENT"])])).toBe("1件のメールを送信済みに移動します。");
  });
  it("対象が無ければ空。同じメールは1件、ほかのアカウントの同じ ID は別に数える", () => {
    expect(unarchiveConfirmText([])).toBe("");
    expect(unarchiveConfirmText([m("a", []), m("a", []), m("a", [], "x@example.com")])).toBe("2件のメールを受信箱に移動します。");
  });
});
