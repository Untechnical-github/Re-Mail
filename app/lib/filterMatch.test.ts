import { describe, it, expect } from "vitest";
import { isMineEmail, bubbleSideOf, messageMatchesFilter, criteriaNeedsContent, matchesOwnAddressCondition, missingOwnAddresses, parseChatListTab, isAbolishedGroupChat } from "./filterMatch";
import { isOwnMail } from "./groupEmails";
import { buildOwnAddressBook, ownAddressList, receivingAddresses } from "./ownAddresses";

describe("isMineEmail", () => {
  it("完全一致するFromは自分のメールと判定する", () => {
    expect(isMineEmail({ from: "田中太郎 <a@gmail.com>" }, "a@gmail.com")).toBe(true);
    expect(isMineEmail({ from: "a@gmail.com" }, "a@gmail.com")).toBe(true);
  });

  it("部分一致だけでは自分のメールと誤判定しない（ba@gmail.com vs a@gmail.com）", () => {
    expect(isMineEmail({ from: "誰か <ba@gmail.com>" }, "a@gmail.com")).toBe(false);
  });

  it("大文字小文字・前後空白の違いは無視して一致判定する", () => {
    expect(isMineEmail({ from: "A@Gmail.com " }, " a@gmail.COM")).toBe(true);
  });

  it("isMeフラグが立っていれば無条件でtrue", () => {
    expect(isMineEmail({ isMe: true, from: "誰か <other@example.com>" }, "a@gmail.com")).toBe(true);
  });

  it("配列で複数アドレス（メイン＋連携）のいずれかと一致すればtrue", () => {
    expect(isMineEmail({ from: "sub@work.com" }, ["main@gmail.com", "sub@work.com"])).toBe(true);
    expect(isMineEmail({ from: "other@work.com" }, ["main@gmail.com", "sub@work.com"])).toBe(false);
  });
});

describe("messageMatchesFilter の方向（sent/received）判定", () => {
  it("email.accountIdが連携アカウントの場合、そのアカウント自身を基準に送受信を判定する", () => {
    const email = {
      from: "linked@work.com", to: "someone@example.com", subject: "件名", labelIds: ["SENT"],
      accountId: "linked@work.com",
    };
    // myEmail はメインアカウント固定で渡されても、email.accountId（連携アカウント）を
    // 基準に正しく「送信済み」と判定できる必要がある
    const matches = messageMatchesFilter(email, { conditionSets: [{ direction: "sent" }], accountEmail: "linked@work.com" }, "main@gmail.com");
    expect(matches).toBe(true);
  });

  it("同上、受信メールを送信済みと誤判定しない", () => {
    const email = {
      from: "someone@example.com", to: "linked@work.com", subject: "件名", labelIds: ["INBOX"],
      accountId: "linked@work.com",
    };
    const matches = messageMatchesFilter(email, { conditionSets: [{ direction: "sent" }], accountEmail: "linked@work.com" }, "main@gmail.com");
    expect(matches).toBe(false);
  });
});

describe("壊れたフィルターの保存データ", () => {
  const email = { id: "1", from: "a@example.com", to: "me@example.com", subject: "テスト語", body: "", labelIds: ["INBOX"] };

  it("語の無い条件や形の違う条件でも例外にせず、一致しない扱いにする", () => {
    const broken = { conditionSets: [{ textRules: [{ field: "subject", text: "テスト語" }] }], accountEmail: "me@example.com" } as unknown as Parameters<typeof messageMatchesFilter>[1];
    expect(() => messageMatchesFilter(email, broken, "me@example.com")).not.toThrow();
    expect(messageMatchesFilter(email, broken, "me@example.com")).toBe(false);
    const weird = { conditionSets: "x", accountEmail: "me@example.com" } as unknown as Parameters<typeof messageMatchesFilter>[1];
    expect(messageMatchesFilter(email, weird, "me@example.com")).toBe(false);
  });
});

