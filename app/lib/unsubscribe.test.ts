import { describe, it, expect, vi } from "vitest";
import { MAX_UNSUBSCRIBE_LENGTH, clipUnsubscribe, isOneClick, hasUnsubscribe, pickUnsubscribe, postOneClick } from "./unsubscribe";
import { parseMessageLite } from "./messageParse";

const ONE = "List-Unsubscribe=One-Click";

describe("配信停止の選び方", () => {
  it("ヘッダーが無い・空・対応しない形なら null", () => {
    expect(pickUnsubscribe(undefined, undefined)).toBeNull();
    expect(pickUnsubscribe("", ONE)).toBeNull();
    expect(pickUnsubscribe("<http://example.com/u>", undefined)).toBeNull();
    expect(pickUnsubscribe("<ftp://example.com/u>", undefined)).toBeNull();
    expect(pickUnsubscribe("no brackets", undefined)).toBeNull();
  });
  it("ワンクリック → mailto → https の順", () => {
    const h = "<mailto:u@example.com?subject=stop>, <https://example.com/u>";
    expect(pickUnsubscribe(h, ONE)).toEqual({ kind: "post", url: "https://example.com/u" });
    expect(pickUnsubscribe(h, undefined)).toEqual({ kind: "mailto", to: "u@example.com", subject: "stop", body: "" });
    expect(pickUnsubscribe("<https://example.com/u>", undefined)).toEqual({ kind: "open", url: "https://example.com/u" });
  });
  it("ワンクリックでも https の URL が無ければ mailto", () => {
    expect(pickUnsubscribe("<mailto:u@example.com>", ONE)).toEqual({ kind: "mailto", to: "u@example.com", subject: "", body: "" });
  });
  it("mailto の件名・本文を読み、改行は件名に入れず、不正な宛先は使わない", () => {
    expect(pickUnsubscribe("<mailto:u@example.com?subject=a%0D%0Ab&body=hi%20there>", undefined)).toEqual({ kind: "mailto", to: "u@example.com", subject: "a b", body: "hi there" });
    expect(pickUnsubscribe("<mailto:bad address>", undefined)).toBeNull();
    expect(pickUnsubscribe("<mailto:a@example.com,b@example.com>", undefined)).toBeNull();
    expect(pickUnsubscribe("<mailto:%E0%A4%A@example.com>", undefined)).toBeNull();
  });
  it("内部アドレス・ポート・http はワンクリックにも開くにも使わない", () => {
    expect(pickUnsubscribe("<https://localhost/u>", ONE)).toBeNull();
    expect(pickUnsubscribe("<https://10.0.0.1/u>", ONE)).toBeNull();
    expect(pickUnsubscribe("<https://example.com:8443/u>", ONE)).toBeNull();
    expect(pickUnsubscribe("<http://example.com/u>", ONE)).toBeNull();
  });
  it("長さの上限（境界）", () => {
    const url = (n: number) => `https://example.com/${"a".repeat(n - "https://example.com/".length)}`;
    const ok = `<${url(MAX_UNSUBSCRIBE_LENGTH - 2)}>`;
    expect(ok.length).toBe(MAX_UNSUBSCRIBE_LENGTH);
    expect(pickUnsubscribe(ok, undefined)).not.toBeNull();
    expect(clipUnsubscribe(`${ok} `)).toBe(ok);
    expect(pickUnsubscribe(`${ok}x`, undefined)).toBeNull();
  });
  it("<> が大量にあっても止まらず、先頭の一部だけ見る", () => {
    const many = "<a>".repeat(50_000) + "<https://example.com/u>";
    expect(pickUnsubscribe(many, undefined)).toBeNull();
    expect(clipUnsubscribe(many)).toBeUndefined();
  });
  it("One-Click の判定", () => {
    expect(isOneClick(ONE)).toBe(true);
    expect(isOneClick(" list-unsubscribe=one-click ")).toBe(true);
    expect(isOneClick("List-Unsubscribe=Other")).toBe(false);
    expect(isOneClick(undefined)).toBe(false);
  });
});

describe("ワンクリックの POST", () => {
  const ok = () => new Response(null, { status: 200 });
  it("https の URL に決まった本文を POST し、転送はたどらない", async () => {
    const f = vi.fn(async () => ok());
    expect(await postOneClick("https://example.com/u?t=1", { fetch: f as unknown as typeof fetch })).toBe(true);
    const [url, init] = f.mock.calls[0] as unknown as [string, RequestInit];
    expect(url).toBe("https://example.com/u?t=1");
    expect(init.method).toBe("POST");
    expect(init.redirect).toBe("manual");
    expect(init.body).toBe(ONE);
    expect((init.headers as Record<string, string>)["Content-Type"]).toBe("application/x-www-form-urlencoded");
  });
  it("2xx 以外・例外は失敗", async () => {
    expect(await postOneClick("https://example.com/u", { fetch: (async () => new Response(null, { status: 302 })) as unknown as typeof fetch })).toBe(false);
    expect(await postOneClick("https://example.com/u", { fetch: (async () => new Response(null, { status: 500 })) as unknown as typeof fetch })).toBe(false);
    expect(await postOneClick("https://example.com/u", { fetch: (async () => { throw new Error("x"); }) as unknown as typeof fetch })).toBe(false);
  });
  it("https 以外・内部アドレス・自分のホストには送らない", async () => {
    const f = vi.fn(async () => ok());
    for (const u of ["http://example.com/u", "https://localhost/u", "https://127.0.0.1/u", "https://example.com:444/u", "https://user:pw@example.com/u", "ftp://example.com/u"]) {
      expect(await postOneClick(u, { fetch: f as unknown as typeof fetch })).toBe(false);
    }
    expect(await postOneClick("https://app.example.com/u", { fetch: f as unknown as typeof fetch, selfHost: "app.example.com" })).toBe(false);
    expect(f).not.toHaveBeenCalled();
  });
});

describe("ヘッダーの読み取り", () => {
  const msg = (extra: { name: string; value: string }[]) => ({
    id: "m1", threadId: "t1", labelIds: ["INBOX"], snippet: "s",
    payload: { headers: [{ name: "From", value: "a@example.com" }, { name: "To", value: "b@example.com" }, { name: "Subject", value: "x" }, { name: "Date", value: "Mon, 1 Jan 2027 00:00:00 +0000" }, ...extra] },
  });
  it("List-Unsubscribe があれば載せ、無ければ付けない", () => {
    const a = parseMessageLite(msg([{ name: "List-Unsubscribe", value: "<https://example.com/u>" }, { name: "List-Unsubscribe-Post", value: ONE }]));
    expect(a.listUnsubscribe).toBe("<https://example.com/u>");
    expect(a.oneClick).toBe(true);
    const b = parseMessageLite(msg([]));
    expect("listUnsubscribe" in b).toBe(false);
    expect("oneClick" in b).toBe(false);
    const c = parseMessageLite(msg([{ name: "List-Unsubscribe-Post", value: ONE }]));
    expect("oneClick" in c).toBe(false);
  });
});

describe("hasUnsubscribe", () => {
  it("使える入口があるときだけ true", () => {
    expect(hasUnsubscribe({ listUnsubscribe: "<https://a.example/u>" })).toBe(true);
    expect(hasUnsubscribe({ listUnsubscribe: "<mailto:u@a.example>" })).toBe(true);
    expect(hasUnsubscribe({})).toBe(false);
    expect(hasUnsubscribe({ listUnsubscribe: "<http://a.example/u>" })).toBe(false);
  });
});
