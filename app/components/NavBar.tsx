"use client";

// 新しいUIのナビゲーションバー（2026-12-18 本人指示。主にXを参考）。
// PCは左端に上からホーム・検索・設定、スマホは下にリキッドグラスの横並び（半透明・ぼかし・丸い浮いた形）。
// スマホでチャットを開いている間は出さない（入力欄と重なるため。戻るボタンで一覧へ戻れる）
import type { MailAppHook } from "../hooks/useMailApp";

const HomeIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <path d="M4 11l8-7 8 7v9a1 1 0 01-1 1h-5v-6h-4v6H5a1 1 0 01-1-1z" />
  </svg>
);
const SearchIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
    <circle cx="11" cy="11" r="7" /><path d="M20 20l-3.5-3.5" />
  </svg>
);
const SettingsIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
    <circle cx="12" cy="12" r="3.2" />
    <path d="M12 2.8v3M12 18.2v3M2.8 12h3M18.2 12h3M5.5 5.5l2.1 2.1M16.4 16.4l2.1 2.1M18.5 5.5l-2.1 2.1M7.6 16.4l-2.1 2.1" />
  </svg>
);

export function NavBar({ app }: { app: MailAppHook }) {
  const { state, actions } = app;
  const modalType = state.modal?.type;
  const openModal = (type: "search" | "settings") => {
    actions.setModal({ type, targetMode: "all_chats", targets: [] });
    window.history.pushState({ action: "modal" }, "", window.location.href);
  };
  const goHome = () => {
    // 一覧へ戻る。選択モード中なら選択をやめる。PCで開いているチャットはそのまま（左に一覧が出ているため）
    if (state.selectionMode !== "none") actions.safeBack();
    else if (state.isMobile && state.selectedSender) actions.safeBack();
  };
  const items = [
    { key: "home", label: "ホーム", icon: <HomeIcon />, active: !modalType && (!state.isMobile || !state.selectedSender), onClick: goHome },
    { key: "search", label: "検索", icon: <SearchIcon />, active: modalType === "search", onClick: () => openModal("search") },
    { key: "settings", label: "設定", icon: <SettingsIcon />, active: modalType === "settings", onClick: () => openModal("settings") },
  ] as const;

  if (!state.isMobile) {
    // PC：左端の縦のバー。幅の分はメッセージ画面（トーク）から削る（一覧の幅380pxは維持）
    return (
      <nav aria-label="メニュー" className="w-[72px] flex-shrink-0 h-full bg-surface border-r border-line flex flex-col items-center pt-3 gap-1 cursor-default" onClick={(e) => e.stopPropagation()}>
        {items.map(it => (
          <button key={it.key} type="button" aria-label={it.label} title={it.label} aria-current={it.active ? "page" : undefined} onClick={it.onClick}
            className={`w-12 h-12 rounded-full flex items-center justify-center transition ${it.active ? "bg-primary/20 text-primary" : "text-fg-3 hover:bg-hover hover:text-fg"}`}>
            {it.icon}
          </button>
        ))}
      </nav>
    );
  }

  // スマホ：下のリキッドグラスの横並び。Safari・Chromeの下部バーとかぶらないよう、
  // ブラウザの下部バーの分（--rm-browser-bottom）とセーフエリアの分だけ上に置く
  if (state.selectedSender) return null;
  return (
    <nav aria-label="メニュー"
      className="fixed left-3 right-3 z-40 h-16 rounded-full bg-glass backdrop-blur-2xl backdrop-saturate-150 border border-line shadow-pop flex items-stretch p-1.5 cursor-default"
      style={{ bottom: "calc(var(--rm-browser-bottom) + env(safe-area-inset-bottom) + 0.75rem)" }}
      onClick={(e) => e.stopPropagation()}>
      {items.map(it => (
        <button key={it.key} type="button" aria-label={it.label} aria-current={it.active ? "page" : undefined} onClick={it.onClick}
          className={`flex-1 rounded-full flex items-center justify-center transition active:scale-95 ${it.active ? "bg-hover text-fg" : "text-fg-3"}`}>
          {it.icon}
        </button>
      ))}
    </nav>
  );
}
