import { useContext, useEffect, useLayoutEffect, useRef, useState } from "react";
import { flushSync } from "react-dom";
import type { FilterStep, SettingsPage } from "../../types/mail";
import { navPageMemory } from "../../lib/navPageMemory";
import { menuHistory } from "../../lib/menuHistory";
import { settingsDepthOf } from "../../lib/mailAppHelpers";
import { afterPaint, nextSettingsStage } from "../../lib/navTabHistory";
import { NOTIFY_STATUS_TEXT, type NotifyStatus } from "../../lib/notifyClient";
import { SEND_UNDO_CHOICES } from "../../lib/sendUndo";
import type { MailAppHook } from "../../hooks/useMailApp";
import { ROLE_HINTS } from "../../lib/composeRecipients";
import { senderChoiceKey } from "../../lib/ownAddresses";
import { accountTabLabel } from "./shared";
import { LOGOUT_ALL_CONFIRM } from "./AccountMenuModal";
import { GmailAccountSettings, SendAsPage, VacationPage } from "./GmailAccountSettings";
import { Button, RowIcon, SelectRow, SettingsGroup, SettingsRow, Sheet, SheetNavContext, SheetPage, ToggleRow } from "../kit";
import { WarningIcon } from "../ui";
import { useUiVariant } from "../../hooks/useUiVariant";
import { PaneResizer } from "../PaneResizer";
import { usePaneWidth } from "../../hooks/usePaneWidth";
import { useScrollHide } from "../../hooks/useScrollHide";
import { useNavSwipe } from "../../hooks/useNavSwipe";
import { useWheelSlide } from "../../hooks/useWheelSlide";
import { AddressTabSettings, KindTabSettings, TabSettings } from "./TabSettings";
import { FilterTool } from "./FilterTool";
import { AliasSettings, LabelSettings } from "./LabelAliasSettings";
import { ContactGroupSettings } from "./ContactGroupSettings";
import { BOX_LABELS, BOX_DISPLAY_LABELS, BOX_DISPLAY_MODES, BOX_DISPLAY_SETTING_KEY, DISPLAY_BOX_KEYS, boxDisplayMode } from "../../lib/visibleBoxes";
import { ResetSelect } from "./ResetSelect";
import { MAIL_BODY_MODE_CHOICES, SEARCH_TAP_ACTION_CHOICES, mailBodyModeOf, searchTapActionOf, type MailBodyMode, type SearchTapAction } from "../../lib/syncedSettings";
import { CHAT_SORT_CHOICES, THEME_CHOICES, FONT_SIZE_CHOICES, LANGUAGE_CHOICES, DEFAULT_LANGUAGE, DEFAULT_MSG_SWIPE, MSG_SWIPE_ACTION_CHOICES, TALK_SWIPE_CHOICES, effectiveSwipeMode, type ChatSort, type Theme, type FontSize, type Language, type MsgSwipeAction, type TalkSwipe } from "../../lib/uiPrefs";
import { talkBandsOf, talkScrollHideOf } from "../../lib/talkBands";
import { MAIL_META_CHOICES, mailMetaPicked, mailMetaToggle } from "../../lib/mailMeta";
import { labelTabDisplayName } from "../../lib/labelTabs";
import { READ_TIMING_CHOICES, UNREAD_STYLE_CHOICES, isReadSyncOn, readTimingOf, readTimingSettings, type ReadTiming, talkUnreadStylePicked, talkUnreadStyleToggle, unreadStylePicked, unreadStyleToggle } from "../../lib/readSync";

