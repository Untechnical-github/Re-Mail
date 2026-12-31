import { describe, it, expect } from "vitest";
import { groupEmailsByOwnAddress, localRoomOfEmail, groupEmailsByRoom, mergeAccountGroups, mailPartnerOf, roomPartner, normalizeAliasReceived, participantsOf, autoGroupKey, isAutoGroupKey, bubbleSideOf, isOwnMailOf } from "./groupEmails";
import { Email } from "../types/email";
import { buildOwnAddressBook, participantSelfAddresses } from "./ownAddresses";
import { ChatConfig } from "../types/mail";
import { LocalKey, asLocalKey, encodeRoomKey, decodeRoomKey, splitLocalKey } from "./roomKey";

const ME = "me@example.com";

function mkEmail(overrides: Partial<Email> & { id: string }): Email {
  return {
    threadId: overrides.id,
    subject: "件名",
    from: "unknown@example.com",
    to: ME,
    date: "2026-01-01T00:00:00.000Z",
    body: "本文",
    snippet: "本文",
    labelIds: ["INBOX"],
    ...overrides,
  };
}

describe("groupEmailsByRoom", () => {
  it("同じアドレスで表示名が違うメールは、いちばん新しい表示名の1つのチャットにまとめる", () => {
    const emails = [
      mkEmail({ id: "1", from: "髙澤家 <family@example.com>", date: "2026-02-01T00:00:00.000Z" }),
      mkEmail({ id: "2", from: "高澤悠樹 <family@example.com>", date: "2026-01-01T00:00:00.000Z" }),
      mkEmail({ id: "3", from: ME, to: "高澤悠樹 <family@example.com>", labelIds: ["SENT"], date: "2026-01-02T00:00:00.000Z" }),
    ];
    const groups = groupEmailsByRoom(emails, ME, {} as Record<LocalKey, ChatConfig>);
    expect(Object.keys(groups)).toEqual(["髙澤家"]);
    expect(groups[asLocalKey("髙澤家")].map(e => e.id).sort()).toEqual(["1", "2", "3"]);
  });

  it("表示名が違うとき、設定（ピン留めなど）のある名前のチャットを優先する", () => {
    const emails = [
      mkEmail({ id: "1", from: "髙澤家 <family@example.com>", date: "2026-02-01T00:00:00.000Z" }),
      mkEmail({ id: "2", from: "高澤悠樹 <family@example.com>", date: "2026-01-01T00:00:00.000Z" }),
    ];
    const configs = { [asLocalKey("高澤悠樹")]: { isPinned: true } } as unknown as Record<LocalKey, ChatConfig>;
    const groups = groupEmailsByRoom(emails, ME, configs);
    expect(Object.keys(groups)).toEqual(["高澤悠樹"]);
  });

  it("エイリアス（別のアドレスから送信）で送ったメールは、自分が送ったメールとして相手のチャットに入る", () => {
    const ALIAS = "alias@example.com";
    const emails = [
      mkEmail({ id: "1", from: "田中太郎 <tanaka@example.com>", to: ALIAS }),
      mkEmail({ id: "2", from: `自分 <${ALIAS}>`, to: "田中太郎 <tanaka@example.com>", labelIds: ["SENT"] }),
    ];
    const groups = groupEmailsByRoom(emails, ME, {} as Record<LocalKey, ChatConfig>, [ALIAS]);
    expect(Object.keys(groups)).toEqual(["田中太郎"]);
    expect(groups[asLocalKey("田中太郎")].find(e => e.id === "2")!.isMe).toBe(true);
  });

  it("エイリアスが別のアカウントのとき、そこから届いたメール（受信箱にある）は受け取ったメールとし、Gmail の「送信済み」を画面では外す", () => {
    const FAMILY = "family@example.com";
    const emails = [
      mkEmail({ id: "1", from: `家族 <${FAMILY}>`, to: ME, labelIds: ["UNREAD", "SENT", "INBOX"] }),
      // アーカイブ済み（INBOX なし）でも、To / Cc に自分がいれば受け取ったメール
      mkEmail({ id: "2", from: `家族 <${FAMILY}>`, to: `${FAMILY}`, cc: ME, labelIds: ["SENT"] }),
      // エイリアスで自分が誰かに送ったメールは、自分のメール
      mkEmail({ id: "3", from: `家族 <${FAMILY}>`, to: "田中太郎 <tanaka@example.com>", labelIds: ["SENT"] }),
    ];
    const groups = groupEmailsByRoom(emails, ME, {} as Record<LocalKey, ChatConfig>, [ME, FAMILY]);
    const family = groups[asLocalKey("家族")];
    expect(family.map(e => e.id).sort()).toEqual(["1", "2"]);
    expect(family.every(e => !e.isMe && !(e.labelIds || []).includes("SENT"))).toBe(true);
    expect(family.find(e => e.id === "1")!.labelIds).toEqual(["UNREAD", "INBOX"]);
    expect(groups[asLocalKey("田中太郎")].map(e => e.id)).toEqual(["3"]);
    // 元のメールのラベルは変えない
    expect(emails[0].labelIds).toEqual(["UNREAD", "SENT", "INBOX"]);
  });

  it("同じ表示名でもアドレスが1つだけなら、名前はそのまま", () => {
    const emails = [mkEmail({ id: "1", from: "Google <no-reply@example.com>" }), mkEmail({ id: "2", from: "Google <alerts@example.com>" })];
    const groups = groupEmailsByRoom(emails, ME, {} as Record<LocalKey, ChatConfig>);
    expect(Object.keys(groups)).toEqual(["Google"]);
  });

  it("単一相手の基本グルーピング", () => {
    const emails = [mkEmail({ id: "1", from: "田中太郎 <tanaka@example.com>", to: ME })];
    const groups = groupEmailsByRoom(emails, ME, {} as Record<LocalKey, ChatConfig>);
    expect(Object.keys(groups)).toEqual(["田中太郎"]);
    expect(groups[asLocalKey("田中太郎")]).toHaveLength(1);
  });

  it("表示名ルームとアドレスルームが同一人物として統合される", () => {
    const emails = [
      // 表示名が分からない段階（アドレスそのものがルームキーになる）
      mkEmail({ id: "1", from: "tanaka@example.com", to: ME, date: "2026-01-01T00:00:00.000Z" }),
      // 後から表示名付きで届いた受信メール
      mkEmail({ id: "2", from: "田中太郎 <tanaka@example.com>", to: ME, date: "2026-01-02T00:00:00.000Z" }),
    ];
    const groups = groupEmailsByRoom(emails, ME, {} as Record<LocalKey, ChatConfig>);
    expect(Object.keys(groups)).toEqual(["田中太郎"]);
    expect(groups[asLocalKey("田中太郎")].map(e => e.id).sort()).toEqual(["1", "2"]);
  });

  it("送信済みメールが正しい相手の部屋に統合される", () => {
    const emails = [
      mkEmail({ id: "1", from: "田中太郎 <tanaka@example.com>", to: ME }),
      mkEmail({ id: "2", isMe: true, from: ME, to: "tanaka@example.com", labelIds: ["SENT", "INBOX"] }),
    ];
    const groups = groupEmailsByRoom(emails, ME, {} as Record<LocalKey, ChatConfig>);
    expect(Object.keys(groups)).toEqual(["田中太郎"]);
    expect(groups[asLocalKey("田中太郎")].map(e => e.id).sort()).toEqual(["1", "2"]);
    // 送信済みメールのINBOXラベルは強制的に剥奪される
    const sent = groups[asLocalKey("田中太郎")].find(e => e.id === "2")!;
    expect(sent.labelIds).not.toContain("INBOX");
  });

  it("手動のグループは、参加者の組み合わせがメンバーと同じ受信・送信メールを集める（1対1のメールは入れない）", () => {
    const chatConfigs = {
      [asLocalKey("group:1")]: {
        isGroup: true,
        groupMembers: ["田中太郎", "鈴木花子"],
        groupMemberAddresses: ["tanaka@example.com", "suzuki@example.com"],
        // 以前の受信専用のモードが残っていても、通常のグループとして扱う
        groupMode: "inbound_only",
      },
    } as unknown as Record<LocalKey, ChatConfig>;
    const emails = [
      mkEmail({ id: "1", from: "田中太郎 <tanaka@example.com>", to: ME }),
      mkEmail({ id: "2", isMe: true, from: ME, to: "tanaka@example.com, suzuki@example.com", labelIds: ["SENT"] }),
      mkEmail({ id: "3", from: "全く関係ない人 <other@example.com>", to: ME }),
      mkEmail({ id: "4", from: "田中太郎 <tanaka@example.com>", to: ME, cc: "鈴木花子 <suzuki@example.com>" }),
    ];
    const groups = groupEmailsByRoom(emails, ME, chatConfigs);
    expect(groups[asLocalKey("group:1")].map(e => e.id).sort()).toEqual(["2", "4"]);
    // 個人チャットへの振り分けはそのまま（グループのメールは差出人の個人チャットにも出る）
    expect(groups[asLocalKey("田中太郎")].map(e => e.id).sort()).toEqual(["1", "2", "4"]);
    // 一斉送信メールはメンバー個別チャットにも反映される
    expect(groups[asLocalKey("田中太郎")].map(e => e.id)).toContain("2");
  });
});

