"use client";

// 新しいUIのナビゲーションバー（2026-12-18 本人指示。主にXを参考）。
// PCは左端に上からホーム・検索・設定、スマホは下にリキッドグラスの横並び（半透明・ぼかし・丸い浮いた形）。
// 検索・設定はモーダルではなく普通の画面として開き、ナビバーで行き来する（戻るはそのタブの中だけ。タブの最初の画面からはホームへ）。
// スマホではチャット画面でも出し、下へスクロールしたら Safari のツールバーと同じように
// スクロールの動きに追随して少しずつ引っ込める（2026-12-18。進み具合は --rm-nav-progress）
import type { MailAppHook } from "../hooks/useMailApp";
import { menuHistory } from "../lib/menuHistory";
import { navPageMemory } from "../lib/navPageMemory";
import { navTabHistory, navTabStart } from "../lib/navTabHistory";
import type { NavPage } from "../lib/chatListUi";
import { ALL_ACCOUNT_TAB } from "../lib/accountTabs";
import { homeUnreadCount, showsNavUnreadCount } from "../lib/readSync";
import { Badge, Logo } from "./kit";
import { GearIcon, PlusIcon } from "./ui";

const HOME_PATH = "M4 11l8-7 8 7v9a1 1 0 01-1 1h-5v-6h-4v6H5a1 1 0 01-1-1z";
// 選んだタブ：ホームと設定は塗りつぶし、検索は線を太くする（2026-12-19 本人指示）
const HomeIcon = ({ active }: { active: boolean }) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-6 h-6" fill={active ? "currentColor" : "none"} stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d={HOME_PATH} />
  </svg>
);
const SearchIcon = ({ active }: { active: boolean }) => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth={active ? 3.4 : 2} strokeLinecap="round">
    <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" />
  </svg>
);