// 設定（README §14.6）：iOS 風のグループ化リストを、1つのシートの中で画面が進む形で出す。最初の画面（root）から「アカウント」「通知」「ホーム」「メッセージ」「検索」「共通」に入り（リセットは最後に単独。2026-12-21 に画面の動きで分け直し、21:55 の本人指示で「送信」はメッセージの中へ移した）、アカウントごとの画面から「ラベル」「エイリアス」、フィルターはアカウントごとの画面の中に入り、
// フィルター・タブの編集・リセットも、この中の画面（以前は別のモーダル。2026-12-15 に組み込んだ）。
// アーカイブ・迷惑メール・ゴミ箱のリストは 2026-12-17 に廃止（場所タブと検索が代わり）。
// 開いている画面の積み重ねは modal.settingsStack（types/mail.ts の SettingsPage）。1画面進むごとにブラウザの履歴を1つ積み（{ action: "modal", settingsDepth }）、
// ← はブラウザの戻ると同じ（history.back()。popstate で useMailApp の modalAfterPop が積み重ねを戻った先の深さに揃える）。
// × は設定全体を閉じる（設定を開く前の履歴まで一度に戻る。開いている選択シートの履歴も含める。未保存の編集は捨てる）
const ROOT: SettingsPage = { page: "root" };
export function SettingsModal({ app, page = false, legacy = false, navHidden = false, onShowBars }: { app: MailAppHook; page?: boolean; legacy?: boolean; navHidden?: boolean; onShowBars?: () => void }) {
  const modal = app.state.modal;
  // スマホの新しいUIでは、設定の中の画面へ進む／戻るたびに上端から出す（本文の枠は画面が替わっても使い回されるので、前の画面の位置を残さない。
  // ナビバーで戻ったときの位置は、このあと HomePage が lib/navPageMemory.ts で戻す）。隠したヘッダー・ナビバーも出し直す（上端ではスクロールで出せないため）
  const stackKey = modal?.type === "settings" ? (modal.settingsStack || []).map(p => p.page).join("/") : "";
  const pageBoxRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!page || legacy || !app.state.isMobile || modal?.type !== "settings") return;
    pageBoxRef.current?.querySelectorAll<HTMLElement>("[data-nav-scroll]").forEach(el => { el.scrollTop = 0; });
    onShowBars?.();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 画面の積み重ねが変わったときだけ
  }, [page, legacy, app.state.isMobile, stackKey]);
  // PCの新しいUIの境界ドラッグで変える横幅（この端末だけ。2026-12-18）
  const [paneWidth, setPaneWidth] = usePaneWidth("list");
  // 設定の「横スライドの動作」でナビゲーションバーを選んだとき、横スライドでホーム・検索・設定を行き来する（新しいUIだけ。2026-12-19）
  const navSwipeOn = page && !legacy && effectiveSwipeMode(app.state.uiPrefs.swipeTabs, true) === "nav";
  const navSwipe = useNavSwipe(app, navSwipeOn);
  // PC でマウスがあれば、ヘッダーの無い最初の画面の上でのトラックパッドの2本指の横スライドでも行き来する（ほかの画面の上ではブラウザのジェスチャー。useWheelSlide.ts。2026-12-21）
  const firstPaneRef = useWheelSlide(navSwipeOn && !app.state.isMobile && app.state.hasMouse, navSwipe.slide);
  const navSwipeHandlers = { onTouchStart: navSwipe.onTouchStart, onTouchMove: navSwipe.onTouchMove, onTouchEnd: () => { navSwipe.onTouchEnd(); }, onTouchCancel: navSwipe.onTouchCancel };
  // 画面を閉じるとき（ナビバーでホーム・検索へ移るなど）、開いていた画面の積み重ねとスクロール位置を覚え、
  // ナビバーで設定へ戻ったら同じ画面・位置から出す（新しいUIだけ。lib/navPageMemory.ts。2026-12-19 本人指示）。
  // 閉じる前の DOM が残っているうちに読むため layout effect の後始末で
  const navSaveRef = useRef<(() => void) | null>(null);
  useLayoutEffect(() => {
    navSaveRef.current = page && !legacy && modal?.type === "settings" ? () => {
      navPageMemory.saveSettingsStack([...(modal.settingsStack || []), ...(modal.settingsPending || [])]);
      navPageMemory.captureScroll("settings", false);
    } : null;
  });
  useLayoutEffect(() => () => { navSaveRef.current?.(); }, []);
  // ナビバーで深い画面から出し直すときは、今の画面を描き終えてから次の画面の記録を積んで進む（1画面ずつ。lib/navTabHistory.ts。2026-12-20）。
  // 描く前に積むと、Safari の戻るスワイプの途中に出る絵が戻った先の画面と違う（ホーム・前のタブが見える）。
  // 戻る・別の画面へ進むなどで残りが消えたら（settingsPending が変わったら）取り消す
  const settingsPending = modal?.type === "settings" ? modal.settingsPending : undefined;
  const modalRef = useRef(modal);
  useLayoutEffect(() => { modalRef.current = modal; });
  useEffect(() => {
    if (!settingsPending || settingsPending.length === 0) return;
    return afterPaint(() => {
      const step = nextSettingsStage(modalRef.current);
      if (!step) return;
      window.history.pushState(step.state, "", window.location.href);
      // 次の画面の位置の復元（HomePage）を描く前に済ませる（同期の描画では effect も描く前に走る）
      flushSync(() => app.actions.setModal(step.modal));
    });
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 残りの画面が変わったときだけ
  }, [settingsPending]);
  if (modal?.type !== "settings") return null;
  const stack: SettingsPage[] = modal.settingsStack && modal.settingsStack.length > 0 ? modal.settingsStack : [ROOT];
  const href = () => window.location.href;
  const setStack = (next: SettingsPage[]) => app.actions.setModal({ ...modal, settingsStack: next, settingsPending: undefined });
  const push = (page: SettingsPage) => {
    const next = [...stack, page];
    setStack(next);
    window.history.pushState({ action: "modal", page: "settings", settingsDepth: next.length - 1, ...(modal.historySid ? { sid: modal.historySid } : {}) }, "", href());
  };
  const replace = (page: SettingsPage) => {
    const next = [...stack.slice(0, -1), page];
    setStack(next);
    window.history.replaceState({ action: "modal", page: "settings", settingsDepth: next.length - 1, ...(modal.historySid ? { sid: modal.historySid } : {}) }, "", href());
  };
  // 履歴が画面の積み重ねと合っているときだけ履歴で戻る。合っていない（復元直後・履歴が切れた等）ときは
  // 履歴任せにせず画面の積み重ねを直接戻す（履歴任せだと ←・× で閉じられなくなる）
  const historyMatches = () => settingsDepthOf(window.history.state) === stack.length - 1
    && (!modal.historySid || (window.history.state as { sid?: unknown } | null)?.sid === modal.historySid);
  const back = () => {
    if (historyMatches()) window.history.back();
    else if (stack.length > 1) setStack(stack.slice(0, -1));
    else app.actions.setModal(null);
  };
  // 積み重ねの index の画面まで戻る（フィルターを保存したら一覧へ、など。一度に戻るので popstate は1回）
  const backTo = (index: number) => {
    const n = stack.length - 1 - index;
    if (n <= 0) return;
    if (historyMatches()) window.history.go(-n);
    else setStack(stack.slice(0, index + 1));
  };
  const closeAll = () => {
    const extra = menuHistory.discardAll();
    // 先に画面を閉じる。履歴を戻す先が無くても・古い履歴に着いても、閉じたままになる
    app.actions.setModal(null);
    if (extra > 0 || settingsDepthOf(window.history.state) >= 0) window.history.go(-(stack.length + extra));
  };
  const pages = <SettingsPages app={app} stack={stack} push={push} replace={replace} back={back} backTo={backTo} />;
  // スマホの設定の画面（新しいUI・もともとのUIとも）は、見出し・保存ボタン等を枠に浮かせ、中身は枠の中でスクロールしてその裏に潜り込む
  // （floatBars。2026-12-22 本人指示で文書スクロールをやめた）。保存ボタン等の上下は HomePage の --rm-nav-progress と globals.css の .rm-sticky-footer で行う
  // legacy はもともとのUI：独立した画面だがナビバーは無いので、1列で × を出し、カラムにしない（2026-12-19）
  const navPage = page && !legacy;
  const floatBars = page && app.state.isMobile;
  void navHidden;
  // PCの新しいUI：設定の最初の画面はナビゲーションバーの右隣（380px。ヘッダーも「＜」も出さない）に置き、
  // ＞で開いた次の画面はその右側に開いて右端まで広げる（アカウント・タブもほかの画面と同じ大きさ。2026-12-18）。
  // 左の最初の画面から別の項目を選んだら、右側はその画面に置き換わる。深い画面は右側の中で進み、「＜」で1つずつ戻って最後は右側の画面を閉じる
  const column = navPage && !app.state.isMobile;
  const rootPush = (next: SettingsPage) => {
    setStack([ROOT, next]);
    const state = { action: "modal", page: "settings", settingsDepth: 1, ...(modal.historySid ? { sid: modal.historySid } : {}) };
    // 右側が開いている間に左から選び直したら、履歴を積み増さず今の履歴を置き換える。
    // 積み増すと、戻った先の深さが画面の積み重ねと合わず「＜」を押しても画面が変わらない回が出る
    if (stack.length > 1) window.history.replaceState(state, "", href());
    else window.history.pushState(state, "", href());
  };
  // PCのカラムでは「＜」で画面の積み重ねを直接戻す（履歴任せにすると、左から選び直したあとに
  // 深さの合わない履歴を消費するだけで閉じられない）。今の履歴の深さも合わせて置き換える。
  // 最後まで戻ったら右側のカラム自体を閉じる（下の stack.length > 1 の描画）
  const columnBack = () => {
    if (stack.length <= 1) return;
    const next = stack.slice(0, -1);
    setStack(next);
    window.history.replaceState({ action: "modal", page: "settings", settingsDepth: next.length - 1, ...(modal.historySid ? { sid: modal.historySid } : {}) }, "", href());
  };
  const columnBackTo = (index: number) => {
    if (index < 0 || index >= stack.length - 1) return;
    setStack(stack.slice(0, index + 1));
    window.history.replaceState({ action: "modal", page: "settings", settingsDepth: index, ...(modal.historySid ? { sid: modal.historySid } : {}) }, "", href());
  };
  const columnPages = <SettingsPages app={app} stack={stack} push={push} replace={replace} back={columnBack} backTo={columnBackTo} />;
  return (
    <SheetNavContext.Provider value={{ closeAll, page: navPage, legacyPage: page && legacy, appHeader: floatBars, floatBars }}>
      {column ? (
        <div className="flex flex-1 h-full min-w-0 bg-app" onClick={(e) => e.stopPropagation()} {...navSwipeHandlers}>
          {/* 最初の画面は右側が閉じている間も380pxのまま。右側の画面が開いたときだけ右端まで広げる */}
          <section ref={firstPaneRef} aria-label="設定" style={{ width: paneWidth }} className="flex-shrink-0 border-r border-line h-full min-h-0 flex flex-col relative bg-surface">
            <SheetNavContext.Provider value={{ closeAll, page: navPage, columnHeader: "none" }}>
              <SettingsPages app={app} stack={[ROOT]} push={rootPush} replace={replace} back={columnBack} backTo={columnBackTo} />
            </SheetNavContext.Provider>
            {stack.length > 1 && <PaneResizer width={paneWidth} onChange={setPaneWidth} label="設定の最初の画面と遷移先の境界" />}
          </section>
          {stack.length > 1 && (
            <section className="flex-1 min-w-0 h-full min-h-0 flex flex-col relative">
              <SheetNavContext.Provider value={{ closeAll, page: navPage, columnHeader: "back" }}>
                {columnPages}
              </SheetNavContext.Provider>
            </section>
          )}
        </div>
      ) : page ? (
        // 新しいUI：モーダルではなく普通の画面（× は無く、ナビバーと ← で行き来する。2026-12-18）。
        // スマホはナビゲーションバーとブラウザの下部バーの分のスペースを下に確保する
        <div className="flex-1 min-w-0 flex justify-center bg-app h-full" onClick={(e) => e.stopPropagation()} {...navSwipeHandlers}>
          <div ref={pageBoxRef} className="w-full max-w-2xl flex flex-col relative h-full min-h-0">{pages}</div>
        </div>
      ) : (
        <Sheet page onClose={closeAll} label="設定" className="sm:max-w-lg">{pages}</Sheet>
      )}
    </SheetNavContext.Provider>
  );
}

