import { describe, it, expect } from "vitest";
import {
  accountTabKey, accountTabList, parseAccountTabKey, isAccountTabOf, resolveAccountTab, accountOfTab, roomTabKey, isRoomShownInTab, canSwitchAccountTab,
  adjacentTab, swipeOffset, swipeResult, shouldShowComposeFab, shouldShowActionBar, sameAccount, swipeAxis, underlineAt,
  ALL_ACCOUNT_TAB, tabBarKeys, actionTabOf, isAccountInTab, showsRoomOwnAddress, chatTabSlideFrom, documentSlidePreview,
} from "./accountTabs";

const A = "user@example.com";
const B = "other@example.com";
const A_ALIAS = "sales@example.com";
const A_RECEIVE = "info@example.org";
const B_ALIAS = "support@example.net";
// 主アドレス（ownAddressList の先頭）・sendAs の別名・受信専用アドレス
const tabs = accountTabList([
  { account: A, addresses: [A, A_ALIAS, A_RECEIVE] },
  { account: B, addresses: [B, B_ALIAS] },
]);
const keyA = accountTabKey(A, A);
const keyAlias = accountTabKey(A, A_ALIAS);
const keyReceive = accountTabKey(A, A_RECEIVE);
const keyB = accountTabKey(B, B);
const keyBAlias = accountTabKey(B, B_ALIAS);

describe("タブの並び", () => {
  it("アカウント（ログインした順）ごとに、主アドレス → そのアカウントのほかの自分のアドレス", () => {
    expect(tabs.map(t => t.key)).toEqual([keyA, keyAlias, keyReceive, keyB, keyBAlias]);
    expect(tabs.map(t => t.primary)).toEqual([true, false, false, true, false]);
    expect(tabs[1]).toEqual({ key: keyAlias, account: A, address: A_ALIAS, primary: false });
  });
  it("アドレスのタブが2つ以上なら、いちばん左に「すべて」を置く。1つだけ・無いときは出さない", () => {
    expect(tabBarKeys(tabs)).toEqual([ALL_ACCOUNT_TAB, keyA, keyAlias, keyReceive, keyB, keyBAlias]);
    const single = accountTabList([{ account: A, addresses: [A] }]);
    expect(tabBarKeys(single)).toEqual([keyA]);
    expect(tabBarKeys([])).toEqual([]);
    expect(tabBarKeys(accountTabList([{ account: A, addresses: [A, A_ALIAS] }]))).toEqual([ALL_ACCOUNT_TAB, keyA, keyAlias]);
  });
  it("名前は「アカウント␣自分のアドレス」（小文字）", () => {
    expect(accountTabKey("User@Example.com", "Sales@Example.com")).toBe(`${A} ${A_ALIAS}`);
  });
  it("自分のアドレスがまだ読めていないアカウントも主アドレスのタブは出す。重なり・空は1つにする", () => {
    expect(accountTabList([{ account: A, addresses: [] }]).map(t => t.key)).toEqual([keyA]);
    expect(accountTabList([{ account: A, addresses: ["USER@example.com", A_ALIAS, A_ALIAS, ""] }]).map(t => t.key)).toEqual([keyA, keyAlias]);
    expect(accountTabList([{ account: "", addresses: [A] }])).toEqual([]);
  });
  it("同じアドレスがほかのアカウントの sendAs にもあっても、アカウントごとに別のタブ", () => {
    const shared = accountTabList([{ account: A, addresses: [A, A_ALIAS] }, { account: B, addresses: [B, A_ALIAS] }]);
    expect(shared.map(t => t.key)).toEqual([keyA, keyAlias, keyB, accountTabKey(B, A_ALIAS)]);
  });
  it("sameAccount は前後の空白と大文字小文字を無視する", () => {
    expect(sameAccount(" User@Example.com ", A)).toBe(true);
    expect(sameAccount(A, B)).toBe(false);
  });
});