describe("mergeAccountGroups", () => {
  it("2アカウントに同姓同名の相手がいても、roomKeyが異なるため別チャットとして分離される", () => {
    const groupsA = groupEmailsByRoom(
      [mkEmail({ id: "a1", from: "田中太郎 <tanaka@a.example.com>", to: "me@a.example.com" })],
      "me@a.example.com",
      {} as Record<LocalKey, ChatConfig>,
    );
    const groupsB = groupEmailsByRoom(
      [mkEmail({ id: "b1", from: "田中太郎 <tanaka@b.example.com>", to: "me@b.example.com" })],
      "me@b.example.com",
      {} as Record<LocalKey, ChatConfig>,
    );
    const merged = mergeAccountGroups([
      { accountEmail: "me@a.example.com", groups: groupsA },
      { accountEmail: "me@b.example.com", groups: groupsB },
    ]);

    expect(Object.keys(merged)).toHaveLength(2);
    const decoded = Object.keys(merged).map(k => decodeRoomKey(k));
    expect(decoded.every(d => d.localKey === "田中太郎")).toBe(true);
    expect(new Set(decoded.map(d => d.accountEmail))).toEqual(new Set(["me@a.example.com", "me@b.example.com"]));

    const [roomA] = Object.keys(merged).filter(k => decodeRoomKey(k).accountEmail === "me@a.example.com");
    const [roomB] = Object.keys(merged).filter(k => decodeRoomKey(k).accountEmail === "me@b.example.com");
    expect(merged[roomA as keyof typeof merged].map(e => e.id)).toEqual(["a1"]);
    expect(merged[roomB as keyof typeof merged].map(e => e.id)).toEqual(["b1"]);
  });
});

describe("groupMemberAddresses", () => {
  it("保存したメンバーのアドレスだけを使う（小文字にそろえる）", async () => {
    const { groupMemberAddresses } = await import("./groupEmails");
    expect([...groupMemberAddresses({ isGroup: true, groupMembers: ["田中", "鈴木"], groupMemberAddresses: ["Tanaka@Example.com", "suzuki@example.com"] } as ChatConfig)])
      .toEqual(["tanaka@example.com", "suzuki@example.com"]);
  });

  it("アドレスが保存されていない・数が合わない（壊れた）グループは空にし、受信メールから推定しない", async () => {
    const { groupMemberAddresses } = await import("./groupEmails");
    expect(groupMemberAddresses({ isGroup: true, groupMembers: ["田中"] } as ChatConfig).size).toBe(0);
    expect(groupMemberAddresses({ isGroup: true, groupMembers: ["田中", "鈴木"], groupMemberAddresses: ["tanaka@example.com"] } as ChatConfig).size).toBe(0);
    expect(groupMemberAddresses({ isGroup: true, groupMembers: ["田中"], groupMemberAddresses: [5] } as unknown as ChatConfig).size).toBe(0);
  });
});

