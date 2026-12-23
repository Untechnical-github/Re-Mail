import { describe, it, expect } from "vitest";
import { isEmptyDraft, hasDraftContent, hasDraftText, setDefaultRecipientsResolver, noteDraftContent, draftContentRooms, subscribeDraftContent } from "./drafts";

describe("isEmptyDraft", () => {
  const empty = { subject: "", html: "", replyToMessage: null, attachments: [] };

  it("空白だけなら空とみなす（空の下書きを溜めない）", () => {
    expect(isEmptyDraft(empty)).toBe(true);
    expect(isEmptyDraft({ ...empty, subject: "  ", html: "<div><br></div>" })).toBe(true);
  });

  it("本文・件名・返信先・添付のどれかがあれば空ではない", () => {
    expect(isEmptyDraft({ ...empty, html: "<div>あ</div>" })).toBe(false);
    expect(isEmptyDraft({ ...empty, subject: "件名" })).toBe(false);
    expect(isEmptyDraft({ ...empty, replyToMessage: { id: "a", threadId: "", subject: "", from: "", to: "", date: "", body: "", snippet: "", labelIds: [] } })).toBe(false);
    expect(isEmptyDraft({ ...empty, attachments: [{ filename: "a.pdf", mimeType: "application/pdf", size: 1, data: "QQ==" }] })).toBe(false);
  });

  it("宛先を自分で変えていれば（既定でなければ）空ではない", () => {
    expect(isEmptyDraft({ ...empty, recipients: null })).toBe(true);
    expect(isEmptyDraft({ ...empty, recipients: [] })).toBe(false);
    expect(isEmptyDraft({ ...empty, recipients: [{ address: "a@example.com", role: "cc" }] })).toBe(false);
  });
});

describe("hasDraftContent", () => {
  const empty = { subject: "", html: "", replyToMessage: null, attachments: [] };

  it("宛先を変えただけなら書いた内容は無い（新しいチャットを片付けてよい）", () => {
    expect(hasDraftContent({ ...empty, recipients: [{ address: "a@example.com", role: "cc" }] } as typeof empty)).toBe(false);
    expect(hasDraftContent({ ...empty, subject: " ", html: "<div>&nbsp;</div>" })).toBe(false);
  });

  it("本文・件名・返信元・添付のどれかがあれば内容がある", () => {
    expect(hasDraftContent({ ...empty, html: "<div>あ</div>" })).toBe(true);
    expect(hasDraftContent({ ...empty, subject: "件名" })).toBe(true);
    expect(hasDraftContent({ ...empty, replyToMessage: { id: "a", threadId: "", subject: "", from: "", to: "", date: "", body: "", snippet: "", labelIds: [] } })).toBe(true);
    expect(hasDraftContent({ ...empty, attachments: [{ filename: "a.pdf", mimeType: "application/pdf", size: 1, data: "QQ==" }] })).toBe(true);
  });
});

describe("isEmptyDraft（宛先が既定と同じ）", () => {
  const empty = { subject: "", html: "", replyToMessage: null, attachments: [] };
  const same = [{ address: "A@example.com", role: "to" as const }];
  it("room と既定の登録があり、宛先が既定と同じなら空。違う・既定が不明なら空ではない", () => {
    expect(isEmptyDraft({ ...empty, recipients: same }, "r")).toBe(false);
    setDefaultRecipientsResolver(() => [{ address: "a@example.com", role: "to" }]);
    try {
      expect(isEmptyDraft({ ...empty, recipients: same }, "r")).toBe(true);
      expect(isEmptyDraft({ ...empty, recipients: [{ address: "a@example.com", role: "cc" }] }, "r")).toBe(false);
      expect(isEmptyDraft({ ...empty, recipients: [] }, "r")).toBe(false);
      expect(isEmptyDraft({ ...empty, recipients: same, subject: "件名" }, "r")).toBe(false);
      expect(isEmptyDraft({ ...empty, recipients: same, attachments: [{ filename: "a.pdf", mimeType: "application/pdf", size: 1, data: "QQ==" }] }, "r")).toBe(false);
    } finally { setDefaultRecipientsResolver(null); }
  });
});