describe("保存したタブの解決", () => {
  it("新しい形（アカウント␣自分のアドレス）でタブがあればそのタブ（大文字小文字は区別しない）", () => {
    expect(resolveAccountTab(keyAlias, tabs)).toBe(keyAlias);
    expect(resolveAccountTab(keyReceive, tabs)).toBe(keyReceive);
    expect(resolveAccountTab(`OTHER@example.com ${B_ALIAS.toUpperCase()}`, tabs)).toBe(keyBAlias);
  });
  it("以前のアカウントだけの形は、そのアカウントの主アドレスのタブ", () => {
    expect(resolveAccountTab(B, tabs)).toBe(keyB);
    expect(resolveAccountTab("Other@Example.com", tabs)).toBe(keyB);
  });
  it("「すべて」は、アドレスのタブが2つ以上なら「すべて」、1つだけならそのタブ", () => {
    expect(resolveAccountTab("all", tabs)).toBe(ALL_ACCOUNT_TAB);
    expect(resolveAccountTab(" all ", tabs)).toBe(ALL_ACCOUNT_TAB);
    const single = accountTabList([{ account: A, addresses: [A] }]);
    expect(resolveAccountTab("all", single)).toBe(keyA);
  });
  it("空・壊れた値・ログアウトしたアカウントは、いちばん左のタブ（「すべて」。出さないときはメインアカウントの主アドレス）", () => {
    for (const v of ["", null, undefined, "   ", "gone@example.com", `gone@example.com ${A_ALIAS}`, "x".repeat(5000), "ALL"]) {
      expect(resolveAccountTab(v, tabs)).toBe(ALL_ACCOUNT_TAB);
    }
    const single = accountTabList([{ account: A, addresses: [A] }]);
    expect(resolveAccountTab("", single)).toBe(keyA);
    expect(resolveAccountTab("gone@example.com", single)).toBe(keyA);
  });
  it("アカウントはあるが自分のアドレスが無くなった（まだ読めていない）ときは、そのアカウントの主アドレスのタブ", () => {
    expect(resolveAccountTab(`${B} removed@example.net`, tabs)).toBe(keyB);
    // 読み込み前は主アドレスのタブに出し、一覧が揃ったら同じ保存値で元のタブに戻る
    const before = accountTabList([{ account: A, addresses: [A] }, { account: B, addresses: [B] }]);
    expect(resolveAccountTab(keyBAlias, before)).toBe(keyB);
    expect(resolveAccountTab(keyBAlias, tabs)).toBe(keyBAlias);
  });
  it("タブがまだ無ければ \"\"", () => {
    expect(resolveAccountTab(keyA, [])).toBe("");
    expect(resolveAccountTab("all", [])).toBe("");
  });
  it("保存値を分ける・そのアカウントのものか（ログアウトで消すか）", () => {
    expect(parseAccountTabKey(keyAlias)).toEqual({ account: A, address: A_ALIAS });
    expect(parseAccountTabKey(B)).toEqual({ account: B, address: "" });
    expect(isAccountTabOf(keyAlias, "User@Example.com")).toBe(true);
    expect(isAccountTabOf(A, A)).toBe(true);
    expect(isAccountTabOf(keyB, A)).toBe(false);
    expect(isAccountTabOf("all", A)).toBe(false);
    expect(isAccountTabOf(ALL_ACCOUNT_TAB, "all")).toBe(false);
    expect(isAccountTabOf(null, A)).toBe(false);
    expect(isAccountTabOf(keyA, "")).toBe(false);
  });
  it("タブのアカウント", () => {
    expect(accountOfTab(tabs, keyReceive)).toBe(A);
    expect(accountOfTab(tabs, keyBAlias)).toBe(B);
    expect(accountOfTab(tabs, "gone")).toBe("");
  });
  it("＋ボタン・フィルターの対象：アドレスのタブならそのタブ、「すべて」なら右隣（先頭のアドレスのタブ）", () => {
    expect(actionTabOf(tabs, keyBAlias)).toEqual({ key: keyBAlias, account: B, address: B_ALIAS, primary: false });
    expect(actionTabOf(tabs, ALL_ACCOUNT_TAB)?.key).toBe(keyA);
    expect(accountOfTab(tabs, ALL_ACCOUNT_TAB)).toBe(A);
    expect(actionTabOf(tabs, "gone")).toBeNull();
    expect(actionTabOf([], ALL_ACCOUNT_TAB)).toBeNull();
    expect(accountOfTab([], ALL_ACCOUNT_TAB)).toBe("");
  });
});