function SettingsPages({ app, stack, push, replace, back, backTo }: {
  app: MailAppHook; stack: SettingsPage[]; push: (p: SettingsPage) => void; replace: (p: SettingsPage) => void; back: () => void; backTo: (index: number) => void;
}) {
  const me = app.auth?.session?.user?.email || "";
  const accounts = [me, ...((app.state.linkedAccounts as string[]) || [])].filter(Boolean);
  const profiles = app.state.linkedAccountProfiles as Record<string, { name?: string; picture?: string }>;
  const profileOf = (a: string) => a === me ? { name: app.auth?.session?.user?.name || undefined, picture: app.auth?.session?.user?.image || undefined } : profiles?.[a];
  const avatarSrc = (a: string) => profileOf(a)?.picture || `/api/avatar?name=${encodeURIComponent(profileOf(a)?.name || a)}`;
  const top = stack[stack.length - 1];
  // アカウント画面で「ログアウト」を押したアカウント（確認を出している間だけ）
  const [logoutConfirm, setLogoutConfirm] = useState<string | null>(null);
  const reauth = (app.state.reauthNeededAccounts as string[]) || [];
  const onBack = stack.length > 1 ? back : undefined;
  // PC の新しいUIの最初の画面（ヘッダーなし）だけ、一覧を縦横とも中央に寄せる（2026-12-18 本人指示）
  const centered = useContext(SheetNavContext)?.columnHeader === "none";
  // ログアウトしたアカウントの画面を開いたままにしない（最初の画面を出す）。
  // 廃止した画面（アーカイブ・迷惑メール・ゴミ箱のリスト、自分のアドレス、タブの一覧画面、メッセージへ移した「送信」）を開いたまま復元されたときも同じ
  // ラベル・エイリアスをアカウントごとの画面へ移す前（2026-12-20）の、アカウントの無い画面が復元されたときも同じ
  const gone = ("account" in top && !accounts.includes(top.account)) || ["archive", "spam", "trash", "ownAddresses", "tabEdit", "display", "operation", "tabs", "send"].includes(top.page as string)
    || ((top.page === "labels" || top.page === "aliases") && !("account" in top));

  if (!gone && top.page === "filter") {
    const steps = stack.filter((p): p is { page: "filter"; account: string; step: FilterStep } => p.page === "filter").map(p => p.step);
    const listIndex = stack.findIndex(p => p.page === "filter" && p.step === "list");
    return <FilterTool key={top.account} app={app} account={top.account} steps={steps} nav={{
      push: (step) => push({ page: "filter", account: top.account, step }), replace: (step) => replace({ page: "filter", account: top.account, step }), back,
      backToList: () => backTo(listIndex),
    }} />;
  }
  if (!gone && top.page === "sendAs") return <SendAsPage key={top.account} app={app} account={top.account} onBack={back} />;
  if (!gone && top.page === "vacation") return <VacationPage key={top.account} app={app} account={top.account} onBack={back} />;
  if (top.page === "reset") return <ResetSelect app={app} onBack={back} />;
  if (!gone && top.page === "home") return <SheetPage title="ホーム" onBack={onBack}><HomeSettings app={app} onAddressTabs={() => push({ page: "addressTabs" })} onKindTabs={() => push({ page: "kindTabs" })} /></SheetPage>;
  if (!gone && top.page === "message") return <SheetPage title="チャット" onBack={onBack}><MessageSettings app={app} onSenders={() => push({ page: "senders" })} /></SheetPage>;
  if (!gone && top.page === "search") return <SheetPage title="検索" onBack={onBack}><SearchSettings app={app} /></SheetPage>;
  // 差出人に表示するアドレス（2026-12-21 本人指示で「送信」の中の「差出人」を選んだら出す画面にした。「送信」の欄はメッセージの中。保存の形は変えていない）
  if (!gone && top.page === "senders") return <SheetPage title="差出人" onBack={onBack}><SenderSettings app={app} accounts={accounts} nameOf={(a) => profileOf(a)?.name} avatarSrc={avatarSrc} /></SheetPage>;
  if (!gone && top.page === "common") return <SheetPage title="共通" onBack={onBack}><CommonSettings app={app} /></SheetPage>;
  if (!gone && top.page === "addressTabs") return <SheetPage title="上段のタブバー" onBack={onBack}><AddressTabSettings app={app} /></SheetPage>;
  // 種類のタブは右下の＋ボタン（フィルターと同じ位置）の分、下に余白を取る
  if (!gone && top.page === "kindTabs") return <SheetPage title="下段のタブバー" onBack={onBack} bodyClassName="px-4 pt-2 pb-24"><KindTabSettings app={app} /></SheetPage>;
  if (!gone && top.page === "notifications") return <SheetPage title="通知" onBack={onBack}><NotificationSettings app={app} accounts={accounts} nameOf={(a) => profileOf(a)?.name} avatarSrc={avatarSrc} /></SheetPage>;
  // ラベル・エイリアスは右下の＋ボタンの分、下に余白を取る（種類のタブと同じ）
  if (!gone && top.page === "labels") return <SheetPage title="Gmailのラベル" onBack={onBack} bodyClassName="px-4 pt-2 pb-24"><LabelSettings key={top.account} app={app} account={top.account} /></SheetPage>;
  if (!gone && top.page === "contactGroups") return <SheetPage title="連絡先のラベル" onBack={onBack} bodyClassName="px-4 pt-2 pb-24"><ContactGroupSettings key={top.account} app={app} account={top.account} /></SheetPage>;
  if (!gone && top.page === "aliases") return <SheetPage title="エイリアス" onBack={onBack} bodyClassName="px-4 pt-2 pb-24"><AliasSettings key={top.account} app={app} account={top.account} /></SheetPage>;
  if (!gone && top.page === "accounts") {
    return (
      <SheetPage title="アカウント" onBack={onBack}>
        {/* アカウント同士の枠と、別のアカウントを追加・すべてのアカウントからログアウトの枠をつなげ、
            一つの枠の中で分ける（2026-12-18 本人指示）。区切り線はアカウント同士と追加・すべてログアウトの間だけにし、
            アカウント名とそのログアウトの間には引かない。各アカウントの一番下中央にそのアカウントのログアウトを置く */}
        <SettingsGroup footer="アカウントごとの設定です。そのアカウントのメールにだけ使われます">
          {accounts.map((a) => (
            <div key={a}>
              <SettingsRow title={profileOf(a)?.name || a} desc={profileOf(a)?.name ? a : undefined}
                icon={
                  // eslint-disable-next-line @next/next/no-img-element -- アカウントの小さなプロフィール画像。next/image の最適化は Worker の中継が増えるので使わない（ほかのアカウント画像と同じ）
                  <img src={avatarSrc(a)} alt="" referrerPolicy="no-referrer" className="w-9 h-9 rounded-full flex-shrink-0" />
                }
                onClick={() => push({ page: "account", account: a })} />
              {reauth.includes(a) && logoutConfirm !== a && (
                <div key={`${a}-reauth`} className="px-4 py-2 text-xs text-pin flex items-center justify-between gap-2">
                  <span>ログインが切れているため、このアカウントのメールが読み込めていません。</span>
                  <Button size="sm" variant="secondary" className="text-pin flex-shrink-0"
                    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- API ルートが Google のログイン画面へ転送するので、ページごと移動する必要がある
                    onClick={() => { window.location.href = "/api/accounts/connect"; }}>
                    <WarningIcon className="w-3.5 h-3.5" /> 再ログイン
                  </Button>
                </div>
              )}
              {logoutConfirm === a ? (
                <div key={`${a}-logout`} className="px-4 py-3 text-center">
                  <div className="text-xs text-muted mb-2">このアカウントだけログアウトします。ほかのアカウントはそのまま使えます。このアカウントの設定は残り、もう一度ログインすれば元どおりに使えます</div>
                  <div className="flex items-center justify-center gap-2">
                    <Button size="sm" variant="danger" onClick={() => { setLogoutConfirm(null); void app.actions.logoutAccount(a); }}>はい</Button>
                    <Button size="sm" variant="secondary" onClick={() => setLogoutConfirm(null)}>いいえ</Button>
                  </div>
                </div>
              ) : (
                <div key={`${a}-logout`} className="py-1.5 text-center">
                  <Button size="sm" variant="ghost" className="text-danger-fg" onClick={() => setLogoutConfirm(a)}>ログアウト</Button>
                </div>
              )}
            </div>
          ))}
          <SettingsRow icon={<RowIcon name="plus" color="purple" />} title="別のアカウントを追加" chevron={false}
            // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- API ルートが Google のログイン画面へ転送するので、ページごと移動する必要がある
            onClick={() => { window.location.href = "/api/accounts/connect"; }} />
          {logoutConfirm === LOGOUT_ALL_CONFIRM ? (
            <div className="px-4 py-3 text-center">
              <div className="text-xs text-muted mb-2">すべてのアカウントからログアウトします。アカウントの連携もすべて消えるので、使うにはもう一度ログインして連携し直してください。各アカウントの設定は残ります</div>
              <div className="flex items-center justify-center gap-2">
                <Button size="sm" variant="danger" onClick={() => { setLogoutConfirm(null); void app.actions.logoutAll(); }}>はい</Button>
                <Button size="sm" variant="secondary" onClick={() => setLogoutConfirm(null)}>いいえ</Button>
              </div>
            </div>
          ) : (
            <SettingsRow icon={<RowIcon name="logout" color="red" />} danger chevron={false}
              title="すべてのアカウントからログアウト"
              // 確認で「はい」を押したら、連携もすべて外し、端末の通知・データを消してからログアウトする（useAccounts.ts の logoutAll）
              onClick={() => setLogoutConfirm(LOGOUT_ALL_CONFIRM)} />
          )}
        </SettingsGroup>
      </SheetPage>
    );
  }
  if (!gone && top.page === "account") {
    const a = top.account;
    return (
      <SheetPage title={accountTabLabel(a, profileOf(a)?.name)} onBack={onBack}>
        <AccountSettings app={app} account={a} avatarSrc={avatarSrc(a)} name={profileOf(a)?.name}
onSendAs={() => push({ page: "sendAs", account: a })} onVacation={() => push({ page: "vacation", account: a })} onFilter={() => push({ page: "filter", account: a, step: "list" })}
          onLabels={() => push({ page: "labels", account: a })} onAliases={() => push({ page: "aliases", account: a })} onContactGroups={() => push({ page: "contactGroups", account: a })} />
      </SheetPage>
    );
  }
  return (
    <SheetPage title="設定" onBack={gone ? onBack : undefined} bodyClassName={centered ? "px-4 py-4 flex flex-col" : undefined}>
      <div className={centered ? "my-auto w-full max-w-md mx-auto" : undefined}>
        {/* 「共通」と「アカウント」で分けず、表示の上にアカウントの欄を置く（2026-12-18 本人指示）。
            アカウントの欄の ＞ をタップするとアカウントの一覧が表示される */}
        <SettingsGroup footer="どのアカウントでログインしても同じ設定になります。あとから追加したアカウントにも使われます">
          <SettingsRow icon={<RowIcon name="user" color="purple" />} title="アカウント" desc="ログイン中のアカウントとログアウト" onClick={() => push({ page: "accounts" })} />
          <SettingsRow icon={<RowIcon name="bell" color="red" />} title="通知" desc="全体とアカウントごとの新着通知" onClick={() => push({ page: "notifications" })} />
          <SettingsRow icon={<RowIcon name="tabs" color="blue" />} title="ホーム" desc="ジェスチャー・タブバー・並び順・チャットの表示（未読の数・下書きの数）・未読のチャット・スクロールで隠す（タブバー）" onClick={() => push({ page: "home" })} />
          <SettingsRow icon={<RowIcon name="mail" color="teal" />} title="チャット" desc="ジェスチャー・受信トレイ以外のメール・本文・固定バー・スクロールで隠す・HTMLメールの画像・メールの表示（リンクプレビュー含む）・既読・未読のメール・送信" onClick={() => push({ page: "message" })} />
          <SettingsRow icon={<RowIcon name="link" color="orange" />} title="検索" desc="検索結果の開き方" onClick={() => push({ page: "search" })} />
          <SettingsRow icon={<RowIcon name="theme" color="purple" />} title="共通" desc="テーマ・文字サイズ・言語・UI・ナビゲーションバーの表示（未読の数）・スクロールで隠す（全画面のヘッダー・ナビゲーションバー・ブラウザのツールバー）" onClick={() => push({ page: "common" })} />
        </SettingsGroup>
        {/* リセットは最後に単独で置く（アクションバーから移した。2026-12-22 本人指示で「設定のリセット」から「リセット」に）。全アカウントのチャットのピン留め・名前変更と、Re:Mail の表示の設定を選んで元に戻す（メッセージのスターは対象外） */}
        <SettingsGroup footer="全アカウントのチャットのピン留めと名前の変更、Re:Mail の表示の設定を、選んで元に戻します。メッセージのスター（Gmail のスター）は対象外で、Gmail のメールと設定は変わりません">
          <SettingsRow icon={<RowIcon name="reset" color="red" />} title="リセット" desc="リセットする項目を選ぶ" danger onClick={() => push({ page: "reset" })} />
        </SettingsGroup>
      </div>
    </SheetPage>
  );
}

