import { describe, it, expect } from "vitest";
import {
  vacationFromGmail, vacationToGmail, parseVacationInput, parseSendAsPatch, signatureToText, textToSignatureHtml, signatureHasFormatting, signatureFits,
  dateInputToStart, dateInputToEnd, startToDateInput, endToDateInput,
  VACATION_SUBJECT_MAX, VACATION_BODY_MAX, SIGNATURE_MAX, DISPLAY_NAME_MAX, type VacationSettings,
} from "./gmailSettings";

const base: VacationSettings = {
  enableAutoReply: true, responseSubject: "不在", bodyText: "戻りは月曜です", bodyHtml: null,
  restrictToContacts: false, restrictToDomain: false, startTime: null, endTime: null,
};

describe("自動返信", () => {
  it("Gmail の値を読む（文字の本文を優先、時刻は数値に）", () => {
    const v = vacationFromGmail({ enableAutoReply: true, responseSubject: "s", responseBodyPlainText: "b", restrictToContacts: true, startTime: "1700000000000", endTime: "1700086400000" });
    expect(v).toMatchObject({ enableAutoReply: true, responseSubject: "s", bodyText: "b", restrictToContacts: true, startTime: 1700000000000, endTime: 1700086400000 });
  });
  it("HTML だけなら文字にして出し、HTML も持つ", () => {
    const v = vacationFromGmail({ responseBodyHtml: "<div>a</div><div>b</div>" });
    expect(v.bodyText).toBe("a\nb");
    expect(v.bodyHtml).toBe("<div>a</div><div>b</div>");
  });
  it("壊れた値は既定に", () => {
    expect(vacationFromGmail(null)).toMatchObject({ enableAutoReply: false, responseSubject: "", bodyText: "", startTime: null });
    expect(vacationFromGmail({ startTime: "abc", enableAutoReply: "true" })).toMatchObject({ enableAutoReply: false, startTime: null });
  });
  it("本文を変えていなければ HTML をそのまま戻し、変えたら文字で送る", () => {
    const html = { ...base, bodyHtml: "<b>x</b>", bodyText: "x" };
    const kept = vacationToGmail(html, "x");
    expect(kept.ok && kept.body.responseBodyHtml).toBe("<b>x</b>");
    const changed = vacationToGmail({ ...html, bodyText: "y" }, "x");
    expect(changed.ok && changed.body.responseBodyPlainText).toBe("y");
    expect(changed.ok && "responseBodyHtml" in changed.body).toBe(false);
  });
  it("期間・連絡先のみ・組織内のみを入れる", () => {
    const r = vacationToGmail({ ...base, restrictToContacts: true, restrictToDomain: true, startTime: 1, endTime: 2 });
    expect(r.ok && r.body).toMatchObject({ restrictToContacts: true, restrictToDomain: true, startTime: "1", endTime: "2" });
  });
  it("上限・改行・期間の前後・空のオンは断る（境界値）", () => {
    expect(vacationToGmail({ ...base, responseSubject: "a".repeat(VACATION_SUBJECT_MAX) }).ok).toBe(true);
    expect(vacationToGmail({ ...base, responseSubject: "a".repeat(VACATION_SUBJECT_MAX + 1) }).ok).toBe(false);
    expect(vacationToGmail({ ...base, bodyText: "a".repeat(VACATION_BODY_MAX) }).ok).toBe(true);
    expect(vacationToGmail({ ...base, bodyText: "a".repeat(VACATION_BODY_MAX + 1) }).ok).toBe(false);
    expect(vacationToGmail({ ...base, responseSubject: "a\nb" }).ok).toBe(false);
    expect(vacationToGmail({ ...base, startTime: 5, endTime: 5 }).ok).toBe(false);
    expect(vacationToGmail({ ...base, responseSubject: " ", bodyText: "" }).ok).toBe(false);
    expect(vacationToGmail({ ...base, enableAutoReply: false, responseSubject: "", bodyText: "" }).ok).toBe(true);
  });
  it("画面からの値を整える（型違いは null）", () => {
    expect(parseVacationInput({ settings: base, originalText: "x" })).toMatchObject({ settings: base, originalText: "x" });
    expect(parseVacationInput({ settings: { ...base, startTime: "1" } })).toBeNull();
    expect(parseVacationInput({ settings: { ...base, enableAutoReply: 1 } })).toBeNull();
    expect(parseVacationInput(null)).toBeNull();
  });
  it("日付の入力：終了日はその日の終わりまで", () => {
    const s = dateInputToStart("2026-12-24")!;
    const e = dateInputToEnd("2026-12-24")!;
    expect(e - s).toBe(24 * 3600 * 1000);
    expect(startToDateInput(s)).toBe("2026-12-24");
    expect(endToDateInput(e)).toBe("2026-12-24");
    expect(dateInputToStart("2026/12/24")).toBeNull();
    expect(startToDateInput(null)).toBe("");
  });
});

