import { describe, it, expect } from "vitest";
import { getFindBarBoxKey, isActionBoxRestricted } from "./filterMatch";
import { DEFAULT_VISIBLE_BOXES, anyAccountShows, boxDisplayMode, isHiddenEmail, makeBoxesResolver, resolveBoxes, boxSearchTerms, isChatViewReady, isInVisibleBoxes, isShownEmail, searchBoxDefaults, shouldListChat } from "./visibleBoxes";

const inbox = { id: "a1", labelIds: ["INBOX"] };
const sent = { id: "a2", labelIds: ["SENT"] };
const archived = { id: "a3", labelIds: [] as string[] };
const spam = { id: "a4", labelIds: ["SPAM"] };
const trash = { id: "a5", labelIds: ["TRASH"] };
const sentInTrash = { id: "a6", labelIds: ["SENT", "TRASH"] };

describe("表示中の場所", () => {
  it("通常は受信箱と送信済みだけ（アーカイブ・迷惑メール・ゴミ箱は出さない）", () => {
    expect(isInVisibleBoxes(inbox, DEFAULT_VISIBLE_BOXES)).toBe(true);
    expect(isInVisibleBoxes(sent, DEFAULT_VISIBLE_BOXES)).toBe(true);
    expect(isInVisibleBoxes(archived, DEFAULT_VISIBLE_BOXES)).toBe(false);
    expect(isInVisibleBoxes(spam, DEFAULT_VISIBLE_BOXES)).toBe(false);
    expect(isInVisibleBoxes(trash, DEFAULT_VISIBLE_BOXES)).toBe(false);
  });
  it("送信済みは受信箱・アーカイブより優先する", () => {
    expect(getFindBarBoxKey({ labelIds: ["SENT", "INBOX"] })).toBe("sent");
    expect(isInVisibleBoxes({ labelIds: [], isMe: true }, DEFAULT_VISIBLE_BOXES)).toBe(true);
  });
  // 2026-12-11 本番：送信済みの付いたメールをゴミ箱へ移すと、検索の「ゴミ箱」に出ず、受信箱へ戻せなかった
  it("ゴミ箱・迷惑メールは送信済みより優先する（純正 Gmail の送信済みにも出ない）", () => {
    expect(getFindBarBoxKey(sentInTrash)).toBe("trash");
    expect(getFindBarBoxKey({ labelIds: ["SENT", "SPAM"] })).toBe("spam");
    expect(getFindBarBoxKey({ labelIds: ["TRASH"], isMe: true })).toBe("trash");
    expect(isInVisibleBoxes(sentInTrash, DEFAULT_VISIBLE_BOXES)).toBe(false);
    expect(isInVisibleBoxes(sentInTrash, { ...DEFAULT_VISIBLE_BOXES, trash: true })).toBe(true);
    // ゴミ箱の送ったメールも受信箱へ移せる（移動の対象外は送信済みだけ）・削除はできない
    expect(isActionBoxRestricted("move", getFindBarBoxKey(sentInTrash))).toBe(false);
    expect(isActionBoxRestricted("delete", getFindBarBoxKey(sentInTrash))).toBe(true);
  });
  it("読み込みボタンで読み込んだメールは、ほかの場所のものでも出す（配列でも Set でも）", () => {
    expect(isShownEmail(archived, DEFAULT_VISIBLE_BOXES, [])).toBe(false);
    expect(isShownEmail(archived, DEFAULT_VISIBLE_BOXES, ["a3"])).toBe(true);
    expect(isShownEmail(spam, DEFAULT_VISIBLE_BOXES, new Set(["a4"]))).toBe(true);
  });
});

