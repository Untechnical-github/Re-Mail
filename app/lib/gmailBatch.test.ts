import { describe, it, expect } from "vitest";
import { buildBatchBody, boundaryOf, parseBatchResponse, classifyBatchItem, BATCH_CHUNK } from "./gmailBatch";

const part = (id: string, status: string, body: string) =>
  `--batch_x\r\nContent-Type: application/http\r\nContent-ID: <response-item${id}>\r\n\r\nHTTP/1.1 ${status}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${body}\r\n`;

describe("buildBatchBody", () => {
  it("要求ごとにパートを作り、Content-ID に番号を振って終わりの印を付ける", () => {
    const body = buildBatchBody(["/gmail/v1/users/me/messages/a1?fields=id", "/gmail/v1/users/me/messages/b2?fields=id"], "bnd");
    expect(body).toBe(
      "--bnd\r\nContent-Type: application/http\r\nContent-ID: <item0>\r\n\r\nGET /gmail/v1/users/me/messages/a1?fields=id\r\n\r\n"
      + "--bnd\r\nContent-Type: application/http\r\nContent-ID: <item1>\r\n\r\nGET /gmail/v1/users/me/messages/b2?fields=id\r\n\r\n"
      + "--bnd--\r\n",
    );
  });
  it("1回に入れる数は 50 以下（Gmail の案内）", () => {
    expect(BATCH_CHUNK).toBeLessThanOrEqual(50);
  });
});

describe("boundaryOf", () => {
  it("引用符あり・なし・後ろに別の項目があっても取り出す", () => {
    expect(boundaryOf("multipart/mixed; boundary=batch_abc")).toBe("batch_abc");
    expect(boundaryOf('multipart/mixed; boundary="batch_abc"; charset=UTF-8')).toBe("batch_abc");
    expect(boundaryOf("Multipart/Mixed; BOUNDARY=Ab_C")).toBe("Ab_C");
  });
  it("無い・空・長すぎるときは null", () => {
    expect(boundaryOf(null)).toBeNull();
    expect(boundaryOf("application/json")).toBeNull();
    expect(boundaryOf("multipart/mixed; boundary=")).toBeNull();
    expect(boundaryOf(`multipart/mixed; boundary=${"a".repeat(201)}`)).toBeNull();
  });
});

describe("classifyBatchItem", () => {
  it("ステータスごとに扱いを分ける", () => {
    expect(classifyBatchItem(200, { id: "a" })).toEqual({ kind: "ok", body: { id: "a" } });
    expect(classifyBatchItem(200, null)).toEqual({ kind: "retry" });
    expect(classifyBatchItem(404, null)).toEqual({ kind: "missing" });
    expect(classifyBatchItem(400, null)).toEqual({ kind: "missing" });
    expect(classifyBatchItem(401, null)).toEqual({ kind: "unauthorized" });
    expect(classifyBatchItem(429, null)).toEqual({ kind: "retry" });
    expect(classifyBatchItem(503, null)).toEqual({ kind: "retry" });
    expect(classifyBatchItem(403, { error: { errors: [{ reason: "rateLimitExceeded" }] } })).toEqual({ kind: "retry" });
    expect(classifyBatchItem(403, { error: { errors: [{ reason: "forbidden" }] } })).toEqual({ kind: "failed", status: 403, reason: "forbidden" });
  });
});

describe("parseBatchResponse", () => {
  it("Content-ID の番号で要求した順に並べる（応答の順が入れ替わっていても）", () => {
    const text = part("1", "200 OK", '{"id":"b"}') + part("0", "404 Not Found", '{"error":{"code":404}}') + part("2", "429 Too Many Requests", '{"error":{"code":429}}') + "--batch_x--\r\n";
    expect(parseBatchResponse(text, "batch_x", 3)).toEqual([{ kind: "missing" }, { kind: "ok", body: { id: "b" } }, { kind: "retry" }]);
  });
  it("応答に無いもの・JSON が壊れたものは取り直しにする", () => {
    const text = part("0", "200 OK", '{"id":') + "--batch_x--\r\n";
    expect(parseBatchResponse(text, "batch_x", 2)).toEqual([{ kind: "retry" }, { kind: "retry" }]);
  });
  it("改行が LF だけでも読める", () => {
    const text = part("0", "200 OK", '{"id":"a","snippet":"x\\ny"}').split("\r\n").join("\n") + "--batch_x--\n";
    expect(parseBatchResponse(text, "batch_x", 1)).toEqual([{ kind: "ok", body: { id: "a", snippet: "x\ny" } }]);
  });
  it("範囲外の番号は無視し、要求した数より多いパートは見ない", () => {
    const text = part("5", "200 OK", '{"id":"z"}') + part("0", "200 OK", '{"id":"a"}') + part("0", "200 OK", '{"id":"dup"}') + "--batch_x--\r\n";
    expect(parseBatchResponse(text, "batch_x", 1)).toEqual([{ kind: "ok", body: { id: "a" } }]);
  });
  it("Content-ID が無いときは並び順で当てる", () => {
    const text = "--batch_x\r\nContent-Type: application/http\r\n\r\nHTTP/1.1 200 OK\r\n\r\n{\"id\":\"a\"}\r\n--batch_x--\r\n";
    expect(parseBatchResponse(text, "batch_x", 1)).toEqual([{ kind: "ok", body: { id: "a" } }]);
  });
  it("大きな応答でも前から1回なめるだけで終わる", () => {
    const big = JSON.stringify({ id: "a", snippet: "x".repeat(2_000_000) });
    const t0 = Date.now();
    const r = parseBatchResponse(part("0", "200 OK", big) + "--batch_x--\r\n", "batch_x", 1);
    expect(r[0].kind).toBe("ok");
    expect(Date.now() - t0).toBeLessThan(2000);
  });
});