describe("タブごとの表示", () => {
  const room = (account: string, ownAddress: string) => ({ account, ownAddress });
  it("個人・グループは「アカウント＋自分のアドレス」が一致するタブだけ", () => {
    expect(isRoomShownInTab(tabs, keyA, room(A, A))).toBe(true);
    expect(isRoomShownInTab(tabs, keyAlias, room(A, A))).toBe(false);
    expect(isRoomShownInTab(tabs, keyAlias, room(A, A_ALIAS))).toBe(true);
    expect(isRoomShownInTab(tabs, keyA, room(A, A_ALIAS))).toBe(false);
    expect(isRoomShownInTab(tabs, keyReceive, room(A, A_RECEIVE))).toBe(true);
    expect(isRoomShownInTab(tabs, keyB, room(A, A))).toBe(false);
  });
  it("同じアドレスでもほかのアカウントのタブには出さない", () => {
    const shared = accountTabList([{ account: A, addresses: [A, A_ALIAS] }, { account: B, addresses: [B, A_ALIAS] }]);
    expect(isRoomShownInTab(shared, keyAlias, room(B, A_ALIAS))).toBe(false);
    expect(isRoomShownInTab(shared, accountTabKey(B, A_ALIAS), room(B, A_ALIAS))).toBe(true);
  });
  it("自分のアドレスのタブが無いチャットは、一覧から消えないよう主アドレスのタブに出す", () => {
    expect(roomTabKey(tabs, A, "removed@example.com")).toBe(keyA);
    expect(isRoomShownInTab(tabs, keyA, room(A, "removed@example.com"))).toBe(true);
    expect(roomTabKey(tabs, "gone@example.com", A)).toBe("");
    expect(isRoomShownInTab(tabs, "", room(A, A))).toBe(false);
  });
  it("チャットが入るタブ（検索などから開いたときに移る先）", () => {
    expect(roomTabKey(tabs, "USER@example.com", "Sales@example.com")).toBe(keyAlias);
    expect(roomTabKey(tabs, B, B)).toBe(keyB);
  });
});

describe("「すべて」タブ", () => {
  const room = (account: string, ownAddress: string) => ({ account, ownAddress });
  it("ログインしているアカウントのチャットはすべて出す（どのアドレスでも）", () => {
    expect(isRoomShownInTab(tabs, ALL_ACCOUNT_TAB, room(A, A))).toBe(true);
    expect(isRoomShownInTab(tabs, ALL_ACCOUNT_TAB, room(A, A_RECEIVE))).toBe(true);
    expect(isRoomShownInTab(tabs, ALL_ACCOUNT_TAB, room(B, B_ALIAS))).toBe(true);
    expect(isRoomShownInTab(tabs, ALL_ACCOUNT_TAB, room(A, "removed@example.com"))).toBe(true);
    expect(isRoomShownInTab(tabs, ALL_ACCOUNT_TAB, room("gone@example.com", "gone@example.com"))).toBe(false);
  });
  it("メール・下書きの知らせを出すアカウント：「すべて」なら全アカウント、アドレスのタブならそのアカウント", () => {
    expect(isAccountInTab(tabs, ALL_ACCOUNT_TAB, A)).toBe(true);
    expect(isAccountInTab(tabs, ALL_ACCOUNT_TAB, "Other@Example.com")).toBe(true);
    expect(isAccountInTab(tabs, ALL_ACCOUNT_TAB, "gone@example.com")).toBe(false);
    expect(isAccountInTab(tabs, keyAlias, A)).toBe(true);
    expect(isAccountInTab(tabs, keyAlias, B)).toBe(false);
    expect(isAccountInTab(tabs, "", A)).toBe(false);
  });
  it("受け取ったアドレス・アカウントのアイコンは「すべて」タブの一覧だけ", () => {
    expect(showsRoomOwnAddress(ALL_ACCOUNT_TAB)).toBe(true);
    expect(showsRoomOwnAddress(keyA)).toBe(false);
    expect(showsRoomOwnAddress(keyAlias)).toBe(false);
    expect(showsRoomOwnAddress("")).toBe(false);
  });
  it("横スワイプの隣：「すべて」の右は先頭のアドレスのタブ、左は無い", () => {
    const keys = tabBarKeys(tabs);
    expect(adjacentTab(keys, ALL_ACCOUNT_TAB, -1)).toBeNull();
    expect(adjacentTab(keys, ALL_ACCOUNT_TAB, 1)).toBe(keyA);
    expect(adjacentTab(keys, keyA, -1)).toBe(ALL_ACCOUNT_TAB);
  });
});

