import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { forwardAttachments, planForwardImages, type ForwardImageRef } from "./forwardCompose";
import { finalizeOutgoing, type FinalizeInput } from "./outgoingMail";
import { COMPOSE_LIMITS, hasForwardQuote, isComposeBodyEmpty, isComposeSendable, withQuote, withSignature, buildQuoteHtml } from "./composeHtml";
import { forwardQuoteHtml, forwardSubjectFor } from "./replyCompose";
import { sendFailureRetryable } from "./sendVerify";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const original = { from: "相手 <a@example.com>", date: new Date(2026, 0, 1, 9, 5), subject: "見積書", to: "me@example.com", text: "元の本文" };
const base: FinalizeInput = {
  accountEmail: "me@example.com", html: "", images: [], attachments: [], to: "b@example.com", subject: forwardSubjectFor("見積書"),
  replyToMessage: null, alias: null, maxTotalBytes: COMPOSE_LIMITS.maxTotalBytes,
};

// 2026-12-31 本人指示：転送は宛先を選んだら相手のチャットを開き、入力欄に引用（見出し付き）・件名「Fwd: 元の件名」・添付を入れ、書き換えてから通常の送信で送る
describe("入力欄の転送の引用", () => {
  const html = withQuote("", forwardQuoteHtml(original));
  it("転送の引用だと分かり、本文が空でも送れる（返信の引用だけでは送れない）", () => {
    expect(hasForwardQuote(html)).toBe(true);
    expect(isComposeBodyEmpty(html)).toBe(true);
    expect(isComposeSendable(html)).toBe(true);
    const reply = withQuote("", buildQuoteHtml("2026年1月1日(木) 9:05 a <a@example.com>:", null, "元"));
    expect(hasForwardQuote(reply)).toBe(false);
    expect(isComposeSendable(reply)).toBe(false);
    expect(isComposeSendable("<div><br></div>")).toBe(false);
    expect(isComposeSendable("<div>本文</div>")).toBe(true);
  });
  it("引用ごと消したら転送の引用ではない", () => {
    expect(hasForwardQuote(withQuote(html, null))).toBe(false);
  });
  it("送る形：本文 → 転送の見出しと元の本文 → 署名。元のスレッドには入れない（threadId・In-Reply-To・References なし）", () => {
    const withText = withQuote(withSignature("<div>ご確認ください</div>", "<div>山田</div>", "reply"), forwardQuoteHtml(original));
    const r = finalizeOutgoing({ ...base, html: withText });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    const t = r.payload.body.replace(/\r\n/g, "\n");
    expect(t.indexOf("ご確認ください")).toBeLessThan(t.indexOf("---------- Forwarded message ---------"));
    // テキスト版は純正と同じ変換（太字の差出人の名前は *名前*）
    expect(t).toContain("---------- Forwarded message ---------\nFrom: *相手* <a@example.com>\nDate: 2026年1月1日(木) 9:05\nSubject: 見積書\nTo: <me@example.com>");
    expect(t.indexOf("元の本文")).toBeLessThan(t.indexOf("山田"));
    expect(r.payload.subject).toBe("Fwd: 見積書");
    expect(r.payload.threadId).toBeUndefined();
    expect(r.payload.inReplyTo).toBeUndefined();
    expect(r.payload.references).toBeUndefined();
    // 吹き出しの本文（送った直後の表示）は書いた文だけ
    expect(r.bodyText).toBe("ご確認ください");
  });
  it("件名を書き換えたらそのまま、空にしたら空のまま送る", () => {
    const r = finalizeOutgoing({ ...base, html, subject: "見積書の件" });
    expect(r.ok && r.payload.subject).toBe("見積書の件");
    const e = finalizeOutgoing({ ...base, html, subject: "" });
    expect(e.ok && e.payload.subject).toBe("");
  });
});

