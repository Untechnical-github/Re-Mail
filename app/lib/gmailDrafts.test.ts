import { describe, it, expect } from "vitest";
import { draftFingerprint, planDraftSave, fitsKeepalive, KEEPALIVE_MAX_BYTES, judgeDraftSend, readGmailLink, isRetryableSaveStatus, EMPTY_LINK, draftTargetAddress, draftRecipients, recipientsOrDefault, planDraftReconcile, newestDraft, normalizeDraftCids, normalizedFingerprint, hasUnsavedChanges, planCarriedLink, sentMarkOf, isSentLeftover, draftMetaHasText, showsChatDraftCount, roomDraftCount, type DraftContent, type GmailDraftLink } from "./gmailDrafts";

const content: DraftContent = { subject: "", html: "<div>本文</div>", images: [], attachments: [], replyToMessage: null, recipients: null };

describe("draftFingerprint", () => {
  it("同じ中身なら同じ、どこか変われば違う", () => {
    const fp = draftFingerprint(content);
    expect(draftFingerprint({ ...content })).toBe(fp);
    expect(draftFingerprint({ ...content, html: "<div>本文。</div>" })).not.toBe(fp);
    expect(draftFingerprint({ ...content, subject: "件名" })).not.toBe(fp);
    expect(draftFingerprint({ ...content, recipients: [{ address: "a@example.com", role: "cc" }] })).not.toBe(fp);
    expect(draftFingerprint({ ...content, attachments: [{ filename: "a.pdf", size: 1, mimeType: "application/pdf" }] })).not.toBe(fp);
    expect(draftFingerprint({ ...content, replyToMessage: { id: "m1" } })).not.toBe(fp);
  });
  it("端末に置ける形（英数字だけ）", () => {
    expect(draftFingerprint(content)).toMatch(/^[0-9a-z]{1,40}$/);
  });
});

describe("planDraftSave", () => {
  const link = { ...EMPTY_LINK };
  const plan = (over: Partial<Parameters<typeof planDraftSave>[0]>) => planDraftSave({ enabled: true, isGroup: false, content, link, recipientCount: 1, ...over });

  it("変わっていなければ保存しない（dirty でない）", () => {
    expect(plan({ link: { ...link, syncedFingerprint: draftFingerprint(content) } })).toBe("skip");
  });
  it("変わっていれば保存する", () => {
    expect(plan({})).toBe("save");
    expect(plan({ link: { ...link, draftId: "r1", syncedFingerprint: "old" } })).toBe("save");
  });
  it("同期がオフ・グループチャット・宛先が1人もいないときは保存しない", () => {
    expect(plan({ enabled: false })).toBe("skip");
    expect(plan({ isGroup: true })).toBe("skip");
    expect(plan({ recipientCount: 0 })).toBe("skip");
  });
  it("空で、保存された宛先が既定と同じ（recipientsDefault）でも Gmail の下書きを消す。添付があれば消さない", () => {
    const empty = { ...content, subject: "", html: "<div><br></div>", recipients: [{ address: "a@example.com", role: "to" as const }] };
    expect(plan({ content: empty, link: { ...link, draftId: "r1", syncedFingerprint: "old" }, recipientsDefault: true })).toBe("delete");
    expect(plan({ content: empty, link: { ...link, draftId: "r1", syncedFingerprint: "old" } })).toBe("save");
    expect(plan({ content: { ...empty, attachments: [{ filename: "a.pdf", size: 1, mimeType: "application/pdf" }] }, link: { ...link, draftId: "r1", syncedFingerprint: "old" }, recipientsDefault: true })).toBe("save");
  });
  it("本文が空で添付も無く、宛先と返信元が既定に戻ったら、Gmail の下書きを消す", () => {
    const empty = { ...content, html: "<div><br></div>" };
    expect(plan({ content: empty, link: { ...link, draftId: "r1", syncedFingerprint: "old" } })).toBe("delete");
    // Gmail の下書きがまだ無ければ消すものは無い
    expect(plan({ content: empty })).toBe("forget");
    // 宛先を変えたまま・返信元を選んだまま・件名があるときは消さない
    expect(plan({ content: { ...empty, recipients: [{ address: "a@example.com", role: "to" }] }, link: { ...link, draftId: "r1" } })).toBe("save");
    expect(plan({ content: { ...empty, replyToMessage: { id: "m1" } }, link: { ...link, draftId: "r1" } })).toBe("save");
    expect(plan({ content: { ...empty, subject: "件名" }, link: { ...link, draftId: "r1" } })).toBe("save");
  });
  it("署名・引用だけが残っている本文は空とみなす", () => {
    expect(plan({ content: { ...content, html: '<div><br></div><div class="gmail_signature">署名</div>' }, link: { ...link, draftId: "r1" } })).toBe("delete");
  });
});