// ホーム・検索・設定の行き来（ナビバーのボタンと、設定の「ナビゲーションバーを切り替える」の横スライドで同じ。2026-12-19）
export function navPageControls(app: MailAppHook) {
  const { state, actions } = app;
  const modal = state.modal;
  const pageType = modal?.type === "search" || modal?.type === "settings" ? modal.type : null;
  const openPage = (type: "search" | "settings") => {
    if (pageType === type) return;
    // ナビバーで設定へ移るときは、前に離れたときの画面の積み重ねから出す（検索は条件・結果の画面。lib/navPageMemory.ts。2026-12-19 本人指示）。
    // 積むのはタブの最初の画面の記録だけ。中の画面は最初の画面を描き終えてから1画面ずつ積み、← ・ブラウザバックで1画面ずつ戻れるようにする
    // （1度に積むと Safari の戻るスワイプの途中に前のタブ・ホームが見える。lib/navTabHistory.ts の navTabStart。2026-12-20 本人指摘）。
    // 続けて積んだ記録は Chrome などのブラウザの戻るで読み飛ばされることがあり、そのときは useMailApp の popstate が進み直す（mailAppHelpers の skippedSettingsForward）
    const start = navTabStart(type, type === "settings" ? navPageMemory.settingsStack() : null, type === "search" ? navPageMemory.search()?.view ?? null : null);
    const apply = () => actions.setModal(start.modal);
    const hs = window.history.state as { action?: unknown } | null;
    if (pageType && (hs?.action === "modal" || hs?.action === "menu")) {
      // 検索⇄設定の切り替え：戻るはそのタブの中だけにする（2026-12-19 本人指示）。
      // 前のタブが積んだ履歴（中の画面・シート）を最初の記録まで戻し、その記録を移った先のタブの記録に差し替える
      // （タブの最初の画面から戻るとホームへ。lib/navTabHistory.ts）
      const extra = menuHistory.discardAll();
      const inner = modal?.type === "settings" ? Math.max(0, (modal.settingsStack?.length || 1) - 1) : 0;
      navTabHistory.switchTab((modal?.navDepth || 1) - 1 + inner + extra, [start.entry], apply);
      return;
    }
    apply();
    window.history.pushState(start.entry, "", window.location.href);
  };
  const goHome = () => {
    // 検索⇄設定の切り替えで履歴を戻している途中なら、戻り終わったらホームへ（lib/navTabHistory.ts）
    if (navTabHistory.isPending()) { navTabHistory.switchTab(0, [], () => actions.setModal(null)); return; }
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
  const homeActive = !pageType && (!state.isMobile || !state.selectedSender);
  // ホームの未読の数（設定でオンにし、Gmail と既読を同期しているときだけ。「未読」タブのチャットの未読メールの数。2026-12-21 本人指示。lib/readSync.ts）
  const homeUnread = showsNavUnreadCount(state.commonMailSettings, state.uiPrefs)
    ? homeUnreadCount(app.computed.listForChatTab("unread", ALL_ACCOUNT_TAB), r => app.computed.groupedEmails[r] || [], e => actions.ownContextOf(e).isOwn)
    : 0;
  const items = [
    { key: "home", label: "ホーム", icon: <HomeIcon active={homeActive} />, active: homeActive, onClick: goHome, unread: homeUnread },
    { key: "search", label: "検索", icon: <SearchIcon active={pageType === "search"} />, active: pageType === "search", onClick: () => openPage("search"), unread: 0 },
    { key: "settings", label: "設定", icon: <GearIcon filled={pageType === "settings"} />, active: pageType === "settings", onClick: () => openPage("settings"), unread: 0 },
  ] as const;

  // チャットを作成（一覧の丸い＋ボタンと同じ操作。PCの新しいUIでは一覧に丸いボタンを出さず、ここに置く。2026-12-18）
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
            {it.unread > 0 && <Badge count={it.unread} className="ml-auto" />}
          </button>
        ))}
        <button type="button" onClick={openComposeNewChat}
          className="mt-3 h-12 px-3 rounded-full flex items-center justify-center gap-3 text-base font-bold bg-primary hover:bg-primary-strong text-white transition active:scale-95">
          <PlusIcon className="w-5 h-5" />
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
  // Liquid Glass をオフにしたときは、下端に貼り付いた横いっぱいのバー（Xのよう。2026-12-23 本人指示）。引っ込める動きは同じ .rm-nav-bar の transform
  if (state.uiPrefs.navGlass === false) {
    return (
      <nav aria-label="メニュー" aria-hidden={hidden || undefined}
        className={`fixed inset-x-0 bottom-0 z-40 h-14 box-content flex items-stretch cursor-default bg-surface border-t border-line rm-nav-bar ${hidden ? "pointer-events-none invisible" : ""}`}
        style={{ paddingBottom: "env(safe-area-inset-bottom)" }} onClick={(e) => e.stopPropagation()}>
        {items.map(it => (
          <button key={it.key} type="button" aria-label={it.unread > 0 ? `${it.label}、未読${it.unread}件` : it.label} aria-current={it.active ? "page" : undefined} onClick={it.onClick} tabIndex={hidden ? -1 : undefined}
            className={`relative flex-1 flex items-center justify-center transition active:scale-95 ${it.active ? "text-primary" : "text-fg-3"}`}>
            {it.icon}
            {it.unread > 0 && <Badge count={it.unread} className="absolute top-1 left-[calc(50%+0.375rem)]" />}
          </button>
        ))}
      </nav>
    );
  }

  return (
    <div className="fixed left-[6vw] right-[6vw] z-40 h-16 pointer-events-none"
      style={{ bottom: "calc(env(safe-area-inset-bottom) + 0.75rem)" }}>
    <nav aria-label="メニュー" aria-hidden={hidden || undefined}
      className={`absolute inset-y-0 left-[calc(0.75rem-6vw)] right-[calc(0.75rem-6vw)] flex items-stretch p-1.5 cursor-default rm-nav-bar ${hidden ? "pointer-events-none invisible" : "pointer-events-auto"}`}
      onClick={(e) => e.stopPropagation()}>
      <span aria-hidden="true" className="absolute inset-0 rounded-full rm-glass border border-line" />
      {items.map(it => (
        <button key={it.key} type="button" aria-label={it.unread > 0 ? `${it.label}、未読${it.unread}件` : it.label} aria-current={it.active ? "page" : undefined} onClick={it.onClick} tabIndex={hidden ? -1 : undefined}
          className={`relative flex-1 rounded-full flex items-center justify-center transition active:scale-95`}>
          <span className="text-white">{it.icon}</span>
          {/* 未読の数はアイコンの右上に重ねる（ボタンが relative） */}
          {it.unread > 0 && <Badge count={it.unread} className="absolute top-1 left-[calc(50%+0.375rem)]" />}
        </button>
      ))}
    </nav>
    </div>
  );
}
