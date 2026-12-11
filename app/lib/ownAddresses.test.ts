import { describe, it, expect } from "vitest";
import {
  buildOwnAddressBook, receivingAddresses, ownAddressList, resolveOwnAddress, assignOwnAddresses, checkReceiveOnlyAddress, canSendFrom,
  MAX_RECEIVE_ONLY_ADDRESSES, isPlusAliasOf, checkPlusAlias, senderChoices, initialSender, type SenderChoice,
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
  it("受信は To → Cc → Delivered-To の順に最初の自分のアドレス", () => {
    expect(resolveOwnAddress({ from: "a@example.net", to: "x@example.net, Sales <sales@example.com>", cc: "me@example.com" }, book, false)).toBe("sales@example.com");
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
      { id: "r1", threadId: "t1", from: "a@example.net", to: "sales@example.com", cc: "" },
      { id: "s1", threadId: "t1", from: "me@example.com", to: "a@example.net", cc: "" },
    ];
    expect(assignOwnAddresses(emails, book, isOwn).get("s1")).toBe("me@example.com");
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