describe("fitsKeepalive", () => {
  it("上限ちょうどまでは送る。超えたら送らない（バイトで数える）", () => {
    expect(fitsKeepalive("a".repeat(KEEPALIVE_MAX_BYTES))).toBe(true);
    expect(fitsKeepalive("a".repeat(KEEPALIVE_MAX_BYTES + 1))).toBe(false);
    // 日本語は1文字3バイト
    expect(fitsKeepalive("あ".repeat(Math.floor(KEEPALIVE_MAX_BYTES / 3) + 1))).toBe(false);
  });
});

describe("judgeDraftSend（下書きの有無 × 送信済みに見つかるか）", () => {
  it("送れた", () => {
    expect(judgeDraftSend({ status: 200, id: "x", threadId: "t" })).toEqual({ kind: "sent", id: "x", threadId: "t" });
  });
  it("下書きが無く、送信済みに見つかった → ほかで送信済み", () => {
    expect(judgeDraftSend({ status: 409, error: "DRAFT_ALREADY_SENT" }).kind).toBe("alreadySent");
  });
  it("下書きが無く、送信済みにも無い → 新しいメールとして送るか聞く（勝手に messages.send しない）", () => {
    expect(judgeDraftSend({ status: 404, error: "DRAFT_GONE" }).kind).toBe("askNew");
  });
  it("送れたか分からないが下書きが残っている → 送られていない。再送するか聞く", () => {
    expect(judgeDraftSend({ status: 502, error: "SEND_UNCONFIRMED" }).kind).toBe("askResend");
    expect(judgeDraftSend({ status: null, verify: { found: false, draftExists: true } }).kind).toBe("askResend");
  });
  it("送れたか分からず、下書きも無く、送信済みにも無い → 確かめてもらう", () => {
    expect(judgeDraftSend({ status: 502, error: "SEND_UNVERIFIED" }).kind).toBe("unverified");
    expect(judgeDraftSend({ status: null, verify: { found: false, draftExists: false } }).kind).toBe("unverified");
    expect(judgeDraftSend({ status: null, verify: null }).kind).toBe("unverified");
  });
  it("通信が切れたが送信済みに見つかった → 送れた", () => {
    expect(judgeDraftSend({ status: null, verify: { found: true, id: "x" } })).toEqual({ kind: "sent", id: "x", threadId: undefined });
  });
  it("そのほかの失敗は理由をそのまま返す", () => {
    expect(judgeDraftSend({ status: 400, error: "INVALID_RECIPIENTS" })).toEqual({ kind: "failed", status: 400, code: "INVALID_RECIPIENTS", reason: undefined });
  });
  it("中身を付けずに送ろうとして Gmail 側で書き換えられていたら、送っていない（競合）", () => {
    expect(judgeDraftSend({ status: 409, error: "DRAFT_CONFLICT" }).kind).toBe("conflict");
  });
});