// ホーム：一覧の画面の動き（ジェスチャー・タブ・並び順・チャットの表示・未読のチャット・スクロールで隠す）
function HomeSettings({ app, onAddressTabs, onKindTabs }: { app: MailAppHook; onAddressTabs: () => void; onKindTabs: () => void }) {
  const [scrollHide, setScrollHide] = useScrollHide();
  // 未読の数は Gmail と既読を同期しているときだけ出すので、同期していなければグレーアウト（lib/readSync.ts）
  const readSyncOn = isReadSyncOn(app.state.commonMailSettings);
  // 下書きの数は Gmail の下書きと同期しているときだけ出すので、同期していなければグレーアウト（gmailDrafts.ts の showsChatDraftCount）
  const draftSyncOn = app.state.commonMailSettings.gmailDraftSync !== false;
  return (
      <>
        <TabSettings app={app} onAddressTabs={onAddressTabs} onKindTabs={onKindTabs} />
        <SettingsGroup title="並び順">
          <SelectRow icon={<RowIcon name="sort" color="blue" />} title="並び順（メイン）" value={app.state.uiPrefs.chatSort || "date"} options={CHAT_SORT_CHOICES} onChange={(v) => app.actions.setUiPrefs({ chatSort: v as ChatSort })} />
        </SettingsGroup>
        {/* 未読の数（2026-12-21 本人指示。21:55 の本人指示でメッセージからホームへ移した）。チャットの行は以前から出していたので既定で表示。
            ナビゲーションバーのホームのぶんは 22:22 の本人指示で「共通」へ移した。
            下書きの数は 2026-12-22 本人指示（以前の「下書きあり・」を廃止。既定は出さない） */}
        <SettingsGroup title="チャットの表示"
          footer="未読の数は、チャットの「既読」で Gmail と既読を同期しているときだけ表示します。同期していないときは、未読のチャットの見せ方とアクションバーの「既読」も出しません。下書きの数は、チャットの「送信」の「Gmail の下書きと同期する」がオンのときだけ表示します">
          <ToggleRow icon={<RowIcon name="mail" color="purple" />} title="未読の数"
            desc={readSyncOn ? "チャット一覧の各チャットの右に、未読のメッセージの数を出します" : "既読を同期しているときだけ使えます"}
            checked={readSyncOn && app.state.uiPrefs.chatUnreadCount !== false} disabled={!readSyncOn} className={!readSyncOn ? "opacity-50" : undefined}
            onChange={(on) => app.actions.setUiPrefs({ chatUnreadCount: on })} />
          <ToggleRow icon={<RowIcon name="pen" color="purple" />} title="下書きの数"
            desc={draftSyncOn ? "下書きのあるチャットの名前と件名の間に「下書きが○件あります」と出します" : "Gmail の下書きと同期しているときだけ使えます"}
            checked={draftSyncOn && !!app.state.uiPrefs.chatDraftCount} disabled={!draftSyncOn} className={!draftSyncOn ? "opacity-50" : undefined}
            onChange={(on) => app.actions.setUiPrefs({ chatDraftCount: on })} />
        </SettingsGroup>
        <UnreadStyleGroup app={app} />
        {/* スクロールで隠すもの（スマホ。端末ごと・同期しない。2026-12-19）。ヘッダー・ナビゲーションバーは 2026-12-21 21:55 の本人指示で「共通」へ移し、
            ブラウザのツールバーはどの画面にも効くので 22:10 の本人指示（どの画面の動きを変えるかで置く）で「共通」へ移した。メッセージ画面の入力欄・帯のぶんはメッセージの画面にある（ヘッダーは 2026-12-22 から共通の1つで全画面） */}
        <SettingsGroup title="スクロールで隠す" footer="スマホで下へスクロールしたときに隠し、上へ戻すと出します。この端末だけの設定です">
          <ToggleRow icon={<RowIcon name="tabs" color="blue" />} title="タブバー" checked={scrollHide.tabBar} onChange={(on) => setScrollHide("tabBar", on)} />
        </SettingsGroup>
      </>
  );
}