describe("shouldListChat", () => {
  const boxes = DEFAULT_VISIBLE_BOXES;
  it("表示中の場所のメールが1通以上あれば出す", () => {
    expect(shouldListChat({ emails: [archived, inbox], boxes, revealed: [] })).toBe(true);
  });
  it("アーカイブだけ・迷惑メールとゴミ箱だけのチャットは出さない", () => {
    expect(shouldListChat({ emails: [archived], boxes, revealed: [] })).toBe(false);
    expect(shouldListChat({ emails: [spam, trash], boxes, revealed: [] })).toBe(false);
  });
  it("読み込みボタンで読み込んだメールがあれば出す", () => {
    expect(shouldListChat({ emails: [archived], boxes, revealed: ["a3"] })).toBe(true);
  });
  it("ピン留めしたチャットは、表示中の場所のメールが無くても出す", () => {
    expect(shouldListChat({ emails: [archived], boxes, revealed: [], isPinned: true })).toBe(true);
    expect(shouldListChat({ emails: [], boxes, revealed: [], isPinned: true })).toBe(true);
  });
  it("手動で作ったメール0通のグループは出し続ける。アーカイブだけのグループは出さない", () => {
    expect(shouldListChat({ emails: [], boxes, revealed: [], isManualGroup: true })).toBe(true);
    expect(shouldListChat({ emails: [archived], boxes, revealed: [], isManualGroup: true })).toBe(false);
    expect(shouldListChat({ emails: [], boxes, revealed: [] })).toBe(false);
  });
  it("まだ送っていない下書きチャットは出す", () => {
    expect(shouldListChat({ emails: [], boxes, revealed: [], isDraft: true })).toBe(true);
  });
  it("アーカイブしたチャットは、あとから送ったメールがあっても出さない（ピン留めは例外のまま）", () => {
    expect(shouldListChat({ emails: [sent, archived], boxes, revealed: [], isArchivedChat: true })).toBe(false);
    expect(shouldListChat({ emails: [sent], boxes, revealed: [], isArchivedChat: true, isPinned: true })).toBe(true);
  });
});

describe("boxSearchTerms（一覧の取得で場所を絞る検索語）", () => {
  it("送信済みは from:me と in:sent の両方（プラスエイリアスから送ったメールは from:me に一致しないため）", () => {
    expect(boxSearchTerms(DEFAULT_VISIBLE_BOXES)).toEqual(["in:inbox", "from:me", "in:sent"]);
  });
  it("選んだ場所だけ。何も選ばなければ空", () => {
    expect(boxSearchTerms({ inbox: true })).toEqual(["in:inbox"]);
    expect(boxSearchTerms({ spam: true, trash: true })).toEqual(["in:spam", "in:trash"]);
    expect(boxSearchTerms({})).toEqual([]);
  });
});

describe("isChatViewReady（トーク画面を出せるか）", () => {
  it("手動で作ったメール0通のグループは、読み込み中にせずトーク画面と入力欄を出す（2026-12-11 本番：開くと「読み込み中...」のままだった）", () => {
    expect(isChatViewReady({ emails: [], isManualGroup: true })).toBe(true);
  });
  it("新規作成中の個人チャット（下書きチャット・メール0通）と同じ扱い", () => {
    expect(isChatViewReady({ emails: [], isDraft: true })).toBe(true);
    expect(isChatViewReady({ emails: undefined, isDraft: true })).toBe(true);
  });
  it("メールがあれば出す。メールがまだ無い普通のチャット（読み込み前）は読み込み中のまま", () => {
    expect(isChatViewReady({ emails: [inbox] })).toBe(true);
    expect(isChatViewReady({ emails: [] })).toBe(false);
    expect(isChatViewReady({ emails: undefined })).toBe(false);
  });
});

