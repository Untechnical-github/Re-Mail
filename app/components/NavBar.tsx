"use client";

// 新しいUIのナビゲーションバー（2026-12-18 本人指示。主にXを参考）。
// PCは左端に上からホーム・検索・設定、スマホは下にリキッドグラスの横並び（半透明・ぼかし・丸い浮いた形）。
// 検索・設定はモーダルではなく普通の画面として開き、ナビバーで行き来する（戻るで前の画面へ）。
// スマホではチャット画面でも出し、下へスクロールしたら Safari のツールバーと同じように
// スクロールの動きに追随して少しずつ引っ込める（2026-12-18。進み具合は --rm-nav-progress）
import type { MailAppHook } from "../hooks/useMailApp";
import { menuHistory } from "../lib/menuHistory";
import type { NavPage } from "../lib/chatListUi";
import { Logo } from "./kit";
import { EditIcon } from "./ui";

const HOME_PATH = "M4 11l8-7 8 7v9a1 1 0 01-1 1h-5v-6h-4v6H5a1 1 0 01-1-1z";
const HomeIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={HOME_PATH} />
  </svg>
);
const SearchIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" />
  </svg>
);
const SETTINGS_PATH =
  "M11.078 2.25c-.917 0-1.699.663-1.85 1.567L9.05 4.889c-.02.12-.115.26-.297.348a7.493 7.493 0 00-.986.57c-.166.115-.334.126-.45.083L6.3 5.508a1.875 1.875 0 00-2.282.819l-.922 1.597a1.875 1.875 0 00.432 2.385l.84.692c.095.078.17.229.154.43a7.598 7.598 0 000 1.139c.015.2-.059.352-.153.43l-.841.692a1.875 1.875 0 00-.432 2.385l.922 1.597a1.875 1.875 0 002.282.818l1.019-.382c.115-.043.283-.031.45.082.312.214.641.405.985.57.182.088.277.228.297.35l.178 1.071c.151.904.933 1.567 1.85 1.567h1.844c.916 0 1.699-.663 1.85-1.567l.178-1.072c.02-.12.114-.26.297-.349.344-.165.673-.356.985-.57.167-.114.335-.125.45-.082l1.02.382a1.875 1.875 0 002.28-.819l.923-1.597a1.875 1.875 0 00-.432-2.385l-.84-.692c-.095-.078-.17-.229-.154-.43a7.614 7.614 0 000-1.139c-.016-.2.059-.352.153-.43l.84-.692c.708-.582.891-1.59.433-2.385l-.922-1.597a1.875 1.875 0 00-2.282-.818l-1.02.382c-.114.043-.282.031-.449-.083a7.49 7.49 0 00-.985-.57c-.183-.087-.277-.227-.297-.348l-.179-1.072a1.875 1.875 0 00-1.85-1.567h-1.843ZM12 15.75a3.75 3.75 0 100-7.5 3.75 3.75 0 000 7.5Z";
// 歯車（トークの「その他」メニュー・一覧ヘッダーの設定と同じ形）
const SettingsIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-6 h-6" fill="currentColor">
    <path fillRule="evenodd" d={SETTINGS_PATH} clipRule="evenodd" />
  </svg>
);

// スマホのナビバーの切り抜き：ガラスの層にホーム・検索・設定の形を3つの穴として開け、穴から背景が透けて見える（2026-12-19 本人指示）。
// 見た目のアイコンは同じ形の SVG（上のアイコン）を透明にして、押す範囲と読み上げだけに使う。
// ボタンは p-1.5 の内側を3等分するので、アイコンの中心は幅の 1/6・1/2・5/6 から 4px・0・-4px ずれる
const maskSvg = (body: string) => `url("data:image/svg+xml,${encodeURIComponent(`<svg xmlns='http://www.w3.org/2000/svg' viewBox='0 0 24 24'>${body}</svg>`)}")`;
const NAV_HOLE_MASK = {
  maskImage: [
    maskSvg(`<path d='${HOME_PATH}' fill='none' stroke='black' stroke-width='2' stroke-linecap='round' stroke-linejoin='round'/>`),
    maskSvg("<circle cx='11' cy='11' r='7' fill='none' stroke='black' stroke-width='2'/><path d='M20 20l-3.5-3.5' fill='none' stroke='black' stroke-width='2' stroke-linecap='round'/>"),
    maskSvg(`<path fill-rule='evenodd' d='${SETTINGS_PATH}'/>`),
    "linear-gradient(#000,#000)",
  ].join(","),
  maskSize: "24px 24px, 24px 24px, 24px 24px, 100% 100%",
  maskPosition: "calc(100% / 6 + 4px - 12px) 50%, calc(50% - 12px) 50%, calc(100% * 5 / 6 - 4px - 12px) 50%, 0 0",
  maskRepeat: "no-repeat",
  maskComposite: "exclude",
  WebkitMaskComposite: "xor",
} as const;

