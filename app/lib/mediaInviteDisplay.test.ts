import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";

const emailModal = readFileSync("app/components/modals/EmailModal.tsx", "utf8");
const talkView = readFileSync("app/components/TalkView.tsx", "utf8");
const inviteCard = readFileSync("app/components/InviteCard.tsx", "utf8");

// 2026-12-31 本人指示：予定カードはメールのモーダルに出さない・「非表示」の廃止・「画像と動画」の設定
describe("予定カードと画像・動画の出し方", () => {
  it("メールのモーダルに予定カードを置かない", () => {
    expect(emailModal).not.toContain("InviteSlot");
    expect(emailModal).not.toContain("InviteCard");
  });
  it("吹き出しの予定カードはモーダルを開いている間も出す", () => {
    expect(talkView).toContain("{email.invite && (");
    expect(talkView).not.toContain("state.emailModal?.email.id !== email.id");
  });
  it("予定カードに「非表示」の分岐が無い", () => {
    expect(inviteCard).not.toContain('"hidden"');
  });
  it("「ボタンを押して表示」では画像・動画をその場で読まず、添付の入口にする", () => {
    expect(talkView).toContain("mediaMode === \"direct\" && att.mimeType.startsWith('image/')");
    expect(talkView).toContain("mediaMode === \"direct\" && att.mimeType.startsWith('video/')");
  });
});
