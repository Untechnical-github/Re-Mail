import { describe, it, expect } from "vitest";
import {
  buildOwnAddressBook, receivingAddresses, participantSelfAddresses, ownAddressList, resolveOwnAddress, assignOwnAddresses, checkReceiveOnlyAddress, canSendFrom, discoverOwnAddresses,
  MAX_RECEIVE_ONLY_ADDRESSES, isPlusAliasOf, checkPlusAlias, plusAliasParts, sanitizePlusTag, senderChoices, senderChoiceKey, visibleSenderChoices, senderNotice, initialSender, sendAsLoadStatus, type SenderChoice,
} from "./ownAddresses";
import { isMineEmail } from "./filterMatch";

const book = buildOwnAddressBook(
  "me@example.com",
  [
    { sendAsEmail: "me@example.com", canSend: true },
    { sendAsEmail: "Sales@Example.com", canSend: true },
    { sendAsEmail: "me+news@example.com", canSend: true },
    { sendAsEmail: "pending@example.com", canSend: false },
  ],
  ["info@example.org", "SALES@example.com"],
);

describe("buildOwnAddressBook", () => {
  it("主アドレスが先頭・小文字・重なりなし。受信専用から sendAs と重なるものを除く", () => {
    expect(ownAddressList(book)).toEqual(["me@example.com", "sales@example.com", "me+news@example.com", "pending@example.com", "info@example.org"]);
    expect(book.receiveOnly).toEqual(["info@example.org"]);
  });
  it("差出人に使えるのは主アドレスと確認済みの sendAs だけ", () => {
    expect(canSendFrom(book, "SALES@example.com")).toBe(true);
    expect(canSendFrom(book, "pending@example.com")).toBe(false);
    expect(canSendFrom(book, "info@example.org")).toBe(false);
    expect(canSendFrom(book, "me@example.com")).toBe(true);
  });
  it("sendAs が読めなかったときは主アドレスと受信専用アドレスだけ", () => {
    const b = buildOwnAddressBook("me@example.com", null, ["info@example.org"]);
    expect(ownAddressList(b)).toEqual(["me@example.com", "info@example.org"]);
    expect(b.sendable).toEqual(["me@example.com"]);
  });
  it("壊れた受信専用アドレスは捨て、件数に上限がある", () => {
    const many = Array.from({ length: MAX_RECEIVE_ONLY_ADDRESSES + 5 }, (_, i) => `a${i}@example.org`);
    const b = buildOwnAddressBook("me@example.com", null, ["not an address", ...many]);
    expect(b.receiveOnly.length).toBe(MAX_RECEIVE_ONLY_ADDRESSES);
    expect(b.receiveOnly).not.toContain("not an address");
  });
});

describe("resolveOwnAddress", () => {
  it("受信は To → Cc → Delivered-To の順に最初のこのアカウントに届くアドレス", () => {
    expect(resolveOwnAddress({ from: "a@example.net", to: "x@example.net, News <me+news@example.com>", cc: "me@example.com" }, book, false)).toBe("me+news@example.com");
    // sendAs のプラスエイリアスでない別名（Workspace の sales@ など）は受信では選ばない（receivingAddresses に合わせる）
    expect(resolveOwnAddress({ from: "a@example.net", to: "x@example.net, Sales <sales@example.com>", cc: "info@example.org" }, book, false)).toBe("info@example.org");
    expect(resolveOwnAddress({ from: "a@example.net", to: "Sales <sales@example.com>", cc: "" }, book, false)).toBe("me@example.com");
    expect(resolveOwnAddress({ from: "a@example.net", to: "x@example.net", cc: "info@example.org, me@example.com" }, book, false)).toBe("info@example.org");
    expect(resolveOwnAddress({ from: "a@example.net", to: "list@example.net", cc: "", deliveredTo: "INFO@example.org, me@example.com" }, book, false)).toBe("info@example.org");
  });
  it("To に自分の複数のアドレスがあっても最初の1つだけ", () => {
    expect(resolveOwnAddress({ from: "a@example.net", to: "me+news@example.com, sales@example.com", cc: "" }, book, false)).toBe("me+news@example.com");
  });
  it("自分のアドレスが無ければ主アドレス（一覧に無いプラスアドレスも主アドレス）", () => {
    expect(resolveOwnAddress({ from: "a@example.net", to: "me+other@example.com", cc: "" }, book, false)).toBe("me@example.com");
  });
  it("送信は From。一覧に無い From は主アドレス", () => {
    expect(resolveOwnAddress({ from: "Me <SALES@example.com>", to: "a@example.net", cc: "" }, book, true)).toBe("sales@example.com");
    expect(resolveOwnAddress({ from: "x@example.net", to: "a@example.net", cc: "" }, book, true)).toBe("me@example.com");
  });
  it("部分一致で自分のアドレスにしない", () => {
    expect(resolveOwnAddress({ from: "a@example.net", to: "xsales@example.com", cc: "" }, book, false)).toBe("me@example.com");
  });
});

