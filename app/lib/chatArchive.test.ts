import { describe, it, expect } from "vitest";
import { isChatArchiveRule, archivedRoomsOf, archivedRoomsFromFilters,
  EMPTY_CHAT_MOVE_RESULT, addChatMoveResult, chatMoveResultToast, archiveFailMessage, moveFailMessage, mailFailMessage, labelFailMessage } from "./chatArchive";
import { asLocalKey, encodeRoomKey, type RoomKeyStr } from "./roomKey";
import type { ChatConfig } from "../types/mail";

const ME = "me@example.com";
// 受信でも自分のアドレスになる sendAs（主アドレスのプラスエイリアス。receivingAddresses）
const SALES = "me+sales@example.com";

describe("継続ルール", () => {
  const room = encodeRoomKey(ME, asLocalKey("田中"));
  const rule = encodeRoomKey(ME, asLocalKey("filter:archive-1"));
  const configs = {
    [rule]: { customName: "田中", filterAction: "archive", filterContinuous: true, filterArchiveRoom: asLocalKey("田中") },
    [encodeRoomKey(ME, asLocalKey("filter:2"))]: { filterAction: "archive", filterContinuous: true, filterCriteria: { accountEmail: ME } },
  } as Record<RoomKeyStr, ChatConfig>;
  it("filterArchiveRoom のある継続のアーカイブだけが、チャットのアーカイブのルール", () => {
    expect(isChatArchiveRule(configs[rule])).toBe(true);
    expect(isChatArchiveRule({ filterAction: "archive", filterContinuous: false, filterArchiveRoom: asLocalKey("田中") })).toBe(false);
    expect(isChatArchiveRule(undefined)).toBe(false);
  });
  it("アーカイブしているチャット（同じアカウントの複合キー）からルールの行を引ける", () => {
    const map = archivedRoomsOf(configs);
    expect([...map.entries()]).toEqual([[room, { kind: "legacy", ruleKey: rule }]]);
  });
});

describe("Gmail のチャットのアーカイブのフィルター → アーカイブしているチャット", () => {
  const OTHER_ACC = "work@example.com";
  const r1 = encodeRoomKey(ME, asLocalKey("a@example.com"));
  const r2 = encodeRoomKey(ME, asLocalKey("auto:b@example.com,c@example.com"));
  const r3 = encodeRoomKey(ME, asLocalKey("a@example.com"), SALES);
  const r4 = encodeRoomKey(OTHER_ACC, asLocalKey("a@example.com"));
  const r5 = encodeRoomKey(ME, asLocalKey("d@example.com"));
  const addrs: Record<string, string[]> = { [r1]: ["a@example.com"], [r2]: ["c@example.com", "b@example.com"], [r3]: ["a@example.com"], [r4]: ["a@example.com"], [r5]: [] };
  const of = (r: RoomKeyStr) => addrs[r] || [];
  it("個人は相手のアドレス、グループは参加者の組が同じチャット。同じアカウントだけ。自分のアドレスの無いフィルターはどの自分のアドレスのチャットにも当たる", () => {
    const map = archivedRoomsFromFilters([r1, r2, r3, r4, r5], [
      { account: ME, filterId: "f1", addresses: ["A@example.com"], ownAddress: null },
      { account: ME, filterId: "f2", addresses: ["b@example.com", "c@example.com"], ownAddress: null },
    ], of);
    expect([...map.keys()].sort()).toEqual([r1, r2, r3].sort());
    expect(map.get(r2)).toMatchObject({ kind: "gmail", filterId: "f2" });
  });
  it("自分のアドレスのあるフィルターは、そのアドレスのチャットだけ", () => {
    const map = archivedRoomsFromFilters([r1, r3], [{ account: ME, filterId: "f3", addresses: ["a@example.com"], ownAddress: SALES }], of);
    expect([...map.keys()]).toEqual([r3]);
  });
  it("フィルターが無ければ空。壊れたキーは飛ばす", () => {
    expect(archivedRoomsFromFilters([r1], [], of).size).toBe(0);
    expect(archivedRoomsFromFilters(["broken" as RoomKeyStr], [{ account: ME, filterId: "f", addresses: ["a@example.com"], ownAddress: null }], of).size).toBe(0);
  });
});