describe("未読・既読の条件", () => {
  const base = { id: "u1", from: "田中 <tanaka@example.com>", to: "me@example.com", subject: "件名", body: "本文", date: "2026-10-01T00:00:00Z" };
  it("isUnread=true は UNREAD ラベルのあるメールだけ、false は無いメールだけに一致する", async () => {
    const { messageMatchesFilter } = await import("./filterMatch");
    const unread = { ...base, labelIds: ["INBOX", "UNREAD"] };
    const read = { ...base, labelIds: ["INBOX"] };
    const noLabels = { ...base };
    expect(messageMatchesFilter(unread, { conditionSets: [{ isUnread: true }], accountEmail: "me@example.com" }, "me@example.com")).toBe(true);
    expect(messageMatchesFilter(read, { conditionSets: [{ isUnread: true }], accountEmail: "me@example.com" }, "me@example.com")).toBe(false);
    expect(messageMatchesFilter(read, { conditionSets: [{ isUnread: false }], accountEmail: "me@example.com" }, "me@example.com")).toBe(true);
    expect(messageMatchesFilter(unread, { conditionSets: [{ isUnread: false }], accountEmail: "me@example.com" }, "me@example.com")).toBe(false);
    // ラベルが無い（読み込み途中など）メールは既読とみなす
    expect(messageMatchesFilter(noLabels, { conditionSets: [{ isUnread: false }], accountEmail: "me@example.com" }, "me@example.com")).toBe(true);
  });
  it("未読の条件だけのセットも「条件あり」として扱う", async () => {
    const { isEmptyFilterCriteria } = await import("./filterMatch");
    expect(isEmptyFilterCriteria({ conditionSets: [{ isUnread: true }] })).toBe(false);
  });
  it("既読・未読にするアクションは、どの場所のメールにも使える", async () => {
    const { isActionBoxRestricted } = await import("./filterMatch");
    for (const box of ["inbox", "archive", "sent", "spam", "trash"] as const) {
      expect(isActionBoxRestricted("read", box)).toBe(false);
      expect(isActionBoxRestricted("unread", box)).toBe(false);
    }
  });
  it("アーカイブはアーカイブ済み以外に使える（送信済みも 2026-12-14 から。削除はゴミ箱以外、移動は送信済み以外）", async () => {
    const { isActionBoxRestricted } = await import("./filterMatch");
    expect(isActionBoxRestricted("archive", "inbox")).toBe(false);
    expect(isActionBoxRestricted("archive", "spam")).toBe(false);
    expect(isActionBoxRestricted("archive", "trash")).toBe(false);
    expect(isActionBoxRestricted("archive", "archive")).toBe(true);
    expect(isActionBoxRestricted("archive", "sent")).toBe(false);
    expect(isActionBoxRestricted("delete", "sent")).toBe(false);
    expect(isActionBoxRestricted("delete", "trash")).toBe(true);
    expect(isActionBoxRestricted("move", "sent")).toBe(true);
    expect(isActionBoxRestricted("move", "inbox")).toBe(false);
    expect(isActionBoxRestricted("move", "trash")).toBe(false);
    expect(isActionBoxRestricted("move", "spam")).toBe(false);
  });
});

describe("フィルターのアカウント", () => {
  const email = { id: "a1", from: "田中 <tanaka@example.com>", to: "me@example.com", subject: "請求書", body: "", labelIds: ["INBOX"], accountId: "me@example.com" };
  const sets = [{ textRules: [{ field: "subject" as const, mode: "contains" as const, keyword: "請求書" }] }];

  it("そのアカウントのメールにだけ一致する", () => {
    expect(messageMatchesFilter(email, { conditionSets: sets, accountEmail: "me@example.com" }, "me@example.com")).toBe(true);
    expect(messageMatchesFilter(email, { conditionSets: sets, accountEmail: "other@example.com" }, "me@example.com")).toBe(false);
  });

  it("アカウントの決まっていないフィルター（壊れた設定）はどのメールにも一致させず、例外にもしない", () => {
    expect(messageMatchesFilter(email, { conditionSets: sets }, "me@example.com")).toBe(false);
    expect(messageMatchesFilter(email, { conditionSets: sets, accountEmail: "" }, "me@example.com")).toBe(false);
  });

  it("以前のフラットな条件（conditionSets の無い textRules）は読まない", () => {
    const legacy = { textRules: sets[0].textRules, accountEmail: "me@example.com" } as unknown as Parameters<typeof messageMatchesFilter>[1];
    // textRules は読まれないので件名の条件は効かず、場所の条件だけで判断される
    expect(messageMatchesFilter({ ...email, subject: "関係ない" }, { ...legacy, boxes: ["inbox"] }, "me@example.com")).toBe(true);
  });
});