// 未読のチャット（2026-12-22 本人指示で「未読の見せ方」から改名。2026-12-21 本人指示。22:10 の本人指示で、設定画面には∨の行だけを出し、
// 「太字で表示する」「アクセントカラーで囲む」をそれぞれトグル（ToggleRow）で選ぶ（2026-12-22 17:18 の本人指示で∨モーダルのチェックボックスから変更。「両方」「なし」の選択肢は作らない）。
// 保存は uiPrefs.unreadBold / unreadAccent。同期していなければグレーアウト
// 2026-12-22 本人指示でホーム（チャット一覧）とメッセージ（メッセージ画面の未読メール）を別々の設定に分けた。
function UnreadStyleGroup({ app }: { app: MailAppHook }) {
  const readSyncOn = isReadSyncOn(app.state.commonMailSettings);
  return (
    <SettingsGroup title="未読のチャット" footer={readSyncOn ? "チャット一覧の未読のチャットの見せ方です。メッセージ画面の未読メールの見せ方はチャットの設定で別に選べます" : "既読を同期しているときだけ選べます"}>
      {UNREAD_STYLE_CHOICES.map(c => (
        <ToggleRow key={c.value} icon={<RowIcon name="eye" color="purple" />} title={c.label}
          checked={unreadStylePicked(app.state.commonMailSettings, app.state.uiPrefs).includes(c.value)} disabled={!readSyncOn} className={!readSyncOn ? "opacity-50" : undefined}
          onChange={() => app.actions.setUiPrefs(unreadStyleToggle(app.state.uiPrefs, c.value))} />
      ))}
    </SettingsGroup>
  );
}

// メッセージ：未読のメール＝メッセージ画面の未読メールの見せ方（2026-12-22 本人指示で「未読の見せ方」「未読メールの見せ方」から改名。保存は uiPrefs.talkUnreadBold / talkUnreadAccent）。
// 同期していなければ未読のチャットと同じくグレーアウト（2026-12-22 17:53 本人指示。分けたときに同期の条件を付けていなかったので、同期していなくても選べていた）
function TalkUnreadStyleGroup({ app }: { app: MailAppHook }) {
  const readSyncOn = isReadSyncOn(app.state.commonMailSettings);
  return (
    <SettingsGroup title="未読のメール" footer={readSyncOn ? "メッセージ画面の未読のメールの見せ方です。チャット一覧の未読のチャットの見せ方はホームの設定で別に選べます" : "既読を同期しているときだけ選べます"}>
      {UNREAD_STYLE_CHOICES.map(c => (
        <ToggleRow key={c.value} icon={<RowIcon name="eye" color="purple" />} title={c.label}
          checked={talkUnreadStylePicked(app.state.commonMailSettings, app.state.uiPrefs).includes(c.value)} disabled={!readSyncOn} className={!readSyncOn ? "opacity-50" : undefined}
          onChange={() => app.actions.setUiPrefs(talkUnreadStyleToggle(app.state.uiPrefs, c.value))} />
      ))}
    </SettingsGroup>
  );
}

// メッセージ：メッセージ画面（トーク）の表示（アーカイブ・迷惑メール・ゴミ箱の見せ方を含む）と送信。どのアカウントでログインしても同じ
// メッセージ：ジェスチャー＝メッセージ画面の横スライドの動作（2026-12-23 本人指示。ホームのジェスチャー〔TabSettings.tsx の SwipeSettings〕と同じ形の「∨」の選択シート）。
// 選ぶのは1つ。右・左へスライドしたときの操作は「メッセージを操作」を選んだときだけ選べる（ほかのときは非表示ではなくグレーアウト）
function TalkSwipeSettings({ app }: { app: MailAppHook }) {
  const prefs = app.state.uiPrefs;
  const mode: TalkSwipe = prefs.talkSwipe || "chat";
  return (
    <SettingsGroup title="ジェスチャー" footer="メッセージ画面を横にスライドしたときの動作です。チャットを移動：左へスライドで次の、右へスライドで前のチャットへ移り、画面の左端から右へスライドで一覧へ戻ります。メッセージを操作：メッセージを右・左へスライドして、選んだ操作をします。選べるのは1つだけです">
      <SelectRow icon={<RowIcon name="mail" color="purple" />} title="ジェスチャー" value={mode} options={TALK_SWIPE_CHOICES}
        onChange={(v) => app.actions.setUiPrefs({ talkSwipe: v as TalkSwipe })} />
      <SelectRow icon={<RowIcon name="check" color="blue" />} title="右へスライド" value={prefs.swipeMsgRight || DEFAULT_MSG_SWIPE.right} options={MSG_SWIPE_ACTION_CHOICES}
        disabled={mode !== "message"} onChange={(v) => app.actions.setUiPrefs({ swipeMsgRight: v as MsgSwipeAction })} />
      <SelectRow icon={<RowIcon name="check" color="blue" />} title="左へスライド" value={prefs.swipeMsgLeft || DEFAULT_MSG_SWIPE.left} options={MSG_SWIPE_ACTION_CHOICES}
        disabled={mode !== "message"} onChange={(v) => app.actions.setUiPrefs({ swipeMsgLeft: v as MsgSwipeAction })} />
    </SettingsGroup>
  );
}