describe("種類のタブのスライド", () => {
  it("右のタブへは右から、メインへは左から。同じ・知らない値（廃止したグループ含む）は滑らせない", () => {
    expect(chatTabSlideFrom("individual", "archive")).toBe(1);
    expect(chatTabSlideFrom("archive", "individual")).toBe(-1);
    expect(chatTabSlideFrom("archive", "starred")).toBe(1);
    expect(chatTabSlideFrom("individual", "group")).toBe(0);
    expect(chatTabSlideFrom("custom:abc12345", "individual", ["individual", "group", "starred", "custom:abc12345"])).toBe(-1);
    expect(chatTabSlideFrom("group", "group")).toBe(0);
    expect(chatTabSlideFrom("unread", "draft")).toBe(1);
    expect(chatTabSlideFrom("filter", "group")).toBe(0);
  });
});

describe("選択モード中の切り替え", () => {
  it("選択モードでないときだけ、タップ・横スワイプで切り替えられる", () => {
    expect(canSwitchAccountTab("none")).toBe(true);
    for (const mode of ["chat_select", "msg_select", "chat_archive", "chat_pin", "msg_move", "chat_delete"]) expect(canSwitchAccountTab(mode)).toBe(false);
  });
});

describe("横スワイプ", () => {
  const keys = tabs.map(t => t.key);
  it("隣のタブ（アカウントをまたいでも1列でつながる）。端では null", () => {
    expect(adjacentTab(keys, keyAlias, -1)).toBe(keyA);
    expect(adjacentTab(keys, keyAlias, 1)).toBe(keyReceive);
    expect(adjacentTab(keys, keyReceive, 1)).toBe(keyB);
    expect(adjacentTab(keys, keyB, -1)).toBe(keyReceive);
    expect(adjacentTab(keys, keyA, -1)).toBeNull();
    expect(adjacentTab(keys, keyBAlias, 1)).toBeNull();
    expect(adjacentTab(keys, "gone@example.com", 1)).toBeNull();
  });
  it("指に追随してずらす。幅を超えない。隣が無い側は少しだけ", () => {
    expect(swipeOffset(-100, 300, true, true)).toBe(-100);
    expect(swipeOffset(-500, 300, true, true)).toBe(-300);
    expect(swipeOffset(500, 300, true, true)).toBe(300);
    expect(swipeOffset(100, 300, false, true)).toBe(25);
    expect(swipeOffset(-100, 300, true, false)).toBe(-25);
    expect(swipeOffset(Number.NaN, 300, true, true)).toBe(0);
    expect(swipeOffset(100, 0, true, true)).toBe(0);
  });
  it("離したとき：幅の3割を超えたら切り替え、超えなければ元に戻す（境界ちょうどは戻す）", () => {
    expect(swipeResult(-91, 300, 0, true, true)).toBe(1);
    expect(swipeResult(-90, 300, 0, true, true)).toBe(0);
    expect(swipeResult(91, 300, 0, true, true)).toBe(-1);
    expect(swipeResult(90, 300, 0, true, true)).toBe(0);
  });
  it("速く払えば短くても切り替える（ごく短い動きは除く）", () => {
    expect(swipeResult(-30, 300, 1, true, true)).toBe(1);
    expect(swipeResult(30, 300, -1, true, true)).toBe(-1);
    expect(swipeResult(-10, 300, 2, true, true)).toBe(0);
  });
  it("隣が無い側へは切り替えない", () => {
    expect(swipeResult(200, 300, 0, false, true)).toBe(0);
    expect(swipeResult(-200, 300, 0, true, false)).toBe(0);
    expect(swipeResult(Number.NaN, 300, 0, true, true)).toBe(0);
  });
});