describe("受け取ったアドレスの条件", () => {
  const acct = "me@example.com";
  const mine = ["me@example.com", "sales@example.com", "info@example.org"];
  const mail = { id: "1", from: "a@example.net", to: "sales@example.com", accountId: acct, labelIds: ["INBOX"], date: "2026-01-01T00:00:00.000Z" };
  it("指定なしは全アドレスに効く（今までのフィルター）", () => {
    expect(messageMatchesFilter(mail, { accountEmail: acct }, acct, { mine, ownAddress: "sales@example.com" })).toBe(true);
    expect(messageMatchesFilter(mail, { accountEmail: acct, ownAddresses: [] }, acct, { mine, ownAddress: "info@example.org" })).toBe(true);
  });
  it("複数指定はそのどれかのアドレスのメールだけ", () => {
    const c = { accountEmail: acct, ownAddresses: ["sales@example.com", "info@example.org"] };
    expect(messageMatchesFilter(mail, c, acct, { mine, ownAddress: "sales@example.com" })).toBe(true);
    expect(messageMatchesFilter(mail, c, acct, { mine, ownAddress: "info@example.org" })).toBe(true);
    expect(messageMatchesFilter(mail, c, acct, { mine, ownAddress: "me@example.com" })).toBe(false);
    // 自分のアドレスを渡さないときは主アドレスのメールとして見る
    expect(messageMatchesFilter(mail, c, acct)).toBe(false);
  });
  it("見つからないアドレスはエラーにせず、そのアドレスには効かない", () => {
    const c = { accountEmail: acct, ownAddresses: ["gone@example.com", "sales@example.com"] };
    expect(missingOwnAddresses(c, mine)).toEqual(["gone@example.com"]);
    expect(messageMatchesFilter(mail, c, acct, { mine, ownAddress: "sales@example.com" })).toBe(true);
    expect(messageMatchesFilter(mail, c, acct, { mine, ownAddress: "me@example.com" })).toBe(false);
    expect(matchesOwnAddressCondition({ ownAddresses: ["gone@example.com"] }, "me@example.com")).toBe(false);
  });
  it("送受信の方向はエイリアスも自分として判定する", () => {
    const sent = { id: "2", from: "Sales <sales@example.com>", to: "a@example.net", accountId: acct, labelIds: ["SENT"], date: "2026-01-01T00:00:00.000Z" };
    expect(messageMatchesFilter(sent, { accountEmail: acct, conditionSets: [{ direction: "sent" }] }, acct, { mine, ownAddress: "sales@example.com" })).toBe(true);
    expect(messageMatchesFilter(sent, { accountEmail: acct, conditionSets: [{ direction: "received" }] }, acct, { mine, ownAddress: "sales@example.com" })).toBe(false);
  });
  // 2026-12-11 本番：相互に sendAs 登録した連携アカウントから届いたメールに、「受信」の継続フィルター（ピン留め）が効かなかった
  it("sendAs の別アカウントから届いたメールは、isOwn（isOwnMail）で受信として判定する", () => {
    const backup = "backup@example.com";
    const other = "other@example.com";
    const book = buildOwnAddressBook(backup, [{ sendAsEmail: backup, canSend: true }, { sendAsEmail: other, canSend: true }]);
    const mineB = ownAddressList(book);
    const got = { id: "3", from: "Other <other@example.com>", to: backup, subject: "[re-mail-test] filter round3 2026-12-11", accountId: backup, labelIds: ["INBOX", "UNREAD"], date: "2026-12-11T08:00:00.000Z" };
    const isOwn = isOwnMail(got, [backup, ...mineB.filter(a => a !== book.primary)], receivingAddresses(book));
    expect(isOwn).toBe(false);
    const c = { accountEmail: backup, conditionSets: [{ direction: "received" as const, textRules: [{ field: "subject" as const, keyword: "[re-mail-test] filter round3", mode: "contains" as const }] }] };
    expect(messageMatchesFilter(got, c, backup, { mine: mineB, ownAddress: backup, isOwn })).toBe(true);
    expect(messageMatchesFilter(got, { ...c, conditionSets: [{ direction: "sent" as const }] }, backup, { mine: mineB, ownAddress: backup, isOwn })).toBe(false);
    // isOwn を渡さないときは今までどおり From で決める（From が sendAs なので送ったメール扱い）
    expect(messageMatchesFilter(got, c, backup, { mine: mineB, ownAddress: backup })).toBe(false);
    // 相手が自分で送ったメール（From が主アドレス）は送信のまま
    const own = { ...got, id: "4", from: backup, to: other, labelIds: ["SENT"] };
    expect(messageMatchesFilter(own, c, backup, { mine: mineB, ownAddress: backup, isOwn: isOwnMail(own, [backup, other], receivingAddresses(book)) })).toBe(false);
  });
});