// ホーム・検索・設定の行き来（ナビバーのボタンと、設定の「ナビゲーションバーを切り替える」の横スライドで同じ。2026-12-19）
export function navPageControls(app: MailAppHook) {
  const { state, actions } = app;
  const modal = state.modal;
  const pageType = modal?.type === "search" || modal?.type === "settings" ? modal.type : null;
  const openPage = (type: "search" | "settings") => {
    if (pageType === type) return;
    // 検索⇄設定の切り替えも履歴に積む（戻るで前の画面へ。modalAfterPop）。
    // 設定から検索へ移るときは設定の画面の積み重ねを持っていき、戻ったら続きから出す
    actions.setModal({
      type, targetMode: "all_chats", targets: [],
      ...(type === "search" && modal?.type === "settings" && modal.settingsStack ? { settingsStack: modal.settingsStack } : {}),
      navDepth: pageType ? (modal?.navDepth || 1) + 1 : 1,
    });
    window.history.pushState({ action: "modal", page: type, ...(type === "settings" ? { settingsDepth: 0 } : {}) }, "", window.location.href);
  };
  const goHome = () => {
    if (pageType) {
      // 検索・設定の画面からホームへ。積んだ履歴（切り替え・設定の中の画面・選択シート）を余さず戻す
      const extra = menuHistory.discardAll();
      const inner = modal?.type === "settings" ? Math.max(0, (modal.settingsStack?.length || 1) - 1) : 0;
      const steps = (modal?.navDepth || 1) + inner + extra;
      actions.setModal(null);
      const hs = window.history.state as { action?: unknown } | null;
      if (hs?.action === "modal" || hs?.action === "menu") window.history.go(-steps);
      return;
    }
    // 一覧へ戻る。スマホでメッセージ画面を開いているときは、選択モード・検索バー・履歴の重なりがあっても1回で一覧へ。
    // PCで開いているチャットはそのまま（左に一覧が出ているため）。選択モードだけなら選択をやめる
    if (state.isMobile && state.selectedSender) actions.backToChatList();
    else if (state.selectionMode !== "none") actions.safeBack();
  };
  const current: NavPage = pageType ?? "home";
  const go = (page: NavPage) => { if (page === "home") goHome(); else openPage(page); };
  return { pageType, current, openPage, goHome, go };
}