// 2026-12-11：backup の sendAs に別アカウント（the.takazawas）が入っていると、第三者から To「別アカウント, backup」で届いたメールが
// backup の中の別アカウントのタブに入っていた。受け取ったメールの自分のアドレスは、このアカウントに届くアドレス（receivingAddresses）からだけ選ぶ
describe("resolveOwnAddress：受け取ったメールは receivingAddresses からだけ選ぶ", () => {
  const backup = buildOwnAddressBook(
    "backup@example.com",
    [
      { sendAsEmail: "backup@example.com", canSend: true },
      { sendAsEmail: "other@example.net", canSend: true },
      { sendAsEmail: "backup+shop@example.com", canSend: true },
    ],
    ["forward@example.org", "backup+news@example.com"],
  );
  it("To に sendAs の別アカウントと主アドレスの両方が入った受け取ったメールは主アドレス", () => {
    expect(resolveOwnAddress({ from: "third@example.jp", to: "other@example.net, backup@example.com", cc: "" }, backup, false)).toBe("backup@example.com");
    expect(resolveOwnAddress({ from: "third@example.jp", to: "other@example.net", cc: "backup@example.com" }, backup, false)).toBe("backup@example.com");
  });
  it("sendAs の別アカウントだけにあてたメール（Delivered-To も含め）も主アドレス", () => {
    expect(resolveOwnAddress({ from: "third@example.jp", to: "other@example.net", cc: "", deliveredTo: "other@example.net" }, backup, false)).toBe("backup@example.com");
  });
  it("受信専用・プラスエイリアス（sendAs・受信専用の両方）あては今までどおりそのアドレス", () => {
    expect(resolveOwnAddress({ from: "third@example.jp", to: "other@example.net, forward@example.org", cc: "" }, backup, false)).toBe("forward@example.org");
    expect(resolveOwnAddress({ from: "third@example.jp", to: "other@example.net, backup+shop@example.com", cc: "" }, backup, false)).toBe("backup+shop@example.com");
    expect(resolveOwnAddress({ from: "third@example.jp", to: "list@example.jp", cc: "", deliveredTo: "backup+news@example.com" }, backup, false)).toBe("backup+news@example.com");
  });
  it("From が sendAs の送ったメールは今までどおりそのアドレス", () => {
    expect(resolveOwnAddress({ from: "Other <other@example.net>", to: "third@example.jp, backup@example.com", cc: "" }, backup, true)).toBe("other@example.net");
    const m = assignOwnAddresses([
      { id: "r1", threadId: "t1", from: "third@example.jp", to: "other@example.net, backup@example.com", cc: "" },
      { id: "s1", threadId: "t1", from: "other@example.net", to: "third@example.jp", cc: "" },
    ], backup, e => e.id.startsWith("s"));
    expect(m.get("r1")).toBe("backup@example.com");
    expect(m.get("s1")).toBe("other@example.net");
  });
});

describe("assignOwnAddresses", () => {
  const mine = ownAddressList(book);
  const isOwn = (e: { from: string }) => isMineEmail(e, mine);
  it("受信専用アドレスのスレッドに主アドレスから返信したものは、その受信専用アドレスに入れる", () => {
    const emails = [
      { id: "r1", threadId: "t1", from: "a@example.net", to: "info@example.org", cc: "" },
      { id: "s1", threadId: "t1", from: "me@example.com", to: "a@example.net", cc: "" },
      { id: "s2", threadId: "t2", from: "me@example.com", to: "a@example.net", cc: "" },
      { id: "s3", threadId: "t1", from: "sales@example.com", to: "a@example.net", cc: "" },
    ];
    const m = assignOwnAddresses(emails, book, isOwn);
    expect(m.get("r1")).toBe("info@example.org");
    expect(m.get("s1")).toBe("info@example.org");
    expect(m.get("s2")).toBe("me@example.com");
    // From が主アドレスでないときは例外にしない
    expect(m.get("s3")).toBe("sales@example.com");
  });
  it("sendAs のスレッドの例外は無い（受信専用アドレスだけ）", () => {
    const emails = [
      { id: "r1", threadId: "t1", from: "a@example.net", to: "me+news@example.com", cc: "" },
      { id: "s1", threadId: "t1", from: "me@example.com", to: "a@example.net", cc: "" },
    ];
    const m = assignOwnAddresses(emails, book, isOwn);
    expect(m.get("r1")).toBe("me+news@example.com");
    expect(m.get("s1")).toBe("me@example.com");
  });
});

describe("isMineEmail（自分のアドレス一覧）", () => {
  it("エイリアス・受信専用アドレスからのメールも自分のメール", () => {
    const mine = ownAddressList(book);
    expect(isMineEmail({ from: "Me <me+news@example.com>" }, mine)).toBe(true);
    expect(isMineEmail({ from: "info@example.org" }, mine)).toBe(true);
    expect(isMineEmail({ from: "sales@example.com" }, mine)).toBe(true);
    expect(isMineEmail({ from: "other@example.net" }, mine)).toBe(false);
    expect(isMineEmail({ from: "xinfo@example.org" }, mine)).toBe(false);
  });
});