describe("＋ボタンとアクションバー", () => {
  const base = { isMobile: false, selectedSender: null, selectionMode: "none", overlayOpen: false };
  it("チャット一覧を見ているときだけ＋ボタンを出す", () => {
    expect(shouldShowComposeFab(base)).toBe(true);
    // PC はチャットを開いていても一覧が見えているので出す
    expect(shouldShowComposeFab({ ...base, selectedSender: "room" })).toBe(true);
  });
  it("選択モード中・モーダル表示中・モバイルでチャットを開いているときは出さない", () => {
    expect(shouldShowComposeFab({ ...base, selectionMode: "chat_select" })).toBe(false);
    expect(shouldShowComposeFab({ ...base, selectionMode: "msg_select" })).toBe(false);
    expect(shouldShowComposeFab({ ...base, overlayOpen: true })).toBe(false);
    expect(shouldShowComposeFab({ ...base, isMobile: true, selectedSender: "room" })).toBe(false);
    expect(shouldShowComposeFab({ ...base, isMobile: true })).toBe(true);
  });
  it("アクションバーは選んでいる間だけ（チャットとメールで別）", () => {
    expect(shouldShowActionBar("none", true)).toBe(false);
    expect(shouldShowActionBar("chat_select", true)).toBe(true);
    expect(shouldShowActionBar("chat_select", false)).toBe(false);
    expect(shouldShowActionBar("msg_select", false)).toBe(true);
    expect(shouldShowActionBar("none", false)).toBe(false);
  });
});

describe("横スワイプの向きと下線", () => {
  it("動きが小さいうちは決めない（しきい値ちょうどからは決める）", () => {
    expect(swipeAxis(0, 0)).toBeNull();
    expect(swipeAxis(9, -9)).toBeNull();
    expect(swipeAxis(10, 0)).toBe("x");
    expect(swipeAxis(0, -10)).toBe("y");
  });
  it("横と縦の大きいほう。同じなら縦（スクロールを優先）", () => {
    expect(swipeAxis(-30, 12)).toBe("x");
    expect(swipeAxis(12, 30)).toBe("y");
    expect(swipeAxis(20, 20)).toBe("y");
    // 横は縦の2倍以上のときだけ。斜めは決めず、30px動いても横に決まらなければ縦
    expect(swipeAxis(20, 10)).toBe("x");
    expect(swipeAxis(19, 10)).toBeNull();
    expect(swipeAxis(29, 20)).toBeNull();
    expect(swipeAxis(30, 20)).toBe("y");
    expect(swipeAxis(-40, 21)).toBe("y");
    expect(swipeAxis(-40, 20)).toBe("x");
  });
  it("壊れた値では決めない", () => {
    expect(swipeAxis(NaN, 50)).toBeNull();
    expect(swipeAxis(Infinity, 0)).toBeNull();
  });
  it("下線は今のタブから隣のタブへ位置と幅を移す", () => {
    const from = { left: 0, width: 40 }, to = { left: 100, width: 80 };
    expect(underlineAt(from, to, 0)).toEqual(from);
    expect(underlineAt(from, to, 1)).toEqual(to);
    expect(underlineAt(from, to, 0.5)).toEqual({ left: 50, width: 60 });
  });
  it("下線の進み具合は 0〜1 に収める（壊れた値は 0）", () => {
    const from = { left: 0, width: 40 }, to = { left: 100, width: 80 };
    expect(underlineAt(from, to, -1)).toEqual(from);
    expect(underlineAt(from, to, 2)).toEqual(to);
    expect(underlineAt(from, to, NaN)).toEqual(from);
  });
});