describe("readGmailLink / isRetryableSaveStatus", () => {
  it("壊れた値は捨てる", () => {
    expect(readGmailLink(null)).toBeUndefined();
    expect(readGmailLink({ draftId: "r-123", messageId: "18abcdef", messageIdHeader: "<CAx@mail.gmail.com>", syncedFingerprint: "abc1" }))
      .toEqual({ draftId: "r-123", messageId: "18abcdef", messageIdHeader: "<CAx@mail.gmail.com>", syncedFingerprint: "abc1", createAttempted: undefined });
    expect(readGmailLink({ draftId: "a/b", messageId: "<x>", messageIdHeader: "a\r\nBcc: x", syncedFingerprint: 1 }))
      .toEqual({ draftId: null, messageId: null, messageIdHeader: null, syncedFingerprint: null, createAttempted: undefined });
  });
  it("差出人のアドレスは形が正しいものだけ残す", () => {
    expect(readGmailLink({ fromAddress: "alias@example.com" })?.fromAddress).toBe("alias@example.com");
    expect(readGmailLink({ fromAddress: "a@example.com\r\nBcc: x@example.com" })?.fromAddress).toBeUndefined();
    expect(readGmailLink({ fromAddress: "Name <a@example.com>" })?.fromAddress).toBeUndefined();
    expect(readGmailLink({ fromAddress: `${"a".repeat(250)}@example.com` })?.fromAddress).toBeUndefined();
  });
  it("送り直すのは 429・5xx・通信断・レート制限の 403 だけ", () => {
    expect(isRetryableSaveStatus(null)).toBe(true);
    expect(isRetryableSaveStatus(429)).toBe(true);
    expect(isRetryableSaveStatus(503)).toBe(true);
    expect(isRetryableSaveStatus(400)).toBe(false);
    expect(isRetryableSaveStatus(409)).toBe(false);
    // Gmail はレート制限を 403 でも返す（理由コードで見分ける）
    expect(isRetryableSaveStatus(403, "rateLimitExceeded")).toBe(true);
    expect(isRetryableSaveStatus(403, "insufficientPermissions")).toBe(false);
  });
});

