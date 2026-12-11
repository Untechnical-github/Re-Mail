import { describe, it, expect } from "vitest";
import { attachmentBase64FromGmail, withTimeout } from "./attachmentData";

describe("attachmentBase64FromGmail", () => {
  it("base64url を標準の base64 に直し、足りないパディングを補う", () => {
    // "attachment check"（17バイトではなく16バイト）と 17 バイトの境界
    const text = "attachment check\n";
    const std = Buffer.from(text).toString("base64");
    const url = std.replace(/\+/g, "-").replace(/\//g, "_").replace(/=+$/, "");
    expect(attachmentBase64FromGmail(url)).toBe(std);
    expect(atob(attachmentBase64FromGmail(url))).toBe(text);
  });
  it("- と _ を含む値も戻せる", () => {
    expect(attachmentBase64FromGmail("-_-_")).toBe("+/+/");
  });
});

describe("withTimeout", () => {
  it("期限内なら値を返す", async () => {
    await expect(withTimeout(Promise.resolve(1), 50)).resolves.toBe(1);
  });
  it("返らない処理は期限で失敗にする", async () => {
    await expect(withTimeout(new Promise<number>(() => {}), 20)).rejects.toThrow("timeout");
  });
});