describe("checkReceiveOnlyAddress", () => {
  it("形式・sendAs との重なり・登録済みを断る", () => {
    expect(checkReceiveOnlyAddress("bad", book).ok).toBe(false);
    expect(checkReceiveOnlyAddress("a b@example.org", book).ok).toBe(false);
    expect(checkReceiveOnlyAddress("user@localhost", book).ok).toBe(false);
    expect(checkReceiveOnlyAddress("Sales@example.com", book).ok).toBe(false);
    expect(checkReceiveOnlyAddress("me@example.com", book).ok).toBe(false);
    expect(checkReceiveOnlyAddress("info@example.org", book).ok).toBe(false);
    expect(checkReceiveOnlyAddress(" New@Example.org ", book)).toEqual({ ok: true, address: "new@example.org" });
  });
  it("上限ちょうどで断る", () => {
    const full = buildOwnAddressBook("me@example.com", null, Array.from({ length: MAX_RECEIVE_ONLY_ADDRESSES }, (_, i) => `a${i}@example.org`));
    expect(checkReceiveOnlyAddress("z@example.org", full).ok).toBe(false);
    const almost = buildOwnAddressBook("me@example.com", null, Array.from({ length: MAX_RECEIVE_ONLY_ADDRESSES - 1 }, (_, i) => `a${i}@example.org`));
    expect(checkReceiveOnlyAddress("z@example.org", almost).ok).toBe(true);
  });
});

describe("isPlusAliasOf（主アドレスのプラスエイリアス）", () => {
  it("主アドレスの @ の前に +タグ を付けたものだけ（大文字小文字は問わない）", () => {
    expect(isPlusAliasOf("me+shop@example.com", "me@example.com")).toBe(true);
    expect(isPlusAliasOf("ME+Shop.2026_a-b@EXAMPLE.com", "me@example.com")).toBe(true);
    expect(isPlusAliasOf("me@example.com", "me@example.com")).toBe(false);
    expect(isPlusAliasOf("me+@example.com", "me@example.com")).toBe(false);
    expect(isPlusAliasOf("me+shop@example.org", "me@example.com")).toBe(false);
    expect(isPlusAliasOf("me+shop@sub.example.com", "me@example.com")).toBe(false);
    expect(isPlusAliasOf("mee+shop@example.com", "me@example.com")).toBe(false);
    expect(isPlusAliasOf("xme+shop@example.com", "me@example.com")).toBe(false);
    expect(isPlusAliasOf("me+a+b@example.com", "me@example.com")).toBe(false);
    expect(isPlusAliasOf("me+sh op@example.com", "me@example.com")).toBe(false);
    expect(isPlusAliasOf("me+shop@example.com", "")).toBe(false);
  });
  it("ローカル部は64文字まで（境界）", () => {
    const tag61 = "a".repeat(64 - "me+".length);
    expect(isPlusAliasOf(`me+${tag61}@example.com`, "me@example.com")).toBe(true);
    expect(isPlusAliasOf(`me+${tag61}a@example.com`, "me@example.com")).toBe(false);
  });
  it("巨大な入力でも固まらずに false", () => {
    expect(isPlusAliasOf(`me+${"a".repeat(100_000)}@example.com`, "me@example.com")).toBe(false);
  });
});

describe("checkPlusAlias（差出人に指定するプラスエイリアス）", () => {
  const accounts = ["me@example.com", "work@example.org"];
  it("ログイン中のアカウントのプラスエイリアスなら、そのアカウントに決まる", () => {
    expect(checkPlusAlias(" Work+Team@example.org ", accounts)).toEqual({ ok: true, address: "work+team@example.org", account: "work@example.org" });
    expect(checkPlusAlias("me+shop@example.com", accounts)).toEqual({ ok: true, address: "me+shop@example.com", account: "me@example.com" });
  });
  it("形の違う入力・主アドレスそのもの・ほかのアドレスは理由つきで受け付けない", () => {
    for (const bad of ["", "me+shop", "me+shop@", "a b@example.com", "me@example.com", "other+shop@example.com", "me+shop@example.org", "me+a+b@example.com"]) {
      const r = checkPlusAlias(bad, accounts);
      expect(r.ok).toBe(false);
      if (!r.ok) expect(r.reason.length).toBeGreaterThan(0);
    }
  });
  it("案内に Gmail の設定は出さない", () => {
    const r = checkPlusAlias("other@example.com", accounts);
    expect(!r.ok && r.reason.includes("Gmail")).toBe(false);
  });
});