describe("groupEmailsByRoom：Reply-To と送ったメールの入れ先", () => {
  const none = {} as Record<LocalKey, ChatConfig>;
  const ids = (list: Email[] | undefined) => (list || []).map(e => e.id).sort();

  it("Reply-To（表示名あり）のあるメールは、Reply-To の表示名のルームにまとまる", () => {
    const groups = groupEmailsByRoom([
      mkEmail({ id: "1", from: "受付 <noreply@example.com>", replyTo: "山田 <yamada@example.com>" }),
      mkEmail({ id: "2", from: "山田 <yamada@example.com>" }),
    ], ME, none);
    expect(Object.keys(groups)).toEqual(["山田"]);
    expect(ids(groups[asLocalKey("山田")])).toEqual(["1", "2"]);
  });

  it("Reply-To に表示名が無ければアドレスのルームにし、同じアドレスの表示名ルームがあればそちらへまとめる", () => {
    const only = groupEmailsByRoom([mkEmail({ id: "1", from: "受付 <noreply@example.com>", replyTo: "yamada@example.com" })], ME, none);
    expect(Object.keys(only)).toEqual(["yamada@example.com"]);
    const merged = groupEmailsByRoom([
      mkEmail({ id: "1", from: "受付 <noreply@example.com>", replyTo: "yamada@example.com" }),
      mkEmail({ id: "2", from: "山田 <yamada@example.com>" }),
    ], ME, none);
    expect(Object.keys(merged)).toEqual(["山田"]);
    expect(ids(merged[asLocalKey("山田")])).toEqual(["1", "2"]);
  });

  it("問い合わせフォームの形：From が共通でも Reply-To が人ごとに違えば、別々のルームになる", () => {
    const groups = groupEmailsByRoom([
      mkEmail({ id: "1", from: "お問い合わせフォーム <form@example.com>", replyTo: "a@example.com" }),
      mkEmail({ id: "2", from: "お問い合わせフォーム <form@example.com>", replyTo: "b@example.com" }),
    ], ME, none);
    expect(Object.keys(groups).sort()).toEqual(["a@example.com", "b@example.com"]);
    expect(groups[asLocalKey("お問い合わせフォーム")]).toBeUndefined();
  });

  it("Reply-To が自分（エイリアスを含む）なら無視して From のルームにする", () => {
    const groups = groupEmailsByRoom([
      mkEmail({ id: "1", from: "田中 <tanaka@example.com>", replyTo: ME }),
      mkEmail({ id: "2", from: "鈴木 <suzuki@example.com>", replyTo: "Alias <alias@example.com>" }),
    ], ME, none, ["alias@example.com"]);
    expect(Object.keys(groups).sort()).toEqual(["田中", "鈴木"].sort());
  });

  it("自分が送ったメールは、To / Cc / Bcc に入っている相手のチャットすべてに入る", () => {
    const groups = groupEmailsByRoom([
      mkEmail({ id: "1", from: "田中 <tanaka@example.com>" }),
      mkEmail({ id: "2", from: "鈴木 <suzuki@example.com>" }),
      mkEmail({ id: "3", from: "佐藤 <sato@example.com>" }),
      mkEmail({ id: "4", from: "受付 <noreply@example.com>", replyTo: "yamada@example.com" }),
      mkEmail({ id: "s", isMe: true, from: ME, to: "tanaka@example.com", cc: "鈴木 <suzuki@example.com>", bcc: "yamada@example.com", labelIds: ["SENT"] }),
    ], ME, none);
    expect(ids(groups[asLocalKey("田中")])).toEqual(["1", "s"]);
    expect(ids(groups[asLocalKey("鈴木")])).toEqual(["2", "s"]);
    expect(ids(groups[asLocalKey("yamada@example.com")])).toEqual(["4", "s"]);
    expect(ids(groups[asLocalKey("佐藤")])).toEqual(["3"]);
  });

  it("どのチャットにも当たらなければ、To の最初（無ければ Cc、Bcc）の名前で新しいルームを作る。あとの送ったメールもそこに入る", () => {
    const groups = groupEmailsByRoom([
      mkEmail({ id: "s1", isMe: true, from: ME, to: "", cc: "", bcc: "秘密 <bcc@example.com>", labelIds: ["SENT"], date: "2026-01-01T00:00:00.000Z" }),
      mkEmail({ id: "s2", isMe: true, from: ME, to: "x@example.com", cc: "秘密 <bcc@example.com>", labelIds: ["SENT"], date: "2026-01-02T00:00:00.000Z" }),
    ], ME, none);
    expect(ids(groups[asLocalKey("秘密")])).toEqual(["s1", "s2"]);
    expect(groups[asLocalKey("x@example.com")]).toBeUndefined();
  });

  it("純正 Gmail から Bcc だけで送ったメール（To が undisclosed-recipients:;）は、Bcc の相手のチャットに入る", () => {
    const groups = groupEmailsByRoom([
      mkEmail({ id: "1", from: "田中 <tanaka@example.com>" }),
      mkEmail({ id: "s1", isMe: true, from: ME, to: "undisclosed-recipients:;", bcc: "tanaka@example.com", labelIds: ["SENT"] }),
      mkEmail({ id: "s2", isMe: true, from: ME, to: "undisclosed-recipients:;", bcc: "秘密 <bcc@example.com>", labelIds: ["SENT"] }),
    ], ME, none);
    expect(ids(groups[asLocalKey("田中")])).toEqual(["1", "s1"]);
    expect(ids(groups[asLocalKey("秘密")])).toEqual(["s2"]);
    expect(Object.keys(groups).some(k => k.includes("undisclosed"))).toBe(false);
  });

  it("部分一致ではルームに入れない（「田中」のルームに「田中太郎」宛てのメールを入れない）", () => {
    const groups = groupEmailsByRoom([
      mkEmail({ id: "1", from: "田中 <tanaka@example.com>" }),
      mkEmail({ id: "s", isMe: true, from: ME, to: "田中太郎 <taro@example.com>", labelIds: ["SENT"] }),
    ], ME, none);
    expect(ids(groups[asLocalKey("田中")])).toEqual(["1"]);
    expect(ids(groups[asLocalKey("田中太郎")])).toEqual(["s"]);
  });

  it("To と Cc を合わせた集合がメンバーと同じ送信メールがグループに入る（並び順・To／Cc の違いでは分けない）", () => {
    const chatConfigs: Record<LocalKey, ChatConfig> = {
      [asLocalKey("group:1")]: { isGroup: true, groupMembers: ["田中", "鈴木"], groupMemberAddresses: ["tanaka@example.com", "suzuki@example.com"] },
    } as Record<LocalKey, ChatConfig>;
    const groups = groupEmailsByRoom([
      mkEmail({ id: "1", from: "田中 <tanaka@example.com>" }),
      mkEmail({ id: "g", isMe: true, from: ME, to: "tanaka@example.com, suzuki@example.com", labelIds: ["SENT"] }),
      mkEmail({ id: "c", isMe: true, from: ME, to: "tanaka@example.com", cc: "suzuki@example.com", labelIds: ["SENT"] }),
    ], ME, chatConfigs);
    expect(ids(groups[asLocalKey("group:1")])).toEqual(["c", "g"]);
    expect(ids(groups[asLocalKey("田中")])).toEqual(["1", "c", "g"]);
    expect(ids(groups[asLocalKey("鈴木")])).toEqual(["c", "g"]);
  });
});

describe("mailPartnerOf", () => {
  it("Reply-To（自分以外）を優先し、無ければ From", () => {
    expect(mailPartnerOf({ from: "受付 <a@example.com>", replyTo: "山田 <Y@example.com>" }, [ME])).toEqual({ name: "山田", address: "y@example.com", roomName: "山田", viaReplyTo: true });
    expect(mailPartnerOf({ from: "受付 <a@example.com>", replyTo: ME }, [ME])).toMatchObject({ address: "a@example.com", roomName: "受付", viaReplyTo: false });
    expect(mailPartnerOf({ from: "a@example.com" }, [ME])).toMatchObject({ address: "a@example.com", roomName: "a@example.com" });
  });
});