function MessageSettings({ app, onSenders }: { app: MailAppHook; onSenders: () => void }) {
  const bands = talkBandsOf(app.state.uiPrefs);
  const talkHide = talkScrollHideOf(app.state.uiPrefs, false); // ヘッダーは「共通」で選ぶので、ここでは入力欄・固定バーだけ使う
  const anyBand = bands.starred || bands.important || bands.labels;
  return (
      <>
        <TalkSwipeSettings app={app} />
        {/* 2026-12-22 本人指示で「アーカイブ・迷惑メール・ゴミ箱の表示」から改名。選択肢も 表示／ボタンを押して表示／非表示 に */}
        <SettingsGroup title="受信トレイ以外のメール"
          footer="表示：受信箱・送信済みと同じに、チャット一覧とトークに出します。ボタンを押して表示：トークの「読み込みますか？」を押したメールだけ出します。非表示：一覧にもトークにも出さず、読み込みボタンも出しません（検索で場所を指定したときと、アーカイブ・迷惑メール・ゴミ箱タブでは扱えます）。Gmail のメールは動かしません。">
          {DISPLAY_BOX_KEYS.map(box => (
            <SelectRow key={box} icon={<RowIcon name={box === "archive" ? "archive" : box === "spam" ? "reauth" : "trash"} color={box === "spam" ? "orange" : "gray"} />} title={BOX_LABELS[box]}
              value={boxDisplayMode(app.state.commonMailSettings, box)} options={BOX_DISPLAY_MODES.map(m => ({ value: m, label: BOX_DISPLAY_LABELS[m] }))}
              onChange={(v) => app.actions.setCommonMailSetting({ [BOX_DISPLAY_SETTING_KEY[box]]: v })} />
          ))}
        </SettingsGroup>
        <SettingsGroup title="メールの本文"
          footer="「省略」は件名と抜粋だけ、「非表示」は件名だけをトークに出します。どちらもチャットを開いても本文は読み込みません（読み込みが速くなります）。本文はメールをタップしたとき、返信・転送・コピーのときに取ります。本文が要る検索の条件・追加したタブの条件・メッセージ画面内の検索は、判定のために必要な分の本文をそのとき取ります（件数に上限があります）。検索結果から開いたメールは本文を出します。">
          <SelectRow icon={<RowIcon name="text" color="teal" />} title="メールの本文" value={mailBodyModeOf(app.state.commonMailSettings)} options={MAIL_BODY_MODE_CHOICES}
            onChange={(v) => app.actions.setCommonMailSetting({ mailBodyMode: v as MailBodyMode })} />
        </SettingsGroup>
        {/* メッセージ画面の上の固定バー（2026-12-22 本人指示で「メッセージ画面の帯」から改名。共通設定 uiPrefs。lib/talkBands.ts。2026-12-20）。スターは以前から出しているので既定はオン、ほかは既定オフ。
            ラベルをオンにしたら、その下にラベルごとのトグルを出す（オフにしたラベルは uiPrefs.hiddenBandLabels。2026-12-22 本人指示）。スクロールで隠すのは下の「スクロールで隠す」 */}
        <SettingsGroup title="固定バー" footer="チャットを開いたとき、上にスター・重要・ラベルの付いたメールを並べます。押すとそのメールまで動きます（ラベルは押すたびに同じラベルの次に古いメールへ）。ラベルは作成済みのラベルのうち、そのチャットのメールに付いているものを出します">
          <ToggleRow icon={<RowIcon name="eye" color="orange" />} title="スター" checked={bands.starred} onChange={(on) => app.actions.setUiPrefs({ starBand: on })} />
          <ToggleRow icon={<RowIcon name="eye" color="orange" />} title="重要" checked={bands.important} onChange={(on) => app.actions.setUiPrefs({ importantBand: on })} />
          <ToggleRow icon={<RowIcon name="eye" color="orange" />} title="ラベル" checked={bands.labels} onChange={(on) => app.actions.setUiPrefs({ labelBand: on })} />
          {bands.labels && <LabelBandToggles app={app} />}
        </SettingsGroup>
        {/* メッセージ画面のスクロールで隠すもの（共通設定 uiPrefs。lib/talkBands.ts の talkScrollHideOf。PC でも効く。2026-12-21 本人指示で帯の切り替えをここへ移し、入力欄を足した。どれも既定オフ）。
            ヘッダーは 2026-12-22 の本人指示で「共通」の「ヘッダー」1つにまとめた。隠す動きはホームのタブバー・ナビゲーションバーと同じ共通の仕組み（hooks/useNavProgress.ts）。
            固定バーは、固定バーのどれも有効でないときはグレーアウト（2026-12-22 本人指示） */}
        <SettingsGroup title="スクロールで隠す" footer="古いメールのほうへスクロールしたときに隠し、新しいほうへ戻すと出します。入力欄は、入力中（カーソルがあるとき）は隠しません。PC でも使え、どの端末でも同じ設定になります。ヘッダーは「共通」で選びます">
          <ToggleRow icon={<RowIcon name="eye" color="purple" />} title="入力欄"
            checked={talkHide.composer} onChange={(on) => app.actions.setUiPrefs({ hideComposerOnScroll: on })} />
          <ToggleRow icon={<RowIcon name="eye" color="purple" />} title="固定バー" desc={anyBand ? "スター・重要・ラベルの固定バーをまとめて隠します" : "固定バーのどれかを有効にすると使えます"}
            checked={talkHide.bands} disabled={!anyBand} className={!anyBand ? "opacity-50" : undefined} onChange={(on) => app.actions.setUiPrefs({ hideBandsOnScroll: on })} />
        </SettingsGroup>
        {/* 2026-12-22 本人指示で「メールの外部の画像」から改名。選択肢も ボタンを押して表示／表示／非表示 に（保存の形は alwaysLoadImages / neverLoadImages のまま） */}
        <SettingsGroup title="HTMLメールの画像"
          footer="「表示」にすると、メールを開くたびに「画像を表示」を押さなくても画像が出ます。ただし画像を読み込んだ時点で、送り手に「メールを開いたこと・開いた日時・おおよその場所（IP アドレス）」が伝わることがあります。「非表示」にすると、「画像を表示」も出さず、外部の画像を一切読み込みません">
          <SelectRow icon={<RowIcon name="image" color="orange" />} title="HTMLメールの画像" value={app.state.commonMailSettings.neverLoadImages ? "never" : app.state.commonMailSettings.alwaysLoadImages ? "always" : "ask"}
            options={[{ value: "ask", label: "ボタンを押して表示" }, { value: "always", label: "表示" }, { value: "never", label: "非表示" }]}
            onChange={(v) => app.actions.setCommonMailSetting({ alwaysLoadImages: v === "always", neverLoadImages: v === "never" })} />
        </SettingsGroup>
        {/* メールの表示（2026-12-22 本人指示で「宛先の表示」の2つのトグルを∨にし、さらに17:20の本人指示で∨モーダルをやめて「転送元」「To/Cc/Bcc」をそれぞれトグル（ToggleRow）にした。既定はどちらもオフ）。
            選んだものは各メールの差出人名の下に出す（TalkView の MailMetaLine）。メールの詳細には、設定に関係なく To / Cc（送ったメールなら Bcc も）を出す */}
        <SettingsGroup title="メールの表示" footer={`To：宛先 ／ Cc：ほかの人にも見せる（${ROLE_HINTS.cc}）／ Bcc：こっそり送る（${ROLE_HINTS.bcc}）`}>
          {MAIL_META_CHOICES.map(c => (
            <ToggleRow key={c.value} icon={<RowIcon name="eye" color="blue" />} title={c.label}
              checked={mailMetaPicked(app.state.commonMailSettings).includes(c.value)}
              onChange={() => app.actions.setCommonMailSetting(mailMetaToggle(app.state.commonMailSettings, c.value))} />
          ))}
          {/* リンクプレビュー（2026-12-23 本人指示で独立の欄から「メールの表示」へ移した。保存・既定オフは変えない。§13.18） */}
          <ToggleRow icon={<RowIcon name="link" color="green" />} title="リンクプレビュー" desc={mailBodyModeOf(app.state.commonMailSettings) !== "show" ? "メールの本文を「表示」にすると使えます" : undefined} checked={!!app.state.uiPrefs.linkPreview} disabled={mailBodyModeOf(app.state.commonMailSettings) !== "show"} className={mailBodyModeOf(app.state.commonMailSettings) !== "show" ? "opacity-50" : undefined} onChange={(on) => app.actions.setUiPrefs({ linkPreview: on })} />
        </SettingsGroup>
        {/* 既読：Gmail の既読と同じ（UNREAD ラベル）。既定はオフ（開いただけでは既読にしない）。2026-12-22 本人指示で「Gmail でも既読にする」の∨（チェックボックス）を
            「既読にするタイミング」のラジオボタン（既読にしない／チャットを開く／メールを開く）にした（保存は autoReadOnOpenChat / autoReadOnOpenMail のまま。lib/readSync.ts） */}
        <SettingsGroup title="既読"
          footer="チャットを開く：そのチャットに表示されているメールを Gmail でも既読にします。開いている間に届いたメールも既読にします（画面を見ていないときは既読にしません）。メールを開く：メールを開いて詳細を表示したとき、そのメールを Gmail でも既読にします">
          <SelectRow icon={<RowIcon name="check" color="green" />} title="既読にするタイミング" value={readTimingOf(app.state.commonMailSettings)} options={READ_TIMING_CHOICES}
            onChange={(v) => app.actions.setCommonMailSetting(readTimingSettings(v as ReadTiming))} />
        </SettingsGroup>
        <TalkUnreadStyleGroup app={app} />
        <SendSettings app={app} onSenders={onSenders} />
      </>
  );
}

// 固定バーのラベルごとのトグル（「ラベル」がオンのときだけ、その下に出す。2026-12-22 本人指示）。並びと名前はラベルのタブと同じ（lib/labelTabs.ts。
// 同じ名前のラベルが別のアカウントにあるときだけアカウントを添える）。オフにしたものを uiPrefs.hiddenBandLabels に持つので、新しく作ったラベルは出す
function LabelBandToggles({ app }: { app: MailAppHook }) {
  const tabs = app.state.labelTabs;
  const hidden = app.state.uiPrefs.hiddenBandLabels || [];
  if (tabs.length === 0) return <SettingsRow icon={<RowIcon name="tag" color="orange" />} title="ラベルがありません" desc="Gmail のラベルを作ると、ここでラベルごとに選べます" chevron={false} />;
  return (
    <>
      {tabs.map(t => (
        <ToggleRow key={t.value} icon={<RowIcon name="tag" color="orange" />} title={labelTabDisplayName(t, tabs)} checked={!hidden.includes(t.value)}
          onChange={(on) => app.actions.setUiPrefs({ hiddenBandLabels: on ? hidden.filter(k => k !== t.value) : [...hidden, t.value] })} />
      ))}
    </>
  );
}

