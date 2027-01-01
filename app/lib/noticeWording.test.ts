// 通知文の整理と、それに伴う挙動（2026-12-27 本人指示）。画面・フックは単体で動かせないため、ソースを読んで確かめる
import { describe, it, expect } from "vitest";
import { readFileSync } from "node:fs";
import { join } from "node:path";
import { gmailSyncFailed } from "./noticeText";

const read = (rel: string) => readFileSync(join(process.cwd(), rel), "utf8");

describe("検索・読み込みの通知文", () => {
  it("検索中は「検索中」、読み込めなかったメールは「メールの読み込みに失敗しました」と「再試行」（自動で取り直している間は「読み込み中」）", () => {
    expect(read("app/components/modals/SearchModal.tsx")).toContain('animate-pulse">検索中</div>');
    expect(read("app/components/modals/SearchModal.tsx")).not.toContain("Gmail全体から検索中");
    expect(read("app/components/modals/ReplyTargetModal.tsx")).toContain('animate-pulse">検索中</div>');
    expect(read("app/components/modals/ReplyTargetModal.tsx")).not.toContain("Gmail から検索中");
    expect(read("app/hooks/useLoadMore.ts")).toContain('export const LOAD_FAILED = loadFailed("メール");');
    const list = read("app/components/ChatList.tsx");
    expect(list).toContain('{state.unloadedAutoRetry || state.isRetryingUnloaded ? LOADING : loadFailed("メール")}');
    for (const old of ["メールを読み込めませんでした", "このタブの条件を確かめています"]) expect(list).not.toContain(old);
    expect(read("app/hooks/useMailSync.ts")).not.toContain("まだ読み込めないメールがあります");
  });
  it("メッセージ画面の検索の本文：取り直している間も「読み込み中」、取り直しても取れなければ「読み込めませんでした」と「再試行」", () => {
    const f = read("app/components/FindBar.tsx");
    expect(f).toContain("{st.loading && ");
    expect(f).toContain("onRetry={actions.retryFindBarBodies}");
    for (const old of ["本文を読み込んでいます", "通の本文を探しています", "読み込めていません", "メールの読み込みに失敗しました"]) expect(f).not.toContain(old);
    expect(read("app/hooks/useFindBar.ts")).toContain("if (bodyRetryRef.current >= delays.length) { setBodyFailed(true); return; }");
  });
  it("裏の読み込み（ラベル・フィルター・コンタクト・Gmail の設定・設定）は読めるまで取り直す", () => {
    for (const f of ["app/hooks/useGmailLabels.ts", "app/hooks/useGmailFilters.ts", "app/hooks/useContactGroups.ts", "app/hooks/useGmailSettings.ts", "app/hooks/useConfigs.ts"]) {
      expect(read(f)).toContain("await fetchUntilLoaded(");
    }
    expect(read("app/hooks/useEmailModals.ts")).toContain("await loadWithRetry(attempt,");
    expect(read("app/hooks/useCompose.ts")).toContain("await loadWithRetry(() => fetchOriginalFull(");
  });
  it("読み込みの途中の文は「読み込み中」だけ", () => {
    const files = ["app/hooks/useCompose.ts", "app/hooks/useSend.ts", "app/components/modals/shared.tsx", "app/components/modals/LabelEditModal.tsx", "app/components/modals/GmailAccountSettings.tsx"];
    for (const f of files) expect(read(f)).not.toMatch(/を読み込んでいます/);
  });
});