describe("roomPartner", () => {
  it("受信メールがあれば Reply-To 優先で相手を決める", () => {
    expect(roomPartner([mkEmail({ id: "1", from: "受付 <a@example.com>", replyTo: "山田 <y@example.com>" })], "山田", ME)).toEqual({ name: "山田", address: "y@example.com" });
  });
  it("送ったメールしか無ければ、ルーム名に合う宛先（無ければ最初の宛先）", () => {
    const sent = mkEmail({ id: "s", isMe: true, from: ME, to: "x@example.com, 鈴木 <suzuki@example.com>", bcc: "z@example.com" });
    expect(roomPartner([sent], "鈴木", ME)).toEqual({ name: "鈴木", address: "suzuki@example.com" });
    expect(roomPartner([sent], "z@example.com", ME)).toEqual({ name: "", address: "z@example.com" });
    expect(roomPartner([sent], "別の人", ME)).toEqual({ name: "", address: "x@example.com" });
    expect(roomPartner([], "a@example.com", ME)).toEqual({ name: "", address: "" });
  });
  it("連携アカウントのアドレスを sendAs に持っていても、受信箱に届いたそのアドレスからのメールの差出人を相手にする（トークのヘッダー。2026-12-15）", () => {
    const fromLinked = mkEmail({ id: "r", from: "家族 <family@example.com>", to: ME, labelIds: ["INBOX", "SENT"] });
    const sent = mkEmail({ id: "s", isMe: true, from: ME, to: "家族 <family@example.com>", labelIds: ["SENT"] });
    expect(roomPartner([sent, fromLinked], "家族", ME, ["family@example.com"])).toEqual({ name: "家族", address: "family@example.com" });
    expect(roomPartner([sent], "家族", ME, ["family@example.com"]).address).toBe("family@example.com");
  });
});

describe("normalizeAliasReceived（検索・削除などで使う一覧の整え方）", () => {
  const FAMILY = "family@example.com";
  it("エイリアスから届いたメールは「送信済み」を外す（元のメールは変えない）", () => {
    const e = mkEmail({ id: "1", from: `家族 <${FAMILY}>`, to: ME, labelIds: ["UNREAD", "SENT", "INBOX"] });
    expect(normalizeAliasReceived(e, ME, [ME, FAMILY]).labelIds).toEqual(["UNREAD", "INBOX"]);
    expect(e.labelIds).toEqual(["UNREAD", "SENT", "INBOX"]);
  });
  it("エイリアスで誰かに送ったメール・自分から自分へのメール・エイリアスが分からないときはそのまま", () => {
    const sent = mkEmail({ id: "2", from: `家族 <${FAMILY}>`, to: "tanaka@example.com", labelIds: ["SENT"] });
    expect(normalizeAliasReceived(sent, ME, [ME, FAMILY])).toBe(sent);
    const self = mkEmail({ id: "3", from: ME, to: ME, labelIds: ["SENT", "INBOX"] });
    expect(normalizeAliasReceived(self, ME, [ME, FAMILY])).toBe(self);
    const unknown = mkEmail({ id: "4", from: `家族 <${FAMILY}>`, to: ME, labelIds: ["SENT", "INBOX"] });
    expect(normalizeAliasReceived(unknown, ME, [])).toBe(unknown);
  });
  it("主アドレスのプラスエイリアスから、sendAs の別アカウント（家族）へ送ったメールは「送信済み」のまま", () => {
    const PLUS = "me+shop@example.com";
    const sent = mkEmail({ id: "5", from: `自分 <${PLUS}>`, to: `家族 <${FAMILY}>`, labelIds: ["SENT"] });
    expect(normalizeAliasReceived(sent, ME, [ME, FAMILY, PLUS])).toBe(sent);
  });
  it("主アドレスのプラスエイリアスから送ったメールは、受信箱にも入っていても「送信済み」のまま（2026-12-11 本番：sendAs の別アカウントあてのコピーが同じメールとして受信箱にも入る）", () => {
    const PLUS = "me+shop@example.com";
    const sent = mkEmail({ id: "6", from: `自分 <${PLUS}>`, to: `家族 <${FAMILY}>`, labelIds: ["SENT", "INBOX"] });
    expect(normalizeAliasReceived(sent, ME, [ME, FAMILY, PLUS], [ME, PLUS])).toBe(sent);
  });
});