// 検索
function SearchSettings({ app }: { app: MailAppHook }) {
  return (
      <>
        <SettingsGroup title="検索結果の開き方">
          <SelectRow icon={<RowIcon name="link" color="blue" />} title="開き方" value={searchTapActionOf(app.state.commonMailSettings)} options={SEARCH_TAP_ACTION_CHOICES}
            onChange={(v) => app.actions.setCommonMailSetting({ searchTapAction: v as SearchTapAction })} />
        </SettingsGroup>
      </>
  );
}

// 送信の欄：差出人（2026-12-22 本人指示で名前を「送信元」→「宛先」→「差出人」に。押すと差出人に表示するアドレスの画面）・Enter キー・送信取り消し・下書きの同期（21:55 の本人指示で「送信」の画面からメッセージの中へ移した）
function SendSettings({ app, onSenders }: { app: MailAppHook; onSenders: () => void }) {
  return (
      <>
        <SettingsGroup title="送信">
          <SettingsRow icon={<RowIcon name="at" color="teal" />} title="差出人" desc="作成と差出人の切り替えに出すアドレス" onClick={onSenders} />
          <ToggleRow icon={<RowIcon name="enter" color="gray" />} title="Enterキーで送信する" checked={!!app.state.uiPrefs.enterToSend} onChange={(on) => app.actions.setUiPrefs({ enterToSend: on })} />
          {/* 送信取り消し（既定はオフ。lib/sendUndo.ts） */}
          <SelectRow icon={<RowIcon name="undo" color="orange" />} title="送信取り消し"
            desc="オンにすると、送信ボタンを押してから選んだ秒数だけ実際の送信を待ち、そのあいだに「取り消す」を押せば送らずに入力欄へ戻します（待っているあいだにタブを閉じたら、送られずに下書きとして残ります）"
            value={String(app.state.sendUndoSeconds)}
            options={[{ value: "0", label: "オフ" }, ...SEND_UNDO_CHOICES.map(sec => ({ value: String(sec), label: `${sec}秒` }))]}
            onChange={(v) => app.actions.setSendUndoSeconds(Number(v))} />
          {/* Gmail の下書きとの同期。既定はオン（保存していない＝オン）。オフにしても、どちらの下書きも消さない */}
          <ToggleRow icon={<RowIcon name="pen" color="purple" />} title="Gmail の下書きと同期する"
            desc="Re:Mail の書きかけを Gmail の下書きに保存し、Gmail の下書きをチャットの入力欄に出します。オフにすると同期をやめるだけで、どちらの下書きも消しません"
            checked={app.state.commonMailSettings.gmailDraftSync !== false} onChange={(on) => app.actions.setCommonMailSetting({ gmailDraftSync: on })} />
        </SettingsGroup>
      </>
  );
}

// 共通：どの画面にも効く見た目（スクロールで隠す・画面の形はこの端末だけ。ほかはどのアカウントでログインしても同じ）
function CommonSettings({ app }: { app: MailAppHook }) {
  const [uiVariant, setUiVariant] = useUiVariant();
  const [scrollHide, setScrollHide] = useScrollHide();
  // ナビゲーションバーのホームの未読の数は、既読を同期していないとき・もともとのUI（ナビバーが無い）ではグレーアウト（lib/readSync.ts）
  const readSyncOn = isReadSyncOn(app.state.commonMailSettings);
  const navUnreadOff = !readSyncOn || uiVariant === "original";
  return (
      <>
        <SettingsGroup title="表示" footer="どのアカウントでログインしても同じ設定になります。あとから追加したアカウントにも使われます">
          <SelectRow icon={<RowIcon name="theme" color="purple" />} title="テーマ" value={app.state.uiPrefs.theme || "auto"} options={THEME_CHOICES} onChange={(v) => app.actions.setUiPrefs({ theme: v as Theme })} />
          <SelectRow icon={<RowIcon name="text" color="teal" />} title="文字サイズ" value={app.state.uiPrefs.fontSize || "normal"} options={FONT_SIZE_CHOICES} onChange={(v) => app.actions.setUiPrefs({ fontSize: v as FontSize })} />
          <SelectRow icon={<RowIcon name="globe" color="blue" />} title="言語" value={app.state.uiPrefs.language || DEFAULT_LANGUAGE} options={LANGUAGE_CHOICES} onChange={(v) => app.actions.setUiPrefs({ language: v as Language })} />
        </SettingsGroup>
        {/* 画面の形（ナビゲーションバーを出す＝新しいUI・出さない＝もともとのUI）は端末ごとに選ぶ（同期しない。切り替えは即時反映。2026-12-18。
            2026-12-22 の本人指示でグループ名を「UI」に、「表示」の下へ移し、選択肢からトグルに変えた） */}
        <SettingsGroup title="UI" footer="この端末だけの設定です。ほかの端末には影響しません。オフにするともともとのUIになります">
          <ToggleRow icon={<RowIcon name="tabs" color="purple" />} title="ナビゲーションバーを表示する"
            checked={uiVariant === "new"} onChange={(on) => setUiVariant(on ? "new" : "original")} />
          {/* 2026-12-23 本人指示：オフは下端に貼り付いた横いっぱいのバー（Xのよう）。ナビゲーションバーを出さないときはグレーアウト（隠さない） */}
          <ToggleRow icon={<RowIcon name="tabs" color="purple" />} title="ナビゲーションバーをLiquid Glassにする"
            desc={uiVariant === "original" ? "ナビゲーションバーを表示するときだけ使えます" : "オフにすると、画面の下端に貼り付いたバーになります（スマホ）"}
            checked={app.state.uiPrefs.navGlass !== false} disabled={uiVariant === "original"} className={uiVariant === "original" ? "opacity-50" : undefined}
            onChange={(on) => app.actions.setUiPrefs({ navGlass: on })} />
          {/* 2026-12-23 本人指示：オフのときの画面は未定のため、いまは値を保存するだけ（表示はオンと同じ） */}
          <ToggleRow icon={<RowIcon name="check" color="blue" />} title="ラジオボタンとチェックボックスを表示する"
            checked={app.state.uiPrefs.showChoiceMarks !== false}
            onChange={(on) => app.actions.setUiPrefs({ showChoiceMarks: on })} />
        </SettingsGroup>
        {/* ナビゲーションバーのホームの未読の数（ナビゲーションバーはどの画面にも出るので、22:22 の本人指示でホームから移した。既定は出さない） */}
        <SettingsGroup title="ナビゲーションバーの表示" footer="チャットの「既読」で Gmail と既読を同期しているときだけ表示します">
          <ToggleRow icon={<RowIcon name="tabs" color="purple" />} title="未読の数"
            desc={uiVariant === "original" ? "新しいUIだけで使えます" : readSyncOn ? "「未読」タブのチャットにある未読のメッセージの数を、ホームのボタンに出します" : "既読を同期しているときだけ使えます"}
            checked={!navUnreadOff && !!app.state.uiPrefs.navUnreadCount} disabled={navUnreadOff} className={navUnreadOff ? "opacity-50" : undefined}
            onChange={(on) => app.actions.setUiPrefs({ navUnreadCount: on })} />
        </SettingsGroup>
        {/* スクロールで隠すもの（ホームから 2026-12-21 21:55 の本人指示で移した。端末ごと・同期しない。ヘッダーは既定オフ。
            ヘッダーは 22:22 の本人指示でホームだけでなく検索・設定の画面のヘッダーにも効かせる（kit.tsx の SheetHeader。保存の形は homeHeader のまま）。
            2026-12-22 の本人指示でメッセージ画面のヘッダーもこの1つで切り替える（メッセージの設定にあった専用の項目は廃止。メッセージ画面は以前のとおり PC でも効く）。
            ナビゲーションバーは新しいUIだけなのでもともとのUIではグレーアウト。
            ブラウザのツールバーは 2026-12-22 の本人指示で廃止（どの画面も枠の中でスクロールさせ、ツールバーは隠さない）） */}
        <SettingsGroup title="スクロールで隠す" footer="スマホで下へスクロールしたときに隠し、上へ戻すと出します。この端末だけの設定です">
          <ToggleRow icon={<RowIcon name="tabs" color="purple" />} title="ヘッダー" desc="ホーム・メッセージ・検索・設定の画面の上の欄（メッセージ画面は PC でも隠します）" checked={scrollHide.homeHeader} onChange={(on) => setScrollHide("homeHeader", on)} />
          <ToggleRow icon={<RowIcon name="tabs" color="green" />} title="ナビゲーションバー" desc={uiVariant === "original" ? "新しいUIだけで使えます" : undefined}
            checked={scrollHide.navBar} disabled={uiVariant === "original"} className={uiVariant === "original" ? "opacity-50" : undefined} onChange={(on) => setScrollHide("navBar", on)} />
        </SettingsGroup>
      </>
  );
}

