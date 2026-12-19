"use client";

import { useRef, useState, useEffect } from "react";
import { signIn } from "next-auth/react";
import { useMailApp } from "./hooks/useMailApp";
import { ChatList } from "./components/ChatList";
import { NavBar } from "./components/NavBar";
import { useUiVariant } from "./hooks/useUiVariant";
import { useScrollHide } from "./hooks/useScrollHide";
import { effectiveScrollHide } from "./lib/scrollHide";
import { Composer } from "./components/Composer";
import { TalkView } from "./components/TalkView";
import { Modals, EmailModal, AttachmentModal, SearchModal } from "./components/Modals";
import { SettingsModal } from "./components/modals/SettingsModal";
import { ACTION_BAR_ICON, TrashIcon, WarningIcon } from "./components/ui";
import { Button, Logo, Sheet, SheetFooter, SheetPage, Toast } from "./components/kit";
import { isInsideComposeKeepOpen } from "./lib/composeKeepOpen";
import { navProgressOnScroll, navSnapTarget } from "./lib/navVisibility";
import { navPageMemory } from "./lib/navPageMemory";
import { markProgrammaticDocumentScroll } from "./lib/scrollPosition";

export default function Home() {
  const app = useMailApp();
  const { auth, state, actions } = app;
  // 画面の形（もともとのUI／新しいUI。端末ごとに設定で選ぶ。2026-12-18）
  const [uiVariant] = useUiVariant();
  const newUi = uiVariant === "new";
  // スクロールで隠すもの（タブバー・ナビゲーションバー・ブラウザのツールバー。端末ごとに設定で選ぶ。2026-12-19）
  const [scrollHide] = useScrollHide();
  const hide = effectiveScrollHide(scrollHide, newUi, state.isMobile);
  const hideRef = useRef(hide);
  useEffect(() => { hideRef.current = hide; });
  // 検索・設定はモーダルではなく独立した画面（新しいUIはナビバーで切り替え、もともとのUIは × と戻るで閉じる。2026-12-18／2026-12-19）
  const pageType = (state.modal?.type === "search" || state.modal?.type === "settings") ? state.modal.type : null;

  // Shift+クリック範囲選択用の最終クリックインデックス
  const lastChatIdxRef = useRef<number>(-1);
  const lastMsgIdxRef = useRef<number>(-1);
  // 送信スペース。本文が空で、送信スペースを開いていないときは（PC・スマホ共通）送信元・送信先・返信元・件名を隠して、
  // メッセージを読む場所を広くとる。開くのは送信スペースを押したとき・リプライを押したとき（state.composeActive）
  const composeRef = useRef<HTMLDivElement>(null);
  // 送信先の欄を開いているか（たたんでいるときは1行の要約だけ出す）。開いたチャットを持っておき、ほかのチャットに移ったら自動でたたむ
  const selectedRoom = app.state.selectedSender;
  const [recipientsOpenRoom, setRecipientsOpenRoom] = useState<string | null>(null);
  const recipientsOpen = !!selectedRoom && recipientsOpenRoom === selectedRoom;
  // 「Aa」で開く、すべての書式のバー（送信スペースを開いているときだけ出す）
  const [fullBarOpen, setFullBarOpen] = useState(false);
  // スマホの新しいUI：下へスクロールしたらナビゲーションバーとタブバーを、Safari のツールバーと同じように
  // スクロールの動きに追随して少しずつ引っ込める（2026-12-18）。進み具合（0〜1）は描き直しを避けるため
  // CSS 変数 --rm-nav-progress に直接入れ、半分以上引っ込んだかどうか（押せなくする）と
  // 全部引っ込んだかどうか（読み上げ・タブ移動から外す）だけを状態に持つ
  const [navHidden, setNavHidden] = useState(false);
  const [navFullyHidden, setNavFullyHidden] = useState(false);
  // PCの新しいUIで検索結果から開いたメッセージだけを検索カラムの右に出す。
  // ホームで開いていたチャットは、検索・設定の右側の空きスペースには出さない（2026-12-18）
  const [searchTalkRoom, setSearchTalkRoom] = useState<string | null>(null);
  const rootRef = useRef<HTMLDivElement>(null);
  // navProgressRef は今描いている進み具合、navTargetRef はスクロール量から決まる行き先。
  // スクロールのたびにそのまま描くと、イベントの間隔のばらつきがそのまま動きのぎこちなさになるため、
  // 行き先へ毎フレーム少しずつ寄せて描く（慣性スクロール中も追随し、指の動きからは大きく遅れない）
  const navProgressRef = useRef(0);
  const navTargetRef = useRef(0);
  const navHiddenRef = useRef(false);
  const navFullyHiddenRef = useRef(false);
  const navAnimRef = useRef<{ timer: ReturnType<typeof setTimeout> | null; raf: number | null; lastAt: number; snapping: boolean }>({ timer: null, raf: null, lastAt: 0, snapping: false });
  const scrollTopsRef = useRef(new WeakMap<Element, number>());
  const drawNavProgress = (progress: number) => {
    navProgressRef.current = progress;
    // ナビゲーションバーとタブバーは別々に隠すかどうかを選べるので、進み具合も別の変数に入れる（隠さないほうは0のまま）
    rootRef.current?.style.setProperty("--rm-nav-progress", String(hideRef.current.navBar ? progress : 0));
    rootRef.current?.style.setProperty("--rm-tab-progress", String(hideRef.current.tabBar ? progress : 0));
    // 境目を越えたときだけ状態を変える（スクロールのたびに描き直さない）
    const hidden = progress >= 0.5;
    if (hidden !== navHiddenRef.current) { navHiddenRef.current = hidden; setNavHidden(hidden); }
    const fully = progress >= 1;
    if (fully !== navFullyHiddenRef.current) { navFullyHiddenRef.current = fully; setNavFullyHidden(fully); }
  };
  const applyNavProgress = (progress: number) => {
    navTargetRef.current = progress;
    drawNavProgress(progress);
  };
  const cancelNavAnim = () => {
    if (navAnimRef.current.timer) clearTimeout(navAnimRef.current.timer);
    if (navAnimRef.current.raf) cancelAnimationFrame(navAnimRef.current.raf);
    navAnimRef.current = { timer: null, raf: null, lastAt: 0, snapping: false };
  };
  // 行き先へ滑らかに寄せる。寄せ具合は経過時間で決めるので、フレームの間隔がばらついても速さが変わらない
  const followNavTarget = () => {
    if (navAnimRef.current.raf) return;
    navAnimRef.current.lastAt = performance.now();
    const step = (now: number) => {
      const dt = Math.min(64, Math.max(0, now - navAnimRef.current.lastAt));
      navAnimRef.current.lastAt = now;
      const target = navTargetRef.current;
      const current = navProgressRef.current;
      const next = current + (target - current) * (1 - Math.exp(-dt / 45));
      if (Math.abs(target - next) < 0.001) { drawNavProgress(target); navAnimRef.current.raf = null; return; }
      drawNavProgress(next);
      navAnimRef.current.raf = requestAnimationFrame(step);
    };
    navAnimRef.current.raf = requestAnimationFrame(step);
  };
  // スクロールが止まったら半端な位置のままにせず、近いほうへ滑らかに寄せる（Safari のツールバーと同じ）。
  // 慣性スクロールのイベントの切れ目で寄せ始めないよう、少し長めに待つ
  const scheduleNavSnap = (scrollTop: number) => {
    if (navAnimRef.current.timer) clearTimeout(navAnimRef.current.timer);
    navAnimRef.current.timer = setTimeout(() => {
      navAnimRef.current.timer = null;
      const from = navTargetRef.current;
      if (from <= 0 || from >= 1) return;
      const target = navSnapTarget(from, scrollTop);
      if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) { applyNavProgress(target); return; }
      if (navAnimRef.current.raf) cancelAnimationFrame(navAnimRef.current.raf);
      navAnimRef.current.snapping = true;
      const startedAt = performance.now();
      const duration = 320 + 160 * Math.abs(target - from);
      const step = (now: number) => {
        const t = Math.min(1, (now - startedAt) / duration);
        const eased = t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
        applyNavProgress(from + (target - from) * eased);
        if (t < 1) navAnimRef.current.raf = requestAnimationFrame(step);
        else { navAnimRef.current.raf = null; navAnimRef.current.snapping = false; }
      };
      navAnimRef.current.raf = requestAnimationFrame(step);
    }, 200);
  };
  const onNavScroll = (prevTop: number, nextTop: number) => {
    if (navAnimRef.current.timer) { clearTimeout(navAnimRef.current.timer); navAnimRef.current.timer = null; }
    // 寄せている途中でスクロールしたら、寄せをやめて今の位置から追随に戻る
    if (navAnimRef.current.snapping) {
      if (navAnimRef.current.raf) cancelAnimationFrame(navAnimRef.current.raf);
      navAnimRef.current.raf = null;
      navAnimRef.current.snapping = false;
      navTargetRef.current = navProgressRef.current;
    }
    navTargetRef.current = navProgressOnScroll(prevTop, nextTop, navTargetRef.current);
    if (window.matchMedia("(prefers-reduced-motion: reduce)").matches) drawNavProgress(navTargetRef.current);
    else followNavTarget();
    scheduleNavSnap(nextTop);
  };
  // スマホは（新しいUI・もともとのUIとも）文書自体をスクロールさせる。枠の中だけスクロールさせると Safari は
  // ページのスクロールとみなさず、ツールバーが隠れず、ツールバーの下にもコンテンツが広がらない（2026-12-18 実機）。
  // 設定でブラウザのツールバーを隠さないにしたときは枠の中でスクロールさせる（2026-12-19）
  const documentScroll = hide.documentScroll;
  const anyBarHides = hide.tabBar || hide.navBar;
  // 隠すものの設定を切り替えたら、出した状態から始める
  useEffect(() => {
    cancelNavAnim();
    applyNavProgress(0);
  }, [hide.tabBar, hide.navBar]); // eslint-disable-line react-hooks/exhaustive-deps -- 設定を切り替えたときだけ出し直す
  // 検索画面を離れたら、検索結果から開いたメッセージの記録を消す（次に検索を開いても右側に出さない）
  useEffect(() => { if (pageType !== "search") setSearchTalkRoom(null); }, [pageType]);
  // 画面を切り替えたらナビバーとタブバーは出し直す
  // 切り替え直後は一覧の長さが変わって位置が丸められるなど、位置の復元だけでは印と合わない scroll イベントが
  // 出ることがある。それを利用者のスクロールと取り違えて引っ込めないよう、しばらくは無視する（ホームへ切り替えた瞬間に閉じる不具合）
  const navSettleUntilRef = useRef(0);
  useEffect(() => {
    navSettleUntilRef.current = Date.now() + 700;
    cancelNavAnim();
    applyNavProgress(0);
  }, [pageType, state.selectedSender, state.activeChatTab, state.activeAccountTab]); // eslint-disable-line react-hooks/exhaustive-deps -- 画面・タブを切り替えたときだけ出し直す
  // 文書スクロールでは前の画面の位置が残るので、検索・設定へ切り替えたら上端から出す
  // （一覧へ戻るときは一覧の位置の復元、メッセージ画面は最新への移動がそれぞれ行う）。
  // 新しいUIでは、前に離れたときの位置から出す（枠の中のスクロールも。中身は検索・設定の画面が戻す。lib/navPageMemory.ts。2026-12-19 本人指示）。
  // 離れたときの中の画面を1画面ずつ出し直している間（lib/navTabHistory.ts）は戻さず、出し終えた画面で戻す
  const navStaging = !!(state.modal?.settingsPending?.length || state.modal?.searchResultsPending);
  useEffect(() => {
    if (!pageType) return;
    if (newUi) {
      if (navStaging) return;
      if (documentScroll) markProgrammaticDocumentScroll(navPageMemory.documentScrollOf(pageType));
      navPageMemory.restoreScroll(pageType, documentScroll);
      return;
    }
    if (!documentScroll) return;
    markProgrammaticDocumentScroll(0);
    window.scrollTo(0, 0);
  }, [documentScroll, pageType, navStaging]); // eslint-disable-line react-hooks/exhaustive-deps -- 画面を切り替えたとき・出し直し終えたときだけ（newUi は切り替えの途中で変わらない）
  // 文書スクロールの動きに追随してナビバーとタブバーを引っ込める／出す。
  // 位置の復元などプログラムからのスクロールでは動かさない
  useEffect(() => {
    if (!documentScroll || !anyBarHides) return;
    let prev = window.scrollY;
    const onScroll = () => {
      const y = window.scrollY;
      const root = document.documentElement;
      const markedAt = Number(root.dataset.rmProgrammaticScrollAt || 0);
      const markedY = Number(root.dataset.rmProgrammaticScrollY || NaN);
      if (Date.now() - markedAt < 400 && Math.abs(y - markedY) < 2) { prev = y; return; }
      if (Date.now() < navSettleUntilRef.current) { prev = y; return; }
      onNavScroll(prev, y);
      prev = y;
    };
    window.addEventListener("scroll", onScroll, { passive: true });
    return () => window.removeEventListener("scroll", onScroll);
  }, [documentScroll, anyBarHides, pageType, state.selectedSender]); // eslint-disable-line react-hooks/exhaustive-deps -- onNavScroll は ref と状態の更新だけを使う
  const onScrollCapture = (e: React.UIEvent) => {
    if (!state.isMobile || documentScroll || !anyBarHides) return;
    const el = e.target as Element;
    if (!(el instanceof Element) || el === document.documentElement) return;
    if (el.closest("[role='dialog']")) return;
    const prev = scrollTopsRef.current.get(el);
    scrollTopsRef.current.set(el, el.scrollTop);
    if (prev === undefined) return;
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
      setRecipientsOpenRoom(null);
      setFullBarOpen(false);
    };
    document.addEventListener("pointerdown", onPointerDown, true);
    return () => document.removeEventListener("pointerdown", onPointerDown, true);
  }, [setComposeActive]);
  // メッセージ一覧のスクロールが始まったらたたむ（指やホイールで動かしたときだけ。読み込みでの自動のスクロールではたたまない）
  const collapseCompose = () => { setComposeActive(false); setRecipientsOpenRoom(null); setFullBarOpen(false); };

  if (auth.status === "loading") return <div className="flex h-[100lvh] items-center justify-center bg-app text-muted font-bold">読み込み中...</div>;
  // 直前の画面・タブを戻し終えるまではホームやすべてタブを出さない（リロードで一瞬ホームが開く・タブが切り替わるのを防ぐ）
  if (auth.session && !auth.session.error && state.appRestoring) return <div className="flex h-[100lvh] items-center justify-center bg-app text-muted font-bold">読み込み中...</div>;
  if (!auth.session || auth.session.error === "RefreshAccessTokenError") return (
    <div className="flex h-[100lvh] flex-col items-center justify-center bg-app text-fg px-6">
      <h1 className="mb-10"><Logo className="text-7xl" /></h1>
      <Button onClick={() => signIn("google", { callbackUrl: "/" })} className="px-8 min-h-12 text-base">Googleでログインして始める</Button>
      <a href="/privacy" className="mt-6 min-h-tap inline-flex items-center text-sm text-muted underline">プライバシーポリシー</a>
    </div>
  );

  const showChatList = !pageType && (!state.isMobile || !state.selectedSender);
  // PCの新しいUIでは、検索結果から開いたメッセージだけを検索カラムの右側に開く。
  // ホームで開いていたチャットや、チャット未選択の案内は検索・設定の右側の空きスペースに出さない（2026-12-18）
  const showTalk = (!pageType || (pageType === "search" && !state.isMobile && !!state.selectedSender && searchTalkRoom === state.selectedSender))
    && (!state.isMobile || state.selectedSender);

  // スマホはチャット（メッセージ画面）を開いている間ナビゲーションバーを出さない（2026-12-18 本人指示）
  const talkOpenOnMobile = state.isMobile && !pageType && !!state.selectedSender;

  const selectedGroupConfig = state.selectedSender ? state.chatConfigs[state.selectedSender] : undefined;
  // 本文に何か書いてあるか、返信欄にキャレットがあるときだけ、送信元・送信先・返信元・件名を出す（PC・スマホ共通）
  // 送信先の欄を開いている間・入力欄から開いた確認画面や選ぶ画面を出している間も、たたまない（選んでいる途中で消えないように）
  const composeModalOpen = !!state.composeDialog || ["select_recipients", "select_reply_target", "select_send_account"].includes(state.modal?.type || "");
  // 本文が空でも、添付・件名・返信元がある下書き（Gmail で作った添付だけの下書きなど）はたたまない（中身があるのに隠れて見えなくなるため）
  const hasDraftExtras = state.replyAttachments.length > 0 || !!state.replySubject.trim() || !!state.replyToMessage;
  // 下書きを選ぶまで入力欄を隠しているあいだは出さない
  const showComposeExtras = !state.draftPickerPending && (!state.composeBodyEmpty || hasDraftExtras || state.composeActive || composeModalOpen);
  // グループでも個人チャットと同じく送信先（To／Cc／Bcc）を編集できる（初期値はメンバー全員の To）
  const noRecipients = state.recipients.length === 0;
  const subjectFindHighlight = state.findBarOpen && state.findBarSearchSubject ? state.findBarKeyword : "";
  const bodyFindHighlight = state.findBarOpen && state.findBarSearchBody ? state.findBarKeyword : "";

  return (
    <div ref={rootRef} data-nav-hidden={hide.navBar && navHidden ? "1" : undefined} data-tab-hidden={hide.tabBar && navHidden ? "1" : undefined} data-no-navbar={newUi ? undefined : "1"}
      className={documentScroll
        ? "flex min-h-[100lvh] w-full bg-app overflow-x-clip text-fg-2 relative select-none"
        : "flex h-[100lvh] w-full bg-app overflow-hidden text-fg-2 relative select-none"}
      onClick={actions.handleBackgroundClick} onScrollCapture={onScrollCapture}>
<Modals app={app} />
<EmailModal app={app} />
<AttachmentModal app={app} />
{state.replyNotFoundToast && <Toast>このメールは存在しません</Toast>}
{state.sendConfirm && (
  <Sheet page z="z-[90]" label="送信の確認" onClose={() => actions.setSendConfirm(null)}>
    <SheetPage title="送信の確認" onClose={() => actions.setSendConfirm(null)}
      footer={<SheetFooter><Button onClick={() => { void state.sendConfirm?.resend(); }}>{state.sendConfirm.actionLabel || "再送する"}</Button></SheetFooter>}>
      <p className="text-sm text-fg-2 leading-relaxed flex items-start gap-1.5">
        <WarningIcon className="w-4 h-4 flex-shrink-0 mt-0.5 text-danger-fg" /> {state.sendConfirm.message}
      </p>
    </SheetPage>
  </Sheet>
)}
{/* 入力欄の確認画面（送信先を外す・チャットを移る・送信先を置き換える・返信／全員に返信・引用の注意） */}
{state.composeDialog && (() => {
  const d = state.composeDialog;
  const close = () => actions.setComposeDialog(null);
  const dismiss = () => { if (d.kind === "confirm") d.onCancel?.(); close(); };
  return (
    <Sheet page z="z-[90]" label="確認" onClose={dismiss}>
        {d.kind === "confirm" ? (
          <SheetPage title="確認" onClose={dismiss}
            footer={
              <SheetFooter>
                {d.cancelLabel && d.cancelLabel !== "やめる" && <Button variant="ghost" onClick={() => { close(); d.onCancel?.(); }}>{d.cancelLabel}</Button>}
                <Button onClick={() => { close(); d.onConfirm(); }}>{d.confirmLabel}</Button>
              </SheetFooter>
            }>
            <p className="text-sm text-fg-2 leading-relaxed">{d.message}</p>
          </SheetPage>
        ) : d.kind === "draftConflict" ? (
          <SheetPage title="下書きの食い違い" onClose={dismiss}
            footer={
              <SheetFooter>
                <Button variant="secondary" onClick={() => { close(); d.onUseLocal(); }}>この画面のほうを使う</Button>
                <Button onClick={() => { close(); d.onUseGmail(); }}>Gmail のほうを使う</Button>
              </SheetFooter>
            }>
            <h3 className="text-base font-bold text-fg mb-2">この下書きは別の場所でも変更されました。どちらを残しますか？</h3>
            {([["Gmail の下書き", d.gmail], ["この画面の入力", d.local]] as const).map(([label, v]) => (
              <div key={label} className="bg-surface rounded-xl p-3 mb-2">
                <div className="text-xs font-bold text-fg-3 mb-1">{label}<span className="ml-2 font-normal text-faint">{new Date(v.date).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}</span></div>
                <div className="text-xs text-muted break-words">{v.preview || "（本文なし）"}</div>
              </div>
            ))}
            <p className="text-[11px] text-faint">「Gmail のほうを使う」にしても、今の入力は1度だけ「元に戻す」で戻せます</p>
          </SheetPage>
        ) : d.kind === "draftPicker" ? (
          <SheetPage title="下書きを選ぶ" onClose={dismiss}>
            <p className="text-xs text-muted mb-3">選んだ下書きを入力欄に出します。ほかの下書きは Gmail の下書きとして残ります</p>
            {d.items.map(it => (
              <div key={it.key} className="flex items-center gap-1 mb-2">
                <button onClick={() => { close(); d.onPick(it.key); }} className="flex-1 min-w-0 text-left rounded-xl p-3 transition bg-surface hover:bg-hover">
                  <div className="flex justify-between gap-2 text-[11px] text-faint mb-0.5">
                    <span className="truncate">{it.to ? `To ${it.to}` : "宛先なし"}</span>
                    <span className="flex-shrink-0">{new Date(it.date).toLocaleString("ja-JP", { month: "numeric", day: "numeric", hour: "numeric", minute: "2-digit" })}</span>
                  </div>
                  <div className="text-sm font-bold text-fg truncate">{it.subject || "(件名なし)"}</div>
                  <div className="text-xs text-muted truncate">{it.preview}</div>
                </button>
                {/* 右側の削除（どの下書きも消せる。確認あり。2026-12-19 20:52 本人指示） */}
                <button type="button" aria-label="この下書きを削除" title="削除" onClick={() => d.onDelete(it.key)}
                  className="w-12 h-12 inline-flex items-center justify-center rounded-full flex-shrink-0 transition hover:bg-hover text-danger-fg">
                  <TrashIcon className={ACTION_BAR_ICON} />
                </button>
              </div>
            ))}
          </SheetPage>
        ) : (
          <SheetPage title="返信のしかた" onClose={dismiss}
            footer={<SheetFooter><Button variant="ghost" onClick={close}>送信先はそのまま</Button></SheetFooter>}>
            <p className="text-xs text-muted mb-3">返信元のメールには、自分と相手のほかにも宛先があります。どちらで送るか選んでください（あとから送信先の欄で変えられます）</p>
            {([["返信", d.reply], ["全員に返信", d.replyAll]] as const).map(([label, list]) => (
              <button key={label} onClick={() => { close(); d.onPick([...list]); }} className="w-full text-left bg-surface hover:bg-hover rounded-xl p-3 mb-2 transition">
                <div className="text-sm font-bold text-fg mb-1">{label}</div>
                {list.map(r => (
                  <div key={r.address} className="text-[11px] text-fg-3 truncate">
                    <span className="text-faint">{r.role === "to" ? "To" : r.role === "cc" ? "Cc" : "Bcc"}　</span>{r.name ? `${r.name} <${r.address}>` : r.address}
                  </div>
                ))}
              </button>
            ))}
          </SheetPage>
        )}
    </Sheet>
  );
})()}
{state.infoToast && !state.errorToast && <Toast>{state.infoToast}</Toast>}
{state.errorToast && <Toast kind="error" icon={<WarningIcon className="w-4 h-4 flex-shrink-0 text-danger-fg" />}>{state.errorToast}</Toast>}

      {newUi && !talkOpenOnMobile && <NavBar app={app} hidden={hide.navBar && navFullyHidden} />}
      {pageType === "search" && <SearchModal app={app} page legacy={!newUi} navHidden={navHidden} onOpenChat={setSearchTalkRoom} talkOpen={!!showTalk} />}
      {pageType === "settings" && <SettingsModal app={app} page legacy={!newUi} navHidden={navHidden} />}

      {showChatList && (
        <ChatList app={app} lastChatIdxRef={lastChatIdxRef} newUi={newUi} navHidden={navHidden} />
      )}

      {showTalk && (
        <TalkView
          app={app}
          lastMsgIdxRef={lastMsgIdxRef}
          collapseCompose={collapseCompose}
          selectedGroupConfig={selectedGroupConfig}
          subjectFindHighlight={subjectFindHighlight}
          bodyFindHighlight={bodyFindHighlight}
          newUi={newUi}
          navHidden={navHidden}
          composer={
            <Composer
              app={app}
              composeRef={composeRef}
              selectedRoom={selectedRoom}
              recipientsOpen={recipientsOpen}
              setRecipientsOpenRoom={setRecipientsOpenRoom}
              fullBarOpen={fullBarOpen}
              setFullBarOpen={setFullBarOpen}
              showComposeExtras={showComposeExtras}
              noRecipients={noRecipients}
              documentScroll={documentScroll}
              />
          }
        />
      )}
    </div>
  );
}