describe("groupEmailsByOwnAddress", () => {
  const book = buildOwnAddressBook(ME, [{ sendAsEmail: ME, canSend: true }, { sendAsEmail: "me+sales@example.com", canSend: true }], ["info@example.org"]);
  it("同じ相手でも自分のアドレスが違えば別のチャット。受信専用のスレッドへの主アドレスからの返信はそのチャット", () => {
    const emails = [
      mkEmail({ id: "1", threadId: "t1", from: "田中 <tanaka@example.net>", to: ME }),
      mkEmail({ id: "2", threadId: "t2", from: "田中 <tanaka@example.net>", to: "me+sales@example.com" }),
      mkEmail({ id: "3", threadId: "t3", from: "田中 <tanaka@example.net>", to: "info@example.org" }),
      mkEmail({ id: "4", threadId: "t3", from: ME, to: "田中 <tanaka@example.net>", labelIds: ["SENT"] }),
      mkEmail({ id: "5", threadId: "t4", from: "me+sales@example.com", to: "田中 <tanaka@example.net>", labelIds: ["SENT"] }),
    ];
    const groups = groupEmailsByOwnAddress(emails, ME, book, {} as Record<LocalKey, ChatConfig>);
    const merged = mergeAccountGroups([{ accountEmail: ME, groups }]);
    const ids = (own?: string) => (merged[encodeRoomKey(ME, "田中", own)] || []).map(e => e.id).sort();
    expect(ids()).toEqual(["1"]);
    expect(ids("me+sales@example.com")).toEqual(["2", "5"]);
    expect(ids("info@example.org")).toEqual(["3", "4"]);
    expect(Object.keys(merged).length).toBe(3);
  });
  it("登録した主アドレスのプラスエイリアス（sendAs に無い）から送ったメールと、その返信は、そのエイリアスのチャットに入る", () => {
    const PLUS = "me+shop@example.com";
    const plusBook = buildOwnAddressBook(ME, [{ sendAsEmail: ME, canSend: true }], [PLUS]);
    const emails = [
      // 送ったメール（Gmail から取り直したもの：isMe も送ったときの印も無い）。差出人の表示名はアカウントの名前
      mkEmail({ id: "1", threadId: "t1", from: `自分 <${PLUS}>`, to: "tanaka@example.net", labelIds: ["SENT"] }),
      mkEmail({ id: "2", threadId: "t1", from: "田中 <tanaka@example.net>", to: PLUS, labelIds: ["INBOX"] }),
    ];
    const groups = groupEmailsByOwnAddress(emails, ME, plusBook, {} as Record<LocalKey, ChatConfig>);
    const merged = mergeAccountGroups([{ accountEmail: ME, groups }]);
    expect(Object.keys(merged)).toEqual([encodeRoomKey(ME, "田中", PLUS)]);
    expect(merged[encodeRoomKey(ME, "田中", PLUS)].map(e => [e.id, !!e.isMe])).toEqual([["2", false], ["1", true]]);
  });
  it("登録したプラスエイリアスから、sendAs に登録した別アカウントのアドレスへ送ったメールは、送ったメールとしてそのエイリアスのチャットに入る（2026-12-11 本番の不具合）", () => {
    // 送信側のアカウントの sendAs に、連携している別のアカウントのアドレス（OTHER）が入っている。OTHER は別の受信箱で、このアカウントには届かない
    const PLUS = "me+shop@example.com";
    const OTHER = "other@example.net";
    const plusBook = buildOwnAddressBook(ME, [{ sendAsEmail: ME, canSend: true }, { sendAsEmail: OTHER, canSend: true }], [PLUS]);
    const emails = [mkEmail({ id: "1", from: `自分 <${PLUS}>`, to: OTHER, labelIds: ["SENT"] })];
    const merged = mergeAccountGroups([{ accountEmail: ME, groups: groupEmailsByOwnAddress(emails, ME, plusBook, {} as Record<LocalKey, ChatConfig>) }]);
    expect(Object.keys(merged)).toEqual([encodeRoomKey(ME, OTHER, PLUS)]);
    expect(merged[encodeRoomKey(ME, OTHER, PLUS)].map(e => [e.id, !!e.isMe, e.labelIds])).toEqual([["1", true, ["SENT"]]]);
  });
  it("登録したプラスエイリアスから sendAs の別アカウントのアドレスへ送ったメールが、受信箱にも入っている（SENT と INBOX の両方）ときも、送ったメールとしてそのエイリアスのチャットに入る（2026-12-11 本番：5e3f271 の後も消えていた）", () => {
    // 宛先の OTHER あてのメールがこのアカウントにも届く（転送・ほかのアカウントのメールの取り込み）と、Gmail は送ったメールと同じメールにまとめて INBOX を付ける。
    // 差出人はこのアカウントの主アドレスのプラスエイリアスなので、このアカウントから送ったメール
    const PLUS = "me+shop@example.com";
    const OTHER = "other@example.net";
    const plusBook = buildOwnAddressBook(ME, [{ sendAsEmail: ME, canSend: true }, { sendAsEmail: OTHER, canSend: true }], [PLUS]);
    const emails = [mkEmail({ id: "1", from: `自分 <${PLUS}>`, to: OTHER, labelIds: ["SENT", "INBOX"] })];
    const merged = mergeAccountGroups([{ accountEmail: ME, groups: groupEmailsByOwnAddress(emails, ME, plusBook, {} as Record<LocalKey, ChatConfig>) }]);
    expect(Object.keys(merged)).toEqual([encodeRoomKey(ME, OTHER, PLUS)]);
    // 送ったメールとして扱うので、受信箱の印は外れる（送ったメールのいつもの扱い）
    expect(merged[encodeRoomKey(ME, OTHER, PLUS)].map(e => [e.id, !!e.isMe, e.labelIds])).toEqual([["1", true, ["SENT"]]]);
    // sendAs に入っているプラスエイリアス（Gmail の「名前」に登録したもの）からでも同じ
    const sendAsPlusBook = buildOwnAddressBook(ME, [{ sendAsEmail: ME, canSend: true }, { sendAsEmail: OTHER, canSend: true }, { sendAsEmail: PLUS, canSend: true }]);
    const emails2 = [mkEmail({ id: "2", from: `自分 <${PLUS}>`, to: OTHER, labelIds: ["SENT", "INBOX"] })];
    const merged2 = mergeAccountGroups([{ accountEmail: ME, groups: groupEmailsByOwnAddress(emails2, ME, sendAsPlusBook, {} as Record<LocalKey, ChatConfig>) }]);
    expect(Object.keys(merged2)).toEqual([encodeRoomKey(ME, OTHER, PLUS)]);
  });
  it("sendAs の別アカウントのアドレスから届いた、受信箱にあるメールは、宛先がそのアドレスでも受け取ったメールのまま", () => {
    const OTHER = "other@example.net";
    const otherBook = buildOwnAddressBook(ME, [{ sendAsEmail: ME, canSend: true }, { sendAsEmail: OTHER, canSend: true }]);
    const emails = [mkEmail({ id: "1", from: `家族 <${OTHER}>`, to: "tanaka@example.net", labelIds: ["SENT", "INBOX"] })];
    const merged = mergeAccountGroups([{ accountEmail: ME, groups: groupEmailsByOwnAddress(emails, ME, otherBook, {} as Record<LocalKey, ChatConfig>) }]);
    expect(merged[encodeRoomKey(ME, "家族")].map(e => [e.id, !!e.isMe, e.labelIds])).toEqual([["1", false, ["INBOX"]]]);
  });
  it("sendAs の別アカウントから、このアカウントに届くアドレス（主アドレス・受信専用アドレス）へ届いたメールは、受信箱に無くても受け取ったメール", () => {
    const OTHER = "other@example.net";
    const otherBook = buildOwnAddressBook(ME, [{ sendAsEmail: ME, canSend: true }, { sendAsEmail: OTHER, canSend: true }], ["info@example.org"]);
    const emails = [
      mkEmail({ id: "1", from: `家族 <${OTHER}>`, to: ME, labelIds: ["SENT"] }),
      mkEmail({ id: "2", from: `家族 <${OTHER}>`, to: "info@example.org", labelIds: ["SENT"] }),
    ];
    const merged = mergeAccountGroups([{ accountEmail: ME, groups: groupEmailsByOwnAddress(emails, ME, otherBook, {} as Record<LocalKey, ChatConfig>) }]);
    expect(merged[encodeRoomKey(ME, "家族")].map(e => [e.id, !!e.isMe, e.labelIds])).toEqual([["1", false, []]]);
    expect(merged[encodeRoomKey(ME, "家族", "info@example.org")].map(e => [e.id, !!e.isMe, e.labelIds])).toEqual([["2", false, []]]);
  });
  it("送ったメールしか無いときも、送ったエイリアスと宛先のアドレスのチャット（作成で開いた新しいチャットと同じキー）に入る", () => {
    const PLUS = "me+shop@example.com";
    const plusBook = buildOwnAddressBook(ME, null, [PLUS]);
    const emails = [mkEmail({ id: "1", from: `自分 <${PLUS}>`, to: "tanaka@example.net", labelIds: ["SENT"] })];
    const merged = mergeAccountGroups([{ accountEmail: ME, groups: groupEmailsByOwnAddress(emails, ME, plusBook, {} as Record<LocalKey, ChatConfig>) }]);
    expect(Object.keys(merged)).toEqual([encodeRoomKey(ME, "tanaka@example.net", PLUS)]);
  });
  it("自分の複数のアドレスに届いたメールは最初の1つのチャットにだけ出る", () => {
    const emails = [mkEmail({ id: "1", from: "田中 <tanaka@example.net>", to: "me+sales@example.com", cc: ME })];
    const groups = groupEmailsByOwnAddress(emails, ME, book, {} as Record<LocalKey, ChatConfig>);
    expect(Object.keys(groups)).toEqual([encodeRoomKey(ME, "田中", "me+sales@example.com").slice(ME.length + 1)]);
  });
  it("設定（グループ）はそのアドレスの中だけで使う", () => {
    const groupKey = decodeRoomKey(encodeRoomKey(ME, "group:g1", "me+sales@example.com")).localKey;
    const cfgs = { [groupKey]: { isGroup: true, groupMembers: ["田中"], groupMemberAddresses: ["tanaka@example.net"] } } as unknown as Record<LocalKey, ChatConfig>;
    const emails = [
      mkEmail({ id: "1", from: "田中 <tanaka@example.net>", to: "me+sales@example.com" }),
      mkEmail({ id: "2", from: "田中 <tanaka@example.net>", to: ME }),
    ];
    const groups = groupEmailsByOwnAddress(emails, ME, book, cfgs);
    expect((groups[groupKey] || []).map(e => e.id)).toEqual(["1"]);
  });
});

