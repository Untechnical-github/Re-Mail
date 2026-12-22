import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { anyTalkScrollHide, bandScrollTop, BAND_SHOW_NEAR_BOTTOM, labelBandItems, MAX_LABEL_BAND_CHIPS, talkBandsOf, talkScrollHideOf } from "./talkBands";
import { sanitizeUiPrefs } from "./uiPrefs";
import type { GmailLabel } from "./gmailLabels";

const label = (id: string, name: string): GmailLabel => ({ id, name, type: "user" });

describe("talkBandsOf", () => {
  it("スターは既定で出し、重要・ラベル・スクロールで隠すは既定オフ（以前の見た目のまま）", () => {
    expect(talkBandsOf({})).toEqual({ starred: true, important: false, labels: false, hideOnScroll: false });
    expect(talkBandsOf({ starBand: false, importantBand: true, labelBand: true, hideBandsOnScroll: true })).toEqual({ starred: false, important: true, labels: true, hideOnScroll: true });
  });
  it("uiPrefs は boolean だけ残す", () => {
    expect(sanitizeUiPrefs({ starBand: false, importantBand: true, labelBand: "yes", hideBandsOnScroll: 1 })).toEqual({ starBand: false, importantBand: true });
  });
});

describe("talkScrollHideOf", () => {
  it("入力欄・帯は既定オフで、帯は以前の hideBandsOnScroll のまま。ヘッダーは共通の設定（引数）に従う", () => {
    expect(talkScrollHideOf({}, false)).toEqual({ header: false, composer: false, bands: false });
    expect(anyTalkScrollHide(talkScrollHideOf({}, false))).toBe(false);
    expect(talkScrollHideOf({ hideBandsOnScroll: true }, false)).toEqual({ header: false, composer: false, bands: true });
    expect(talkScrollHideOf({ hideComposerOnScroll: true }, true)).toEqual({ header: true, composer: true, bands: false });
    expect(anyTalkScrollHide(talkScrollHideOf({}, true))).toBe(true);
    expect(anyTalkScrollHide(talkScrollHideOf({ hideComposerOnScroll: true }, false))).toBe(true);
  });
  it("以前のメッセージ画面専用のヘッダーの設定（hideTalkHeaderOnScroll）は読まずに捨てる", () => {
    expect(talkScrollHideOf({ hideTalkHeaderOnScroll: true } as Parameters<typeof talkScrollHideOf>[0], false).header).toBe(false);
    expect(sanitizeUiPrefs({ hideTalkHeaderOnScroll: true, hideComposerOnScroll: "yes" })).toEqual({});
    expect(sanitizeUiPrefs({ hideTalkHeaderOnScroll: 1, hideComposerOnScroll: false })).toEqual({ hideComposerOnScroll: false });
  });
});

