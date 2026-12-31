import { describe, expect, it } from "vitest";
import { readAccountLinkReturn } from "./accountLink";

describe("アカウント追加から戻ったときの印", () => {
  it("失敗の印は failed、成功の印は failed でなく、どちらも外す", () => {
    expect(readAccountLinkReturn("?accountLinkError=1")).toEqual({ failed: true, rest: "" });
    expect(readAccountLinkReturn("?accountLinkError=state_mismatch&a=1")).toEqual({ failed: true, rest: "?a=1" });
    expect(readAccountLinkReturn("?accountLinked=x%40y")).toEqual({ failed: false, rest: "" });
  });
  it("印が無ければ null（ログインの失敗の error は読まない）", () => {
    expect(readAccountLinkReturn("")).toBeNull();
    expect(readAccountLinkReturn("?error=AccessDenied")).toBeNull();
  });
});
