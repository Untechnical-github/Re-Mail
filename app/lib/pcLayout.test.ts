import { describe, expect, it } from "vitest";
import { readFileSync } from "node:fs";

const read = (path: string) => readFileSync(path, "utf8");

describe("PCの画面の形（2026-12-18 本人指示）", () => {
  it("もともとのUIはロゴを左端に置き、チャット画面に＜を出さない", () => {
    const list = read("app/components/ChatList.tsx");
    expect(list).toContain('state.isMobile && !newUi ? "pl-2" : "pl-4"');
    expect(list).toContain("state.isMobile && !newUi && state.selectionMode");
    expect(list).toContain("{newUi && !state.isMobile ? <EmptyHeaderBand /> : (");
  });

  it("メッセージ画面の＜はチャットを開いている間だけ出し、戻る状態を戻してから画面を閉じる", () => {
    const talk = read("app/components/TalkView.tsx");
    // 「＜」はチャットを開いた画面のヘッダーにだけある。チャット未選択の空の画面にはヘッダーも「＜」も出さない
    expect(talk.split('<IconButton label="戻る" onClick={onHeaderBack}><BackIcon /></IconButton>')).toHaveLength(2);
    expect(talk).toContain("チャット未選択の空の画面にはヘッダーも「＜」も出さない");
    expect(talk).toContain('if (state.selectionMode !== "none") { actions.safeBack(); return; }');
    expect(talk).toContain("if (state.findBarOpen) { actions.closeFindBar(); return; }");
    expect(talk).toContain("if (state.selectedSender) actions.closeChat();");
    const navigation = read("app/hooks/useChatNavigation.ts");
    const closeChat = navigation.slice(navigation.indexOf("const closeChat"), navigation.indexOf("const safeBack"));
    expect(closeChat).not.toContain("setModal(null)");
  });

  it("新しいUIのナビバーはアイコンの右に文字を出し、ロゴとの間に境界線を引かない", () => {
    const nav = read("app/components/NavBar.tsx");
    expect(nav).toContain("<span>{it.label}</span>");
    expect(nav).toContain('className="w-[220px]');
    const pc = nav.slice(nav.indexOf("if (!state.isMobile)"), nav.indexOf("// スマホ：下のリキッドグラス"));
    expect(pc).not.toContain("border-b");
  });

  it("PCの設定の最初の画面（ヘッダー無し）の一覧は中央に寄せない（2026-12-28 本人指示）", () => {
    const settings = read("app/components/modals/SettingsModal.tsx");
    expect(settings).not.toContain("my-auto");
    expect(settings).not.toContain("max-w-md mx-auto");
  });

  it("右隣の画面はヘッダー無し、2つ右隣はヘッダーと＜で、右端まで広げる", () => {
    const kit = read("app/components/kit.tsx");
    expect(kit).toContain('if (nav?.columnHeader === "none") return <header className="flex items-center px-2 rm-top-header flex-shrink-0 border-b border-line rm-solid-header"><h2 className="sr-only">{title}</h2></header>;');
    expect(kit).toContain('if (nav?.columnHeader === "back")');
    const settings = read("app/components/modals/SettingsModal.tsx");
    expect(settings).not.toContain("EmptyHeaderBand");
    expect(settings).toContain('columnHeader: "none"');
    expect(settings).toContain('columnHeader: "back"');
    expect(settings).toContain('<div className="flex flex-1 h-full min-w-0 bg-app"');
    expect(settings).toContain('<section className="flex-1 min-w-0 h-full min-h-0 flex flex-col relative">');
    expect(settings).toContain('<section ref={firstPaneRef} aria-label="設定" style={{ width: paneWidth }} className="flex-shrink-0 border-r border-line h-full min-h-0 flex flex-col relative bg-surface">');
    const search = read("app/components/modals/SearchModal.tsx");
    expect(search).not.toContain("EmptyHeaderBand");
    expect(search).toContain('columnHeader: "none"');
    expect(read("app/components/TalkView.tsx")).not.toContain("EmptyHeaderBand");
    expect(read("app/components/ChatList.tsx")).toContain("{newUi && !state.isMobile ? <EmptyHeaderBand /> : (");
    expect(search).toContain('columnHeader: "back"');
    expect(search).toContain('talkOpen ? "flex-shrink-0 border-r border-line" : "flex-1 min-w-0"');
    const home = read("app/HomePage.tsx");
    expect(home).toContain("talkOpen={!!showTalk}");
  });

  it("設定の遷移先と検索結果は＜で右側のカラム自体を閉じる", () => {
    const settings = read("app/components/modals/SettingsModal.tsx");
    // 右側は開いている間だけ描く。閉じている間も最初の画面は380pxのままで、右側は空きになる
    expect(settings).toContain("{stack.length > 1 && (");
    expect(settings).not.toContain("左の項目を選んでください");
    expect(settings).not.toContain('stack.length > 1 ? "w-[380px] flex-shrink-0 border-r border-line" : "flex-1 min-w-0"');
    // 左から選び直しても履歴を積み増さず、「＜」は画面の積み重ねを直接戻す
    expect(settings).toContain("if (stack.length > 1) window.history.replaceState(state, \"\", href());");
    expect(settings).toContain("const columnBack = () => {");
    expect(settings).toContain("back={columnBack} backTo={columnBackTo}");
    const search = read("app/components/modals/SearchModal.tsx");
    expect(search).toContain("{inResults && (");
    expect(search).not.toContain("条件を選んで検索してください");
    expect(search).toContain('<section ref={firstPaneRef} aria-label="検索" style={{ width: condWidth }} className="flex-shrink-0 border-r border-line h-full min-h-0 flex flex-col relative bg-surface">');
    expect(search).not.toContain('inResults || talkOpen ? "w-[380px] flex-shrink-0 border-r border-line" : "flex-1 min-w-0"');
    expect(search).toContain('<SheetHeader title="検索結果" onBack={leaveResults} />');
  });

  it("検索・設定の右側にホームで開いていたチャットを出さない", () => {
    const home = read("app/HomePage.tsx");
    expect(home).toContain("searchTalkRoom === state.selectedSender");
    expect(home).toContain("onOpenChat={setSearchTalkRoom}");
    const search = read("app/components/modals/SearchModal.tsx");
    expect(search).toContain("onOpenChat?.(room)");
  });

  it("ナビバー・タブバーの追随はスクロール量に1対1で、transformだけで動かす", () => {
    const hook = read("app/hooks/useNavProgress.ts");
    expect(hook).not.toContain("Math.exp(");
    expect(hook).not.toContain("follow()");
    expect(hook).toContain("targetRef.current = navProgressOnScroll");
    expect(read("app/HomePage.tsx")).toContain("useNavProgress(drawNavProgress)");
    const css = read("app/globals.css");
    expect(css).toContain("transform: translate3d(0, calc(4.75rem * var(--rm-nav-progress, 0)), 0);");
    expect(css).not.toContain("padding-bottom: calc(5.5rem - 4.75rem");
    expect(css).not.toContain("bottom: calc(5.75rem - 4.75rem");
  });

  it("PC新UIはナビバーに「チャットを作成」を置き、一覧の丸い作成ボタンは出さない。境界は幅を変えられる", () => {
    const nav = read("app/components/NavBar.tsx");
    expect(nav).toContain("<span>チャットを作成</span>");
    expect(nav).toContain('type: "compose_new_chat"');
    const list = read("app/components/ChatList.tsx");
    expect(list).toContain("{showComposeFab && !resizable && (");
    expect(list).toContain("const resizable = newUi && !state.isMobile;");
    expect(list).toContain("<PaneResizer");
    expect(read("app/components/modals/SettingsModal.tsx")).toContain("<PaneResizer");
    expect(read("app/components/modals/SearchModal.tsx").split("<PaneResizer").length).toBe(3);
  });

  it("ヘッダーの無い画面の右隣の画面のヘッダーは共通の形で不透明、幅は3画面で共通（2026-12-23 本人指示）", () => {
    const kit = read("app/components/kit.tsx");
    const back = kit.slice(kit.indexOf('if (nav?.columnHeader === "back")'), kit.indexOf("if (nav?.appHeader)"));
    expect(back).toContain("rm-top-header");
    expect(back).toContain("rm-solid-header");
    expect(back).not.toContain("rm-glass");
    const talk = read("app/components/TalkView.tsx");
    expect(talk).toContain('${newUi && !state.isMobile ? "rm-solid-header" : "rm-glass"}');
    expect(read("app/HomePage.tsx")).toContain("newUi={newUi}");
    const css = read("app/globals.css");
    const solid = css.slice(css.indexOf("@utility rm-solid-header"), css.indexOf("}", css.indexOf("@utility rm-solid-header")));
    expect(solid).toContain("background-color: var(--rm-glass-solid);");
    expect(solid).not.toContain("backdrop-filter");
    for (const f of ["app/components/ChatList.tsx", "app/components/modals/SearchModal.tsx", "app/components/modals/SettingsModal.tsx"]) {
      expect(read(f)).toContain('usePaneWidth("list")');
    }
    expect(read("app/components/modals/SearchModal.tsx")).toContain('usePaneWidth("searchResults")');
  });
});
