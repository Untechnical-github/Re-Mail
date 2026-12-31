import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { CHIP_FIELD_CHOICES, MAX_FORWARD_HEADERS, chipFieldsShown, chipLines, peopleLabel, replyChipInfo, splitForwardHeaders, splitForwardHeadersHtml, talkBodyText } from "./mailChip";
import { sanitizeUiPrefs } from "./uiPrefs";
import { changedPrefItems, prefsResetPatch } from "./prefsReset";

const read = (p: string) => readFileSync(join(process.cwd(), p), "utf8");
const MARK = "---------- Forwarded message ---------";

// 2026-12-31 本人指示：返信チップ・転送チップに差出人・日時・宛先・件名を「差出人: …」の形で出し、設定の「メールの表示」で1つずつ表示／非表示を選べる（既定はすべて表示）
describe("チップの項目", () => {
  it("項目は差出人・日時・宛先・件名の順で、既定はすべて表示", () => {
    expect(CHIP_FIELD_CHOICES.map(c => c.label)).toEqual(["差出人", "日時", "宛先", "件名"]);
    expect(chipFieldsShown(undefined)).toEqual(["from", "date", "to", "subject"]);
    expect(chipFieldsShown({})).toEqual(["from", "date", "to", "subject"]);
    expect(chipFieldsShown({ chipDate: false, chipTo: false })).toEqual(["from", "subject"]);
    expect(chipFieldsShown({ chipFrom: true, chipDate: true, chipTo: true, chipSubject: true })).toEqual(["from", "date", "to", "subject"]);
  });
  it("保存値は uiPrefs の boolean だけを残し、リセットの対象になる", () => {
    expect(sanitizeUiPrefs({ chipFrom: false, chipDate: true, chipTo: "no", chipSubject: 0 })).toEqual({ chipFrom: false, chipDate: true });
    expect(changedPrefItems({ chipTo: false }).map(i => i.id)).toEqual(["chipFields"]);
    expect(changedPrefItems({ chipTo: true })).toEqual([]);
    expect(prefsResetPatch(["chipFields"])).toEqual({ chipFrom: undefined, chipDate: undefined, chipTo: undefined, chipSubject: undefined });
  });
  it("行は「差出人: …」の形で、出さない項目・値の無い項目は行にしない", () => {
    const info = { from: "山田 太郎", date: "2026年1月1日(木) 9:05", to: "佐藤", subject: "見積もり" };
    expect(chipLines(info, ["from", "date", "to", "subject"])).toEqual(["差出人: 山田 太郎", "日時: 2026年1月1日(木) 9:05", "宛先: 佐藤", "件名: 見積もり"]);
    expect(chipLines(info, ["subject", "from"])).toEqual(["差出人: 山田 太郎", "件名: 見積もり"]);
    expect(chipLines({ ...info, to: "", subject: "  " }, ["from", "date", "to", "subject"])).toEqual(["差出人: 山田 太郎", "日時: 2026年1月1日(木) 9:05"]);
    expect(chipLines(info, [])).toEqual([]);
  });
  it("返信チップは返信元のメールの差出人（名前、無ければアドレス）・日時・To・件名", () => {
    const d = new Date(2026, 0, 1, 9, 5);
    expect(replyChipInfo({ from: "山田 太郎 <a@example.com>", to: "b@example.com, 佐藤 <c@example.com>", date: d.toUTCString(), subject: " 見積もり " }))
      .toEqual({ from: "山田 太郎", date: "2026年1月1日(木) 9:05", to: "b@example.com, 佐藤", subject: "見積もり" });
    expect(replyChipInfo({ from: "", to: "", date: "", subject: "" })).toEqual({ from: "", date: "", to: "", subject: "" });
  });
  it("宛先の並びは50人まで", () => {
    const list = Array.from({ length: 60 }, (_, i) => `u${i}@example.com`).join(", ");
    expect(peopleLabel(list).split(", ")).toHaveLength(50);
  });
});