describe("ログイン切れ・権限なし", () => {
  const files = [
    "app/hooks/useMailApp.ts", "app/hooks/useSend.ts", "app/hooks/useGmailLabels.ts", "app/hooks/useMailboxActions.ts", "app/hooks/useGmailSettings.ts",
    "app/hooks/useContactGroups.ts", "app/hooks/useChatArchive.ts", "app/components/modals/shared.tsx", "app/components/modals/FilterTool.tsx",
    "app/components/modals/LabelEditModal.tsx", "app/components/modals/LabelAliasSettings.tsx", "app/components/modals/GmailAccountSettings.tsx",
    "app/components/modals/AccountMenuModal.tsx", "app/components/modals/SettingsModal.tsx", "app/components/modals/SelectSendAccountModal.tsx", "app/components/ChatList.tsx",
  ];
  it("通知文は出さない（ログイン画面で案内する）", () => {
    for (const f of files) {
      const src = read(f).split("\n").filter(l => !l.trim().startsWith("//")).join("\n");
      for (const old of ["ログインが切れて", "ログインの有効期限", "権限にまだ同意", "権限に同意していない", "権限がありません", "から再ログインして"]) expect(src, `${f}: ${old}`).not.toContain(old);
    }
  });
  it("ログイン画面は「再ログインが必要です」「再ログインと権限の同意が必要です」だけで案内する", () => {
    const screen = read("app/components/ReloginScreen.tsx");
    expect(screen).toContain("{reloginMessage(reason)}");
    const home = read("app/HomePage.tsx");
    expect(home).toContain('<ReloginScreen reason={auth.session?.error === "RefreshAccessTokenError" ? "expired" : reloginFlag} />');
    expect(home).toContain("onBack={actions.closeRelogin}");
    expect(read("app/hooks/useMailSync.ts")).toContain('sessionStorage.setItem(RELOGIN_FLAG_KEY, "expired")');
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
  it("401 はログイン画面へ（onUnauthorized）、署名と差出人の設定・下書きの添付は繰り返さず失敗と「再試行」を出す、長すぎる本文は切って保存する", () => {
    expect(sync).toContain("if (status === 401 && await onUnauthorizedRef.current()) return;");
    expect(sync).toContain('if (prep.kind === "noSendAs") setNotice(room, loadFailedNotice("署名・差出人", () => { setNotice(room, null); void enqueue(room); }));');
    expect(sync).toContain('setNotice(room, status === 409 ? null : loadFailedNotice("添付", () => { setNotice(room, null); void enqueue(room); }));');
    expect(sync).not.toContain("untilLoaded");
    expect(sync).toContain("await prepare(toOutgoing(room, c, link), { truncate: true })");
    expect(read("app/hooks/useMailApp.ts")).toContain("window.location.reload();");
  });
  it("選んだ Gmail の下書きが読めなければ、繰り返さず「下書きの読み込みに失敗しました」と「再試行」", () => {
    expect(inbound).toContain('showErrorToast(loadFailed("下書き"), () => { if (core.isOpen(room)) pickDraft(room, list, key); });');
    expect(inbound).not.toContain("for (let failures = 0;");
  });
  it("送信・転送・返信の前の署名・差出人・引用は繰り返さず、失敗と「再試行」を出して送らない", () => {
    const send = read("app/hooks/useSend.ts");
    expect(send).toContain('if ((await sendAsPromise) === null) failed = "署名・差出人";');
    expect(send).toContain('showErrorToast(loadFailed(failed), () => { if (same()) void handleSendOuterRef.current?.(opts); });');
    // 転送は入力欄に入れる前に読む（2026-12-31。送るのは通常の送信）
    expect(read("app/hooks/useForward.ts")).toContain('if (sendAsList === null) { showErrorToast(loadFailed("署名・差出人"), retry); return; }');
    expect(read("app/hooks/useCompose.ts")).toContain('showErrorToast(loadFailed("差出人"), () => {');
    for (const f of ["app/hooks/useSend.ts", "app/hooks/useCompose.ts"]) expect(read(f)).not.toContain("UntilReady");
  });
  it("添付の有無の確認は繰り返さず、失敗と「再試行」を出す。画面の表示エラーは回数を決めて自動で読み込み直す", () => {
    const probe = read("app/hooks/useAttachmentProbe.ts");
    // 取り直しは回数の決まった PROBE_RETRY_DELAYS_MS だけ（使い切ったら知らせて「再試行」を待つ。30秒ごとの取り直しを続けない）
    expect(probe).toContain("probeNextStep(retry.attempt, { keys: [...failedKeys], retryable }, notifiedRef.current)");
    expect(probe).toContain('showErrorToast(loadFailed("添付"), () => {');
    expect(probe).toContain("retry.gaveUp = true;");
    expect(probe).not.toContain("RETRY_MS = ");
    // 読み込み直すのは lib/autoReload.ts の tryAutoReload（直近5分に2回まで）を通したときだけ。超えたら「再試行」（2026-12-31 本人指示）
    for (const f of ["app/components/AutoReload.tsx", "app/global-error.tsx"]) {
      expect(read(f)).not.toContain("setTimeout");
      expect(read(f)).toContain("tryAutoReload(");
      expect(read(f)).toContain("() => window.location.reload()");
    }
    expect(read("app/error.tsx")).toContain("<AutoReload />");
  });
});

describe("25MB・画像1枚10MB を超える分は入れるときにドライブのリンクにする（2027-01-01 本人決定）", () => {
  it("添付は本文中の画像と合わせて数え、本文の画像は添付と合わせて数える。上限の通知文は無い", () => {
    expect(read("app/hooks/useCompose.ts")).toContain("currentCompose().images.reduce((sum, i) => sum + i.size, 0)");
    expect(read("app/hooks/useCompose.ts")).toContain("splitByTotal(Array.from(files), currentTotal)");
    expect(read("app/lib/composeEditor.ts")).toContain("if (inlineImageToDrive(file.size, used)) { toDrive.push(file); continue; }");
    for (const f of ["app/hooks/useCompose.ts", "app/hooks/useSend.ts", "app/lib/composeEditor.ts", "app/lib/noticeText.ts"]) {
      expect(read(f), f).not.toMatch(/MBまでです|TOTAL_SIZE_LIMIT/);
    }
    expect(read("app/components/Composer.tsx")).toContain("attachmentBytes={() => state.replyAttachments.reduce((n, a) => n + a.size, 0)}");
  });
});

describe("同じ形のエラー文の統一（2026-12-28 本人指示）", () => {
  const code = (rel: string) => read(rel).split("\n").filter(l => !l.trim().startsWith("//")).join("\n");
  const files = [
    "app/HomePage.tsx", "app/components/modals/ComposeNewChatModal.tsx", "app/components/modals/FilterTool.tsx", "app/components/modals/shared.tsx",
    "app/hooks/useAccounts.ts", "app/hooks/useCompose.ts", "app/hooks/useContactGroups.ts", "app/hooks/useGmailDraftSync.ts", "app/hooks/useGmailLabels.ts",
    "app/hooks/useGmailSettings.ts", "app/hooks/useMailboxActions.ts", "app/hooks/useSend.ts", "app/lib/composeEditor.ts",
  ];
  it("共通の文", () => {
    expect(gmailSyncFailed("既読")).toBe("既読に失敗しました");
  });
  it("「〜できませんでした」「〜しませんでした」「可能性があります」などの古い形を使わない", () => {
    const olds = ["可能性があります", "Gmail に断られました", "署名が長すぎます", "Google コンタクトが使えないため", "25MBを超えるため",
      "宛先がないため", "500件を超えるため", "正しくないものがあるため", "形が正しくないため", "形式で入力してください", "このメールは存在しません",
      "このラベルが見つかりませんでした", "人を超えるラベルは扱えません", "225文字を超えます", "で表せません", ">Gmail で表せない", "アドレスが分からない相手", "読み込めなかったため、転送していません"];
    for (const f of files) for (const old of olds) expect(code(f), `${f}: ${old}`).not.toContain(old);
  });
  it("失敗は「〇〇に失敗しました」の形（「〇〇できませんでした」「〇〇しませんでした」を使わない。状態表示の「見つかりませんでした」は除く。2026-12-28 本人指示）", () => {
    const more = ["app/components/ComposeEditor.tsx", "app/components/ui.tsx", "app/components/modals/TabEdit.tsx", "app/components/modals/ContactGroupSettings.tsx",
      "app/hooks/useNotifications.ts", "app/hooks/useConfigs.ts", "app/hooks/useEmailModals.ts", "app/hooks/useDrafts.ts", "app/hooks/useChatArchive.ts",
      "app/hooks/useGmailDraftInbound.ts", "app/lib/noticeText.ts"];
    for (const f of [...files, ...more]) expect(code(f), f).not.toMatch(/(でき|し|れ|せ)ませんでした|できなかった|戻せなかった/);
    expect(code("app/hooks/useContactGroups.ts")).toContain("return `${doing}に失敗しました`;");
  });
  it("送信の失敗は「送信に失敗しました」の形（転送も送信として送るので「転送に失敗しました」系は無い）、上限は「〜は〜までです」の形", () => {
    const send = code("app/hooks/useSend.ts");
    expect(send).toContain(': "送信に失敗しました"');
    expect(send).toContain('"添付ファイルの読み込みに失敗したため、送信に失敗しました"');
    expect(send).not.toMatch(/\$\{label\}|"転送" \| |転送されていません|転送に失敗/);
    expect(send).not.toContain("その添付を外すと送れます");
  });
  it("入口で防ぐ入力の制限の文は出さない（ボタンのグレーアウトに置き換え。2026-12-28 本人指示）", () => {
    const gone: [string, RegExp][] = [
      ["app/hooks/useSend.ts", /"宛先がありません"|"宛先は500件までです"|書き換えられていたため|まだ転送できません/],
      ["app/hooks/useCompose.ts", /宛先は\$\{500\}件までです/],
      ["app/components/modals/ComposeNewChatModal.tsx", /件までです/],
      ["app/hooks/useGmailSettings.ts", /文字までです|改行は入れられません/],
      ["app/lib/gmailSettings.ts", /文字までです|改行は入れられません|開始日より後|入れてください/],
      ["app/hooks/useContactGroups.ts", /この名前は使えません|すでにあります/],
      ["app/hooks/useGmailLabels.ts", /この名前は使えません|すでにあります|225文字までです/],
      ["app/components/modals/FilterTool.tsx", /この名前は使えません/],
      ["app/components/modals/LabelAliasSettings.tsx", /すでにあります/],
      ["app/hooks/useMailApp.ts", /showErrorToast\(r\.reason\)/],
      ["app/lib/ownAddresses.ts", /件までです/],
      ["app/components/ComposeEditor.tsx", /大きすぎる|50万文字まで/],
      ["app/lib/composeEditor.ts", /リンクにできるのは/],
      ["app/hooks/useConfigs.ts", /onRetrying/],
      ["app/hooks/useMailSync.ts", /一時的に切れました"/],
    ];
    for (const [f, re] of gone) expect(code(f), f).not.toMatch(re);
    // 残す上限：本文100万文字・添付と画像。ラベルの人数の文は書き込みで届かないので廃止（500人を超えるラベルはメンバーの読み込みの失敗。2026-12-31 本人指示の総ざらい）
    expect(code("app/lib/composeEditor.ts")).toContain('"本文は100万文字までです"');
    expect(code("app/hooks/useContactGroups.ts")).not.toContain("人までです");
  });
  it("結果が分からないときは読み直して確かめ、「確かめられませんでした」を出さない（2026-12-28 本人指示）", () => {
    for (const f of [...files, "app/components/modals/ContactGroupSettings.tsx", "app/lib/noticeText.ts"]) expect(code(f), f).not.toContain("確かめられませんでした");
  });
});

describe("スター・重要の文言（2026-12-30 本人指示）", () => {
  it("要約は「スター付き」「スターなし」、重要は「重要マークを付ける／つけない」", async () => {
    const { summarizeConditionSet } = await import("./filterSummary");
    expect(summarizeConditionSet({ isStarred: true })).toContain("スター付き");
    expect(summarizeConditionSet({ isStarred: false })).toContain("スターなし");
    expect(readFileSync("app/lib/gmailFilters.ts", "utf8")).toContain('"常に重要マークを付ける"');
    expect(readFileSync("app/lib/gmailFilters.ts", "utf8")).toContain('"重要マークをつけない"');
    expect(readFileSync("app/components/modals/FilterTool.tsx", "utf8")).toContain("常に重要マークをつけない");
  });
});
