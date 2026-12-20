import { describe, it, expect } from "vitest";
import { SEARCH_TARGETS, searchTargetChoices, searchSections, roomMatchesSection, emailMatchesSection, canRunSearch, pressSearch, backToConditions, type AppliedSearch, type SearchView } from "./searchRun";
import { targetQuery } from "./searchQuery";
import { EMPTY_ADVANCED } from "./advancedConditions";

const room = { label: "山田 太郎", originalName: "Taro", address: "taro@example.test" };
const group = { label: "旅行", originalName: "旅行", address: null };
const mail = { subject: "見積の件", body: "請求書を送ります", from: "A <a@example.test>", to: "b@example.test", cc: "c@example.test" };
const draft = (o: Partial<AppliedSearch> = {}): AppliedSearch => ({ keyword: "見積", targets: [...SEARCH_TARGETS], mode: "contains", advanced: EMPTY_ADVANCED, tabs: [], addrFilter: [], boxes: [], ...o });

describe("検索の対象と区分（2026-12-16 から対象は複数選ぶ）", () => {
  it("対象は 相手の名前／相手のアドレス／宛先／件名／本文 の5つ＋（差出人は選べない。2026-12-20）添付ファイル名（「あり」にしなくても選べる）（「すべて」の選択肢は無い。全部選んだら∨に[すべて]）", () => {
    expect(SEARCH_TARGETS).toEqual(["recipientName", "recipientAddress", "to", "subject", "body", "attachmentName"]);
    expect(SEARCH_TARGETS as readonly string[]).not.toContain("from");
  });
  it("全部選ぶと、チャット（名前・アドレスのどれか）とメール（差出人・宛先・件名・本文のどれか）の2つの区分", () => {
    expect(searchSections(SEARCH_TARGETS, true)).toEqual(["room", "mail"]);
  });
  it("1つだけなら今までの区分。相手の名前・アドレスはチャット、差出人・宛先・件名・本文はメールの一覧", () => {
    expect(searchSections(["recipientName"], true)).toEqual(["recipient"]);
    expect(searchSections(["recipientAddress"], true)).toEqual(["address"]);
    expect(searchSections(["from" as never], true)).toEqual([]); // 保存されていた差出人は読まない
    expect(searchSections(["to"], true)).toEqual(["to"]);
    expect(searchSections(["subject"], true)).toEqual(["subject"]);
    expect(searchSections(["body"], true)).toEqual(["body"]);
    expect(searchSections(["recipientName", "subject"], true)).toEqual(["recipient", "subject"]);
    expect(searchSections(["to", "body"], true)).toEqual(["mail"]);
  });
  it("メールの区分は、選んだ対象のどれかに含むもの（含まないは、どれにも含まないもの）", () => {
    expect(emailMatchesSection(mail, "mail", "contains", "請求", ["subject", "body"])).toBe(true); // 本文に含む
    expect(emailMatchesSection(mail, "mail", "contains", "請求", ["subject", "to"])).toBe(false);
    expect(emailMatchesSection(mail, "mail", "contains", "b@example", ["subject", "to"])).toBe(true);
    expect(emailMatchesSection(mail, "mail", "contains", "a@example", ["subject", "from" as never])).toBe(false);
    expect(emailMatchesSection(mail, "mail", "contains", "c@example", ["to", "body"])).toBe(true); // Cc も宛先
    expect(emailMatchesSection(mail, "mail", "not_contains", "b@example", ["subject", "to"])).toBe(false);
    expect(emailMatchesSection(mail, "mail", "not_contains", "a@example", ["subject", "body"])).toBe(true);
  });
  it("全部選んで含まないは、どの区分にも含まないものをチャットとメールで出す", () => {
    expect(roomMatchesSection(room, "room", "not_contains", "taro")).toBe(false); // アドレスに含む
    expect(roomMatchesSection(room, "room", "not_contains", "山田")).toBe(false); // 名前に含む
    expect(roomMatchesSection(room, "room", "not_contains", "zzz")).toBe(true);
    expect(emailMatchesSection(mail, "mail", "not_contains", "見積", SEARCH_TARGETS)).toBe(false); // 件名に含む
    expect(emailMatchesSection(mail, "mail", "not_contains", "請求", SEARCH_TARGETS)).toBe(false); // 本文に含む
    expect(emailMatchesSection(mail, "mail", "not_contains", "b@example", SEARCH_TARGETS)).toBe(false); // 宛先に含む
    expect(emailMatchesSection(mail, "mail", "not_contains", "zzz", SEARCH_TARGETS)).toBe(true);
  });
  it("キーワードが空なら対象・含む／含まないは効かず、詳細条件に合うメールだけを出す", () => {
    for (const t of SEARCH_TARGETS) expect(searchSections([t], false)).toEqual(["mail"]);
    expect(searchSections(SEARCH_TARGETS, false)).toEqual(["mail"]);
    expect(emailMatchesSection(mail, "mail", "not_contains", "")).toBe(true);
    expect(roomMatchesSection(room, "recipient", "contains", "")).toBe(false);
  });
});