describe("転送の見出し（表示のときだけ外す）", () => {
  const gmail = [
    "よろしくお願いします",
    "",
    MARK,
    "From: 山田 太郎 <a@example.com>",
    "Date: 2026年1月1日(木) 9:05",
    "Subject: 見積もり",
    "To: <b@example.com>, 佐藤 <c@example.com>",
    "Cc: <d@example.com>",
    "",
    "",
    "本文です",
  ].join("\n");
  it("純正 Gmail の見出し（To:・続く Cc: まで）を外し、中身を返す", () => {
    const r = splitForwardHeaders(gmail);
    expect(r.text).toBe("よろしくお願いします\n本文です");
    expect(r.headers).toEqual([{ from: "山田 太郎", date: "2026年1月1日(木) 9:05", to: "b@example.com, 佐藤", subject: "見積もり" }]);
  });
  it("Apple の「Begin forwarded message:」も外す", () => {
    const r = splitForwardHeaders("Begin forwarded message:\n\nFrom: A <a@example.com>\nSubject: Hi\nDate: 2026-01-01\nTo: b@example.com\n\nbody");
    expect(r.text).toBe("body");
    expect(r.headers[0]).toEqual({ from: "A", date: "2026-01-01", to: "b@example.com", subject: "Hi" });
  });
  it("改行が詰められた抜粋でも、宛先の並びの終わりまでを外す", () => {
    const r = splitForwardHeaders(`${MARK} From: A <a@example.com> Date: 2026年1月1日(木) 9:05 Subject: 件名 To: <b@example.com>, C <c@example.com> 本文の冒頭`);
    expect(r.text).toBe("本文の冒頭");
    expect(r.headers[0]).toEqual({ from: "A", date: "2026年1月1日(木) 9:05", to: "b@example.com, C", subject: "件名" });
  });
  it("件名に「to:」があっても、行に分かれた見出しなら件名の行の終わりまで", () => {
    const r = splitForwardHeaders(`${MARK}\nFrom: a@example.com\nSubject: reply to: you\nTo: b@example.com\n\nx`);
    expect(r.headers[0].subject).toBe("reply to: you");
    expect(r.text).toBe("x");
  });
  it("引用行（>）の見出し・From: の無い見出し・終わりの読めない抜粋は外さない", () => {
    const quoted = `返信です\n> ${MARK}\n> From: a@example.com\n> To: b@example.com`;
    expect(splitForwardHeaders(quoted)).toEqual({ text: quoted, headers: [] });
    const noFrom = `${MARK}\nSubject: x\nTo: b@example.com\n\nbody`;
    expect(splitForwardHeaders(noFrom)).toEqual({ text: noFrom, headers: [] });
    const cut = `${MARK} From: A <a@example.com> Date: 2026年1月1日 Subject: 途中で切れ`;
    expect(splitForwardHeaders(cut)).toEqual({ text: cut, headers: [] });
  });
  it("何重もの転送はそれぞれ外し、外側が先。外すのは10個まで", () => {
    const one = (n: number) => `${MARK}\nFrom: u${n}@example.com\nTo: x@example.com\n\nbody${n}`;
    const r = splitForwardHeaders(`${one(1)}\n\n${one(2)}`);
    expect(r.headers.map(h => h.from)).toEqual(["u1@example.com", "u2@example.com"]);
    expect(r.text).toBe("body1\nbody2");
    const many = Array.from({ length: MAX_FORWARD_HEADERS + 3 }, (_, i) => one(i)).join("\n\n");
    expect(splitForwardHeaders(many).headers).toHaveLength(MAX_FORWARD_HEADERS);
  });
  it("テキスト版の太字の名前（*名前*）は記号を外す", () => {
    expect(splitForwardHeaders(`${MARK}\nFrom: *山田* <a@example.com>\nTo: b@example.com`).headers[0].from).toBe("山田");
  });
  it("文字参照のまま残った見出しも読める", () => {
    expect(splitForwardHeaders(`${MARK}\nFrom: A &lt;a@example.com&gt;\nTo: b@example.com`).headers[0].from).toBe("A");
  });
  it("長い本文・閉じない < でも固まらない", () => {
    const huge = `${MARK} From: a@example.com To: ${"<".repeat(300_000)}`;
    const t = Date.now();
    splitForwardHeaders(huge);
    splitForwardHeaders("forwarded message ".repeat(50_000));
    expect(Date.now() - t).toBeLessThan(2000);
  });
  it("メッセージ画面の本文は、転送メールだけ見出しを外す（トーク内検索もこれで数える）", () => {
    expect(talkBodyText({ body: gmail, isForward: true })).toBe("よろしくお願いします\n本文です");
    expect(talkBodyText({ body: gmail, isForward: false })).toBe(gmail);
    expect(talkBodyText({ body: "" })).toBe("");
    expect(read("app/hooks/useFindBar.ts")).toContain("countOccurrences(talkBodyText(e), kw)");
  });
});