describe("labelBandItems", () => {
  const labels: Record<string, GmailLabel[]> = {
    "a@example.com": [label("Label_1", "仕事"), label("Label_2", "あとで")],
    "b@example.com": [label("Label_1", "仕事")],
  };
  const of = (acc: string | undefined) => labels[acc || ""];
  it("作成済みのユーザーのラベルを名前の順に、アカウントごとに分けて、メールの順のまま集める", () => {
    const items = labelBandItems([
      { id: "m3", accountId: "a@example.com", labelIds: ["Label_1", "INBOX"] },
      { id: "m2", accountId: "a@example.com", labelIds: ["Label_1", "Label_2"] },
      { id: "m1", accountId: "b@example.com", labelIds: ["Label_1"] },
    ], of);
    expect(items.map(i => [i.name, i.messageIds])).toEqual([["あとで", ["m2"]], ["仕事", ["m3", "m2"]], ["仕事", ["m1"]]]);
  });
  it("一覧に無い（作成されていない・読めていない）ラベル、システムラベル、ゴミ箱・迷惑メール・仮 ID は出さない", () => {
    expect(labelBandItems([
      { id: "m1", accountId: "a@example.com", labelIds: ["Label_9", "STARRED", "IMPORTANT"] },
      { id: "m2", accountId: "a@example.com", labelIds: ["Label_1", "TRASH"] },
      { id: "m3", accountId: "a@example.com", labelIds: ["Label_1", "SPAM"] },
      { id: "fake-1", accountId: "a@example.com", labelIds: ["Label_1"] },
      { id: "m4", accountId: "c@example.com", labelIds: ["Label_1"] },
    ], of)).toEqual([]);
  });
  // 2026-12-22 16:24 本人指示：設定のラベルごとのトグルでオフにしたラベル（uiPrefs.hiddenBandLabels）は出さない。同じ ID でもアカウントが違えば別
  it("オフにしたラベルは出さず、accountId の無いメールは既定のアカウントのものとして見る", () => {
    const emails = [
      { id: "m3", accountId: "a@example.com", labelIds: ["Label_1", "Label_2"] },
      { id: "m1", accountId: "b@example.com", labelIds: ["Label_1"] },
      { id: "m0", labelIds: ["Label_1"] },
    ];
    const ofDefault = (acc: string | undefined) => labels[acc || "a@example.com"];
    expect(labelBandItems(emails, ofDefault, ["label:a%40example.com:Label_1"], "a@example.com").map(i => [i.key, i.messageIds]))
      .toEqual([["a@example.com:Label_2", ["m3"]], ["b@example.com:Label_1", ["m1"]]]);
    expect(labelBandItems(emails, ofDefault, [], "a@example.com").map(i => i.messageIds)).toEqual([["m3"], ["m3"], ["m1"], ["m0"]]);
    expect(sanitizeUiPrefs({ hiddenBandLabels: ["label:a%40example.com:Label_1", "label:x:INBOX", "bad", 1] }).hiddenBandLabels).toEqual(["label:a%40example.com:Label_1"]);
  });
  it(`ラベルは ${MAX_LABEL_BAND_CHIPS} 個まで`, () => {
    const many = Array.from({ length: MAX_LABEL_BAND_CHIPS + 1 }, (_, i) => label(`Label_${i}`, `L${String(i).padStart(3, "0")}`));
    const items = labelBandItems([{ id: "m1", accountId: "a@example.com", labelIds: many.map(l => l.id) }], () => many);
    expect(items.length).toBe(MAX_LABEL_BAND_CHIPS);
    expect(items[0].name).toBe("L000");
  });
});

describe("bandScrollTop", () => {
  it("一番下の近く（境目ちょうどを含む）では 0、そこから先は距離の増えた分だけ増える", () => {
    expect(bandScrollTop(0)).toBe(0);
    expect(bandScrollTop(BAND_SHOW_NEAR_BOTTOM)).toBe(0);
    expect(bandScrollTop(BAND_SHOW_NEAR_BOTTOM + 1)).toBe(1);
    expect(bandScrollTop(BAND_SHOW_NEAR_BOTTOM + 500)).toBe(500);
  });
  it("数でない距離・負の距離は 0", () => {
    expect(bandScrollTop(Number.NaN)).toBe(0);
    expect(bandScrollTop(Number.POSITIVE_INFINITY)).toBe(0);
    expect(bandScrollTop(-30)).toBe(0);
  });
});

describe("メッセージ画面の帯の画面", () => {
  const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
  it("トークは設定に従って帯を出し、スクロールでまとめて隠す", () => {
    const talk = read("app/components/TalkView.tsx");
    expect(talk).toContain("bands.starred && computed.starredMsgsInChat");
    expect(talk).toContain("bands.important && computed.importantMsgsInChat");
    expect(talk).toContain("bands.labels && computed.labelBandInChat");
    expect(talk).toContain("useNavProgress(");
    expect(talk).toContain("bandScrollTop(");
  });
  it("設定に帯と入力欄の切り替えがあり、メッセージ画面のヘッダーは共通のヘッダーの1つで切り替える", () => {
    const settings = read("app/components/modals/SettingsModal.tsx");
    for (const k of ["starBand", "importantBand", "labelBand", "hideBandsOnScroll", "hideComposerOnScroll"]) expect(settings).toContain(`setUiPrefs({ ${k}: on })`);
    expect(settings).not.toContain("hideTalkHeaderOnScroll");
    expect(read("app/components/TalkView.tsx")).toContain("talkScrollHideOf(state.uiPrefs, scrollHide.homeHeader)");
  });
});