// 共通設定（通知）：この端末の新着通知。全体のオン／オフとアカウントごとのオン／オフ（全体オフの間もアカウントごとの設定は保持する。README §13.16）
function NotificationSettings({ app, accounts, nameOf, avatarSrc }: {
  app: MailAppHook; accounts: string[]; nameOf: (a: string) => string | undefined; avatarSrc: (a: string) => string;
}) {
  const st = app.state.notifyStatus as NotifyStatus;
  const enabled = !!app.state.notifyEnabled;
  // オン／オフだけを出す。オンにしても通知できないとき（拒否・未対応など）と失敗したときだけ理由を出す
  const problem = app.state.notifyError || (st !== "ready" ? NOTIFY_STATUS_TEXT[st] : null);
  return (
    <>
      <SettingsGroup title="全体"
        footer={problem ? <span className="text-danger-fg">{problem}</span> : undefined}>
        <ToggleRow icon={<RowIcon name="bell" color="red" />} title="新着メールの通知" checked={enabled}
          disabled={app.state.notifyBusy || (!enabled && st !== "ready")}
          onChange={(next) => { void app.actions.setNotifyEnabled(next); }} />
      </SettingsGroup>
      <SettingsGroup title="アカウントごと">
        {accounts.map(a => {
          const on = (app.state.notifyAccounts as string[]).includes(a.toLowerCase());
          const name = nameOf(a);
          return (
            <ToggleRow key={a}
              icon={/* eslint-disable-next-line @next/next/no-img-element -- アカウントの小さなプロフィール画像。next/image の最適化は Worker の中継が増えるので使わない（ほかのアカウント画像と同じ） */
                <img src={avatarSrc(a)} alt="" referrerPolicy="no-referrer" className="w-9 h-9 rounded-full flex-shrink-0" />}
              title={name || a} desc={name ? a : undefined} checked={on}
              // 全体がオフのときはグレーアウトして操作できない（保存値は保持し、全体をオンに戻したら従来どおり。2026-12-18）
              className={!enabled ? "opacity-40" : undefined}
              disabled={!enabled || app.state.notifyBusy || (enabled && !on && st !== "ready")}
              onChange={(next) => { void app.actions.setAccountNotify(a, next); }} />
          );
        })}
      </SettingsGroup>
    </>
  );
}

// 共通設定（差出人）：作成・差出人の切り替えの選択肢に出すアドレス（全アカウント。2026-12-17 本人指示）。
// 自分のアドレスは送受信から自動で見分けるので、手で登録する画面は無い。ここでは表示／非表示だけを切り替える。
// 全部非表示にはできない（差出人が無くなるため。最後の1つは切り替えられない）
function SenderSettings({ app, accounts, nameOf, avatarSrc }: {
  app: MailAppHook; accounts: string[]; nameOf: (a: string) => string | undefined; avatarSrc: (a: string) => string;
}) {
  // sendAs がまだ読めていないアカウントの分を読みにいく（読めるまでは主アドレスと自動で見分けたプラスエイリアスだけ）
  useEffect(() => {
    for (const a of accounts) app.actions.ensureSendAs(a);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき・アカウントの顔ぶれが変わったときだけ読みにいく
  }, [accounts.join(",")]);
  const choices = app.state.allSenderChoiceList;
  const hidden = new Set((app.state.uiPrefs.hiddenSenderAddresses || []).map(k => k.toLowerCase()));
  const shownCount = choices.filter(c => !hidden.has(senderChoiceKey(c))).length;
  const toggle = (key: string, show: boolean) => {
    const next = show ? [...hidden].filter(k => k !== key) : [...hidden, key];
    app.actions.setUiPrefs({ hiddenSenderAddresses: next });
  };
  return (
    <SettingsGroup title="差出人に表示するアドレス"
      footer="オフにしたアドレスは、作成と差出人の切り替えの選択肢に出ません。今開いているチャットの差出人は、そのチャットではそのまま使えます。タブの表示は「タブ」の設定で切り替えられます">
      {choices.map(c => {
        const key = senderChoiceKey(c);
        const shown = !hidden.has(key);
        const name = nameOf(c.account);
        return (
          <ToggleRow key={key}
            icon={/* eslint-disable-next-line @next/next/no-img-element -- アカウントの小さなプロフィール画像。next/image の最適化は Worker の中継が増えるので使わない（ほかのアカウント画像と同じ） */
              <img src={avatarSrc(c.account)} alt="" referrerPolicy="no-referrer" className="w-9 h-9 rounded-full flex-shrink-0" />}
            title={c.address}
            desc={c.isPrimary ? (name ? `${name}（${c.account}）` : c.account) : `${c.account} のエイリアス`}
            checked={shown}
            disabled={shown && shownCount <= 1}
            onChange={(next) => toggle(key, next)} />
        );
      })}
    </SettingsGroup>
  );
}

// アカウントごとの設定：そのアカウントのメールにだけ使われる。そのアカウントだけでログインしたときも同じ
function AccountSettings({ app, account: a, avatarSrc, name, onSendAs, onVacation, onFilter, onLabels, onAliases, onContactGroups }: {
  app: MailAppHook; account: string; avatarSrc: string; name?: string;
  onSendAs: () => void; onVacation: () => void; onFilter: () => void; onLabels: () => void; onAliases: () => void; onContactGroups: () => void;
}) {
      return (
        <>
          <div className="flex items-center gap-3 mb-4 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element -- アカウントの小さなプロフィール画像。next/image の最適化は Worker の中継が増えるので使わない（ほかのアカウント画像と同じ） */}
            <img src={avatarSrc} alt="" referrerPolicy="no-referrer" className="w-10 h-10 rounded-full flex-shrink-0" />
            <div className="min-w-0">
              {name && <div className="text-sm font-bold text-fg-2 truncate">{name}</div>}
              <div className="text-xs text-faint truncate">{a} の設定（このアカウントのメールにだけ使われます）</div>
            </div>
          </div>
          {/* 名前と署名・自動返信は、タップして別画面（設定の中の画面）で設定する。自分のアドレスは自動で見分けるので画面は無い（2026-12-17） */}
          <GmailAccountSettings key={`gmail-${a}`} app={app} account={a} onSendAs={onSendAs} onVacation={onVacation} />
          {/* フィルター：このアカウントのものだけを扱う設定の中の画面（フィルターはアカウントごとの画面へ移し、フィルター画面のアカウントタブは廃止。2026-12-16） */}
          <SettingsGroup title="フィルター">
            <SettingsRow icon={<RowIcon name="filter" color="orange" />} title="フィルター" onClick={onFilter} />
          </SettingsGroup>
          {/* ラベル・エイリアス：このアカウントの分だけの画面（2026-12-20 本人指示で最初の画面からアカウントごとの画面へ移した） */}
          <SettingsGroup title="ラベル・エイリアス">
            <SettingsRow icon={<RowIcon name="tag" color="orange" />} title="Gmailのラベル" desc="Gmail のラベルの一覧と追加" onClick={onLabels} />
            <SettingsRow icon={<RowIcon name="at" color="teal" />} title="エイリアス" desc="差出人に使えるエイリアスの一覧と追加" onClick={onAliases} />
          </SettingsGroup>
          {/* Google コンタクトのラベル（グループとして使う。2026-12-21 本人指示） */}
          <SettingsGroup title="コンタクト">
            <SettingsRow icon={<RowIcon name="user" color="blue" />} title="連絡先のラベル" desc="連絡先のラベル（グループ）の一覧と追加・編集・削除" onClick={onContactGroups} />
          </SettingsGroup>
        </>
      );
}