describe("searchBoxDefaults（検索モーダルの場所の絞り込みの初期値）", () => {
  const filter = searchBoxDefaults(DEFAULT_VISIBLE_BOXES);
  it("アーカイブしたメールも検索で見つかる（2026-12-11 本番：チャットをアーカイブした直後に件名で検索すると「見つかりませんでした」だった）", () => {
    expect(isInVisibleBoxes(archived, filter)).toBe(true);
  });
  it("アーカイブを解除して受信箱に戻ったメールも、送信済みも見つかる", () => {
    expect(isInVisibleBoxes(inbox, filter)).toBe(true);
    expect(isInVisibleBoxes(sent, filter)).toBe(true);
  });
  it("迷惑メール・ゴミ箱は初期値では含めない（チェックを入れれば含める）。表示中の場所は変えない", () => {
    expect(isInVisibleBoxes(spam, filter)).toBe(false);
    expect(isInVisibleBoxes(trash, filter)).toBe(false);
    expect(DEFAULT_VISIBLE_BOXES.archive).toBe(false);
  });
});

describe("アーカイブ・迷惑メール・ゴミ箱の表示設定（アカウントごと・場所ごと）", () => {
  const A = "a@example.com", B = "b@example.com";
  it("設定が無ければ今の動き（ボタン読み込み）。受信箱・送信済みだけ表示し、完全に非表示は無い", () => {
    const r = resolveBoxes(undefined);
    expect(r).toMatchObject({ inbox: true, sent: true, archive: false, spam: false, trash: false });
    expect(r.hidden).toBeUndefined();
    expect(boxDisplayMode({ archiveDisplay: "bad" as never }, "archive")).toBe("button");
  });
  it("普通に表示：受信箱・送信済みと同じ扱い（読み込みボタン無しで出る）", () => {
    const boxes = resolveBoxes({ spamDisplay: "show", trashDisplay: "show", archiveDisplay: "show" });
    for (const e of [archived, spam, trash]) expect(isShownEmail(e, boxes, [])).toBe(true);
    expect(shouldListChat({ emails: [spam], boxes, revealed: [] })).toBe(true);
  });
  it("ボタン読み込み：読み込むまで出さず、読み込んだものは出す", () => {
    const boxes = resolveBoxes({ spamDisplay: "button" });
    expect(isShownEmail(spam, boxes, [])).toBe(false);
    expect(isShownEmail(spam, boxes, [spam.id])).toBe(true);
    expect(shouldListChat({ emails: [spam], boxes, revealed: [] })).toBe(false);
  });
  it("完全に非表示：読み込み済みでも出さず、その場所だけのチャットも一覧に出さない。ほかの場所は影響しない", () => {
    const boxes = resolveBoxes({ trashDisplay: "hidden" });
    expect(isHiddenEmail(trash, boxes)).toBe(true);
    expect(isShownEmail(trash, boxes, [trash.id])).toBe(false);
    expect(shouldListChat({ emails: [trash], boxes, revealed: [trash.id] })).toBe(false);
    expect(isShownEmail(inbox, boxes, [])).toBe(true);
    expect(isHiddenEmail(spam, boxes)).toBe(false);
  });
  it("アカウントごとに違う設定は、メールごとのアカウントで判定する（すべてタブ）", () => {
    const resolver = makeBoxesResolver({ [A]: { spamDisplay: "show" }, [B]: { spamDisplay: "hidden" } }, A);
    expect(isShownEmail({ ...spam, accountId: A }, resolver, [])).toBe(true);
    expect(isShownEmail({ ...spam, accountId: B }, resolver, [spam.id])).toBe(false);
    // アカウントの無いメールは既定のアカウントの設定
    expect(isShownEmail(spam, resolver, [])).toBe(true);
    // 設定が無いアカウントは既定（ボタン読み込み）
    expect(isShownEmail({ ...spam, accountId: "c@example.com" }, resolver, [])).toBe(false);
  });
  it("anyAccountShows：1つでも普通に表示にしているアカウントがあれば、その場所を取る", () => {
    const by = { [A]: { archiveDisplay: "show" as const }, [B]: { archiveDisplay: "hidden" as const } };
    expect(anyAccountShows(by, [A, B], "archive")).toBe(true);
    expect(anyAccountShows(by, [B], "archive")).toBe(false);
    expect(anyAccountShows(by, [A, B], "spam")).toBe(false);
  });
});
