import { describe, it, expect } from "vitest";
import { chatConfigSaveName, messageConfigSaveName, isRenamed, nameAfterReset } from "./configName";
import type { ChatConfig, MessageConfig } from "../types/mail";
import { encodeRoomKey, asLocalKey } from "./roomKey";

const ME = "user@example.com";

describe("chatConfigSaveName（チャットの設定の保存形）", () => {
  it("ピン留めした個人チャットは名前だけで、永続読み込みの値（forceFetch・ids）を書かない", () => {
    // 古いデータの値が state に混ざっていても書かない
    const legacy = { customName: "山田さん", isPinned: true, forceFetch: true, persistedIds: ["aaa111"] } as ChatConfig;
    expect(chatConfigSaveName(legacy, 1)).toBe("山田さん");
    expect(chatConfigSaveName({ isPinned: true }, 1)).toBe("");
  });

  it("グループはピン留めしても forceFetch・ids・filterIncludeExisting を書かない", () => {
    const legacy = { customName: "G", isPinned: true, isGroup: true, groupMembers: [asLocalKey("a")], forceFetch: true, persistedIds: ["x"], filterIncludeExisting: false } as ChatConfig;
    const saved = JSON.parse(chatConfigSaveName(legacy, 5));
    expect(saved).toMatchObject({ updatedAt: 5, name: "G", isGroup: true, groupMembers: ["a"] });
    expect(saved).not.toHaveProperty("forceFetch");
    expect(saved).not.toHaveProperty("ids");
    expect(saved).not.toHaveProperty("filterIncludeExisting");
  });

  it("継続フィルター（チャットのアーカイブの継続ルールを含む）は条件とアクションを残す", () => {
    const crit = { conditionSets: [{ textRules: [{ field: "subject" as const, mode: "contains" as const, keyword: "報告" }] }] };
    const saved = JSON.parse(chatConfigSaveName({ customName: "F", filterCriteria: crit, filterAction: "archive", filterContinuous: true, filterArchiveRoom: asLocalKey("tanaka@example.com") }, 1));
    expect(saved).toMatchObject({ name: "F", filterCriteria: crit, filterAction: "archive", filterContinuous: true, filterArchiveRoom: "tanaka@example.com" });
  });
});

describe("messageConfigSaveName（メッセージのピン留めの保存形）", () => {
  it("属するチャット（roomId）だけを書き、forceFetch を書かない", () => {
    const roomId = encodeRoomKey(ME, asLocalKey("田中"));
    const legacy = { isPinned: true, forceFetch: true, roomId } as MessageConfig;
    expect(JSON.parse(messageConfigSaveName(legacy))).toEqual({ roomId });
    expect(messageConfigSaveName({ isPinned: true })).toBe("");
  });
});

describe("名前変更のリセット（手動のグループは作成時の名前に戻す）", () => {
  const group = (customName: string | undefined, createdName?: string): ChatConfig => ({ isGroup: true, groupMembers: [], customName, createdName });
  it("手動のグループの作成時の名前は保存され、名前変更とは見なさない", () => {
    expect(JSON.parse(chatConfigSaveName(group("A", "A"), 1)).createdName).toBe("A");
    expect(isRenamed(group("A", "A"))).toBe(false);
  });
  it("名前を変えたグループはリセット対象で、リセットすると作成時の名前になる", () => {
    const cfg = group("B", "A");
    expect(isRenamed(cfg)).toBe(true);
    expect(nameAfterReset(cfg)).toBe("A");
  });
  it("作成時の名前を持たない以前のグループはリセット対象にしない（戻す先が無い）", () => {
    expect(isRenamed(group("B"))).toBe(false);
  });
  it("個人チャット・自動のグループは名前を外す（相手の名前・参加者の名前に戻る）", () => {
    expect(isRenamed({ customName: "友" })).toBe(true);
    expect(nameAfterReset({ customName: "友" })).toBeUndefined();
    const auto: ChatConfig = { isGroup: true, autoGroup: true, customName: "皆" };
    expect(isRenamed(auto)).toBe(true);
    expect(nameAfterReset(auto)).toBeUndefined();
    expect(isRenamed({ isPinned: true })).toBe(false);
  });
});