describe("種類のタブとグループチャットの廃止", () => {
  const crit = { conditionSets: [{ textRules: [{ field: "subject" as const, mode: "contains" as const, keyword: "報告" }] }] };
  it("端末に保存された旧「グループ」「フィルター」タブや壊れた値はメインのタブとして読む", () => {
    expect(parseChatListTab("individual")).toBe("individual");
    for (const v of ["group", "filter", "", "Group", null, undefined]) expect(parseChatListTab(v)).toBe("individual");
  });
  it("コンタクトのラベルごとのタブの値はそのまま読み、壊れた値はメインのタブとして読む", () => {
    expect(parseChatListTab("contact:me%40example.com:abc_123-x")).toBe("contact:me%40example.com:abc_123-x");
    for (const v of ["contact:me%40example.com:", "contact:me%40example.com:a/b", `contact:me%40example.com:${"a".repeat(65)}`]) expect(parseChatListTab(v)).toBe("individual");
  });
  it("グループチャットの設定行（手動・自動・フィルターチャット）は削除の対象にする", () => {
    expect(isAbolishedGroupChat({ isGroup: true, filterCriteria: crit } as { isGroup: boolean })).toBe(true);
    expect(isAbolishedGroupChat({ isGroup: true, groupMembers: ["a"] } as { isGroup: boolean })).toBe(true);
    expect(isAbolishedGroupChat({ isGroup: true, autoGroup: true } as { isGroup: boolean })).toBe(true);
    expect(isAbolishedGroupChat({ customName: "山田さん" } as { isGroup?: boolean })).toBe(false);
    expect(isAbolishedGroupChat(undefined)).toBe(false);
    // 継続フィルター（アクション・チャットのアーカイブの継続ルール・廃止済みの非表示）は残す
    expect(isAbolishedGroupChat({ filterCriteria: crit, filterAction: "archive", filterContinuous: true } as { isGroup?: boolean })).toBe(false);
    expect(isAbolishedGroupChat({ filterCriteria: crit, filterAction: "hide" } as { isGroup?: boolean })).toBe(false);
  });
});

