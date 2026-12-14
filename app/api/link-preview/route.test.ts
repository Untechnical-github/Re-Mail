import { describe, it, expect, vi } from "vitest";
import { POST } from "./route";

const ctx = vi.hoisted(() => ({ session: null as unknown }));
vi.mock("../../../auth", () => ({ auth: async () => ctx.session }));
const post = (body: unknown) => POST(new Request("https://app.example.net/api/link-preview", { method: "POST", body: JSON.stringify(body) }));

describe("/api/link-preview", () => {
  it("未ログインは 401、URL が無い・長すぎるは 400、取れない URL は preview: null", async () => {
    ctx.session = null;
    expect((await post({ url: "https://example.com/" })).status).toBe(401);
    ctx.session = { user: { email: "owner@example.com" } };
    expect((await post({})).status).toBe(400);
    expect((await post({ url: "https://example.com/" + "a".repeat(3000) })).status).toBe(400);
    const res = await post({ url: "http://127.0.0.1/" });
    expect(await res.json()).toEqual({ preview: null });
  });
});