describe("チップの画面", () => {
  const talk = read("app/components/TalkView.tsx");
  it("返信チップは返信元をモーダルで開き、転送チップは押せない表示だけ", () => {
    expect(talk).toContain("actions.openReplyTarget(email)");
    expect(talk).toMatch(/<MailChip key=\{i\} kind="forward" isMe=\{isMe\} found lines=\{chipLines\(h, chipFields\)\} \/>/);
    expect(talk).toContain("<ReplyChip email={email} target={replyTarget ?? null}");
    expect(talk).not.toContain("元のメッセージ");
    expect(talk).not.toContain("jumpToReplyTarget");
  });
  it("押したときのエラー文・チャットの移動の確認は出さない", () => {
    const find = read("app/hooks/useFindBar.ts");
    expect(find).not.toContain("このメールはこのチャットにはありません");
    expect(find).not.toContain("setReplyNotFoundToast");
    expect(read("app/HomePage.tsx")).not.toContain("メールが見つかりません");
    expect(find).toContain("void openEmailModal(already)");
  });
  it("設定の「チップの表示」に項目ごとのトグルがあり、「メールの表示」には無い", () => {
    const settings = read("app/components/modals/SettingsModal.tsx");
    const message = settings.slice(settings.indexOf("function MessageSettings"), settings.indexOf("function SearchSettings"));
    expect(message.indexOf('<SettingsGroup title="チップの表示"')).toBeGreaterThan(message.indexOf('<SettingsGroup title="メールの表示"'));
    expect(message.slice(message.indexOf('<SettingsGroup title="メールの表示"'), message.indexOf('<SettingsGroup title="チップの表示"'))).not.toContain("CHIP_FIELD_CHOICES");
    expect(settings).toContain("CHIP_FIELD_CHOICES.map");
    expect(settings).toContain("app.actions.setUiPrefs({ [c.pref]: on })");
  });
});

