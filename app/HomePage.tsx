"use client";

import { useRef, useState, useEffect } from "react";
import { useMailApp } from "./hooks/useMailApp";
import { ReloginScreen } from "./components/ReloginScreen";
import { AutoReload } from "./components/AutoReload";
import { isLoginErrorSearch, LOGIN_ERROR_PARAM, parseReloginFlag, RELOGIN_FLAG_KEY, type LoginScreenReason } from "./lib/relogin";
import { ChatList } from "./components/ChatList";
import { NavBar } from "./components/NavBar";
import { useUiVariant } from "./hooks/useUiVariant";
import { useScrollHide } from "./hooks/useScrollHide";
import { useNavProgress } from "./hooks/useNavProgress";
import { useKeyboardViewport } from "./hooks/useKeyboardViewport";
import { effectiveScrollHide } from "./lib/scrollHide";
import { Composer } from "./components/Composer";
import { TalkView } from "./components/TalkView";
import { Modals, EmailModal, AttachmentModal, SearchModal } from "./components/Modals";
import { SettingsModal } from "./components/modals/SettingsModal";
import { ACTION_BAR_ICON, TrashIcon, WarningIcon } from "./components/ui";
import { Button, ChoiceMarksContext, Sheet, SheetFooter, SheetPage, Toast } from "./components/kit";
import { ACCOUNT_LINK_FAILED, readAccountLinkReturn } from "./lib/accountLink";
import { RETRY } from "./lib/loadRetry";
import { isInsideComposeKeepOpen } from "./lib/composeKeepOpen";
import { showsChoiceMarks } from "./lib/uiKit";
import { navPageMemory } from "./lib/navPageMemory";