describe("転送の添付", () => {
  const ref = (n: number, over: Partial<ForwardImageRef> = {}): ForwardImageRef => ({ contentId: `c${n}`, attachmentId: `a${n}`, mimeType: "image/png", size: 100, filename: `i${n}.png`, ...over });
  it("本文中の画像は入力欄の決まり（20枚・1枚10MB・種類）に入るものだけ取り、入らないものは転送の添付として引き継ぐ", () => {
    const refs = [ref(0, { size: COMPOSE_LIMITS.maxImageBytes }), ref(1, { size: COMPOSE_LIMITS.maxImageBytes + 1 }), ref(2, { mimeType: "image/tiff" }), ref(3, { size: 0 }),
      ...Array.from({ length: COMPOSE_LIMITS.maxImages }, (_, i) => ref(10 + i))];
    const { download, carry } = planForwardImages(refs);
    expect(download).toHaveLength(COMPOSE_LIMITS.maxImages);
    expect(download[0].contentId).toBe("c0");
    expect(carry.map(r => r.contentId)).toEqual(["c1", "c2", "c3", "c29"]);
  });
  it("元のメールの添付と引き継ぐ画像は中身を持たず、元のメッセージ ID を付ける。送信直後の仮のメールからは付けない", () => {
    const list = forwardAttachments("m1", [{ filename: "見積.pdf", mimeType: "application/pdf", size: 10 }], [ref(1)]);
    expect(list).toEqual([
      { filename: "見積.pdf", mimeType: "application/pdf", size: 10, data: "", forwardFrom: "m1" },
      { filename: "i1.png", mimeType: "image/png", size: 100, data: "", forwardFrom: "m1" },
    ]);
    expect(forwardAttachments("fake-1", [{ filename: "a", mimeType: "x", size: 1 }], [ref(1)])).toEqual([]);
  });
  it("送るときはサーバーに元のメールから取り直させ、入力欄に残っている分（名前と大きさ）だけを付ける", () => {
    const html = withQuote("", forwardQuoteHtml(original));
    const atts = [...forwardAttachments("m1", [{ filename: "見積.pdf", mimeType: "application/pdf", size: 10 }], []), { filename: "追加.txt", mimeType: "text/plain", size: 3, data: "YWJj" }];
    const r = finalizeOutgoing({ ...base, html, attachments: atts });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payload.forwardAttachmentsFrom).toBe("m1");
    expect(r.payload.forwardAttachmentList).toEqual([{ filename: "見積.pdf", size: 10 }]);
    expect(r.payload.attachments).toEqual([{ filename: "追加.txt", mimeType: "text/plain", data: "YWJj" }]);
    // 外したら付けない
    const none = finalizeOutgoing({ ...base, html, attachments: [] });
    expect(none.ok && none.payload.forwardAttachmentsFrom).toBeUndefined();
  });
  it("大きさの上限（25MB）は転送の添付も数え、ちょうどなら送れる", () => {
    const html = withQuote("", forwardQuoteHtml(original));
    const at = (size: number) => forwardAttachments("m1", [{ filename: "a", mimeType: "x", size }], []);
    expect(finalizeOutgoing({ ...base, html, attachments: at(COMPOSE_LIMITS.maxTotalBytes) }).ok).toBe(true);
    expect(finalizeOutgoing({ ...base, html, attachments: at(COMPOSE_LIMITS.maxTotalBytes + 1) })).toEqual({ ok: false, error: "tooLarge" });
  });
  it("2通の転送の添付が混ざっていたら、どちらも落とさずに送らない", () => {
    const html = withQuote("", forwardQuoteHtml(original));
    const atts = [...forwardAttachments("m1", [{ filename: "a", mimeType: "x", size: 1 }], []), ...forwardAttachments("m2", [{ filename: "b", mimeType: "x", size: 1 }], [])];
    expect(finalizeOutgoing({ ...base, html, attachments: atts })).toEqual({ ok: false, error: "forwardMixed" });
  });
  it("元のメールにもう無い添付（409）は再試行を出さない", () => {
    expect(sendFailureRetryable({ code: "FORWARD_ATTACHMENTS_FAILED", status: 409 })).toBe(false);
    expect(sendFailureRetryable({ code: "FORWARD_ATTACHMENTS_FAILED", status: 502 })).toBe(true);
  });
});

describe("転送の流れ（画面とサーバー）", () => {
  it("宛先を選んだらそのまま送らず、相手のチャットを開いて入力欄に入れる", () => {
    const modal = read("app/components/modals/ComposeNewChatModal.tsx");
    expect(modal).toContain("void startForward(modal.forwardMessage, target, list);");
    expect(modal).not.toContain("forwardMessageTo");
    const fwd = read("app/hooks/useForward.ts");
    expect(fwd).toContain("subject: forwardSubjectFor(source.subject || \"\")");
    expect(fwd).toContain("html: withQuote(\"\", quote)");
    expect(fwd).toContain("const alias = pickSendAs(sendAsList,");
    // 開くチャットに書きかけがあれば、確認を出さずに（同期がオンなら Gmail に保存してから）端末に退かし、転送の内容に入れ替える（退かせなければ入れ替えない）
    expect(fwd).not.toContain("confirmLabel");
    expect(fwd).not.toContain("setComposeDialog");
    expect(fwd).toContain("if (core.enabledFor(dest.room)) await core.enqueue(dest.room);");
    expect(fwd).toContain("if (!(await stashInput(dest.room, { ...now.content, updatedAt, gmail: now.link }, true))) { showErrorToast(DRAFT_SAVE_FAILED, retry); return; }\n      carry.replace = true;");
    expect(fwd).not.toContain("hasUnsavedChanges");
    expect(fwd).toContain("gmailDrafts.core.setLink(dest.room, { ...EMPTY_LINK })");
    expect(read("app/hooks/useDrafts.ts")).toContain("carry?.replace ? { ...EMPTY_LINK }");
    expect(read("app/hooks/useSend.ts")).not.toContain("forwardMessageTo");
  });
  it("サーバーは入力欄に残っている転送の添付だけを元のメールから取り直す", () => {
    const route = read("app/api/emails/route.ts");
    expect(route).toContain("const forwarded = await loadForwardAttachments(accessToken, forwardFrom, html, want);");
    expect(route).toContain('status: stage === "missing" ? 409 : 502');
  });
});