describe("読み込んでいない返信元のチップ", () => {
  const chip = read("app/components/MailChip.tsx");
  const hook = read("app/hooks/useReplyTargetInfo.ts");
  it("返信元が無ければ Message-ID で取り、読み込み中・見つからないときは文字を出さない", () => {
    expect(chip).toContain("useReplyTargetInfo(target ? undefined : email.inReplyTo, account)");
    expect(chip).toContain("lines={shown ? chipLines(replyChipInfo(shown), fields) : []}");
    expect(chip).not.toContain("元のメッセージ");
  });
  it("問い合わせは同時3件・覚えるのは300件・端末には置かず、エラー文も出さない", () => {
    expect(hook).toContain("const MAX_PARALLEL = 3;");
    expect(hook).toContain("const MAX_KEPT = 300;");
    expect(hook).not.toMatch(/localStorage|indexedDB|alert\(|console\./);
  });
});

describe("転送の見出しを外した跡の空白行", () => {
  const H = "---------- Forwarded message ---------\nFrom: A <a@example.com>\nDate: 2026-01-01\nSubject: s\nTo: b@example.com";
  it("見出しの前後と連なる空白行を詰め、署名の「--」とその中身は残す", () => {
    const body = `trace check\n\n\n--\n高澤テスト\n\n${H}\n\n\n--\n高澤テスト\n \n  \nそして転送メッセージ`;
    expect(splitForwardHeaders(body).text).toBe("trace check\n\n--\n高澤テスト\n--\n高澤テスト\n\nそして転送メッセージ");
  });
  it("見出しが無い本文の空白行は変えない", () => {
    expect(splitForwardHeaders("a\n\n\n\nb").text).toBe("a\n\n\n\nb");
  });
});

describe("メールのモーダルの転送の見出し", () => {
  const attr = (inner: string) => `<div dir="ltr" class="gmail_attr">${inner}</div>`;
  const head = `---------- Forwarded message ---------<br>From: <strong class="gmail_sendername" dir="auto">山田 太郎</strong> <span dir="auto">&lt;<a href="mailto:a@example.com">a@example.com</a>&gt;</span><br>Date: 2026年1月1日(木) 9:05<br>Subject: 件名です<br>To: &lt;<a href="mailto:b@example.com">b@example.com</a>&gt;<br>`;
  it("Gmail の見出しを外してチップの中身にし、前後の本文は変えない", () => {
    const r = splitForwardHeadersHtml(`<div>前</div>${attr(head)}<div>本文</div>`);
    expect(r.html).toBe("<div>前</div><div>本文</div>");
    expect(r.headers).toEqual([{ from: "山田 太郎", date: "2026年1月1日(木) 9:05", to: "b@example.com", subject: "件名です" }]);
  });
  it("見出しを外した跡の空白行（前後の <br>・空白）を詰める", () => {
    const r = splitForwardHeadersHtml(`<div>前<br><br>${attr(head)}<br> <br/>\n本文</div>`);
    expect(r.html).toBe("<div>前本文</div>");
    const sig = splitForwardHeadersHtml(`<div>a<br>--<br>署名</div><br><br>${attr(head)}<br><br>b`);
    expect(sig.html).toBe("<div>a<br>--<br>署名</div>b");
  });
  it("転送の見出しでない gmail_attr（返信の「…が書きました」）・入れ子・From: の無いものは外さない", () => {
    const reply = `<div>${attr("2026年1月1日 山田 &lt;a@example.com&gt;:")}</div>`;
    expect(splitForwardHeadersHtml(reply)).toEqual({ html: reply, headers: [] });
    const nested = attr(`<div>${head}</div>`);
    expect(splitForwardHeadersHtml(nested).headers).toEqual([]);
    const noFrom = attr("---------- Forwarded message ---------<br>Subject: x<br>");
    expect(splitForwardHeadersHtml(noFrom).headers).toEqual([]);
  });
  it("見出しは10個まで・巨大な入力でも固まらない", () => {
    expect(splitForwardHeadersHtml(attr(head).repeat(12)).headers).toHaveLength(10);
    const t = Date.now();
    splitForwardHeadersHtml("<div class=\"gmail_attr\">".repeat(100_000));
    splitForwardHeadersHtml("gmail_attr".repeat(100_000));
    expect(Date.now() - t).toBeLessThan(3000);
  });
  it("モーダルは転送メールだけ、HTML でもテキストでも見出しを外し、チップは出さない", () => {
    const modal = read("app/components/modals/EmailModal.tsx");
    expect(modal).toContain("email.isForward && showHtml ? splitForwardHeadersHtml(htmlBody)");
    expect(modal).toContain("email.isForward && showText ? splitForwardHeaders(email.body)");
    expect(modal).not.toContain("MailChip");
  });
});