describe("含む／含まないの判定", () => {
  it("チャット：名前（変更前の名前も）・アドレス。大文字小文字は区別しない。アドレスの無いグループは「含まない」に入る", () => {
    expect(roomMatchesSection(room, "recipient", "contains", "taro")).toBe(true);
    expect(roomMatchesSection(room, "address", "contains", "example.test")).toBe(true);
    expect(roomMatchesSection(room, "address", "contains", "山田")).toBe(false);
    expect(roomMatchesSection(room, "recipient", "not_contains", "山田")).toBe(false);
    expect(roomMatchesSection(group, "address", "not_contains", "taro")).toBe(true);
  });
  it("メール：宛先（Cc も）・件名・本文", () => {
    expect(emailMatchesSection(mail, "to", "contains", "c@example")).toBe(true);
    expect(emailMatchesSection(mail, "subject", "contains", "見積")).toBe(true);
    expect(emailMatchesSection(mail, "subject", "not_contains", "見積")).toBe(false);
    expect(emailMatchesSection(mail, "body", "contains", "請求書")).toBe(true);
  });
  it("本文を取っていないメールは、本文の「含まない」に一致させない（含むか分からないため）", () => {
    const noBody = { ...mail, body: "", partial: true };
    expect(emailMatchesSection(noBody, "body", "not_contains", "zzz")).toBe(false);
    expect(emailMatchesSection(noBody, "mail", "not_contains", "zzz")).toBe(false);
    expect(emailMatchesSection(noBody, "mail", "not_contains", "見積")).toBe(false);
    // 本文を選んでいなければ、本文が無くても判定できる
    expect(emailMatchesSection(noBody, "mail", "not_contains", "zzz", ["subject", "to"])).toBe(true);
    expect(emailMatchesSection(noBody, "subject", "not_contains", "zzz")).toBe(true);
  });
});

describe("検索ボタンを押せる条件（2026-12-17。制限を全部外した）", () => {
  const inbox = ["inbox", "archive"] as const;
  const run = (set: Parameters<typeof canRunSearch>[0]["set"], o: Partial<Parameters<typeof canRunSearch>[0]> = {}) =>
    canRunSearch({ keyword: "", set, boxes: [...inbox], defaultBoxes: [...inbox], ...o });
  it("キーワードがあれば押せる。数字の範囲が逆なら押せない", () => {
    expect(run(undefined, { keyword: "見積" })).toBe(true);
    expect(run({ recipientRoles: ["to"] }, { keyword: "見積" })).toBe(true);
    expect(run(undefined, { keyword: "見積", rangeError: true })).toBe(false);
    expect(run({ recipientCount: { min: 2, max: 1 } }, { rangeError: true })).toBe(false);
  });
  it("キーワードも条件も何も無い初期状態では押せない", () => {
    expect(run(undefined)).toBe(false);
    expect(run({})).toBe(false);
    expect(run(undefined, { boxes: [...inbox].reverse() })).toBe(false);
    expect(run(undefined, { addrFilter: [], tabs: [] })).toBe(false);
    // 廃止したサイズ条件が古い入力に残っていても、検索の理由にしない
    expect(run({ size: { comparison: "larger", bytes: 1024 } } as never)).toBe(false);
    expect(run({ sizeRangeMb: { max: 10 } } as never)).toBe(false);
  });
  it("アドレス・タブ・場所・方向を変えただけでも押せる", () => {
    expect(run(undefined, { addrFilter: ["a@example.com"] })).toBe(true);
    expect(run(undefined, { tabs: ["starred"] })).toBe(true);
    expect(run(undefined, { boxes: ["inbox"] })).toBe(true);
    expect(run(undefined, { boxes: ["archive"] })).toBe(true);
    expect(run(undefined, { boxes: ["spam", "trash"] })).toBe(true);
    expect(run(undefined, { boxes: [] })).toBe(true);
    expect(run({ direction: "received" })).toBe(true);
    expect(run({ direction: "sent" })).toBe(true);
    expect(run({ boxes: ["inbox"] })).toBe(true);
  });
  it("対象が多い条件だけでも押せる", () => {
    expect(run({ recipientRoles: ["to"] })).toBe(true);
    expect(run({ recipientRoles: ["to", "cc"] })).toBe(true);
    expect(run({ recipientRoles: ["to", "cc", "bcc"] })).toBe(true);
    expect(run({ recipientRole: "to" })).toBe(true);
    expect(run({ isMailingList: true })).toBe(true);
    expect(run({ isMailingList: false })).toBe(true);
    expect(run({ isForward: true })).toBe(true);
    expect(run({ isForward: false })).toBe(true);
    expect(run({ isReply: true })).toBe(true);
    expect(run({ isReply: false })).toBe(true);
    expect(run({ isUnread: true })).toBe(true);
    expect(run({ isUnread: false })).toBe(true);
    expect(run({ format: "html" })).toBe(true);
    expect(run({ format: "text" })).toBe(true);
    expect(run({ hasAttachment: false })).toBe(true);
    expect(run({ hasLink: true })).toBe(true);
    expect(run({ hasLink: false })).toBe(true);
    expect(run({ recipientCount: { max: 1 } })).toBe(true);
    expect(run({ recipientCount: { min: 0, max: 1 } })).toBe(true);
    expect(run({ recipientCount: { max: 2 } })).toBe(true);
    expect(run({ recipientCount: { min: 0, max: 2 } })).toBe(true);
    expect(run({ recipientCount: { min: 1 } })).toBe(true);
    expect(run({ recipientCount: { min: 1, max: 1 } })).toBe(true);
  });
  it("ほかの条件でも押せる", () => {
    expect(run({ recipientRoles: ["cc"] })).toBe(true);
    expect(run({ recipientRoles: ["cc", "bcc"] })).toBe(true);
    expect(run({ hasAttachment: true })).toBe(true);
    expect(run({ dateRange: { from: "2026-12-01" } })).toBe(true);
    expect(run({ dateRange: { to: "2026-12-01" } })).toBe(true);
    expect(run({ recipientCount: { min: 2 } })).toBe(true);
    expect(run({ recipientCount: { min: 2, max: 3 } })).toBe(true);
  });
});