export function NavBar({ app, hidden = false }: { app: MailAppHook; hidden?: boolean }) {
  const { state, actions } = app;
  const { pageType, openPage, goHome } = navPageControls(app);
  const items = [
    { key: "home", label: "ホーム", icon: <HomeIcon />, active: !pageType && (!state.isMobile || !state.selectedSender), onClick: goHome },
    { key: "search", label: "検索", icon: <SearchIcon />, active: pageType === "search", onClick: () => openPage("search") },
    { key: "settings", label: "設定", icon: <SettingsIcon />, active: pageType === "settings", onClick: () => openPage("settings") },
  ] as const;

  // チャットを作成（一覧の丸い鉛筆ボタンと同じ操作。PCの新しいUIでは一覧に丸いボタンを出さず、ここに置く。2026-12-18）
  const openComposeNewChat = () => {
    actions.setModal({ type: "compose_new_chat", targetMode: "current_chat", targets: [] });
    window.history.pushState({ action: "modal" }, "", window.location.href);
  };

  if (!state.isMobile) {
    // PC：左端の縦のバー。アイコンの右にホーム・検索・設定の文字を出す（2026-12-18 本人指示）。
    // 幅の分はメッセージ画面（トーク）から削る（一覧の幅380pxは維持）
    return (
      <nav aria-label="メニュー" className="w-[220px] flex-shrink-0 h-full bg-surface border-r border-line flex flex-col cursor-default" onClick={(e) => e.stopPropagation()}>
        {/* ロゴはナビゲーションバーの上端に置く。ロゴとナビゲーションバーの間に境界線は引かない（2026-12-18） */}
        <div className="h-14 w-full flex-shrink-0 flex items-center px-5"><Logo className="text-[1.75rem] leading-none" /></div>
        <div className="flex flex-col px-3 pt-2 gap-1">
        {items.map(it => (
          <button key={it.key} type="button" aria-current={it.active ? "page" : undefined} onClick={it.onClick}
            className={`h-12 px-3 rounded-full flex items-center gap-4 text-base transition ${it.active ? "bg-primary/20 text-primary font-bold" : "text-fg-3 hover:bg-hover hover:text-fg"}`}>
            {it.icon}
            <span>{it.label}</span>
          </button>
        ))}
        <button type="button" onClick={openComposeNewChat}
          className="mt-3 h-12 px-3 rounded-full flex items-center justify-center gap-3 text-base font-bold bg-primary hover:bg-primary-strong text-white transition active:scale-95">
          <EditIcon className="w-5 h-5" />
          <span>チャットを作成</span>
        </button>
        </div>
      </nav>
    );
  }

  // スマホ：下のリキッドグラスの横並び。fixed の下端は今見えている表示領域の下端（Safari・Chromeの下部バーの上）なので、
  // 下部バーの分を足さない（足すと二重に持ち上がって画面の真ん中に浮く。2026-12-18 実機）。
  // セーフエリアはホーム画面に追加したとき（下部バーが無い）の分だけ効く。
  // チャット画面でも出す（ホームで一覧へ戻る。2026-12-18）。
  // 下へスクロールしたら Safari のツールバーと同じように、スクロールの動きに追随して少しずつ引っ込む
  // （globals.css の .rm-nav-bar が --rm-nav-progress の分だけ下へずらす。半端な位置では止まらず、
  // スクロールが止まったら HomePage が近いほうへ寄せる）。全部引っ込んだら visibility でも消し、
  // ツールバーが引っ込んで見える範囲が広がっても上端や影が見えないようにする。
  // Safari（iOS 26）は、ツールバーが縮む・広がるたびに表示領域の下端の中央（下端から4px）にある fixed／sticky の要素を探し、
  // 幅が表示領域の90%以上ならその背景（ぼかしなら周りの色）をツールバー周辺に広げて、次にツールバーが動くまで残す。
  // 引っ込む途中のナビバーは下端をまたぐので、そこで拾われると一覧を覆う帯が残っていた（2026-12-18 実機）。
  // そこで fixed の要素は位置決めだけの幅88%の枠（押せない・背景なし・動かない）にし、見た目のナビバーは
  // その中の絶対配置で左右へはみ出させて今までと同じ幅に描く。Safari は幅が足りない fixed の要素を
  // ツールバーの色の元にしないので、ナビバーが下端をまたいでも帯ができない。
  // ガラスの背景・ぼかし・影も内側の絶対配置の層に置く
  return (
    <div className="fixed left-[6vw] right-[6vw] z-40 h-16 pointer-events-none"
      style={{ bottom: "calc(env(safe-area-inset-bottom) + 0.75rem)" }}>
    <nav aria-label="メニュー" aria-hidden={hidden || undefined}
      className={`absolute inset-y-0 left-[calc(0.75rem-6vw)] right-[calc(0.75rem-6vw)] flex items-stretch p-1.5 cursor-default rm-nav-bar ${hidden ? "pointer-events-none invisible" : "pointer-events-auto"}`}
      onClick={(e) => e.stopPropagation()}>
      <span aria-hidden="true" className="absolute inset-0 rounded-full rm-glass border border-line" style={NAV_HOLE_MASK} />
      {items.map(it => (
        <button key={it.key} type="button" aria-label={it.label} aria-current={it.active ? "page" : undefined} onClick={it.onClick} tabIndex={hidden ? -1 : undefined}
          className={`relative flex-1 rounded-full flex items-center justify-center transition active:scale-95 ${it.active ? "bg-hover" : ""}`}>
          <span className="opacity-0">{it.icon}</span>
        </button>
      ))}
    </nav>
    </div>
  );
}