describe("手動のグループのメンバーに自分のアドレスがあるとき（2026-12-11 本番：相手1人と自分のエイリアスのグループから送ったメールがグループに出なかった）", () => {
  const PLUS = "me+alias@example.com";
  const plusBook = buildOwnAddressBook(ME, [{ sendAsEmail: ME, canSend: true }], [PLUS]);
  const cfgs = { [asLocalKey("group:g1")]: { isGroup: true, groupMembers: ["田中", PLUS], groupMemberAddresses: ["tanaka@example.net", PLUS] } } as unknown as Record<LocalKey, ChatConfig>;
  const run = (emails: Email[]) => groupEmailsByOwnAddress(emails, ME, plusBook, cfgs);
  it("グループから送ったメール（メンバー全員が To）は、そのグループに入る。個人チャットにも出る", () => {
    const groups = run([mkEmail({ id: "1", from: ME, to: `tanaka@example.net, ${PLUS}`, labelIds: ["SENT", "INBOX"] })]);
    expect((groups[asLocalKey("group:g1")] || []).map(e => e.id)).toEqual(["1"]);
    expect((groups[asLocalKey("tanaka@example.net")] || []).map(e => e.id)).toEqual(["1"]);
  });
  it("自分のアドレスのメンバーが宛先にいない相手との1対1のメールは、グループに入れない", () => {
    const groups = run([mkEmail({ id: "1", from: ME, to: "tanaka@example.net", labelIds: ["SENT"] })]);
    expect(groups[asLocalKey("group:g1")]).toEqual([]);
  });
  it("自分のアドレスを除いた相手が違えば入れない（相手が増えたメールはグループに入れない。自動のグループも作らない）", () => {
    const groups = run([mkEmail({ id: "1", from: ME, to: `tanaka@example.net, suzuki@example.net, ${PLUS}`, labelIds: ["SENT"] })]);
    expect(groups[asLocalKey("group:g1")]).toEqual([]);
    expect(groups[asLocalKey(autoGroupKey(["tanaka@example.net", "suzuki@example.net"]))]).toBeUndefined();
  });
});

describe("相手のアドレスが sendAs に入っているとき（2026-12-11 本番：連携アカウント同士で相互に sendAs 登録していると、c6b36fb の後も手動グループが0件のままだった）", () => {
  // 本番と同じ形：このアカウントの sendAs に、主アドレスのプラスエイリアス（PLUS）と、連携している相手のアカウントのアドレス（OTHER）が入っている。
  // OTHER は別の受信箱（このアカウントに届くアドレスではない）なので、グループの参加者としては相手
  const PLUS = "me+alias@example.com";
  const OTHER = "family@example.net";
  const linkedBook = buildOwnAddressBook(ME, [{ sendAsEmail: ME, canSend: true }, { sendAsEmail: PLUS, canSend: true }, { sendAsEmail: OTHER, canSend: true }]);
  const cfgs = { [asLocalKey("group:g1")]: { isGroup: true, groupMembers: ["髙澤家", PLUS], groupMemberAddresses: [OTHER, PLUS] } } as unknown as Record<LocalKey, ChatConfig>;
  it("手動グループから送ったメール（主アドレスから OTHER と自分のプラスエイリアスへ）は、そのグループと相手の個人チャットに入る", () => {
    for (const labelIds of [["SENT"], ["SENT", "INBOX"]]) {
      const groups = groupEmailsByOwnAddress([
        mkEmail({ id: "1", from: ME, to: `髙澤家 <${OTHER}>, ${PLUS}`, labelIds }),
        mkEmail({ id: "0", from: `髙澤家 <${OTHER}>`, to: ME, labelIds: ["INBOX"], date: "2025-12-01T00:00:00.000Z" }),
      ], ME, linkedBook, cfgs);
      expect((groups[asLocalKey("group:g1")] || []).map(e => e.id)).toEqual(["1"]);
      expect((groups[asLocalKey("髙澤家")] || []).map(e => e.id)).toEqual(["1", "0"]);
    }
  });
  it("OTHER との1対1のメールは手動グループに入れず、自動のグループも作らない", () => {
    const groups = groupEmailsByOwnAddress([
      mkEmail({ id: "1", from: ME, to: OTHER, labelIds: ["SENT"] }),
      mkEmail({ id: "2", from: OTHER, to: ME, labelIds: ["INBOX"] }),
    ], ME, linkedBook, cfgs);
    expect(groups[asLocalKey("group:g1")]).toEqual([]);
    expect(Object.keys(groups).filter(isAutoGroupKey)).toEqual([]);
  });
  it("OTHER ともう1人とのメールでも、自動のグループは作らない（参加者には OTHER を数える）", () => {
    const groups = groupEmailsByOwnAddress([
      mkEmail({ id: "1", from: "田中 <tanaka@example.net>", to: ME, cc: `髙澤家 <${OTHER}>`, labelIds: ["INBOX"] }),
    ], ME, linkedBook, {} as Record<LocalKey, ChatConfig>);
    expect(Object.keys(groups).filter(isAutoGroupKey)).toEqual([]);
    expect(participantsOf({ from: "田中 <tanaka@example.net>", to: ME, cc: OTHER }, participantSelfAddresses(linkedBook, ME), false)?.map(p => p.address)).toEqual([OTHER, "tanaka@example.net"]);
  });
  it("独自ドメイン別名（sendAs・連携アカウントでない）あてのメールはその別名のチャットに入り、連携アカウントあてのメールは主アドレス側に入る（連携アカウントの一覧が読めているとき）", () => {
    const SALES = "sales@example.com";
    const book = buildOwnAddressBook(ME, [{ sendAsEmail: SALES, canSend: true }, { sendAsEmail: OTHER, canSend: true }], [], [OTHER]);
    const groups = groupEmailsByOwnAddress([
      mkEmail({ id: "1", from: "田中 <tanaka@example.net>", to: SALES, labelIds: ["INBOX"] }),
      mkEmail({ id: "2", from: "田中 <tanaka@example.net>", to: OTHER, labelIds: ["INBOX"] }),
    ], ME, book, {} as Record<LocalKey, ChatConfig>);
    const inRoom = (own: string) => Object.entries(groups).filter(([k]) => splitLocalKey(k as LocalKey, ME).ownAddress === own).flatMap(([, v]) => v.map(e => e.id));
    expect(inRoom(SALES)).toEqual(["1"]);
    expect(inRoom(ME)).toEqual(["2"]);
    // 連携アカウントの一覧が読めていない（null）あいだは、別名あてのメールも主アドレス側に入れる（誤って相手のタブに入れない）
    const unknown = buildOwnAddressBook(ME, [{ sendAsEmail: SALES, canSend: true }, { sendAsEmail: OTHER, canSend: true }], [], null);
    const g2 = groupEmailsByOwnAddress([mkEmail({ id: "1", from: "田中 <tanaka@example.net>", to: SALES, labelIds: ["INBOX"] })], ME, unknown, {} as Record<LocalKey, ChatConfig>);
    expect(Object.entries(g2).filter(([k]) => splitLocalKey(k as LocalKey, ME).ownAddress === ME).flatMap(([, v]) => v.map(e => e.id))).toEqual(["1"]);
  });
  it("自分のアドレスのタブに届いたメールでは、そのアドレス自身は参加者に数えない（sendAs のアドレスに届いた1対1のメールはグループにしない）", () => {
    const SALES = "sales@example.com";
    const salesBook = buildOwnAddressBook(ME, [{ sendAsEmail: SALES, canSend: true }, { sendAsEmail: OTHER, canSend: true }]);
    const groups = groupEmailsByOwnAddress([mkEmail({ id: "1", from: "田中 <tanaka@example.net>", to: SALES, labelIds: ["INBOX"] })], ME, salesBook, {} as Record<LocalKey, ChatConfig>);
    expect(Object.keys(groups).filter(k => isAutoGroupKey(decodeRoomKey(encodeRoomKey(ME, k)).partnerKey))).toEqual([]);
  });
});