describe("段階B：Gmail の下書きの出し先・合わせ方", () => {
  const meta = (o: Partial<{ to: string; cc: string; bcc: string }>) => ({ to: "", cc: "", bcc: "", ...o });

  it("出し先は To の最初、無ければ Cc、無ければ Bcc の最初の人。宛先が無ければ null", () => {
    expect(draftTargetAddress(meta({ to: "A <a@example.com>, b@example.com", cc: "c@example.com" }))).toBe("a@example.com");
    expect(draftTargetAddress(meta({ cc: "c@example.com", bcc: "d@example.com" }))).toBe("c@example.com");
    expect(draftTargetAddress(meta({ bcc: "D@Example.com" }))).toBe("d@example.com");
    expect(draftTargetAddress(meta({}))).toBeNull();
    expect(draftTargetAddress(meta({ to: "壊れた宛先" }))).toBeNull();
  });

  it("宛先は To / Cc / Bcc をそのまま。チャットの相手を To に1人だけなら既定（null）にする", () => {
    const list = draftRecipients(meta({ to: "a@example.com", cc: "c@example.com" }));
    expect(list.map(r => `${r.role}:${r.address}`)).toEqual(["to:a@example.com", "cc:c@example.com"]);
    expect(recipientsOrDefault(list, "a@example.com")).toEqual(list);
    const only = draftRecipients(meta({ to: "A <a@example.com>" }));
    expect(recipientsOrDefault(only, "A@example.com")).toBeNull();
    expect(recipientsOrDefault(only, "b@example.com")).toEqual(only);
  });

  it("一覧と端末の下書きを比べて、消えた・書き換えられた・知らないものに分ける", () => {
    const local = [
      { room: "r1", draftId: "d1", messageId: "m1", dirty: false },
      { room: "r2", draftId: "d2", messageId: "m2", dirty: true },
      { room: "r3", draftId: "gone", messageId: "m9", dirty: false },
      { room: "r4", draftId: null, messageId: null, dirty: true },
    ];
    const plan = planDraftReconcile([{ draftId: "d1", messageId: "m1" }, { draftId: "d2", messageId: "m2b" }, { draftId: "new", messageId: "m5" }], local);
    expect(plan.vanished.map(v => v.room)).toEqual(["r3"]);
    expect(plan.changed.map(c => [c.local.room, c.messageId])).toEqual([["r2", "m2b"]]);
    expect(plan.unchanged).toEqual(["d1"]);
    expect(plan.unknown.map(u => u.draftId)).toEqual(["new"]);
  });

  it("1つのチャットに複数あるときは一番新しいもの", () => {
    expect(newestDraft([{ id: 1, internalDate: 10 }, { id: 2, internalDate: 30 }, { id: 3, internalDate: 20 }])?.id).toBe(2);
    expect(newestDraft([])).toBeNull();
  });

  it("本文中の画像の ID を ii_ の形にそろえ、HTML の参照も直す（ii_ の形はそのまま）", () => {
    const r = normalizeDraftCids('<img src="cid:ii_abc1"><img src="cid:image001.png@01D9">', ["ii_abc1", "image001.png@01D9"], () => "zz9");
    expect(r.map).toEqual({ ii_abc1: "ii_abc1", "image001.png@01D9": "ii_zz9" });
    expect(r.html).toBe('<img src="cid:ii_abc1"><img src="cid:ii_zz9">');
  });

  it("スレッドの情報（threadRef）と印を端末から読み戻す（壊れた値は捨てる）", () => {
    const l = readGmailLink({ draftId: "r1", threadRef: { threadId: "18abcdef", inReplyTo: "<a@b>", references: "<x@y> <a@b>" }, fromGmail: true, keepSignature: true });
    expect(l?.threadRef).toEqual({ threadId: "18abcdef", inReplyTo: "<a@b>", references: "<x@y> <a@b>" });
    expect(l?.fromGmail).toBe(true);
    expect(l?.keepSignature).toBe(true);
    expect(readGmailLink({ threadRef: { inReplyTo: "a\r\nBcc: x", threadId: "zz" } })?.threadRef).toBeUndefined();
  });
});

describe("normalizedFingerprint", () => {
  it("入力欄が整えただけ（HTML の書き方の違い）なら同じ、文字を足せば違う", () => {
    const a = { ...content, html: "一<div>二</div>" };
    const b = { ...content, html: '<div dir="ltr"><div>一</div><div>二</div></div>' };
    expect(normalizedFingerprint(a)).toBe(normalizedFingerprint(b));
    expect(normalizedFingerprint({ ...b, html: '<div dir="ltr"><div>一</div><div>二三</div></div>' })).not.toBe(normalizedFingerprint(a));
    // Gmail の下書きの HTML の CRLF は、入力欄に入れると LF になる（引用の中など）
    const crlf = { ...content, html: '<div dir="ltr">本文</div><blockquote class="gmail_quote"><div>引用</div>\r\n</blockquote>' };
    const lf = { ...content, html: '<div dir="ltr">本文</div><blockquote class="gmail_quote"><div>引用</div>\n</blockquote>' };
    expect(normalizedFingerprint(crlf)).toBe(normalizedFingerprint(lf));
  });
});

describe("hasUnsavedChanges", () => {
  it("保存した指紋と同じなら変更なし、違えば変更あり", () => {
    const c = { ...content, html: "<div>一</div>" };
    expect(hasUnsavedChanges(c, { ...EMPTY_LINK, syncedFingerprint: draftFingerprint(c) })).toBe(false);
    expect(hasUnsavedChanges({ ...c, html: "<div>一二</div>" }, { ...EMPTY_LINK, syncedFingerprint: draftFingerprint(c) })).toBe(true);
    expect(hasUnsavedChanges(c, EMPTY_LINK)).toBe(true);
  });
  it("Gmail から読み込んだばかりで入力欄が整えただけなら変更なし（読み込みのあとでなければ変更あり）", () => {
    const raw = { ...content, html: "一<div>二</div>" };
    const tidy = { ...content, html: '<div dir="ltr"><div>一</div><div>二</div></div>' };
    const link = { ...EMPTY_LINK, syncedFingerprint: draftFingerprint(raw), baseNormFp: normalizedFingerprint(raw) };
    expect(hasUnsavedChanges(tidy, { ...link, fromGmail: true })).toBe(false);
    expect(hasUnsavedChanges(tidy, link)).toBe(true);
    expect(hasUnsavedChanges({ ...tidy, html: '<div dir="ltr"><div>一</div><div>二三</div></div>' }, { ...link, fromGmail: true })).toBe(true);
  });
});