describe("documentSlidePreview（横スライドで滑り込む隣の一覧の縦位置。文書ごとスクロールする画面）", () => {
  // 一覧の画面は文書の上端から、最低の高さは画面と同じ 800px。一覧は 120px から始まる
  const base = { viewportHeight: 800, listTop: 120, paneTop: 0, paneMinHeight: 800, belowPane: 0 };
  // 切り替え後に中身の y が画面のどこに出るか（スライド中の位置）：一覧の上端 + 枠の位置 + ずらす量 + y − 今のスクロール
  const shownAt = (f: { top: number; shift: number }, scrollY: number, y: number) => base.listTop + f.top + f.shift + y - scrollY;

  it("切り替え後に戻す位置で見たときと同じ所に中身を置き、枠は見えている部分だけを覆う", () => {
    const f = documentSlidePreview({ ...base, saved: 1000, scrollY: 300, previewHeight: 5000 });
    expect(f).toEqual({ top: 180, height: 800, shift: -880 });
    // 切り替え後（スクロール 1000）に y=1200 の行は 120+1200−1000=320 に出る。スライド中も同じ
    expect(shownAt(f, 300, 1200)).toBe(320);
    // 枠の下端は画面の下端（文書を伸ばさない）
    expect(base.listTop + f.top + f.height).toBe(300 + 800);
  });

  it("一覧の上端が画面の中にあるときは、枠を一覧の上端から画面の下端までにする", () => {
    const f = documentSlidePreview({ ...base, saved: 0, scrollY: 0, previewHeight: 5000 });
    expect(f).toEqual({ top: 0, height: 680, shift: 0 });
    const g = documentSlidePreview({ ...base, saved: 0, scrollY: 120, previewHeight: 5000 });
    expect(g).toEqual({ top: 0, height: 800, shift: 120 });
    expect(shownAt(g, 120, 0)).toBe(120);
  });

  it("戻す位置は、切り替え後の文書の長さで切り詰める（境界ちょうども）", () => {
    // 隣の一覧 1000px → 文書 1120px → いちばん下までのスクロールは 320
    expect(shownAt(documentSlidePreview({ ...base, saved: 320, scrollY: 0, previewHeight: 1000 }), 0, 0)).toBe(120 - 320);
    expect(shownAt(documentSlidePreview({ ...base, saved: 321, scrollY: 0, previewHeight: 1000 }), 0, 0)).toBe(120 - 320);
    expect(shownAt(documentSlidePreview({ ...base, saved: 5000, scrollY: 2000, previewHeight: 1000 }), 2000, 0)).toBe(120 - 320);
    // 一覧の下に続くものがあれば、その分も足す
    expect(shownAt(documentSlidePreview({ ...base, saved: 5000, scrollY: 0, previewHeight: 1000, belowPane: 50 }), 0, 0)).toBe(120 - 370);
  });

  it("隣の一覧が短くても、一覧の画面の最低の高さまではスクロールできる", () => {
    // 文書は最低 800px なので、いちばん下までのスクロールは 0
    expect(shownAt(documentSlidePreview({ ...base, saved: 400, scrollY: 0, previewHeight: 100 }), 0, 0)).toBe(120);
    expect(shownAt(documentSlidePreview({ ...base, saved: 400, scrollY: 0, previewHeight: 100, paneMinHeight: 1000 }), 0, 0)).toBe(120 - 200);
  });

  it("負の値・数でない値は 0 として扱う", () => {
    const f = documentSlidePreview({ ...base, saved: -50, scrollY: Number.NaN, previewHeight: Number.POSITIVE_INFINITY });
    expect(f).toEqual({ top: 0, height: 680, shift: 0 });
  });
});