describe("hasDraftText", () => {
  const empty = { subject: "", html: "", replyToMessage: null, recipients: null };
  it("宛先・返信元の変更だけでも下書き扱い、既定のままの空は違う", () => {
    expect(hasDraftText(empty)).toBe(false);
    expect(hasDraftText({ ...empty, recipients: [{ address: "a@example.com", role: "cc" }] })).toBe(true);
    expect(hasDraftText({ ...empty, recipients: [] })).toBe(true);
    expect(hasDraftText({ ...empty, replyToMessage: { id: "a", threadId: "", subject: "", from: "", to: "", date: "", body: "", snippet: "", labelIds: [] } })).toBe(true);
    expect(hasDraftText({ subject: " ", html: "<div>&nbsp;</div>" })).toBe(false);
  });
  it("既定と同じ宛先が保存されていても、変えていなければ下書き扱いにしない（room と既定の登録があるとき）", () => {
    setDefaultRecipientsResolver(() => [{ address: "a@example.com", role: "to" }]);
    try {
      const same = [{ address: "A@example.com", role: "to" as const }];
      expect(hasDraftText({ ...empty, recipients: same }, "r")).toBe(false);
      expect(hasDraftText({ ...empty, recipients: [{ address: "a@example.com", role: "cc" }] }, "r")).toBe(true);
      expect(hasDraftText({ ...empty, recipients: [] }, "r")).toBe(true);
      expect(hasDraftText({ ...empty, recipients: same, recipientsBase: same }, "r")).toBe(false);
      const reply = { id: "a", threadId: "", subject: "", from: "", to: "", date: "", body: "", snippet: "", labelIds: [] };
      expect(hasDraftText({ ...empty, recipients: same, recipientsBase: same, replyToMessage: reply }, "r")).toBe(true);
    } finally { setDefaultRecipientsResolver(null); }
  });
});

describe("書式付きの本文", () => {
  const empty = { subject: "", html: "", replyToMessage: null, attachments: [] };
  it("署名と引用だけの下書きは空とみなす（開き直したときに署名を入れ直す）", () => {
    const sigOnly = '<div dir="ltr"><div><br></div><div><br></div><div><br></div><span class="gmail_signature_prefix">-- </span><br><div class="gmail_signature">署名</div></div>';
    expect(isEmptyDraft({ ...empty, html: sigOnly })).toBe(true);
    expect(hasDraftContent({ ...empty, html: sigOnly })).toBe(false);
  });
  it("本文中の画像・表だけでも空ではない", () => {
    expect(isEmptyDraft({ ...empty, html: '<div><img src="cid:ii_abc0"></div>' })).toBe(false);
    expect(hasDraftContent({ ...empty, html: "<table><tr><td>a</td></tr></table>" })).toBe(true);
  });
});

describe("hasDraftText（画面に下書きとして出すか）", () => {
  const empty = { subject: "", html: "" };
  it("件名か本文があるときだけ出す", () => {
    expect(hasDraftText(empty)).toBe(false);
    expect(hasDraftText({ subject: " \n", html: "<div><br></div>" })).toBe(false);
    expect(hasDraftText({ ...empty, subject: "件名" })).toBe(true);
    expect(hasDraftText({ ...empty, html: "<div>あ</div>" })).toBe(true);
  });
  it("署名・引用だけの本文は書いていないとみなす（返信元・添付だけの下書きも出さない）", () => {
    const sigOnly = '<div dir="ltr"><div><br></div><span class="gmail_signature_prefix">-- </span><br><div class="gmail_signature">署名</div></div>';
    expect(hasDraftText({ ...empty, html: sigOnly })).toBe(false);
    expect(hasDraftText({ ...empty, html: "<table><tr><td>a</td></tr></table>" })).toBe(true);
  });
});

describe("中身のある下書きがあるチャット（一覧の下書きの数）", () => {
  it("増えた・減ったときだけ別の一覧にして知らせる", () => {
    let calls = 0;
    const off = subscribeDraftContent(() => { calls++; });
    const before = draftContentRooms();
    noteDraftContent("room-a", true);
    const after = draftContentRooms();
    expect(after).not.toBe(before);
    expect(after.has("room-a")).toBe(true);
    noteDraftContent("room-a", true);
    expect(draftContentRooms()).toBe(after);
    noteDraftContent("room-a", false);
    expect(draftContentRooms().has("room-a")).toBe(false);
    expect(calls).toBe(2);
    off();
    noteDraftContent("room-b", true);
    expect(calls).toBe(2);
    noteDraftContent("room-b", false);
  });
});