describe("chatMoveResultToast（チャットのアーカイブ・解除の結果を1つのトーストで伝える）", () => {
  const r = (o: Partial<typeof EMPTY_CHAT_MOVE_RESULT>) => ({ ...EMPTY_CHAT_MOVE_RESULT, ...o });

  // 本番テスト第2巡の再現：画面のメール1通と、読み込んでいないメール0通がすべてアーカイブできたときは、成功だけを伝える
  it("すべて動かせたら何も出さない（結果は画面で分かる。失敗のトーストも出さない）", () => {
    expect(chatMoveResultToast("archive", addChatMoveResult(r({ moved: 1 }), r({ moved: 0 })))).toBeNull();
    expect(chatMoveResultToast("unarchive", r({ moved: 2 }))).toBeNull();
  });

  it("対象が0件でも失敗にしない", () => {
    expect(chatMoveResultToast("archive", r({}))).toBeNull();
    expect(chatMoveResultToast("unarchive", r({}))).toBeNull();
  });

  it("受け付けなかった・探せなかった・途中で失敗したときは、できなかったことだけを伝える（件数・案内・括弧書きは出さない。2026-12-27 本人指示）", () => {
    expect(chatMoveResultToast("archive", r({ moved: 2, failed: 3 }))).toEqual({ kind: "error", message: "3件のメールのアーカイブに失敗しました" });
    expect(chatMoveResultToast("unarchive", r({ moved: 2, failed: 1 }))).toEqual({ kind: "error", message: "1件のメールのアーカイブ解除に失敗しました" });
    // 途中の例外で動かせなかったメールも、数えた件数を入れた同じ形にする（件数なしの文は無い）
    expect(chatMoveResultToast("archive", r({ moved: 3, failed: 4 }))).toEqual({ kind: "error", message: "4件のメールのアーカイブに失敗しました" });
    expect(chatMoveResultToast("unarchive", r({ failed: 2 }))).toEqual({ kind: "error", message: "2件のメールのアーカイブ解除に失敗しました" });
  });

  it("件数の上限・打ち切りの知らせは無い（5000件でもほかと同じく何も出さない。2026-12-29 本人指示）", () => {
    expect(chatMoveResultToast("archive", r({ moved: 5000 }))).toBeNull();
    expect(chatMoveResultToast("unarchive", r({ moved: 5001 }))).toBeNull();
  });
});

describe("archiveFailMessage", () => {
  it("アーカイブ・解除の失敗の文は件数入り", () => {
    expect(archiveFailMessage("archive", 1)).toBe("1件のメールのアーカイブに失敗しました");
    expect(archiveFailMessage("unarchive", 1000)).toBe("1000件のメールのアーカイブ解除に失敗しました");
  });
});

describe("moveFailMessage", () => {
  it("件数入りの形", () => {
    expect(moveFailMessage(1)).toBe("1件のメールの移動に失敗しました");
    expect(moveFailMessage(1000)).toBe("1000件のメールの移動に失敗しました");
  });
});

describe("mailFailMessage", () => {
  it("削除・既読・未読も件数入り", () => {
    expect(mailFailMessage("削除", 3)).toBe("3件のメールの削除に失敗しました");
    expect(mailFailMessage("既読", 1)).toBe("1件のメールの既読に失敗しました");
    expect(mailFailMessage("未読", 1000)).toBe("1000件のメールの未読に失敗しました");
  });
});

describe("labelFailMessage", () => {
  const add = (...ids: string[]) => ({ addLabelIds: ids, removeLabelIds: [] });
  const rem = (...ids: string[]) => ({ addLabelIds: [], removeLabelIds: ids });
  it("付ける・外す・混在と名前", () => {
    expect(labelFailMessage(add("STARRED"), 3)).toBe("3件のメールにスターを付けられませんでした");
    expect(labelFailMessage(add("IMPORTANT"), 1)).toBe("1件のメールに重要を付けられませんでした");
    expect(labelFailMessage(add("Label_1"), 2)).toBe("2件のメールのラベルの編集に失敗しました");
    expect(labelFailMessage(rem("STARRED"), 3)).toBe("3件のメールからスターを外せませんでした");
    expect(labelFailMessage(rem("IMPORTANT"), 1000)).toBe("1000件のメールから重要を外せませんでした");
    expect(labelFailMessage(rem("Label_1"), 2)).toBe("2件のメールのラベルの編集に失敗しました");
    expect(labelFailMessage(add("STARRED", "IMPORTANT"), 2)).toBe("2件のメールのラベルの編集に失敗しました");
    expect(labelFailMessage({ addLabelIds: ["Label_1"], removeLabelIds: ["Label_2"] }, 2)).toBe("2件のメールのラベルの編集に失敗しました");
  });
  it("同じスターの付け外しが混ざるときも付け外しの文にしない", () => {
    expect(labelFailMessage({ addLabelIds: ["STARRED"], removeLabelIds: ["STARRED"] }, 2)).toBe("2件のメールのラベルの編集に失敗しました");
  });
  it("件数が分からないときは件数なし", () => {
    expect(labelFailMessage(add("STARRED"))).toBe("メールにスターを付けられませんでした");
    expect(labelFailMessage(rem("STARRED"))).toBe("メールからスターを外せませんでした");
    expect(labelFailMessage({ addLabelIds: ["Label_1"], removeLabelIds: ["Label_2"] })).toBe("メールのラベルの編集に失敗しました");
  });
});