describe("差出人の名前と署名", () => {
  it("署名の上限は HTML にした長さで数える（境界値）", () => {
    const fit = (n: number) => { let t = ""; while (textToSignatureHtml(t + "a").length <= n) t += "a"; return t; };
    const t = fit(SIGNATURE_MAX);
    expect(textToSignatureHtml(t).length).toBeLessThanOrEqual(SIGNATURE_MAX);
    expect(signatureFits(t)).toBe(true);
    expect(signatureFits(t + "a")).toBe(false);
    // 文字数は上限より少なくても、改行・& などで HTML が長くなれば収まらない
    expect(signatureFits("&\n".repeat(SIGNATURE_MAX / 4))).toBe(false);
    expect(signatureFits("")).toBe(true);
  });
  it("名前・署名を整える", () => {
    expect(parseSendAsPatch({ sendAsEmail: "me@example.com", displayName: " 山田 " })).toEqual({ sendAsEmail: "me@example.com", patch: { displayName: "山田" } });
    expect(parseSendAsPatch({ sendAsEmail: "me@example.com", signature: "" })).toEqual({ sendAsEmail: "me@example.com", patch: { signature: "" } });
  });
  it("おかしい値は断る（境界値）", () => {
    expect(parseSendAsPatch({ sendAsEmail: "bad" })).toHaveProperty("error");
    expect(parseSendAsPatch({ sendAsEmail: "me@example.com" })).toHaveProperty("error");
    expect(parseSendAsPatch({ sendAsEmail: "me@example.com", displayName: "a\nb" })).toEqual({ error: "INVALID_NAME" });
    expect(parseSendAsPatch({ sendAsEmail: "me@example.com", displayName: "a".repeat(DISPLAY_NAME_MAX) })).not.toHaveProperty("error");
    expect(parseSendAsPatch({ sendAsEmail: "me@example.com", displayName: "a".repeat(DISPLAY_NAME_MAX + 1) })).toEqual({ error: "INVALID_NAME" });
    expect(parseSendAsPatch({ sendAsEmail: "me@example.com", signature: "a".repeat(SIGNATURE_MAX) })).not.toHaveProperty("error");
    expect(parseSendAsPatch({ sendAsEmail: "me@example.com", signature: "a".repeat(SIGNATURE_MAX + 1) })).toEqual({ error: "SIGNATURE_TOO_LONG" });
  });
  it("署名の HTML と文字の行き来", () => {
    expect(signatureToText("<div>山田</div><div>example</div>")).toBe("山田\nexample");
    expect(signatureToText(undefined)).toBe("");
    expect(textToSignatureHtml("")).toBe("");
    expect(textToSignatureHtml("\n\n")).toBe("");
    expect(signatureToText(textToSignatureHtml("山田\n<b>"))).toBe("山田\n<b>");
    expect(textToSignatureHtml("<script>")).not.toContain("<script>");
  });
  it("書式つきの署名を見分ける", () => {
    expect(signatureHasFormatting('<a href="https://example.com">x</a>')).toBe(true);
    expect(signatureHasFormatting('<div style="color:red">x</div>')).toBe(true);
    expect(signatureHasFormatting("<div>x</div><br>")).toBe(false);
    expect(signatureHasFormatting("")).toBe(false);
  });
});