describe("検索ボタンを押すまで結果を出さない", () => {
  const closed = { applied: null as AppliedSearch | null, view: "conditions" as SearchView };
  it("開いた直後（applied なし）は結果が無く、押せない条件で押しても何も変わらない", () => {
    expect(closed.applied).toBeNull();
    expect(pressSearch(closed, draft({ keyword: "" }), false)).toBe(closed);
  });
  it("押した時点の条件が結果になり、結果専用画面へ進む", () => {
    const d = draft({ keyword: "見積", targets: ["subject"], mode: "not_contains" });
    const next = pressSearch(closed, d, true);
    expect(next.applied).toEqual(d);
    expect(next.view).toBe("results");
  });
  it("押した後に入力（draft）を変えても、次に押すまで結果の条件は変わらない", () => {
    const first = pressSearch(closed, draft({ keyword: "見積" }), true);
    const edited = draft({ keyword: "請求", targets: ["body"] }); // 入力中。まだ押していない
    expect(first.applied?.keyword).toBe("見積");
    expect(first.applied).not.toBe(edited);
    const second = pressSearch(backToConditions(first), edited, true);
    expect(second.applied?.keyword).toBe("請求");
    expect(second.view).toBe("results");
  });
});

describe("検索の画面の遷移（条件 → 結果専用画面）", () => {
  const pressed = pressSearch({ applied: null as AppliedSearch | null, view: "conditions" as SearchView }, draft(), true);
  it("押せない条件で押しても、条件の画面のまま", () => {
    const c = { applied: null as AppliedSearch | null, view: "conditions" as SearchView };
    expect(pressSearch(c, draft({ keyword: "" }), false).view).toBe("conditions");
  });
  it("← とブラウザバックは条件の画面へ戻り、押した時点の結果は残る", () => {
    const back = backToConditions(pressed);
    expect(back.view).toBe("conditions");
    expect(back.applied).toEqual(pressed.applied);
  });
  it("条件の画面で戻る処理を呼んでも何も変わらない（閉じるのは × の側）", () => {
    const c = { applied: null as AppliedSearch | null, view: "conditions" as SearchView };
    expect(backToConditions(c)).toBe(c);
  });
  it("条件を変えて押し直すと、新しい条件の結果専用画面になる（何度でも往復できる）", () => {
    let st = pressed;
    for (const kw of ["請求", "契約", "見積"]) {
      st = backToConditions(st);
      expect(st.view).toBe("conditions");
      st = pressSearch(st, draft({ keyword: kw }), true);
      expect(st.view).toBe("results");
      expect(st.applied?.keyword).toBe(kw);
    }
  });
});