describe("プラスエイリアスの登録と差出人", () => {
  it("受信専用に登録した主アドレスのプラスエイリアスは差出人に使える（ほかの受信専用アドレスは使えない）", () => {
    const b = buildOwnAddressBook("me@example.com", null, ["me+shop@example.com", "info@example.org"]);
    expect(canSendFrom(b, "me+shop@example.com")).toBe(true);
    expect(canSendFrom(b, "info@example.org")).toBe(false);
    expect(b.sendable).toEqual(["me@example.com", "me+shop@example.com"]);
  });
});

describe("senderChoices（全アカウントの差出人の選択肢）", () => {
  it("アカウントの順に、主アドレス → 確認済みの sendAs → 登録したプラスエイリアス。確認待ち・受信専用は出さない", () => {
    const books = {
      "me@example.com": book,
      "work@example.org": buildOwnAddressBook("work@example.org", null, ["work+team@example.org"]),
    };
    expect(senderChoices(["me@example.com", "work@example.org"], books)).toEqual([
      { account: "me@example.com", address: "me@example.com", isPrimary: true },
      { account: "me@example.com", address: "sales@example.com", isPrimary: false },
      { account: "me@example.com", address: "me+news@example.com", isPrimary: false },
      { account: "work@example.org", address: "work@example.org", isPrimary: true },
      { account: "work@example.org", address: "work+team@example.org", isPrimary: false },
    ]);
  });
  it("sendAs を読めていない（帳簿の無い）アカウントは主アドレスだけ", () => {
    expect(senderChoices(["a@example.com"], {})).toEqual([{ account: "a@example.com", address: "a@example.com", isPrimary: true }]);
  });
  it("ほかの連携アカウントの主アドレスが sendAs にあっても、エイリアスとしては出さず、そのアカウントの主アドレスとして1つだけ出す（2026-12-11 本番）", () => {
    const backup = "backup@example.com";
    const other = "other@example.com";
    const books = {
      [backup]: buildOwnAddressBook(backup, [{ sendAsEmail: backup, canSend: true }, { sendAsEmail: other, canSend: true }, { sendAsEmail: "sales@example.com", canSend: true }]),
      [other]: buildOwnAddressBook(other, null),
    };
    const expected = [
      { account: backup, address: backup, isPrimary: true },
      { account: backup, address: "sales@example.com", isPrimary: false },
      { account: other, address: other, isPrimary: true },
    ];
    expect(senderChoices([backup, other], books)).toEqual(expected);
    // アカウントの順が逆でも同じ1つ（主アドレス側）だけ
    expect(senderChoices([other, backup], books).filter(c => c.address === other)).toEqual([{ account: other, address: other, isPrimary: true }]);
    // 連携していなければ今までどおりエイリアスとして出す
    expect(senderChoices([backup], books).map(c => c.address)).toEqual([backup, other, "sales@example.com"]);
  });
  it("そのアドレスのエイリアスのタブ（アカウントは backup）から作成を開くと、初期値はそのアカウントの主アドレスの選択肢", () => {
    const backup = "backup@example.com";
    const other = "other@example.com";
    const books = {
      [backup]: buildOwnAddressBook(backup, [{ sendAsEmail: other, canSend: true }]),
      [other]: buildOwnAddressBook(other, null),
    };
    expect(initialSender(senderChoices([backup, other], books), backup, other)).toEqual({ account: other, address: other, isPrimary: true });
  });
});

describe("visibleSenderChoices（差出人の表示／非表示）", () => {
  const choices: SenderChoice[] = [
    { account: "me@example.com", address: "me@example.com", isPrimary: true },
    { account: "me@example.com", address: "me+shop@example.com", isPrimary: false },
    { account: "work@example.org", address: "work@example.org", isPrimary: true },
  ];
  it("非表示にしたアカウントとアドレスの組だけを除く", () => {
    expect(senderChoiceKey(choices[1])).toBe("me@example.com me+shop@example.com");
    expect(visibleSenderChoices(choices, ["me@example.com me+shop@example.com"]).map(c => c.address))
      .toEqual(["me@example.com", "work@example.org"]);
    // 同じアドレスでもアカウントが違えば別の差出人として扱う
    expect(visibleSenderChoices(choices, ["work@example.org me+shop@example.com"])).toEqual(choices);
  });
  it("全部非表示なら差出人が無くならないよう全部出す", () => {
    expect(visibleSenderChoices(choices, choices.map(senderChoiceKey))).toEqual(choices);
    expect(visibleSenderChoices([], ["me@example.com me@example.com"])).toEqual([]);
  });
});

describe("senderNotice（作成の「〜から送ります」）", () => {
  it("エイリアスを選んでいるときは主アドレスでなく選んでいるアドレスを出す（2026-12-11 本番）", () => {
    const c: SenderChoice = { account: "me@example.com", address: "me+alias@example.com", isPrimary: false };
    expect(senderNotice(c, "名前")).toBe("名前（me+alias@example.com）から送ります");
    expect(senderNotice({ account: "me@example.com", address: "me@example.com", isPrimary: true }, "名前")).toBe("名前（me@example.com）から送ります");
    expect(senderNotice(c, undefined)).toBe("me+alias@example.com（me+alias@example.com）から送ります");
  });
});