describe("本文を取っていないメール（partial）とフィルター", () => {
  const acc = "me@example.com";
  const received = { from: "a@example.com", to: acc, subject: "請求書", body: "冒頭だけ", labelIds: ["INBOX"], accountId: acc, date: "Mon, 1 Dec 2026 10:00:00 +0900" };
  it("criteriaNeedsContent は本文の語・転送・HTML・添付・返信の条件だけで true（相手・件名・期間・未読は false）", () => {
    expect(criteriaNeedsContent({ accountEmail: acc, conditionSets: [{ textRules: [{ field: "subject", mode: "contains", keyword: "x" }] }] })).toBe(false);
    expect(criteriaNeedsContent({ accountEmail: acc, conditionSets: [{ textRules: [{ field: "recipientAddress", mode: "contains", keyword: "x" }], isUnread: true, dateRange: { from: "2026-01-01" }, direction: "received" }] })).toBe(false);
    expect(criteriaNeedsContent({ accountEmail: acc })).toBe(false);
    expect(criteriaNeedsContent({ accountEmail: acc, conditionSets: [{ textRules: [{ field: "body", mode: "not_contains", keyword: "x" }] }] })).toBe(true);
    expect(criteriaNeedsContent({ accountEmail: acc, conditionSets: [{}, { isForward: false }] })).toBe(true);
    expect(criteriaNeedsContent({ accountEmail: acc, conditionSets: [{ format: "text" }] })).toBe(true);
    expect(criteriaNeedsContent({ accountEmail: acc, conditionSets: [{ hasAttachment: false }] })).toBe(true);
    expect(criteriaNeedsContent({ accountEmail: acc, conditionSets: [{ isReply: true }] })).toBe(true);
    // 壊れた条件は「要る」とみなす
    expect(criteriaNeedsContent({ accountEmail: acc, conditionSets: [null as unknown as object] })).toBe(true);
  });
  it("本文が要る条件では、本文を取っていないメールに当てない（「含まない」でも当てない）", () => {
    const notContains = { accountEmail: acc, conditionSets: [{ textRules: [{ field: "body" as const, mode: "not_contains" as const, keyword: "支払い" }] }] };
    expect(messageMatchesFilter({ ...received, partial: true }, notContains, acc)).toBe(false);
    expect(messageMatchesFilter(received, notContains, acc)).toBe(true);
  });
  it("本文が要らない条件では、本文を取っていないメールにもこれまでどおり当てる", () => {
    const bySubject = { accountEmail: acc, conditionSets: [{ textRules: [{ field: "subject" as const, mode: "contains" as const, keyword: "請求" }] }] };
    expect(messageMatchesFilter({ ...received, partial: true }, bySubject, acc)).toBe(true);
  });
});

describe("bubbleSideOf（吹き出しを最初からどちら側で組むか）", () => {
  const unloaded = buildOwnAddressBook("a@gmail.com", null);
  const loaded = buildOwnAddressBook("a@gmail.com", [{ sendAsEmail: "a@gmail.com", canSend: true }, { sendAsEmail: "alias@example.org", canSend: true }]);
  it("主アドレスの From は sendAs を待たず自分側", () => {
    expect(bubbleSideOf({ from: "A <a@gmail.com>", labelIds: ["SENT"] }, unloaded, false)).toBe("own");
  });
  it("sendAs 未読み込みでも、送信済みで受信箱に無い別名のメールは自分側（相手側に出して切り替えない）", () => {
    expect(bubbleSideOf({ from: "alias@example.org", labelIds: ["SENT"] }, unloaded, false)).toBe("own");
  });
  it("送信済みと受信箱の両方で From が未知なら、読み込むまで pending", () => {
    expect(bubbleSideOf({ from: "alias@example.org", labelIds: ["SENT", "INBOX"] }, unloaded, false)).toBe("pending");
  });
  it("送信済みが無いメールは相手側（別名から送ったメールには必ず送信済みが付く）", () => {
    expect(bubbleSideOf({ from: "x@example.com", labelIds: ["INBOX"] }, unloaded, false)).toBe("partner");
    expect(bubbleSideOf({ from: "x@example.com" }, unloaded, false)).toBe("partner");
  });
  it("sendAs を読み込めたあとは From だけで決める", () => {
    expect(bubbleSideOf({ from: "alias@example.org", labelIds: ["SENT", "INBOX"] }, loaded, false)).toBe("own");
    expect(bubbleSideOf({ from: "x@example.com", labelIds: ["SENT"] }, loaded, false)).toBe("partner");
  });
  it("端末キャッシュの sendAs で組んだ一覧なら、読み込み前でも pending にせず From だけで決める", () => {
    const cached = buildOwnAddressBook("a@gmail.com", [{ sendAsEmail: "alias@example.org", canSend: true }]);
    expect(bubbleSideOf({ from: "alias@example.org", labelIds: ["SENT", "INBOX"] }, cached, false)).toBe("own");
    expect(bubbleSideOf({ from: "x@example.com", labelIds: ["SENT", "INBOX"] }, cached, false)).toBe("partner");
  });
  it("読み込みに失敗したあとは pending のままにせず From だけで決める", () => {
    expect(bubbleSideOf({ from: "alias@example.org", labelIds: ["SENT", "INBOX"] }, unloaded, true)).toBe("partner");
  });
  it("送信直後のローカルのメール（isMe）は常に自分側", () => {
    expect(bubbleSideOf({ from: "", isMe: true }, unloaded, false)).toBe("own");
  });
});
