import { readFileSync } from "node:fs";
import { resolve } from "node:path";
import { describe, it, expect } from "vitest";
import { sanitizeHtml } from "./composeHtml";
import { finalizeOutgoing, type FinalizeInput } from "./outgoingMail";

// 「Aa」のバーをやめても（2026-12-14）、貼り付けた書式は安全化して残し、HTML パートとして送る（README §14.4・§15.6）
const pasted = '<meta charset="utf-8"><p onclick="alert(1)" style="font-size:72px;position:fixed">'
  + '<b>太字</b>と<a href="https://example.com/x" onmouseover="steal()" target="_blank">リンク</a>'
  + '<script>alert(1)</script><a href="javascript:alert(1)">悪いリンク</a></p>'
  + '<ul><li>一つ目</li><li>二つ目</li></ul><img src="https://tracker.example.com/p.gif" onerror="x()">';

const base: FinalizeInput = {
  accountEmail: "me@example.com", html: "", images: [], attachments: [], to: "a@example.com", subject: "件名",
  replyToMessage: null, alias: null, maxTotalBytes: 25 * 1024 * 1024,
};

describe("貼り付けた書式を保って送る", () => {
  const safe = sanitizeHtml(pasted, "paste");
  it("太字・リンク・箇条書きは残し、スクリプト・イベント属性・javascript: のリンク・target・危ない style は取る（外部の画像のタグは残るが、入力欄の CSP で読まない。§15.6）", () => {
    expect(safe).toContain("<b>太字</b>");
    expect(safe).toContain('href="https://example.com/x"');
    expect(safe).toMatch(/<ul><li>一つ目<\/li><li>二つ目<\/li><\/ul>/);
    expect(safe).not.toMatch(/<script|onclick|onmouseover|onerror|javascript:|alert\(|target=|position:fixed/);
  });
  it("送るときは HTML パートに書式のまま入り、テキストのパートにも文字が入る", () => {
    const r = finalizeOutgoing({ ...base, html: `<div dir="ltr">${safe}</div>` });
    expect(r.ok).toBe(true);
    if (!r.ok) return;
    expect(r.payload.bodyHtml).toContain("<b>太字</b>");
    expect(r.payload.bodyHtml).toMatch(/<ul><li>一つ目<\/li>/);
    expect(r.payload.bodyHtml).toContain('href="https://example.com/x"');
    expect(r.payload.body).toContain("太字");
    expect(r.payload.body).toContain("一つ目");
  });
  it("下書きから読み戻すとき（trusted の安全化）も書式は崩れない", () => {
    expect(sanitizeHtml(safe, "trusted")).toBe(safe);
  });
});

describe("書式を選ぶ入口（画面の部品）は出さない", () => {
  it("「Aa」と、文字を選んだときの小さな書式バーは、どちらもオフ（戻すときだけ true にする）", () => {
    const composer = readFileSync(resolve(__dirname, "../components/Composer.tsx"), "utf8");
    const editor = readFileSync(resolve(__dirname, "../components/ComposeEditor.tsx"), "utf8");
    expect(composer).toMatch(/const FORMAT_TOOLBAR_ENABLED = false;/);
    expect(editor).toMatch(/export const SELECTION_FORMAT_BAR_ENABLED = false;/);
    expect(editor).toMatch(/export const IMAGE_SIZE_BAR_ENABLED = false;/);
    // 文字を選んでも画像を選んでも出ない
    expect(editor).toMatch(/\(SELECTION_FORMAT_BAR_ENABLED && fmt\.hasSelection\) \|\| \(IMAGE_SIZE_BAR_ENABLED && fmt\.image\)/);
  });
});