describe("Gmail の検索式（対象から）", () => {
  it("含むは候補を広く取り込む（引用符のフレーズ＋引用符なし・語ごと。手元の部分文字列判定で絞る）。Reply-To も相手に含める", () => {
    const all = targetQuery(SEARCH_TARGETS, "contains", " 見積 ");
    expect(all.keyword).toBe("見積");
    expect(all.branchTerms[0]).toContain('filename:("見積")');
    expect(all.branchTerms[0]).toContain("filename:(見積)");
    expect(all.roomTerm).toContain('replyto:("見積")');
    expect(all.roomTerm).toContain("from:(見積)");
    expect(targetQuery(["subject"], "contains", "見積").term).toBe('(subject:("見積") OR subject:(見積))');
    expect(targetQuery(["from"], "contains", "a@example.test").term).toBe(""); // 差出人は対象にない
    // 引用符・括弧は式を壊さない形にし、語ごとに広げる
    const broken = targetQuery(["to", "recipientName"], "contains", 'x") OR (y');
    expect(broken.term).toContain('to:("x OR y")');
    expect(broken.term).toContain("to:(x)");
    expect(broken.roomTerm).toContain("replyto:(y)");
  });
  it("含まないはメール側の対象を Gmail の除外検索にする（除外は広げない。読み込まれていない古いメールも対象）", () => {
    expect(targetQuery(["to"], "not_contains", "a")).toEqual({ keyword: "", term: '-to:("a") -cc:("a")', branchTerms: [], roomTerm: "" });
    expect(targetQuery(["recipientName", "to"], "not_contains", "a").roomTerm).toBe('-from:("a") -to:("a") -cc:("a") -bcc:("a") -replyto:("a")');
  });
  it("本文の含まないは2つに分ける（2つ目には Reply-To と添付ありも入れる＝添付の中身にだけ語があるメールを本文で確かめる）", () => {
    const q = targetQuery(["body"], "not_contains", "見積");
    expect(q.term).toBe('-"見積"');
    expect(q.branchTerms[0]).toContain('replyto:("見積")');
    expect(q.branchTerms[0]).toContain("has:attachment");
    const all = targetQuery(SEARCH_TARGETS, "not_contains", "見積");
    expect(all.term).toContain('-filename:("見積")');
    expect(all.branchTerms[0]).toContain("has:attachment");
    expect(all.roomTerm).toContain('-replyto:("見積")');
  });
  it("引用符・括弧だけの語は、新しいメールを広く取り込んで手元で絞る", () => {
    expect(targetQuery(["subject", "recipientName"], "contains", '")(')).toEqual({ keyword: '")(', term: "", branchTerms: ["-in:drafts"], roomTerm: "-in:drafts" });
    expect(targetQuery(["from"], "contains", "  ")).toEqual({ keyword: "", term: "", branchTerms: [], roomTerm: "" });
  });
  it("本文が空のメール（本文を取ったもの）は、本文の「含まない」に一致する", () => {
    expect(emailMatchesSection({ ...mail, body: "" }, "body", "not_contains", "zzz")).toBe(true);
  });
});

describe("添付ファイル名の対象（2026-12-16。中身の検索は廃止し、ファイル名だけ）", () => {
  const mail = { subject: "資料", body: "本文", attachments: [{ filename: "Invoice-2026.pdf" }] };
  it("ファイル名に含むメールだけ一致し、含まないは逆", () => {
    expect(emailMatchesSection(mail, "attachmentName", "contains", "invoice", ["attachmentName"])).toBe(true);
    expect(emailMatchesSection(mail, "attachmentName", "contains", "zip", ["attachmentName"])).toBe(false);
    expect(emailMatchesSection(mail, "attachmentName", "not_contains", "invoice", ["attachmentName"])).toBe(false);
    expect(emailMatchesSection(mail, "mail", "contains", "invoice", ["subject", "attachmentName"])).toBe(true);
  });
  it("添付が分からない（本文未取得）メールは、含まないでは一致させない", () => {
    expect(emailMatchesSection({ subject: "資料", partial: true }, "attachmentName", "not_contains", "zip", ["attachmentName"])).toBe(false);
  });
  it("対象の選択肢は添付ファイルを「あり」にしなくても添付ファイル名を含む", () => {
    expect(searchTargetChoices(true)).toContain("attachmentName");
    expect(searchTargetChoices(false)).toContain("attachmentName");
    expect(searchTargetChoices()).toEqual(SEARCH_TARGETS);
  });
  it("中身では当たらない（ファイル名だけ）。Gmail の式も filename: だけ", () => {
    expect(emailMatchesSection({ subject: "資料", body: "見積の本文", attachments: [{ filename: "a.pdf" }] }, "attachmentName", "contains", "見積", ["attachmentName"])).toBe(false);
    const q = targetQuery(["attachmentName"], "contains", "見積");
    expect(q.term).toContain('filename:("見積")');
    expect(q).not.toHaveProperty("attachmentBranch");
    expect(targetQuery(["attachmentName"], "not_contains", "見積").term).toBe('-filename:("見積")');
  });
});