describe("initialSender（作成の差出人の初期値）", () => {
  const choices: SenderChoice[] = [
    { account: "me@example.com", address: "me@example.com", isPrimary: true },
    { account: "me@example.com", address: "sales@example.com", isPrimary: false },
    { account: "work@example.org", address: "work@example.org", isPrimary: true },
    { account: "work@example.org", address: "work+team@example.org", isPrimary: false },
  ];
  it("タブのアドレスが差出人に使えるならそれ", () => {
    expect(initialSender(choices, "work@example.org", "work+team@example.org")?.address).toBe("work+team@example.org");
  });
  it("使えない（受信専用など）ならそのタブのアカウントの既定（isDefault）", () => {
    expect(initialSender(choices, "me@example.com", "info@example.org", "Sales@example.com")?.address).toBe("sales@example.com");
  });
  it("既定が無い・選択肢に無いなら主アドレス", () => {
    expect(initialSender(choices, "me@example.com", "info@example.org")?.address).toBe("me@example.com");
    expect(initialSender(choices, "work@example.org", "", "gone@example.org")?.address).toBe("work@example.org");
  });
  it("ほかのアカウントのアドレスはタブのアカウントの初期値にしない", () => {
    expect(initialSender(choices, "work@example.org", "sales@example.com")?.address).toBe("work@example.org");
  });
  it("タブのアカウントが選択肢に無ければ先頭、選択肢が空なら null", () => {
    expect(initialSender(choices, "", "")?.address).toBe("me@example.com");
    expect(initialSender([], "me@example.com", "me@example.com")).toBeNull();
  });
});

describe("receivingAddresses（このアカウントに届くアドレス）", () => {
  it("主アドレス・受信専用アドレス・sendAs の主アドレスのプラスエイリアスだけ。sendAs のほかのアドレス（別のアカウントなど）は入れない", () => {
    const book = buildOwnAddressBook("Me@Example.com", [
      { sendAsEmail: "me@example.com", canSend: true },
      { sendAsEmail: "other@example.net", canSend: true },
      { sendAsEmail: "me+news@example.com", canSend: true },
      { sendAsEmail: "pending@example.org", canSend: false },
    ], ["info@example.org", "me+shop@example.com"]);
    expect(receivingAddresses(book)).toEqual(["me@example.com", "info@example.org", "me+shop@example.com", "me+news@example.com"]);
  });
  it("sendAs が読めていないときは主アドレスと受信専用アドレス", () => {
    expect(receivingAddresses(buildOwnAddressBook("me@example.com", null, ["info@example.org"]))).toEqual(["me@example.com", "info@example.org"]);
    expect(receivingAddresses(buildOwnAddressBook("me@example.com", null))).toEqual(["me@example.com"]);
  });
});

describe("participantSelfAddresses（グループの参加者から除く自分）", () => {
  const book = buildOwnAddressBook("me@example.com", [
    { sendAsEmail: "me@example.com", canSend: true },
    { sendAsEmail: "me+alias@example.com", canSend: true },
    { sendAsEmail: "family@example.net", canSend: true },
    { sendAsEmail: "sales@example.com", canSend: true },
  ], ["info@example.org"]);
  it("このアカウントに届くアドレスと、そのチャットの自分のアドレス。sendAs のほかのアドレス（連携アカウントなど）は入れない", () => {
    expect(participantSelfAddresses(book, "me@example.com")).toEqual(["me@example.com", "info@example.org", "me+alias@example.com"]);
    expect(participantSelfAddresses(book, "Sales@Example.com")).toEqual(["me@example.com", "info@example.org", "me+alias@example.com", "sales@example.com"]);
  });
  it("自分のアドレスが空でも、届くアドレスだけを返す", () => {
    expect(participantSelfAddresses(buildOwnAddressBook("me@example.com", null), "")).toEqual(["me@example.com"]);
  });
});

