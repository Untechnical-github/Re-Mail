import { describe, it, expect } from "vitest";
import { replySearchResults, REPLY_SEARCH_TARGET_LABELS, type ReplySearch } from "./replyTargetSearch";

type Box = "inbox" | "archive";
type M = { id: string; subject?: string; body?: string; date: string; box: Box; isMe?: boolean };
const mails: M[] = [
  { id: "1", subject: "見積のお願い", body: "よろしく", date: "2026-12-01T00:00:00Z", box: "inbox" },
  { id: "2", subject: "Re: 会議", body: "見積は明日送ります", date: "2026-12-03T00:00:00Z", box: "inbox", isMe: true },
  { id: "3", subject: "見積（アーカイブ）", body: "", date: "2026-12-02T00:00:00Z", box: "archive" },
  { id: "4", subject: undefined, body: undefined, date: "2026-12-04T00:00:00Z", box: "inbox" },
];
const boxes = { inbox: true, archive: true };
const run = (s: Partial<ReplySearch<Box>>) => replySearchResults(mails, { keyword: "見積", targets: null, boxes, direction: "all", ...s }, m => m.box).map(m => m.id);

describe("返信元を選択の検索", () => {
  it("対象は件名・本文だけ（宛先名・アドレスは無い）", () => {
    expect(Object.keys(REPLY_SEARCH_TARGET_LABELS)).toEqual(["subject", "body"]);
  });
  it("キーワードが空なら何も出さない", () => {
    expect(run({ keyword: "  " })).toEqual([]);
  });
  it("対象が全部（null）なら件名か本文に含むもの。新しい順", () => {
    expect(run({})).toEqual(["2", "3", "1"]);
  });
  it("対象を件名だけ・本文だけにできる", () => {
    expect(run({ targets: ["subject"] })).toEqual(["3", "1"]);
    expect(run({ targets: ["body"] })).toEqual(["2"]);
  });
  it("場所で絞る・大文字小文字を区別しない", () => {
    expect(run({ boxes: { inbox: true, archive: false } })).toEqual(["2", "1"]);
    expect(replySearchResults([{ subject: "Invoice", date: "2026-12-01T00:00:00Z" }], { keyword: "INVOICE", targets: null, boxes: { inbox: true }, direction: "all" }, () => "inbox" as const)).toHaveLength(1);
  });
  it("並び替えの代わりに方向で絞る（受信＝自分が送ったもの以外・送信＝自分が送ったもの）。並びは常に新しい順", () => {
    expect(run({ direction: "received" })).toEqual(["3", "1"]);
    expect(run({ direction: "sent" })).toEqual(["2"]);
    expect(run({ direction: "sent", boxes: { inbox: false, archive: true } })).toEqual([]);
  });
});
