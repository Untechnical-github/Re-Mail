import { describe, it, expect } from "vitest";
import {
  ALL_ACCOUNTS_TAB, accountTabKeys, resolveAccountTab, isAccountShownInTab, isOwnAddressShownInTab,
  adjacentTab, swipeOffset, swipeResult, shouldShowComposeFab, shouldShowActionBar, sameAccount, swipeAxis, underlineAt,
} from "./accountTabs";
import { ownAddressCheckKey } from "./ownAddresses";

const A = "user@example.com";
const B = "other@example.com";

describe("アカウントタブの並びと保存した値", () => {
  it("「すべて」が先頭で、アカウントはその後ろ", () => {
    expect(accountTabKeys([A, B])).toEqual([ALL_ACCOUNTS_TAB, A, B]);
    expect(accountTabKeys([A, ""])).toEqual([ALL_ACCOUNTS_TAB, A]);
  });
  it("保存したアカウントがログイン中ならそのタブ（大文字小文字は区別しない）", () => {
    expect(resolveAccountTab(B, [A, B])).toBe(B);
    expect(resolveAccountTab("Other@Example.com", [A, B])).toBe(B);
  });
  it("ログアウトしたアカウント・空・壊れた値は「すべて」に戻す", () => {
    expect(resolveAccountTab("gone@example.com", [A, B])).toBe(ALL_ACCOUNTS_TAB);
    expect(resolveAccountTab(null, [A])).toBe(ALL_ACCOUNTS_TAB);
    expect(resolveAccountTab("", [A])).toBe(ALL_ACCOUNTS_TAB);
    expect(resolveAccountTab(ALL_ACCOUNTS_TAB, [A])).toBe(ALL_ACCOUNTS_TAB);
    expect(resolveAccountTab(A, [])).toBe(ALL_ACCOUNTS_TAB);
  });
  it("sameAccount は前後の空白と大文字小文字を無視する", () => {
    expect(sameAccount(" User@Example.com ", A)).toBe(true);
    expect(sameAccount(A, B)).toBe(false);
  });
});

describe("タブごとの表示", () => {
  it("「すべて」ではアカウントのチェックボックスに従う", () => {
    expect(isAccountShownInTab(ALL_ACCOUNTS_TAB, {}, A)).toBe(true);
    expect(isAccountShownInTab(ALL_ACCOUNTS_TAB, { [A]: false }, A)).toBe(false);
  });
  it("アカウントのタブではそのアカウントだけ（チェックボックスを外していても出す）", () => {
    expect(isAccountShownInTab(A, { [A]: false }, A)).toBe(true);
    expect(isAccountShownInTab(A, {}, B)).toBe(false);
  });
  it("自分のアドレス：「すべて」ではアカウントとアドレスの両方のチェックを見る", () => {
    const addr = "alias@example.com";
    expect(isOwnAddressShownInTab(ALL_ACCOUNTS_TAB, {}, {}, A, addr)).toBe(true);
    expect(isOwnAddressShownInTab(ALL_ACCOUNTS_TAB, { [A]: false }, {}, A, addr)).toBe(false);
    expect(isOwnAddressShownInTab(ALL_ACCOUNTS_TAB, {}, { [ownAddressCheckKey(A, addr)]: false }, A, addr)).toBe(false);
  });
  it("自分のアドレス：アカウントのタブではそのアカウントのアドレスのチェックだけを見る", () => {
    const addr = "alias@example.com";
    expect(isOwnAddressShownInTab(A, { [A]: false }, {}, A, addr)).toBe(true);
    expect(isOwnAddressShownInTab(A, {}, { [ownAddressCheckKey(A, addr)]: false }, A, addr)).toBe(false);
    expect(isOwnAddressShownInTab(B, {}, {}, A, addr)).toBe(false);
  });
});

describe("横スワイプ", () => {
  const tabs = [ALL_ACCOUNTS_TAB, A, B];
  it("隣のタブ。端では null", () => {
    expect(adjacentTab(tabs, A, -1)).toBe(ALL_ACCOUNTS_TAB);
    expect(adjacentTab(tabs, A, 1)).toBe(B);
    expect(adjacentTab(tabs, ALL_ACCOUNTS_TAB, -1)).toBeNull();
    expect(adjacentTab(tabs, B, 1)).toBeNull();
    expect(adjacentTab(tabs, "gone@example.com", 1)).toBeNull();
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