describe("planCarriedLink", () => {
  const from: GmailDraftLink = { draftId: "r-from", messageId: "m-from", messageIdHeader: "<a@example.com>", syncedFingerprint: "fp", threadRef: { threadId: "t1", inReplyTo: "<x@example.com>" }, fromAddress: "alias@example.com" };
  it("移り先が下書きとつながっていなければ、持ってきた下書きにつなぐだけ（消すものは無い）", () => {
    expect(planCarriedLink(from, undefined)).toEqual({ link: { ...from, syncedFingerprint: null }, staleDraft: null });
    expect(planCarriedLink(from, { ...EMPTY_LINK }).staleDraft).toBeNull();
  });
  it("移り先が別の下書きとつながっていれば差し替え、もとの下書きを messageId 付きで消す対象にする（スレッド・差出人も移る）", () => {
    const r = planCarriedLink(from, { draftId: "r-to", messageId: "m-to", messageIdHeader: null, syncedFingerprint: "x", fromAddress: "other@example.com" });
    expect(r.link).toEqual({ ...from, syncedFingerprint: null });
    expect(r.link.threadRef).toEqual(from.threadRef);
    expect(r.link.fromAddress).toBe("alias@example.com");
    expect(r.staleDraft).toEqual({ draftId: "r-to", messageId: "m-to" });
  });
  it("同じ下書きなら消さない", () => {
    expect(planCarriedLink(from, { ...from }).staleDraft).toBeNull();
  });
  it("純正で書き換えられたかを確かめられない（messageId が無い）ものは消さない", () => {
    expect(planCarriedLink(from, { ...EMPTY_LINK, draftId: "r-to" }).staleDraft).toBeNull();
  });
  it("差出人（自分のアドレス）が変わるときは Gmail から読み込んだ印を外す（必ず保存し直し、中身を付けて送る）", () => {
    const from: GmailDraftLink = { draftId: "r-1", messageId: "m-1", messageIdHeader: null, syncedFingerprint: "fp", fromGmail: true, baseNormFp: "n", fromAddress: "me@example.com" };
    const r = planCarriedLink(from, undefined, false);
    expect(r.link).toEqual({ draftId: "r-1", messageId: "m-1", messageIdHeader: null, syncedFingerprint: null, fromGmail: undefined, baseNormFp: undefined, fromAddress: undefined });
    expect(planCarriedLink(from, undefined).link.fromGmail).toBe(true);
  });
});

