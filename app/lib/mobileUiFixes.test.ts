import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");

describe("スマホの新しいUI（2026-12-18 実機指摘）", () => {
  it("ナビバーとタブバーはスクロールの進み具合（--rm-nav-progress）で少しずつ引っ込む", () => {
    const nav = read("app/components/NavBar.tsx");
    expect(nav).toContain("rm-nav-bar");
    expect(nav).toContain('hidden ? "pointer-events-none invisible" : "pointer-events-auto"');
    expect(nav).toContain("tabIndex={hidden ? -1 : undefined}");
    const css = read("app/globals.css");
    expect(css).toContain("transform: translate3d(0, calc(var(--rm-nav-progress, 0) * (100% + env(safe-area-inset-bottom) + 4rem)), 0);");
    expect(css).toContain("transform: translate3d(0, calc(var(--rm-tab-progress, 0) * -100%), 0);");
    const list = read("app/components/ChatList.tsx");
    expect(list).toContain('state.selectionMode === "none" ? "rm-tab-bar" : ""');
    const home = read("app/HomePage.tsx");
    expect(home).toContain('rootRef.current?.style.setProperty("--rm-nav-progress", String(hideRef.current.navBar ? progress : 0));');
    expect(read("app/hooks/useNavProgress.ts")).toContain("navSnapTarget(from, scrollTop)");
  });

  it("ナビバーのアイコンは白で、選択中のタブにも覆いを重ねない", () => {
    const nav = read("app/components/NavBar.tsx");
    expect(nav).not.toContain("NAV_HOLE_MASK");
    expect(nav).toContain('<span className="text-white">{it.icon}</span>');
    expect(nav).not.toContain('it.active ? "bg-hover" : ""');
  });

  it("ナビバーのガラス背景は fixed の要素自体ではなく内側の絶対配置の層に置く", () => {
    const nav = read("app/components/NavBar.tsx");
    // 下端に貼り付くバー（Liquid Glass オフ。ぼかし・背景の透け無し）はこの前に分けてあるので、ガラス側だけを見る
    const mobile = nav.slice(nav.indexOf("  return (\n    <div className=\"fixed left-[6vw]"));
    expect(mobile).toContain('<span aria-hidden="true" className="absolute inset-0 rounded-full rm-glass');
    expect(mobile).not.toMatch(/<nav[^>]*rm-glass/);
    // Safari がツールバー周辺の色の元にするのは表示領域の90%以上の幅の fixed の要素だけなので、
    // fixed の枠は幅88%にし、見た目のナビバーはその中から左右へはみ出させて元の幅（左右0.75rem空け）で描く
    expect(mobile).toContain('<div className="fixed left-[6vw] right-[6vw] z-40 h-16 pointer-events-none"');
    expect(mobile).toContain("absolute inset-y-0 left-[calc(0.75rem-6vw)] right-[calc(0.75rem-6vw)]");
    expect(mobile).not.toMatch(/<nav[^>]*className=\{?`?"?fixed/);
    const css = read("app/globals.css");
    expect(css).toContain(".rm-sticky-footer::before");
    expect(css).toMatch(/\.rm-sticky-footer \{[^}]*background: transparent;/);
  });

  it("検索・設定の最初の画面では画面名を読み上げ用だけにし、ロゴと＜を残す", () => {
    const kit = read("app/components/kit.tsx");
    expect(kit).toContain('const hideTitle = !onBack && (title === "検索" || title === "設定");');
    expect(kit).toContain('className={hideTitle ? "sr-only"');
    expect(kit).toContain('<Logo className="text-[1.75rem] leading-none" />');
    expect(kit).toContain('aria-label="戻る"');
  });

  it("アカウント名とログアウトは同じ枠の子にまとめ、間に区切り線を引かない", () => {
    const settings = read("app/components/modals/SettingsModal.tsx");
    const accounts = settings.slice(settings.indexOf('top.page === "accounts"'), settings.indexOf('top.page === "account"'));
    expect(accounts).toContain("{accounts.map((a) => (\n            <div key={a}>");
    expect(accounts).not.toContain("<Fragment");
    expect(accounts.indexOf("<div key={a}>")).toBeLessThan(accounts.indexOf("ログアウト</Button>"));
    expect(accounts.indexOf("ログアウト</Button>")).toBeLessThan(accounts.indexOf("</div>\n          ))}"));
  });

  it("メッセージ画面の＜・左端スワイプ・ホームは1回で一覧へ戻る処理を使う", () => {
    const talk = read("app/components/TalkView.tsx");
    expect(talk).toContain('<IconButton label="戻る" onClick={onHeaderBack}>');
    // ＜・左端スワイプはブラウザの戻ると同じ行き先へ1回で戻る（戻れないときは直接一覧へ。lib/chatExitHistory.ts。2026-12-19 本人指摘）
    expect(talk).toContain("if (state.isMobile) { actions.exitChat(); return; }");
    expect(talk).toContain("actions.exitChat(); }, SETTLE_MS);");
    const nav = read("app/components/NavBar.tsx");
    expect(nav).toContain("if (state.isMobile && state.selectedSender) actions.backToChatList();");
    const navigation = read("app/hooks/useChatNavigation.ts");
    expect(navigation).toContain("chatExitHistory.exit(selectedSender, window.history.state, backToChatList);");
    expect(navigation).toContain("window.history.replaceState({}, \"\", `${window.location.pathname}${window.location.search}`);");
  });
});

describe("スマホのメッセージ画面（2026-12-18 本人指示）", () => {
  it("チャットを開いている間はナビバーを出さず、メッセージは下寄せ・入力欄は下端に貼り付ける", () => {
    expect(read("app/HomePage.tsx")).toContain("!talkOpenOnMobile && <NavBar");
    // メッセージは枠の中の逆向きのスクロール（新しいものが下・少ないときも下寄せ）。入力欄は枠の下端に浮かせる（2026-12-22 本人指示）
    const talk = read("app/components/TalkView.tsx");
    expect(talk).toContain("flex flex-col-reverse scrollbar-thin cursor-default");
    expect(talk).toContain('<div ref={composerWrapCb} className="absolute inset-x-0 bottom-0 z-20 pointer-events-none"');
    expect(read("app/components/Composer.tsx")).not.toContain("rm-sticky-footer");
    expect(read("app/globals.css")).not.toContain(".rm-sticky-footer-talk");
  });
});

describe("ステータスバーとヘッダー（2026-12-19 本人指示）", () => {
  it("画面の上端のヘッダーは上のセーフエリアの分だけ下げ、その分も同じ半透明で塗る", () => {
    const css = read("app/globals.css");
    expect(css).toMatch(/@utility rm-top-header \{[^}]*padding-top: env\(safe-area-inset-top\);[^}]*min-height: calc\(3\.5rem \+ env\(safe-area-inset-top\)\);/);
    expect(css).toMatch(/@utility rm-below-header \{[^}]*top: calc\(3\.5rem \+ env\(safe-area-inset-top\)\);/);
    expect(read("app/components/ChatList.tsx")).toMatch(/<header className=\{`[^`]*rm-top-header[^`]*rm-glass/);
    expect(read("app/components/TalkView.tsx")).toMatch(/<header className=\{`[^`]*rm-top-header[^`]*rm-glass/);
    // 浮かせるヘッダー2つと、PCの新しいUIの右隣の画面のヘッダー（2026-12-23 から共通の rm-top-header）
    const kit = read("app/components/kit.tsx");
    expect(kit.match(/rm-top-header/g)).toHaveLength(3);
    // ヘッダーの下に貼り付く要素は、ヘッダーが下がった分だけ一緒に下げる（固定の top-14 を残さない）
    for (const f of ["ChatList.tsx", "TalkView.tsx", "modals/SearchModal.tsx"]) expect(read(`app/components/${f}`)).not.toContain("sticky top-14");
  });

  it("スマホのブラウザでは上端のヘッダーを不透明にしてブラウザの帯と境界線を出さない（ホーム画面・PC は半透明のまま）", () => {
    const css = read("app/globals.css");
    expect(css).toMatch(/@media \(display-mode: browser\) and \(pointer: coarse\) \{\s*\.rm-top-header \{[^}]*background-color: var\(--rm-glass-solid\);[^}]*backdrop-filter: none;/);
    // ダーク・ライトの両方に色がある
    expect(css.match(/--rm-glass-solid: #[0-9A-F]{6};/g)).toHaveLength(2);
  });

  it("ナビゲーションバーとヘッダーは同じ rm-glass で透明度をそろえる", () => {
    expect(read("app/globals.css")).toMatch(/@utility rm-glass \{[^}]*background-color: var\(--rm-glass\);/);
    expect(read("app/components/NavBar.tsx")).toContain("rounded-full rm-glass");
    for (const f of ["NavBar.tsx", "ChatList.tsx", "TalkView.tsx", "kit.tsx"]) expect(read(`app/components/${f}`)).not.toMatch(/backdrop-blur-|bg-glass/);
  });
});

// 2026-12-22 23:36 本人指示：Safari のツールバーは隠さない。スクロールは画面の中の枠に閉じ込め、
// タブバー・ヘッダー・ナビゲーションバー・固定バー・入力欄・＋ボタンは浮かせて位置（transform）だけで動かし、中身はバーの裏に潜り込む
describe("スクロールは枠の中、バーは浮かせて transform だけで動かす（2026-12-22 本人指示）", () => {
  const files = ["app/HomePage.tsx", "app/components/ChatList.tsx", "app/components/TalkView.tsx", "app/components/Composer.tsx", "app/components/kit.tsx",
    "app/components/modals/SearchModal.tsx", "app/components/modals/SettingsModal.tsx", "app/components/modals/FilterTool.tsx",
    "app/components/modals/LabelAliasSettings.tsx", "app/components/modals/TabSettings.tsx"];
  it("文書スクロール（ブラウザのツールバーを隠す仕組み）を残さない", () => {
    for (const f of files) {
      const src = read(f);
      expect(src, f).not.toMatch(/\bdocumentScroll\b(?!\s*=\s*!scroller)/);
      // 文書のスクロールを追う仕組み（ポップオーバーの位置合わせの capture のスクロールは別）
      expect(src, f).not.toMatch(/window\.addEventListener\("scroll", \w+, \{ passive: true \}\)/);
      expect(src, f).not.toContain("window.scrollTo(");
      expect(src, f).not.toContain("browserToolbar");
      expect(src, f).not.toContain("min-h-[100lvh]");
    }
    expect(read("app/HomePage.tsx")).toContain('className="flex h-[100lvh] w-full bg-app overflow-hidden text-fg-2 relative select-none"');
  });
  it("上下のバーは枠に浮かせ、高さを測って中身の余白にする（共通の useOverlayInset）", () => {
    const hook = read("app/hooks/useOverlayInset.ts");
    expect(hook).toContain("new ResizeObserver(put)");
    expect(hook).toContain("host.style.setProperty(name, `${el.offsetHeight}px`)");
    const list = read("app/components/ChatList.tsx");
    expect(list).toContain('<div ref={topBarsRef} className="rm-float-top z-20">');
    expect(list).toContain('const LIST_PAD = "rm-float-scroll');
    const talk = read("app/components/TalkView.tsx");
    expect(talk).toContain('<div ref={topBarsRef} className="rm-float-top z-20">');
    expect(talk).toContain('const bottomBarRef = useOverlayInset("--rm-inset-bottom");');
    expect(talk).toContain('h-[var(--rm-inset-top,0px)]');
    expect(talk).toContain('h-[var(--rm-inset-bottom,0px)]');
    const kit = read("app/components/kit.tsx");
    expect(kit).toContain('floatBars && "absolute inset-x-0 bottom-0 rm-sticky-footer"');
    expect(kit).toContain('nav?.floatBars && "rm-float-scroll"');
    const css = read("app/globals.css");
    expect(css).toMatch(/\.rm-float-scroll \{[^}]*padding-top: calc\(var\(--rm-inset-top, 0px\) \+ var\(--rm-float-gap, 0\.5rem\)\);/);
    expect(css).toMatch(/\.rm-float-top \{[^}]*position: absolute;[^}]*pointer-events: none;/);
    expect(css).not.toMatch(/\.rm-sticky-footer \{[^}]*position: sticky;/);
  });
  it("隠す・出すは transform だけで、高さを変えない（ヘッダー・帯・入力欄・＋ボタンも同じ useNavProgress）", () => {
    const talk = read("app/components/TalkView.tsx");
    const slide = talk.slice(talk.indexOf("const slideAway"), talk.indexOf("const bandNav"));
    expect(slide).toContain("inner.style.transform");
    expect(slide).not.toContain("style.height");
    expect(slide).not.toContain("style.overflow");
    expect(talk).toContain("const bandNav = useNavProgress(");
    expect(read("app/HomePage.tsx")).toContain("useNavProgress(drawNavProgress)");
    // ＋ボタンはスマホではナビバーと一緒に transform で上下する
    expect(read("app/components/ChatList.tsx")).toContain('className={state.isMobile\n                  ? "fixed right-4 rm-fab-bottom');
    expect(read("app/globals.css")).toMatch(/\.rm-fab-bottom \{[^}]*transform: translate3d\(0, calc\(4\.75rem \* var\(--rm-nav-progress, 0\)\), 0\);/);
  });
});