describe("グループの自動作成（参加者の組み合わせ）", () => {
  const none = {} as Record<LocalKey, ChatConfig>;
  const keysOfGroups = (g: Record<LocalKey, Email[]>) => Object.keys(g).filter(isAutoGroupKey).sort();
  const at = (g: Record<LocalKey, Email[]>, k: string) => (g[asLocalKey(k)] || []).map(e => e.id);
  const AB = autoGroupKey(["a@example.com", "b@example.com"]);

  it("受け取ったメールは差出人＋To＋Cc、送ったメールは To＋Cc を参加者にする（自分は除く）", () => {
    expect(participantsOf({ from: "A <a@example.com>", to: ME, cc: "B <B@example.com>" }, [ME], false)?.map(p => p.address)).toEqual(["a@example.com", "b@example.com"]);
    expect(participantsOf({ from: ME, to: "b@example.com", cc: "a@example.com" }, [ME], true)?.map(p => p.address)).toEqual(["a@example.com", "b@example.com"]);
  });

  it("複数人あてのメールでも、グループを自動で作らない（2026-12-14。個人チャットにだけ入る）", () => {
    const groups = groupEmailsByOwnAddress([
      mkEmail({ id: "1", from: "A <a@example.com>", to: ME, cc: "B <b@example.com>", labelIds: ["INBOX"] }),
      mkEmail({ id: "2", from: ME, to: "a@example.com, b@example.com", labelIds: ["SENT"] }),
    ], ME, buildOwnAddressBook(ME, null), none);
    expect(keysOfGroups(groups)).toEqual([]);
    expect(at(groups, "A")).toEqual(expect.arrayContaining(["1", "2"]));
  });
  it("以前に保存した自動のグループは、保存したメンバーで通常のグループとして集め、メールが無くても残す", () => {
    const saved = { [asLocalKey(AB)]: { isGroup: true, autoGroup: true, customName: "AB", groupMembers: ["a@example.com", "b@example.com"], groupMemberAddresses: ["a@example.com", "b@example.com"] } } as unknown as Record<LocalKey, ChatConfig>;
    const groups = groupEmailsByOwnAddress([
      mkEmail({ id: "1", from: "A <a@example.com>", to: ME, cc: "b@example.com", labelIds: ["INBOX"] }),
      mkEmail({ id: "2", from: "A <a@example.com>", to: ME, cc: "c@example.com", labelIds: ["INBOX"] }),
    ], ME, buildOwnAddressBook(ME, null), saved);
    expect(at(groups, AB)).toEqual(["1"]);
    expect(keysOfGroups(groups)).toEqual([AB]);
    expect(groupEmailsByOwnAddress([], ME, buildOwnAddressBook(ME, null), saved)[asLocalKey(AB)]).toEqual([]);
  });
});

describe("localRoomOfEmail：読み込み済みのチャットに無いメールのチャット", () => {
  const book = buildOwnAddressBook(ME, [{ sendAsEmail: ME, canSend: true }], []);
  const none = {} as Record<LocalKey, ChatConfig>;
  const loaded = [mkEmail({ id: "n1", from: "田中 <tanaka@example.com>", date: "2026-12-01T00:00:00.000Z" })];

  it("同じ相手の古い受信メールは、読み込み済みの相手のチャットに入る（表示名が違っても同じアドレスなら同じチャット）", () => {
    const old = mkEmail({ id: "o1", from: "田中太郎 <tanaka@example.com>", date: "2020-01-01T00:00:00.000Z" });
    expect(localRoomOfEmail(old, loaded, ME, book, none)).toBe("田中");
  });

  it("読み込み済みにいない相手は、チャットへの分け方と同じ名前の新しいチャットになる", () => {
    const old = mkEmail({ id: "o2", from: "佐藤 <sato@example.com>" });
    expect(localRoomOfEmail(old, loaded, ME, book, none)).toBe("佐藤");
  });

  it("自分が送った古いメールは宛先の相手のチャットに入る", () => {
    const old = mkEmail({ id: "o3", from: ME, to: "tanaka@example.com", labelIds: ["SENT"] });
    expect(localRoomOfEmail(old, loaded, ME, book, none)).toBe("田中");
  });

  it("読み込み済みに同じ ID があっても二重にせず、そのチャットを返す", () => {
    expect(localRoomOfEmail(loaded[0], loaded, ME, book, none)).toBe("田中");
  });

  it("グループのメンバーと参加者が同じメールは、最後に見つけたグループのチャット（roomOfEmail と同じ）", () => {
    const cfg = { [asLocalKey("group:g1")]: { isGroup: true, groupMembers: ["田中", "佐藤"], groupMemberAddresses: ["tanaka@example.com", "sato@example.com"] } } as unknown as Record<LocalKey, ChatConfig>;
    const old = mkEmail({ id: "o4", from: "田中 <tanaka@example.com>", to: `${ME}, sato@example.com` });
    expect(localRoomOfEmail(old, loaded, ME, book, cfg)).toBe("group:g1");
  });
});

