import { describe, expect, it } from "vitest";
import { classifyForwardingFailure, parseForwardingAddresses } from "./forwardingAddresses";

describe("parseForwardingAddresses", () => {
  it("確認済みと確認待ちを分ける", () => {
    expect(parseForwardingAddresses({ forwardingAddresses: [
      { forwardingEmail: "a@example.com", verificationStatus: "accepted" },
      { forwardingEmail: "b@example.com", verificationStatus: "pending" },
    ] })).toEqual([
      { email: "a@example.com", verified: true },
      { email: "b@example.com", verified: false },
    ]);
  });
  it("転送先が無い応答は空の一覧", () => {
    expect(parseForwardingAddresses({})).toEqual([]);
    expect(parseForwardingAddresses(null)).toEqual([]);
    expect(parseForwardingAddresses({ forwardingAddresses: [] })).toEqual([]);
  });
  it("形の違うものと重複を捨てる", () => {
    expect(parseForwardingAddresses({ forwardingAddresses: [
      { forwardingEmail: "a@example.com", verificationStatus: "accepted" },
      { forwardingEmail: "A@example.com", verificationStatus: "accepted" },
      { verificationStatus: "accepted" },
      null,
    ] })).toEqual([{ email: "a@example.com", verified: true }]);
  });
});

describe("classifyForwardingFailure", () => {
  it("401はログイン切れ", () => {
    expect(classifyForwardingFailure(401, null)).toBe("reauth");
  });
  it("403の権限不足は再ログイン", () => {
    expect(classifyForwardingFailure(403, { error: { errors: [{ reason: "insufficientPermissions" }] } })).toBe("scope");
    expect(classifyForwardingFailure(403, { error: { status: "PERMISSION_DENIED", details: [{ reason: "ACCESS_TOKEN_SCOPE_INSUFFICIENT" }] } })).toBe("scope");
  });
  it("利用上限の403は読み込み失敗", () => {
    expect(classifyForwardingFailure(403, { error: { errors: [{ reason: "rateLimitExceeded" }] } })).toBe("error");
  });
  it("未登録で返る404・failedPreconditionは空の一覧", () => {
    expect(classifyForwardingFailure(404, { error: { errors: [{ reason: "notFound" }] } })).toBe("empty");
    expect(classifyForwardingFailure(400, { error: { errors: [{ reason: "failedPrecondition" }] } })).toBe("empty");
    expect(classifyForwardingFailure(400, { error: { status: "FAILED_PRECONDITION" } })).toBe("empty");
  });
  it("その他は読み込み失敗", () => {
    expect(classifyForwardingFailure(500, null)).toBe("error");
    expect(classifyForwardingFailure(400, { error: { errors: [{ reason: "invalidArgument" }] } })).toBe("error");
  });
});