describe("sendAsLoadStatus（sendAs の読み込みの状態）", () => {
  const me = "user@example.com";
  const other = "other@example.com";
  const alias = "user+alias@example.com";
  it("読み込む前はエイリアスが選択肢に無く、読み込み中と分かる（2026-12-11 本番：再読み込み直後に差出人の切り替えを開くとエイリアスが無く、手で指定して送ると「読み込めませんでした」の確認が出た）", () => {
    expect(senderChoices([me], { [me]: buildOwnAddressBook(me, null) }).map(c => c.address)).toEqual([me]);
    expect(sendAsLoadStatus([me], {}, {})).toEqual({ loading: [me], failed: [] });
  });
  it("読めたら読み込み中でなくなり、エイリアスが選択肢に出る", () => {
    const list = [{ sendAsEmail: me, canSend: true }, { sendAsEmail: alias, canSend: true }];
    expect(senderChoices([me], { [me]: buildOwnAddressBook(me, list) }).map(c => c.address)).toEqual([me, alias]);
    expect(sendAsLoadStatus([me], { [me]: list }, {})).toEqual({ loading: [], failed: [] });
  });
  it("再ログインが必要なアカウントは、読みにいく前から読めなかったものに分け、読み込み中に数えない（2026-12-11 本番：ログイン切れの連携アカウントの読み込み待ちで「読み込み中」が消えず、エイリアスを指定できなかった）", () => {
    expect(sendAsLoadStatus([me, other], { [me]: [] }, {}, [other])).toEqual({ loading: [], failed: [other] });
    // 読めれば再ログインの印が残っていても数えない
    expect(sendAsLoadStatus([me, other], { [me]: [], [other]: [] }, {}, [other])).toEqual({ loading: [], failed: [] });
  });
  it("読めなかった（getSendAs が null）アカウントは失敗に分ける。一度も読み終えていない（failed が無い・false）は読み込み中", () => {
    expect(sendAsLoadStatus([me, other], {}, { [other]: true })).toEqual({ loading: [me], failed: [other] });
    expect(sendAsLoadStatus([me, other], {}, { [other]: false })).toEqual({ loading: [me, other], failed: [] });
  });
  it("読めていれば、前に失敗していても失敗に数えない。空のアドレス・重なりは数えない", () => {
    expect(sendAsLoadStatus([me, me, ""], { [me]: [] }, { [me]: true })).toEqual({ loading: [], failed: [] });
  });
});

// 独自ドメインの別名（Email Routing で主アドレスの受信箱に届き、Send As にも登録してある）は、この受信箱に届くアドレス。
// ログインしているほかのアカウントの主アドレスだけを除く（2026-12-12）
describe("receivingAddresses：連携アカウントの主アドレスだけを除く", () => {
  const ME = "main@example.com", BACKUP = "backup@example.net", ALIAS = "alias@example.org";
  const sendAs = [
    { sendAsEmail: ME, canSend: true }, { sendAsEmail: ALIAS, canSend: true }, { sendAsEmail: BACKUP, canSend: true },
  ];
  const book = buildOwnAddressBook(ME, sendAs, [], [BACKUP]);
  it("独自ドメイン別名は入れ、連携アカウントの主アドレスは入れない", () => {
    expect(receivingAddresses(book)).toEqual([ME, ALIAS]);
  });
  it("連携アカウントの一覧がまだ読めていない（null）ときは、プラスエイリアス以外の sendAs を入れない（誤って相手のタブに入れない）", () => {
    const unknown = buildOwnAddressBook(ME, sendAs, [], null);
    expect(unknown.linked).toBeNull();
    expect(receivingAddresses(unknown)).toEqual([ME]);
    // 読めたら別名が入る
    expect(receivingAddresses(buildOwnAddressBook(ME, sendAs, [], []))).toEqual([ME, ALIAS, BACKUP]);
  });
  it("独自ドメイン別名あてのメールはその別名のタブ。To に連携アカウントと主アドレスの両方があれば主アドレス", () => {
    const toAlias = { from: "a@example.com", to: ALIAS, cc: "" };
    expect(resolveOwnAddress(toAlias, book, false)).toBe(ALIAS);
    // Delivered-To だけに別名（Email Routing の転送）
    expect(resolveOwnAddress({ from: "a@example.com", to: "list@example.com", deliveredTo: ALIAS }, book, false)).toBe(ALIAS);
    expect(resolveOwnAddress({ from: "a@example.com", to: `${BACKUP}, ${ME}` }, book, false)).toBe(ME);
    expect(resolveOwnAddress({ from: "a@example.com", to: BACKUP }, book, false)).toBe(ME);
    // 連携アカウントと別名の両方なら、別名（To の順で最初に出る、この受信箱に届くアドレス）
    expect(resolveOwnAddress({ from: "a@example.com", to: `${BACKUP}, ${ALIAS}` }, book, false)).toBe(ALIAS);
  });
  it("グループ参加者から除く自分には別名を入れ、連携アカウントは入れない（相手として数える）", () => {
    expect(participantSelfAddresses(book, ME)).toEqual([ME, ALIAS]);
    expect(participantSelfAddresses(book, ME)).not.toContain(BACKUP);
  });
  it("連携アカウントの主アドレスの大文字小文字・自分自身の主アドレスが linked にあっても影響しない", () => {
    expect(buildOwnAddressBook(ME, sendAs, [], ["BACKUP@example.net", ME.toUpperCase()]).linked).toEqual([BACKUP]);
  });
});

