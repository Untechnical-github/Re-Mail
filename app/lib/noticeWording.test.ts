// 通知文の整理と、それに伴う挙動（2026-12-27 本人指示）。画面・フックは単体で動かせないため、ソースを読んで確かめる
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("検索・読み込みの通知文", () => {
  it("検索中は「検索中」、読み込めなかったメールは「メールの読み込みに失敗しました」と「再試行」", () => {
    expect(read("app/components/modals/SearchModal.tsx")).toContain('animate-pulse">検索中</div>');
    expect(read("app/components/modals/SearchModal.tsx")).not.toContain("Gmail全体から検索中");
    expect(read("app/hooks/useLoadMore.ts")).toContain('export const LOAD_FAILED = "メールの読み込みに失敗しました";');
    const list = read("app/components/ChatList.tsx");
    expect(list).toContain('<span className="flex-1 min-w-0">{LOAD_FAILED}</span>');
    expect(list).not.toContain("メールを読み込めませんでした");
  });
  it("メッセージ画面の検索の本文：取っている間は「読み込み中」、取れない分があれば「メールの読み込みに失敗しました」", () => {
    const f = read("app/components/FindBar.tsx");
    expect(f).toContain('const note = st.loading ? "読み込み中" : st.pending > 0 ? "メールの読み込みに失敗しました" : "";');
    for (const old of ["本文を読み込んでいます", "通の本文を探しています", "読み込めていません"]) expect(f).not.toContain(old);
  });
});

describe("下書きの通知文", () => {
  const sync = read("app/hooks/useGmailDraftSync.ts");
  const inbound = read("app/hooks/useGmailDraftInbound.ts");
  const drafts = read("app/hooks/useDrafts.ts");
  it("入力欄の近くの知らせは「下書きの保存に失敗しました」だけ", () => {
    expect(sync).toContain('export const DRAFT_SAVE_FAILED = "下書きの保存に失敗しました";');
    for (const old of ["Gmail に保存できていません", "ログインの有効期限", "25MBを超えるため", "本文が長すぎるため", "この下書きは Gmail で", "下書きの添付ファイルを取得できなかった", "Gmail の下書きにあった"]) {
      expect(sync).not.toContain(old);
    }
    for (const old of ["Gmail で変更された内容に更新しました\"", "この下書きは Gmail で送信または削除されました。入力中", "Gmail の下書きを読み込めませんでした"]) expect(inbound).not.toContain(old);
    expect(drafts).not.toContain("別のアカウントへ持っていけない");
  });
  it("401 はログイン画面へ（onUnauthorized）、署名と差出人の設定・下書きの添付は読めるまで読み直す、長すぎる本文は切って保存する", () => {
    expect(sync).toContain("if (status === 401 && await onUnauthorizedRef.current()) return;");
    expect(sync).toContain('if (prep.kind === "noSendAs") scheduleRetry(room, true);');
    expect(sync).toContain("if (status !== 409) scheduleRetry(room, true);");
    expect(sync).toContain("await prepare(toOutgoing(room, c, link), { truncate: true })");
    expect(read("app/hooks/useMailApp.ts")).toContain("window.location.reload();");
  });
  it("選んだ Gmail の下書きが読めなければ、チャットを開いている間は読み直す", () => {
    expect(inbound).toContain('for (let failures = 0; res === "failed" && core.isOpen(room); failures++) {');
  });
});

describe("25MB は入れるときに止める", () => {
  it("添付は本文中の画像と合わせて数え、本文の画像は添付と合わせて数える", () => {
    expect(read("app/hooks/useCompose.ts")).toContain("currentCompose().images.reduce((sum, i) => sum + i.size, 0)");
    expect(read("app/lib/composeEditor.ts")).toContain("if (overTotalBytes(used, file.size))");
    expect(read("app/components/Composer.tsx")).toContain("attachmentBytes={() => state.replyAttachments.reduce((n, a) => n + a.size, 0)}");
  });
});