export default function Home() {
  const app = useMailApp();
  const { auth, state, actions } = app;
  // ログイン切れで読み込み直したときの印（useMailApp.ts の requestRelogin）。ログイン画面で「再ログインが必要です」と案内する。ログインできたら消す
  // （最初の描画はログインの確かめ中＝「読み込み中」なので、サーバーの描画とずれない）
  // ログインできたら印は覚えている分も消す（あとでログアウトしたとき、ログイン切れでないのに「再ログインが必要です」を出さない）
  // ログインに失敗して Auth.js から /?error=… で戻ったときは「ログインに失敗しました」（auth.ts の pages）
  const [reloginFlag, setReloginFlag] = useState<LoginScreenReason | null>(() => {
    if (typeof window === "undefined") return null;
    if (isLoginErrorSearch(window.location.search)) return "failed";
    try { return parseReloginFlag(sessionStorage.getItem(RELOGIN_FLAG_KEY)); } catch { return null; }
  });
  // 読み込み直しで同じ文を出し続けないよう、URL の印は外す
  useEffect(() => {
    const url = new URL(window.location.href);
    if (!url.searchParams.has(LOGIN_ERROR_PARAM)) return;
    url.searchParams.delete(LOGIN_ERROR_PARAM);
    window.history.replaceState(window.history.state, "", url.pathname + url.search + url.hash);
  }, []);
  // アカウント追加から戻ったときの印は1回だけ読んで外す。失敗のときだけ通知（成功は画面で見えるので出さない）
  const showErrorToastRef = useRef(actions.showErrorToast);
  useEffect(() => { showErrorToastRef.current = actions.showErrorToast; });
  useEffect(() => {
    const r = readAccountLinkReturn(window.location.search);
    if (!r) return;
    window.history.replaceState(window.history.state, "", window.location.pathname + r.rest + window.location.hash);
    if (r.failed) showErrorToastRef.current(ACCOUNT_LINK_FAILED);
  }, []);
  const signedIn = !!auth.session && auth.session.error !== "RefreshAccessTokenError";
  if (signedIn && reloginFlag) setReloginFlag(null);
  useEffect(() => {
    try { if (signedIn) sessionStorage.removeItem(RELOGIN_FLAG_KEY); } catch { /* 消せなくても次のログイン画面で案内が出るだけ */ }
  }, [signedIn]);
  // 画面の形（もともとのUI／新しいUI。端末ごとに設定で選ぶ。2026-12-18）
  const [uiVariant] = useUiVariant();
  const newUi = uiVariant === "new";
  // スクロールで隠すもの（タブバー・ナビゲーションバー。端末ごとに設定で選ぶ。2026-12-19。ホーム画面のヘッダーは 2026-12-21）
  const [scrollHide] = useScrollHide();
  const hide = effectiveScrollHide(scrollHide, newUi, state.isMobile);
  const hideRef = useRef(hide);
  useEffect(() => { hideRef.current = hide; });
  // 検索・設定はモーダルではなく独立した画面（新しいUIはナビバーで切り替え、もともとのUIは × と戻るで閉じる。2026-12-18／2026-12-19）
  const pageType = (state.modal?.type === "search" || state.modal?.type === "settings") ? state.modal.type : null;

  // Shift+クリック範囲選択用の最終クリックインデックス
  const lastChatIdxRef = useRef<number>(-1);
  const lastMsgIdxRef = useRef<number>(-1);
  // 送信スペース。本文が空で、送信スペースを開いていないときは（PC・スマホ共通）差出人・宛先・返信元・件名を隠して、
  // メッセージを読む場所を広くとる。開くのは送信スペースを押したとき・リプライを押したとき（state.composeActive）
  const composeRef = useRef<HTMLDivElement>(null);
  const selectedRoom = app.state.selectedSender;
  // 「Aa」で開く、すべての書式のバー（送信スペースを開いているときだけ出す）
  // スマホ：下へスクロールしたらナビゲーションバーとタブバーを、スクロールの動きに追随して少しずつ引っ込める（2026-12-18）。進み具合（0〜1）は描き直しを避けるため
  // CSS 変数 --rm-nav-progress に直接入れ、半分以上引っ込んだかどうか（押せなくする）と
  // 全部引っ込んだかどうか（読み上げ・タブ移動から外す）だけを状態に持つ
  const [navHidden, setNavHidden] = useState(false);
  const [navFullyHidden, setNavFullyHidden] = useState(false);
  // PCの新しいUIで検索結果から開いたメッセージだけを検索カラムの右に出す。
  // ホームで開いていたチャットは、検索・設定の右側の空きスペースには出さない（2026-12-18）
  const [searchTalkRoom, setSearchTalkRoom] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  const navHiddenRef = useRef(false);
  const navFullyHiddenRef = useRef(false);
  const scrollTopsRef = useRef(new WeakMap<Element, number>());
  // 進み具合の追随・寄せは作成画面の入力欄と共通の仕組み（hooks/useNavProgress.ts）
  const drawNavProgress = (progress: number) => {
    // ナビゲーションバーとタブバーは別々に隠すかどうかを選べるので、進み具合も別の変数に入れる（隠さないほうは0のまま）
    rootRef.current?.style.setProperty("--rm-nav-progress", String(hideRef.current.navBar ? progress : 0));
    rootRef.current?.style.setProperty("--rm-tab-progress", String(hideRef.current.tabBar ? progress : 0));
    // ホーム画面のヘッダーも同じ進み具合で上へ引っ込める（globals.css の .rm-home-header。2026-12-21 本人指示）。
    // 検索・設定の画面のヘッダー（kit.tsx の SheetHeader）もこの中に描くので同じ変数で動く（22:22 本人指示）
    rootRef.current?.style.setProperty("--rm-home-head-progress", String(hideRef.current.homeHeader ? progress : 0));
    // 境目を越えたときだけ状態を変える（スクロールのたびに描き直さない）
    const hidden = progress >= 0.5;
    if (hidden !== navHiddenRef.current) { navHiddenRef.current = hidden; setNavHidden(hidden); }
    const fully = progress >= 1;
    if (fully !== navFullyHiddenRef.current) { navFullyHiddenRef.current = fully; setNavFullyHidden(fully); }
  };
  const { apply: applyNavProgress, cancel: cancelNavAnim, onScroll: onNavScroll } = useNavProgress(drawNavProgress);
  // スマホのキーボードが出ている間は本体を見えている範囲に合わせ、入力欄をキーボードのすぐ上に置く（閉じたら戻す。2026-12-23 本人指示）
  useKeyboardViewport(rootRef);
  // どの画面も文書ではなく画面の中の枠をスクロールさせ、Safari のツールバーは隠さない（2026-12-22 本人指示。
  // 以前は Safari のツールバーを隠すため文書自体をスクロールさせていたが、バーの折りたたみがガクガクしたのでやめた）。
  // タブバー・ヘッダー・ナビゲーションバーは枠に浮かせ（hooks/useOverlayInset.ts）、位置（transform）だけで動かす。中身はバーの裏に潜り込む
  const anyBarHides = hide.tabBar || hide.navBar || hide.homeHeader;
  // 隠すものの設定を切り替えたら、出した状態から始める
  useEffect(() => {
    cancelNavAnim();
    applyNavProgress(0);
  }, [hide.tabBar, hide.navBar, hide.homeHeader]); // eslint-disable-line react-hooks/exhaustive-deps -- 設定を切り替えたときだけ出し直す
  // 検索画面を離れたら、検索結果から開いたメッセージの記録を消す（次に検索を開いても右側に出さない）
  useEffect(() => { if (pageType !== "search") setSearchTalkRoom(null); }, [pageType]);
  // 画面を切り替えたらナビバーとタブバーは出し直す
  // 切り替え直後は一覧の長さが変わって位置が丸められるなど、位置の復元だけでは印と合わない scroll イベントが
  // 出ることがある。それを利用者のスクロールと取り違えて引っ込めないよう、しばらくは無視する（ホームへ切り替えた瞬間に閉じる不具合）
  const navSettleUntilRef = useRef(0);
  const showBars = () => {
    navSettleUntilRef.current = Date.now() + 700;
    cancelNavAnim();
    applyNavProgress(0);
  };
  useEffect(showBars, [pageType, state.selectedSender, state.activeChatTab, state.activeAccountTab]); // eslint-disable-line react-hooks/exhaustive-deps -- 画面・タブを切り替えたときだけ出し直す
  // 新しいUIでは、前に離れたときの位置から出す（枠の中のスクロール。中身は検索・設定の画面が戻す。lib/navPageMemory.ts。2026-12-19 本人指示）。
  // 離れたときの中の画面を1画面ずつ出し直している間（lib/navTabHistory.ts）は戻さず、出し終えた画面で戻す
  const navStaging = !!(state.modal?.settingsPending?.length || state.modal?.searchResultsPending);
  useEffect(() => {
    if (!pageType || !newUi || navStaging) return;
    navPageMemory.restoreScroll(pageType, false);
  }, [pageType, navStaging]); // eslint-disable-line react-hooks/exhaustive-deps -- 画面を切り替えたとき・出し直し終えたときだけ（newUi は切り替えの途中で変わらない）
  // 枠の中のスクロールの動きに追随してナビバー・タブバー・ヘッダーを引っ込める／出す（どの枠のスクロールもここで拾う）。
  // 画面・タブを切り替えた直後（位置の復元などプログラムからのスクロール）と、横だけのスクロール（タブのピル・広い表）では動かさない
  const onScrollCapture = (e: React.UIEvent) => {
    if (!state.isMobile || !anyBarHides) return;
    const el = e.target as Element;
    if (!(el instanceof Element) || el === document.documentElement) return;
    if (el.closest("[role='dialog']")) return;
    const prev = scrollTopsRef.current.get(el);
    scrollTopsRef.current.set(el, el.scrollTop);
    if (prev === undefined || prev === el.scrollTop) return;
    if (Date.now() < navSettleUntilRef.current) return;
    onNavScroll(prev, el.scrollTop);
  };
  // 送信スペース以外を押したらたたむ。確認画面・モーダルの中を押したときはたたまない（送信スペースから開いたものを操作している途中のため）
  const setComposeActive = app.actions.setComposeActive;
  useEffect(() => {
    const onPointerDown = (e: PointerEvent) => {
      const target = e.target as Element | null;
      if (!target || composeRef.current?.contains(target)) return;
      if (isInsideComposeKeepOpen(target)) return;
      setComposeActive(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [setComposeActive]);
  // メッセージ一覧のスクロールが始まったらたたむ（指やホイールで動かしたときだけ。読み込みでの自動のスクロールではたたまない）
  const collapseCompose = () => { setComposeActive(false); };

  // ログインを確かめられなかった（混んでいて /api/auth/session を何度も取れなかった）ときは、確認画面を出さず読み込み直す（components/AutoReload.tsx）
  if (auth.status === "failed") return <AutoReload />;
  if (auth.status === "loading") return <div className="flex h-[100lvh] items-center justify-center bg-app text-muted font-bold">読み込み中</div>;
  // 直前の画面・タブを戻し終えるまではホームやすべてタブを出さない（リロードで一瞬ホームが開く・タブが切り替わるのを防ぐ）
  if (auth.session && !auth.session.error && state.appRestoring) return <div className="flex h-[100lvh] items-center justify-center bg-app text-muted font-bold">読み込み中</div>;
  if (!signedIn) return <ReloginScreen reason={auth.session?.error === "RefreshAccessTokenError" ? "expired" : reloginFlag} />;

  const showChatList = !pageType && (!state.isMobile || !state.selectedSender);
  // PCの新しいUIでは、検索結果から開いたメッセージだけを検索カラムの右側に開く。
  // ホームで開いていたチャットや、チャット未選択の案内は検索・設定の右側の空きスペースに出さない（2026-12-18）
  const showTalk = (!pageType || (pageType === "search" && !state.isMobile && !!state.selectedSender && searchTalkRoom === state.selectedSender))
    && (!state.isMobile || state.selectedSender);

  // スマホはチャット（メッセージ画面）を開いている間ナビゲーションバーを出さない（2026-12-18 本人指示）
  const talkOpenOnMobile = state.isMobile && !pageType && !!state.selectedSender;

  // 本文に何か書いてあるか、返信欄にキャレットがあるときだけ、差出人・宛先・返信元・件名を出す（PC・スマホ共通）
  // 入力欄から開いた確認画面や選ぶ画面を出している間も、たたまない（選んでいる途中で消えないように）
  const composeModalOpen = !!state.composeDialog || ["select_recipients", "select_reply_target", "select_send_account"].includes(state.modal?.type || "");
  // 本文が空でも、添付・件名・返信元がある下書き（Gmail で作った添付だけの下書きなど）はたたまない（中身があるのに隠れて見えなくなるため）
  const hasDraftExtras = state.replyAttachments.length > 0 || !!state.replySubject.trim() || !!state.replyToMessage;
  // 下書きを選ぶまで入力欄を隠しているあいだは出さない
  const showComposeExtras = !state.draftPickerPending && (!state.composeBodyEmpty || hasDraftExtras || state.composeActive || composeModalOpen);
  const noRecipients = state.recipients.length === 0;
  const subjectFindHighlight = state.findBarOpen && state.findBarSearchSubject ? state.findBarKeyword : "";
  const bodyFindHighlight = state.findBarOpen && state.findBarSearchBody ? state.findBarKeyword : "";

  return (
    // 選択の行の印を出すか（設定「ラジオボタンとチェックボックスを表示する」。kit.tsx の ChoiceMarksContext）
    <ChoiceMarksContext.Provider value={showsChoiceMarks(state.uiPrefs)}>
    <div ref={rootRef} data-nav-hidden={hide.navBar && navHidden ? "1" : undefined} data-tab-hidden={hide.tabBar && navHidden ? "1" : undefined}
      data-home-head-hide={hide.homeHeader ? "1" : undefined} data-home-head-hidden={hide.homeHeader && navHidden ? "1" : undefined} data-home-head-gone={hide.homeHeader && navFullyHidden ? "1" : undefined} data-no-navbar={newUi ? undefined : "1"} data-nav-docked={newUi && app.state.uiPrefs.navGlass === false ? "1" : undefined}
      className="flex h-[100lvh] w-full bg-app overflow-hidden text-fg-2 relative select-none"
      onClick={actions.handleBackgroundClick} onScrollCapture={onScrollCapture}>
<Modals app={app} />
<EmailModal app={app} />
<AttachmentModal app={app} />
{state.sendConfirm && (
  <Sheet page z="z-[90]" label="送信エラー" onClose={() => actions.setSendConfirm(null)}>
    <SheetPage title="送信エラー" onClose={() => actions.setSendConfirm(null)}
      footer={<SheetFooter><Button variant="ghost" onClick={() => actions.setSendConfirm(null)}>キャンセル</Button><Button onClick={() => { void state.sendConfirm?.resend(); }}>{state.sendConfirm.actionLabel || "再送"}</Button></SheetFooter>}>
      <p className="text-sm text-fg-2 leading-relaxed">{state.sendConfirm.message}</p>
    </SheetPage>
  </Sheet>
)}
{/* 入力欄の確認画面（チャットを移動・引用の注意） */}
{state.composeDialog && (() => {
  const d = state.composeDialog;
  const close = () => actions.setComposeDialog(null);
  const dismiss = () => { if (d.kind === "confirm") d.onCancel?.(); else if (d.kind === "draftConflict") d.onDismiss(); close(); };
  return (
    <Sheet page z="z-[90]" label="確認" onClose={dismiss}>
        {d.kind === "confirm" ? (
          <SheetPage title={d.title} onClose={dismiss}
            footer={
              <SheetFooter>
                <Button variant="ghost" onClick={() => { close(); d.onCancel?.(); }}>キャンセル</Button>
                {d.secondaryLabel && d.onSecondary && <Button variant="secondary" onClick={() => { close(); d.onSecondary?.(); }}>{d.secondaryLabel}</Button>}
                <Button onClick={() => { close(); d.onConfirm(); }}>{d.confirmLabel}</Button>
              </SheetFooter>
            }>
            <p className="text-sm text-fg-2 leading-relaxed">{d.message}</p>
          </SheetPage>
        ) : d.kind === "draftConflict" ? (
          <SheetPage title="下書きを選択" onClose={dismiss}>
            <h3 className="text-base font-bold text-fg mb-2">この下書きは別の場所でも変更されました</h3>
            {([["Gmail の下書き", d.gmail], ["この画面の入力", d.local]] as const).map(([label, v]) => (
              <div key={label} className="bg-surface rounded-xl p-3 mb-2">
                <div className="text-xs font-bold text-fg-3 mb-1">{label}<span className="ml-2 font-normal text-faint">{new Date(v.date).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}</span></div>
                <div className="text-xs text-muted break-words">{v.preview || "本文なし"}</div>
              </div>
            ))}
          </SheetPage>
        ) : (
          <SheetPage title="下書きを選択" onClose={dismiss}>
            {d.items.map(it => (
              <div key={it.key} className="flex items-center mb-2 rounded-xl bg-surface overflow-hidden">
                <button onClick={() => { close(); d.onPick(it.key); }} className="flex-1 min-w-0 text-left p-3 transition hover:bg-hover">
                  <div className="flex justify-between gap-2 text-[11px] text-faint mb-0.5">
                    <span className="truncate">{it.to ? `To ${it.to}` : "宛先なし"}</span>
                    <span className="flex-shrink-0">{new Date(it.date).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                  </div>
                  <div className="text-sm font-bold text-fg truncate">{it.subject || "(件名なし)"}</div>
                  <div className="text-xs text-muted truncate">{it.preview}</div>
                </button>
                {/* 右側の削除（どの下書きも消せる。確認あり。2026-12-19 20:52 本人指示。枠の中に収める。2026-12-25） */}
                <button type="button" aria-label="この下書きを削除" title="削除" onClick={() => d.onDelete(it.key)}
                  className="w-12 h-12 mr-1 inline-flex items-center justify-center rounded-full flex-shrink-0 transition hover:bg-hover text-fg-2 hover:text-fg">
                  <TrashIcon className={ACTION_BAR_ICON} />
                </button>
              </div>
            ))}
          </SheetPage>
        )}
    </Sheet>
  );
})()}
{state.infoToast && !state.errorToast && <Toast>{state.infoToast}</Toast>}
{state.relogin && <ReloginScreen reason={state.relogin.reason} account={state.relogin.account} sessionEmail={auth.session?.user?.email || ""} onBack={actions.closeRelogin} />}
{state.errorToast && <Toast kind="error" icon={<WarningIcon className="w-4 h-4 flex-shrink-0 text-danger-fg" />}>
  {state.errorToast}
  {state.errorToastRetry && <button type="button" onClick={actions.retryErrorToast} className="min-h-9 pointer-coarse:min-h-tap px-2 font-bold text-primary hover:text-fg">{RETRY}</button>}
</Toast>}

      {newUi && !talkOpenOnMobile && <NavBar app={app} hidden={hide.navBar && navFullyHidden} />}
      {pageType === "search" && <SearchModal app={app} page legacy={!newUi} navHidden={navHidden} onOpenChat={setSearchTalkRoom} talkOpen={!!showTalk} onShowBars={showBars} />}
      {pageType === "settings" && <SettingsModal app={app} page legacy={!newUi} navHidden={navHidden} onShowBars={showBars} />}

      {showChatList && (
        <ChatList app={app} lastChatIdxRef={lastChatIdxRef} newUi={newUi} navHidden={navHidden} />
      )}

      {showTalk && (
        <TalkView
          app={app}
          lastMsgIdxRef={lastMsgIdxRef}
          collapseCompose={collapseCompose}
          subjectFindHighlight={subjectFindHighlight}
          bodyFindHighlight={bodyFindHighlight}
          navHidden={navHidden}
          newUi={newUi}
          composer={
            <Composer
              app={app}
              composeRef={composeRef}
              selectedRoom={selectedRoom}
              showComposeExtras={showComposeExtras}
              noRecipients={noRecipients}
              />
          }
        />
      )}
    </div>
    </ChoiceMarksContext.Provider>
  );
}