describe("bubbleSideOf（吹き出しを最初からどちら側で組むか）", () => {
  const unloaded = buildOwnAddressBook("a@gmail.com", null);
  const loaded = buildOwnAddressBook("a@gmail.com", [{ sendAsEmail: "a@gmail.com", canSend: true }, { sendAsEmail: "alias@example.org", canSend: true }], [], []);
  // 相互に sendAs 登録した連携アカウント（b@gmail.com）
  const linkedB = (linked: string[] | null) => buildOwnAddressBook("a@gmail.com", [{ sendAsEmail: "b@gmail.com", canSend: true }], [], linked);
  it("主アドレスの From は sendAs を待たず自分側", () => {
    expect(bubbleSideOf({ from: "A <a@gmail.com>", to: "x@example.com", labelIds: ["SENT"] }, unloaded, false)).toBe("own");
  });
  it("sendAs 未読み込みのあいだ、送信済みが付いた（外した）主アドレス以外のメールは pending（別名から送ったか連携アカウントから届いたか分からない）", () => {
    expect(bubbleSideOf({ from: "alias@example.org", to: "x@example.com", labelIds: ["SENT"] }, unloaded, false)).toBe("pending");
    expect(bubbleSideOf({ from: "b@gmail.com", to: "a@gmail.com", labelIds: ["INBOX"], sentHidden: true }, unloaded, false)).toBe("pending");
  });
  it("送信済みが無いメールは相手側（別名から送ったメールには必ず送信済みが付く）", () => {
    expect(bubbleSideOf({ from: "x@example.com", to: "a@gmail.com", labelIds: ["INBOX"] }, unloaded, false)).toBe("partner");
    expect(bubbleSideOf({ from: "x@example.com", to: "a@gmail.com", labelIds: [] }, unloaded, false)).toBe("partner");
  });
  it("sendAs を読めたあとは、別名から送ったメールは自分側・ほかの人のメールは相手側", () => {
    expect(bubbleSideOf({ from: "alias@example.org", to: "x@example.com", labelIds: ["SENT"] }, loaded, false)).toBe("own");
    expect(bubbleSideOf({ from: "x@example.com", to: "y@example.com", labelIds: ["SENT"] }, loaded, false)).toBe("partner");
  });
  it("連携アカウントから届いたメールは、sendAs に入っていても受け取ったアカウントのチャットでは相手側（読み込みの前後で変わらない）", () => {
    const received = { from: "B <b@gmail.com>", to: "a@gmail.com", labelIds: ["INBOX"], sentHidden: true };
    expect(bubbleSideOf(received, unloaded, true)).toBe("partner");
    expect(bubbleSideOf(received, linkedB(null), false)).toBe("partner");
    expect(bubbleSideOf(received, linkedB(["b@gmail.com"]), false)).toBe("partner");
    // アーカイブ済み（受信箱に無い）でも、宛先がこのアカウントなら受け取ったメール
    expect(bubbleSideOf({ ...received, labelIds: ["SENT"] }, linkedB(["b@gmail.com"]), false)).toBe("partner");
  });
  it("連携アカウント同士のメールは、送ったアカウントのチャットでは自分側", () => {
    const bookB = buildOwnAddressBook("b@gmail.com", [{ sendAsEmail: "a@gmail.com", canSend: true }], [], ["a@gmail.com"]);
    expect(bubbleSideOf({ from: "B <b@gmail.com>", to: "a@gmail.com", labelIds: ["SENT"] }, bookB, false)).toBe("own");
    expect(bubbleSideOf({ from: "B <b@gmail.com>", to: "a@gmail.com", labelIds: ["SENT"] }, buildOwnAddressBook("b@gmail.com", null), false)).toBe("own");
  });
  it("チャットへの分け方で受け取ったメールにしたもの（送信済みを外したもの）は、sendAs を読んだあとも相手側", () => {
    const book = linkedB(["b@gmail.com"]);
    const groups = groupEmailsByOwnAddress([
      mkEmail({ id: "r1", from: "B <b@gmail.com>", to: "a@gmail.com", labelIds: ["INBOX", "SENT"] }),
      mkEmail({ id: "s1", from: "A <a@gmail.com>", to: "b@gmail.com", labelIds: ["SENT"] }),
    ], "a@gmail.com", book, {});
    const room = Object.values(groups).find(list => list.some(e => e.id === "r1")) || [];
    expect(room.map(e => [e.id, bubbleSideOf(e, book, true)])).toEqual(expect.arrayContaining([["r1", "partner"], ["s1", "own"]]));
  });
  it("読み込みに失敗したあとは pending のままにせず、送信済みの付いたメールは From を別名とみなして決める（別名から送ったメールを相手側に出さない）", () => {
    expect(bubbleSideOf({ from: "alias@example.org", to: "x@example.com", labelIds: ["SENT"] }, unloaded, true)).toBe("own");
    expect(bubbleSideOf({ from: "b@gmail.com", to: "a@gmail.com", labelIds: ["SENT", "INBOX"] }, unloaded, true)).toBe("partner");
    expect(bubbleSideOf({ from: "b@gmail.com", to: "a@gmail.com", labelIds: ["SENT"] }, unloaded, true)).toBe("partner");
    expect(bubbleSideOf({ from: "b@gmail.com", to: "a@gmail.com", labelIds: ["INBOX"], sentHidden: true }, unloaded, true)).toBe("partner");
    expect(bubbleSideOf({ from: "x@example.com", to: "a@gmail.com", labelIds: ["INBOX"] }, unloaded, true)).toBe("partner");
  });
  it("読めなかったと分かるまでは、読み込み中のアカウントの一覧に無くても（連携アカウントの一覧を読む前など）相手側に出さず待ち、読めたら自分側で出す", () => {
    const mail = { from: "alias@example.org", to: "x@example.com", labelIds: ["SENT"] };
    expect(bubbleSideOf(mail, unloaded, false)).toBe("pending");
    expect(bubbleSideOf(mail, loaded, false)).toBe("own");
  });
  it("送信直後のローカルのメール（isMe）は常に自分側", () => {
    expect(bubbleSideOf({ from: "", to: "", labelIds: [], isMe: true }, unloaded, false)).toBe("own");
  });
  it("返信の元にするメール（isOwnMailOf）も同じ決め方", () => {
    expect(isOwnMailOf({ from: "b@gmail.com", to: "a@gmail.com", labelIds: ["INBOX"] }, linkedB(["b@gmail.com"]))).toBe(false);
    expect(isOwnMailOf({ from: "a@gmail.com", to: "b@gmail.com", labelIds: ["SENT"] }, linkedB(["b@gmail.com"]))).toBe(true);
  });
});