// 2026-12-17 本人指示：手で登録しなくても、送受信で使われているアドレスは自分のアドレスとして見分ける。
// 同日再指示：ほかの人のアドレスを自分のものにしないことを最優先にし、そのうえで判定漏れを減らす
describe("discoverOwnAddresses（自分のアドレスの自動の見分け）", () => {
  const linkedBook = buildOwnAddressBook("me@example.com", [{ sendAsEmail: "me@example.com", canSend: true }], ["info@example.org"], ["other@example.net"]);
  const mail = (o: Record<string, unknown>) => ({
    from: "a@example.jp", to: "me@example.com", cc: "", replyTo: "", deliveredTo: "",
    labelIds: ["INBOX"], listId: "", date: "2026-12-17T00:00:00Z", ...o,
  }) as Parameters<typeof discoverOwnAddresses>[0][number];

  it("送信済みメールの差出人は自分のアドレス（プラスエイリアス・sendAs に無いアドレスとも）", () => {
    expect(discoverOwnAddresses([
      mail({ from: "Me <me+shop@example.com>", to: "a@example.jp", labelIds: ["SENT"] }),
      mail({ from: "alias@example.org", to: "a@example.jp", labelIds: ["SENT"] }),
      mail({ from: "me@example.com", to: "a@example.jp", labelIds: ["SENT"] }),
    ], linkedBook)).toEqual(["me+shop@example.com", "alias@example.org"]);
  });
  it("受信箱にもある送信済みは、主アドレスのプラスエイリアスだけ（別の受信箱から届いたものを自分のものにしない）", () => {
    expect(discoverOwnAddresses([
      mail({ from: "other@example.net", labelIds: ["SENT", "INBOX"], deliveredTo: "me@example.com" }),
      mail({ from: "someone@example.jp", labelIds: ["SENT", "INBOX"], deliveredTo: "me@example.com" }),
      mail({ from: "me+shop@example.com", to: "other@example.net", labelIds: ["SENT", "INBOX"], deliveredTo: "me+shop@example.com" }),
    ], linkedBook)).toEqual(["me+shop@example.com"]);
  });
  it("受信は最終の届け先（Delivered-To の先頭）とプラスエイリアスから見分ける", () => {
    expect(discoverOwnAddresses([
      // 最終の届け先が別名（Workspace の別名・Bcc で別名あてなど）
      mail({ to: "a@example.jp", deliveredTo: "alias@example.org" }),
      // Bcc のプラスエイリアス（Delivered-To の途中でもよい）
      mail({ to: "a@example.jp", deliveredTo: "me@example.com, me+news@example.com" }),
      // Delivered-To が無くても、宛先に書かれたプラスエイリアスは自分のアドレス
      mail({ to: "friend@example.jp, me+group@example.com", deliveredTo: "me@example.com" }),
    ], linkedBook)).toEqual(["alias@example.org", "me+news@example.com", "me+group@example.com"]);
  });
  it("転送の途中経路（Delivered-To の2つ目以降）は、宛先に書かれていても何通あっても数えない", () => {
    // 自分の転送用アドレスと、ほかの人が自動転送したものはヘッダーだけでは見分けられない
    const forwarded = [
      mail({ to: "forward@example.org", deliveredTo: "me@example.com, forward@example.org" }),
      mail({ from: "b@example.jp", to: "forward@example.org", deliveredTo: "me@example.com, forward@example.org" }),
      mail({ from: "c@example.jp", to: "a@example.jp", deliveredTo: "me@example.com, bcc@example.org" }),
      mail({ from: "d@example.jp", to: "a@example.jp", deliveredTo: "me@example.com, bcc@example.org" }),
    ];
    expect(discoverOwnAddresses(forwarded, linkedBook)).toEqual([]);
  });
  it("To / Cc に書かれただけのアドレス・連携アカウントの主アドレス・既知のアドレスは数えない", () => {
    expect(discoverOwnAddresses([
      mail({ to: "friend@example.jp, me@example.com", deliveredTo: "me@example.com" }),
      mail({ to: "other@example.net, me@example.com", deliveredTo: "other@example.net, me@example.com" }),
      mail({ to: "info@example.org", deliveredTo: "info@example.org" }),
    ], linkedBook)).toEqual([]);
  });
  it("メーリングリスト経由は数えない。迷惑メール・ゴミ箱だけのものは数えるが後回しにする", () => {
    expect(discoverOwnAddresses([
      mail({ to: "list@example.jp", deliveredTo: "list@example.jp", listId: "<list.example.jp>" }),
      mail({ to: "unknown@example.jp", deliveredTo: "unknown@example.jp", listId: undefined }),
      mail({ to: "me+spam@example.com", deliveredTo: "me+spam@example.com", labelIds: ["SPAM"] }),
      mail({ to: "me+trash@example.com", deliveredTo: "me+trash@example.com", labelIds: ["TRASH"] }),
      mail({ to: "alias@example.org", deliveredTo: "alias@example.org", labelIds: ["SPAM"] }),
      mail({ to: "me+news@example.com", deliveredTo: "me+news@example.com" }),
    ], linkedBook)).toEqual(["me+news@example.com", "me+spam@example.com", "me+trash@example.com", "alias@example.org"]);
  });
  it("ほかのメールで差出人・Reply-To・並んだ宛先として現れるアドレスは数えない", () => {
    expect(discoverOwnAddresses([
      // 最終の届け先に出るが、別のメールでは差出人（ほかの人）
      mail({ to: "a@example.jp", deliveredTo: "person@example.org" }),
      mail({ from: "person@example.org", deliveredTo: "me@example.com" }),
      // 最終の届け先に出るが、別のメールでは Reply-To
      mail({ to: "a@example.jp", deliveredTo: "reply@example.org" }),
      mail({ from: "b@example.jp", replyTo: "reply@example.org", deliveredTo: "me@example.com" }),
      // 最終の届け先に出るが、別のメールでは主アドレスと並ぶ宛先（ほかの受信者）
      mail({ to: "a@example.jp", deliveredTo: "friend@example.org" }),
      mail({ from: "c@example.jp", to: "friend@example.org, me@example.com", deliveredTo: "me@example.com" }),
    ], linkedBook)).toEqual([]);
  });
  it("差出人・Reply-To と同じ最終の届け先は数えない", () => {
    expect(discoverOwnAddresses([
      mail({ from: "self@example.org", to: "a@example.jp", deliveredTo: "self@example.org" }),
      mail({ from: "b@example.jp", replyTo: "reply@example.org", to: "a@example.jp", deliveredTo: "reply@example.org" }),
    ], linkedBook)).toEqual([]);
  });
  it("連携アカウントと sendAs の一覧が読めていないあいだは、プラスエイリアス以外を見分けない", () => {
    const unknownLinked = buildOwnAddressBook("me@example.com", [{ sendAsEmail: "me@example.com", canSend: true }], [], null);
    const unknownSendAs = buildOwnAddressBook("me@example.com", null, [], ["other@example.net"]);
    const mails = [
      mail({ to: "alias@example.org", deliveredTo: "alias@example.org" }),
      mail({ from: "sent@example.org", to: "a@example.jp", labelIds: ["SENT"] }),
      mail({ to: "a@example.jp", deliveredTo: "me+news@example.com" }),
    ];
    expect(discoverOwnAddresses(mails, unknownLinked)).toEqual(["me+news@example.com"]);
    expect(discoverOwnAddresses(mails, unknownSendAs)).toEqual(["me+news@example.com"]);
  });
  it("上限は100件で、通常の受信を迷惑メールだけのものより先に取る", () => {
    expect(MAX_RECEIVE_ONLY_ADDRESSES).toBe(100);
    const full = buildOwnAddressBook("me@example.com", [{ sendAsEmail: "me@example.com", canSend: true }],
      Array.from({ length: MAX_RECEIVE_ONLY_ADDRESSES }, (_, i) => `a${i}@example.org`), []);
    expect(discoverOwnAddresses([
      mail({ from: "me+shop@example.com", to: "a@example.jp", labelIds: ["SENT"] }),
    ], full)).toEqual([]);
    const almost = buildOwnAddressBook("me@example.com", [{ sendAsEmail: "me@example.com", canSend: true }],
      Array.from({ length: MAX_RECEIVE_ONLY_ADDRESSES - 1 }, (_, i) => `a${i}@example.org`), []);
    expect(discoverOwnAddresses([
      mail({ to: "me+spam@example.com", deliveredTo: "me+spam@example.com", labelIds: ["SPAM"], date: "2026-12-17T01:00:00Z" }),
      mail({ to: "me+news@example.com", deliveredTo: "me+news@example.com", date: "2026-12-16T01:00:00Z" }),
    ], almost)).toEqual(["me+news@example.com"]);
  });
});

describe("plusAliasParts・sanitizePlusTag（エイリアス入力欄の固定部分）", () => {
  it("主アドレスを「ローカル部+」と「@ドメイン」に分け、タグの最大長はローカル部64文字から引く", () => {
    expect(plusAliasParts("Work@Example.org")).toEqual({ prefix: "work+", suffix: "@example.org", maxTag: 59 });
    expect(plusAliasParts("a".repeat(63) + "@example.org")?.maxTag).toBe(0);
    expect(plusAliasParts("no-at")).toBeNull();
  });
  it("タグに使えない文字を除き、最大長で切る（境界）", () => {
    expect(sanitizePlusTag("a b+c@d.e_f-", 59)).toBe("abcd.e_f-");
    expect(sanitizePlusTag("x".repeat(60), 59)).toHaveLength(59);
    expect(sanitizePlusTag("abc", 0)).toBe("");
  });
  it("固定部分とタグを組むと checkPlusAlias を通る（最大長のタグも）", () => {
    const parts = plusAliasParts("work@example.org")!;
    const tag = sanitizePlusTag("t".repeat(100), parts.maxTag);
    expect(checkPlusAlias(parts.prefix + tag + parts.suffix, ["work@example.org"]).ok).toBe(true);
  });
});