describe("isSentLeftover（送ったばかりの中身の名残）", () => {
  const sent: DraftContent = { subject: "[re-mail-test] 件名", html: "<div>本文</div>", images: [], attachments: [{ filename: "a.pdf", size: 10, mimeType: "application/pdf" }], replyToMessage: null, recipients: [{ address: "user@example.com", role: "to" }] };
  const mark = sentMarkOf(sent);
  it("送った中身そのもの（宛先は見ない）", () => {
    expect(isSentLeftover(sent, mark)).toBe(true);
    expect(isSentLeftover({ ...sent, recipients: null }, mark)).toBe(true);
  });
  it("件名だけ・本文だけ・添付だけが残ったもの（送った直後に保存が割り込んだ形）", () => {
    expect(isSentLeftover({ ...sent, html: "", attachments: [] }, mark)).toBe(true);
    expect(isSentLeftover({ ...sent, html: "<div><br></div>", attachments: [] }, mark)).toBe(true);
    expect(isSentLeftover({ ...sent, subject: "", attachments: [] }, mark)).toBe(true);
    expect(isSentLeftover({ ...sent, subject: "", html: "" }, mark)).toBe(true);
    expect(isSentLeftover({ ...sent, subject: " [re-mail-test] 件名 ", html: "" }, mark)).toBe(true);
  });
  it("新しく書いたものが1つでもあれば名残ではない", () => {
    expect(isSentLeftover({ ...sent, subject: "別の件名", html: "" }, mark)).toBe(false);
    expect(isSentLeftover({ ...sent, html: "<div>本文。</div>" }, mark)).toBe(false);
    expect(isSentLeftover({ ...sent, html: "", attachments: [{ filename: "b.pdf", size: 10, mimeType: "application/pdf" }] }, mark)).toBe(false);
    expect(isSentLeftover({ ...sent, html: "", images: [{ cid: "ii_1", size: 1, mimeType: "image/png" }] }, mark)).toBe(false);
    expect(isSentLeftover({ ...sent, html: "", replyToMessage: { id: "m1" } }, mark)).toBe(false);
  });
  it("何も無い中身・印が無いときは名残としない（消す・つながりを外す判断に任せる）", () => {
    expect(isSentLeftover({ subject: "", html: "", images: [], attachments: [], replyToMessage: null, recipients: null }, mark)).toBe(false);
    expect(isSentLeftover(sent, undefined)).toBe(false);
  });
  it("返信：同じ返信元で本文が空なら名残", () => {
    const reply: DraftContent = { subject: "", html: "<div>返事</div>", images: [], attachments: [], replyToMessage: { id: "m1" }, recipients: null };
    const m = sentMarkOf(reply);
    expect(isSentLeftover({ ...reply, html: "" }, m)).toBe(true);
    expect(isSentLeftover({ ...reply, html: "", replyToMessage: { id: "m2" } }, m)).toBe(false);
  });
});

describe("draftMetaHasText（下書きを選ぶに出すか）", () => {
  it("件名も本文の冒頭も空白だけなら出さない", () => {
    expect(draftMetaHasText({ subject: "", snippet: "" })).toBe(false);
    expect(draftMetaHasText({ subject: "  ", snippet: "\n " })).toBe(false);
    expect(draftMetaHasText({ subject: "件名", snippet: "" })).toBe(true);
    expect(draftMetaHasText({ subject: "", snippet: "本文" })).toBe(true);
  });
});

describe("showsChatDraftCount（チャットの行の下書きの数を出すか）", () => {
  it("既定は出さない。オンにしても Gmail の下書きと同期していなければ出さない", () => {
    expect(showsChatDraftCount({}, {})).toBe(false);
    expect(showsChatDraftCount(undefined, { chatDraftCount: true })).toBe(true);
    expect(showsChatDraftCount({ gmailDraftSync: true }, { chatDraftCount: true })).toBe(true);
    expect(showsChatDraftCount({ gmailDraftSync: false }, { chatDraftCount: true })).toBe(false);
    expect(showsChatDraftCount({ gmailDraftSync: true }, { chatDraftCount: false })).toBe(false);
  });
});

describe("roomDraftCount（チャットの下書きの数）", () => {
  const meta = (subject: string, snippet: string) => ({ subject, snippet });
  it("入力欄の下書きと、件名か本文のある Gmail の下書きを数える", () => {
    expect(roomDraftCount(false, undefined)).toBe(0);
    expect(roomDraftCount(true, undefined)).toBe(1);
    expect(roomDraftCount(false, [meta("", "")])).toBe(0);
    expect(roomDraftCount(false, [meta("件名", ""), meta("", "本文"), meta(" ", " ")])).toBe(2);
    expect(roomDraftCount(true, [meta("件名", "本文")])).toBe(2);
  });
});
