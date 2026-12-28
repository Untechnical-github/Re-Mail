import { useState, useRef, useEffect, useLayoutEffect, useCallback, type TouchEvent as ReactTouchEvent } from "react";
import { BodyWithLinks } from "../ui";
import type { MailAppHook } from "../../hooks/useMailApp";
import { logError } from "../../lib/safeLog";
import { prepareEmailHtml, hasRemoteContent } from "../../lib/emailHtml";
import { getFindBarBoxKey } from "../../lib/filterMatch";
import { BOX_LABELS } from "../../lib/visibleBoxes";
import { LoadFailed, Sheet, SheetHeader } from "../kit";
import { LOADING } from "../../lib/loadRetry";
import { momentumStep, MOMENTUM_MIN_SPEED, MOMENTUM_STALE_MS } from "../../lib/panMomentum";
import { naturalContentWidth, fitScaleFor, refitScale, MAX_MEASURED_ELEMENTS } from "../../lib/emailFit";
import { LOCKED_VIEWPORT_CONTENT, restoredViewportContent } from "../../lib/viewportMeta";

type Point = { x: number; y: number };
// 本文の iframe のパン・ピンチズーム（座標は iframe の中の座標）。iframe を読み込むたびに作り直す
type BodyGestures = { start: (pts: Point[]) => void; move: (pts: Point[]) => void; end: (pts: Point[]) => void; tap: (pt: Point) => void };
// 指を動かしたとみなす距離（これ以下で離したらタップ＝リンクを開く）
const TAP_SLOP_PX = 8;

export function EmailModal({ app }: { app: MailAppHook }) {
  const { emailModal } = app.state;
  const { closeEmailModal } = app.actions;

  const iframeRef = useRef<HTMLIFrameElement>(null);
  const cleanupRef = useRef<(() => void) | null>(null);
  const gesturesRef = useRef<BodyGestures | null>(null);
  // タッチ端末では、iframe の上に透明な層を重ねて指の動きを親の文書で受ける。
  // 本文の iframe は sandbox で allow-scripts が無いため、iOS Safari（WebKit）では親から iframe の文書に付けた touch のリスナーが呼ばれず、
  // パン・ピンチが効かないうえ preventDefault もされないので、iframe の中（overflow:hidden でスクロールしない）の指の動きが
  // 外の文書へ連鎖して背景がスクロールしていた。層は touch-action:none なので、ブラウザのスクロール・拡大も起きない
  const touchLayer = !app.state.hasMouse;
  const tapRef = useRef<{ x: number; y: number; moved: boolean } | null>(null);
  // 「画像を表示」を押したメールの ID。メールごとに押す（設定として覚えない）。別のメールを開けば元に戻る
  const [remoteAllowedFor, setRemoteAllowedFor] = useState<string | null>(null);

  // レンダー直後・ペイント前にビューポートをロック（モーダル開閉と同期）
  useLayoutEffect(() => {
    if (!emailModal) return;
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    const original = meta?.content ?? '';
    if (meta) meta.content = LOCKED_VIEWPORT_CONTENT;
    return () => { if (meta) meta.content = restoredViewportContent(original); };
  }, [!!emailModal]); // eslint-disable-line react-hooks/exhaustive-deps

  // 開いている間は背景（ページ全体）をスクロールさせない。本文・ヘッダー・背景のどこを触っても、ページが動かないようにする
  useLayoutEffect(() => {
    if (!emailModal) return;
    const html = document.documentElement, body = document.body;
    const prev = [html.style.overflow, body.style.overflow, html.style.overscrollBehavior, body.style.overscrollBehavior];
    html.style.overflow = "hidden";
    body.style.overflow = "hidden";
    html.style.overscrollBehavior = "none";
    body.style.overscrollBehavior = "none";
    return () => { [html.style.overflow, body.style.overflow, html.style.overscrollBehavior, body.style.overscrollBehavior] = prev; };
  }, [!!emailModal]); // eslint-disable-line react-hooks/exhaustive-deps

  // モーダルが閉じたら window リスナーをクリーンアップ
  useEffect(() => {
    if (!emailModal) { cleanupRef.current?.(); cleanupRef.current = null; gesturesRef.current = null; }
  }, [emailModal]);

  // アンマウント時のクリーンアップ
  useEffect(() => { return () => { cleanupRef.current?.(); }; }, []);

  const onIframeLoad = useCallback(() => {
    if (cleanupRef.current) { cleanupRef.current(); cleanupRef.current = null; }

    const iframe = iframeRef.current;
    if (!iframe) return;
    const doc = iframe.contentDocument;
    if (!doc?.body) return;

    const bodyEl = doc.body;
    const htmlEl = doc.documentElement as HTMLElement;

    // ズームのセットアップでどこかが例外を投げても、本文自体は必ず見える状態にする
    // （zoom設定に失敗しただけで本文が真っ暗/非表示のままになるのを防ぐ）
    let fitScale = 1;
    const state = { x: 0, y: 0, scale: 1 };
    let naturalWidth = 1, naturalHeight = 1, frameWidth = 1, frameHeight = 1;
    let clamp = () => {};
    let updateTransform = () => {};

    // 自然な幅を測り直して倍率を決める。画像・フォントの読み込み後に本文が広がることがあるので何度か呼ぶ。
    // 測る間は前回の body 幅の固定と transform を外す（固定したままだと自然な幅が測れず、transform は座標を縮めてしまう）。
    // 利用者がまだ拡大していない間は全体が収まる倍率に合わせ直し、拡大済みなら倍率は保つ。
    const measure = () => {
      try {
        bodyEl.style.transform = 'none';
        bodyEl.style.width = '';
        let maxChildRight = 0;
        const bodyLeft = bodyEl.getBoundingClientRect().left;
        const all = bodyEl.querySelectorAll("*");
        for (let i = 0; i < all.length && i < MAX_MEASURED_ELEMENTS; i++) {
          const r = all[i].getBoundingClientRect();
          if (r.width > 0 && r.right - bodyLeft > maxChildRight) maxChildRight = r.right - bodyLeft;
        }
        naturalWidth = naturalContentWidth({
          bodyScrollWidth: bodyEl.scrollWidth,
          rootScrollWidth: htmlEl.scrollWidth,
          maxChildRight,
          bodyPaddingRight: parseFloat(doc.defaultView?.getComputedStyle(bodyEl).paddingRight ?? "0") || 0,
        });
        naturalHeight = Math.max(bodyEl.scrollHeight, 1);
        frameWidth = Math.max(iframe.clientWidth, 1);
        frameHeight = Math.max(iframe.clientHeight, 1);

        // body 幅を固定（リフロー防止）。html は元の iframe サイズのまま（広げるとメールの
        // メディアクエリが「デスクトップ幅」と誤認して再レイアウトし、見切れの原因になる）。
        // body の overflow は触らない（hidden だと、後から広がった分が body の箱で切れる）
        bodyEl.style.width = naturalWidth + 'px';
        htmlEl.style.overflow = 'hidden'; // ネイティブスクロール無効化（transform で制御するため）

        const prevFit = fitScale;
        fitScale = fitScaleFor(frameWidth, naturalWidth);
        state.scale = refitScale(state.scale, prevFit, fitScale);
        if (state.scale <= fitScale) state.x = 0;
        clamp();
        updateTransform();
      } catch (e) {
        logError("attachment.imageZoom", {}, e);
      } finally {
        bodyEl.style.opacity = '1'; // 測定の成否に関わらず必ず表示する（flash 防止 兼 フォールバック）
      }
    };
    clamp = () => {
      const cW = naturalWidth * state.scale;
      const cH = naturalHeight * state.scale;
      state.x = cW <= frameWidth ? 0 : Math.max(frameWidth - cW, Math.min(0, state.x));
      state.y = cH <= frameHeight ? 0 : Math.max(frameHeight - cH, Math.min(0, state.y));
    };
    updateTransform = () => {
      bodyEl.style.transform = `translate3d(${state.x}px,${state.y}px,0) scale(${state.scale})`;
    };
    measure();

    // 画像・フォント・ページ全体の読み込み後に測り直す（連続して呼ばれても1フレームに1回）
    let rafId = 0;
    const remeasure = () => {
      if (rafId) return;
      rafId = window.requestAnimationFrame(() => { rafId = 0; measure(); });
    };
    doc.addEventListener('load', remeasure, true); // 画像の load は伝播しないのでキャプチャで受ける
    doc.addEventListener('error', remeasure, true);
    doc.defaultView?.addEventListener('load', remeasure);
    void doc.fonts?.ready.then(remeasure).catch(() => {});
    const timers = [300, 1200].map(ms => window.setTimeout(remeasure, ms));

    // カーソル/ピンチ中心を固定してズーム
    const applyZoom = (newScale: number, pivotX: number, pivotY: number) => {
      const clamped = Math.max(fitScale, Math.min(5, newScale));
      const bpX = (pivotX - state.x) / state.scale;
      const bpY = (pivotY - state.y) / state.scale;
      state.x = pivotX - bpX * clamped;
      state.y = pivotY - bpY * clamped;
      state.scale = clamped;
      clamp();
      updateTransform();
    };

    // ホイール: ctrlKey → ズーム、else → パン（transform で制御、ネイティブスクロールなし）
    const onWheel = (e: WheelEvent) => {
      e.preventDefault();
      stopMomentum();
      if (e.ctrlKey) {
        applyZoom(state.scale * (e.deltaY < 0 ? 1.15 : 1 / 1.15), e.clientX, e.clientY);
      } else {
        const d = e.deltaMode === 0 ? 1 : 20;
        state.x -= e.deltaX * d;
        state.y -= e.deltaY * d;
        clamp();
        updateTransform();
      }
    };

    // マウスドラッグ（iframe 外に出ても追跡できるよう window に登録）
    let isDragging = false, iframeOffsetX = 0, iframeOffsetY = 0;
    let dragStartX = 0, dragStartY = 0, dragStartSX = 0, dragStartSY = 0;

    const onMouseDown = (e: MouseEvent) => {
      if (e.button !== 0) return;
      stopMomentum();
      const r = iframe.getBoundingClientRect();
      iframeOffsetX = r.left; iframeOffsetY = r.top;
      isDragging = true;
      dragStartX = e.clientX; dragStartY = e.clientY; // iframe 座標系
      dragStartSX = state.x; dragStartSY = state.y;
      htmlEl.style.cursor = 'grabbing';
    };
    const onWinMouseMove = (e: MouseEvent) => {
      if (!isDragging) return;
      // ボタンが離されていたらドラッグ終了（iframe 内 mouseup は window に伝播しないため）
      if (!(e.buttons & 1)) { isDragging = false; htmlEl.style.cursor = ''; return; }
      // parent 座標 → iframe 座標に変換してデルタを計算
      state.x = dragStartSX + (e.clientX - iframeOffsetX) - dragStartX;
      state.y = dragStartSY + (e.clientY - iframeOffsetY) - dragStartY;
      clamp();
      updateTransform();
    };
    const onWinMouseUp = () => {
      if (!isDragging) return;
      isDragging = false;
      htmlEl.style.cursor = '';
    };

    // タッチ: 1本指パン・2本指ピンチズーム
    const getDist = (t: Point[]) => {
      const dx = t[0].x - t[1].x, dy = t[0].y - t[1].y;
      return Math.sqrt(dx * dx + dy * dy);
    };
    const getMid = (t: Point[]) => ({ x: (t[0].x + t[1].x) / 2, y: (t[0].y + t[1].y) / 2 });

    let isPinching = false, lastTX = 0, lastTY = 0;
    let pinchStartDist = 0, pinchStartScale = 1;
    let pinchStartBodyX = 0, pinchStartBodyY = 0; // ジェスチャー開始時のピンチ中心 (body 座標)

    // 指を離したあとの慣性（端に着いたらその軸は止める）。新しく触る・ホイール・ドラッグ・閉じるで止める
    let raf = 0;
    let vx = 0, vy = 0, lastMoveAt = 0;
    const stopMomentum = () => { if (raf) { window.cancelAnimationFrame(raf); raf = 0; } };
    const startMomentum = () => {
      stopMomentum();
      if (Math.hypot(vx, vy) < MOMENTUM_MIN_SPEED || performance.now() - lastMoveAt > MOMENTUM_STALE_MS) return;
      let prev = performance.now();
      const frame = (now: number) => {
        const dt = Math.min(now - prev, 64); prev = now;
        const bx = state.x, by = state.y;
        state.x += vx * dt; state.y += vy * dt;
        clamp();
        updateTransform();
        const next = momentumStep(vx, vy, dt, state.x !== bx + vx * dt, state.y !== by + vy * dt);
        vx = next.vx; vy = next.vy;
        raf = next.moving ? window.requestAnimationFrame(frame) : 0;
      };
      raf = window.requestAnimationFrame(frame);
    };

    const touchStart = (pts: Point[]) => {
      stopMomentum();
      vx = 0; vy = 0;
      if (pts.length === 1) {
        lastTX = pts[0].x; lastTY = pts[0].y; lastMoveAt = 0;
      } else if (pts.length >= 2) {
        isPinching = true;
        vx = 0; vy = 0;
        pinchStartDist = Math.max(getDist(pts), 1);
        pinchStartScale = state.scale;
        const startMid = getMid(pts);
        pinchStartBodyX = (startMid.x - state.x) / state.scale;
        pinchStartBodyY = (startMid.y - state.y) / state.scale;
      }
    };

    const touchMove = (pts: Point[]) => {
      if (pts.length === 1 && !isPinching) {
        const now = performance.now(), dt = Math.max(now - lastMoveAt, 1);
        const dx = pts[0].x - lastTX, dy = pts[0].y - lastTY;
        // 速度は直近の動きを重く見てならす（1回の飛びで慣性が暴れないように）
        vx = lastMoveAt ? 0.7 * (dx / dt) + 0.3 * vx : 0;
        vy = lastMoveAt ? 0.7 * (dy / dt) + 0.3 * vy : 0;
        lastMoveAt = now;
        state.x += dx;
        state.y += dy;
        clamp();
        updateTransform();
        lastTX = pts[0].x; lastTY = pts[0].y;
      } else if (pts.length >= 2) {
        const dist = getDist(pts), mid = getMid(pts);
        // スケール: ジェスチャー開始時からの累積比率
        const newScale = Math.max(fitScale, Math.min(5, pinchStartScale * dist / pinchStartDist));
        // パン: ピンチ開始点 (body 座標固定) が現在のピンチ中心に来るよう offset を更新
        state.x = mid.x - pinchStartBodyX * newScale;
        state.y = mid.y - pinchStartBodyY * newScale;
        state.scale = newScale;
        clamp();
        updateTransform();
      }
    };

    const touchEnd = (pts: Point[]) => {
      if (pts.length < 2) {
        const wasPinching = isPinching;
        isPinching = false;
        if (pts.length === 1) { lastTX = pts[0].x; lastTY = pts[0].y; vx = 0; vy = 0; lastMoveAt = 0; }
        else if (!wasPinching) startMomentum();
      }
    };

    // 重ねた層をタップしたとき：その位置のリンクを開く（iframe の中のリンクと同じく新しいタブ。http(s)・mailto・tel だけ）
    const tap = (pt: Point) => {
      const link = doc.elementFromPoint(pt.x, pt.y)?.closest("a[href]");
      const raw = (link as HTMLAnchorElement | null | undefined)?.href;
      const href = typeof raw === "string" ? raw : "";
      if (/^(https?:|mailto:|tel:)/i.test(href)) window.open(href, "_blank", "noopener,noreferrer");
    };
    gesturesRef.current = { start: touchStart, move: touchMove, end: touchEnd, tap };

    // iframe の中のタッチ（マウスもある端末。動く環境では preventDefault でページのスクロール・拡大を止める）
    const pointsOf = (t: TouchList): Point[] => Array.from(t, p => ({ x: p.clientX, y: p.clientY }));
    const onTouchStart = (e: TouchEvent) => {
      touchStart(pointsOf(e.touches));
      if (e.touches.length >= 2) e.preventDefault();
    };
    const onTouchMove = (e: TouchEvent) => {
      if (e.cancelable) e.preventDefault();
      touchMove(pointsOf(e.touches));
    };
    const onTouchEnd = (e: TouchEvent) => touchEnd(pointsOf(e.touches));

    window.addEventListener('mousemove', onWinMouseMove);
    window.addEventListener('mouseup', onWinMouseUp);
    doc.addEventListener('wheel', onWheel, { passive: false });
    doc.addEventListener('mousedown', onMouseDown);
    doc.addEventListener('mouseup', onWinMouseUp); // iframe 内での mouseup（window には伝播しないため）
    doc.addEventListener('touchstart', onTouchStart, { passive: false });
    doc.addEventListener('touchmove', onTouchMove, { passive: false });
    doc.addEventListener('touchend', onTouchEnd);

    cleanupRef.current = () => {
      window.removeEventListener('mousemove', onWinMouseMove);
      window.removeEventListener('mouseup', onWinMouseUp);
      stopMomentum();
      timers.forEach(window.clearTimeout);
      if (rafId) window.cancelAnimationFrame(rafId);
    };
  }, []);

  // 重ねた層の指の位置を、iframe の中の座標にする（層は iframe とぴったり重なっている）
  const layerPoints = (e: ReactTouchEvent<HTMLDivElement>): Point[] => {
    const r = e.currentTarget.getBoundingClientRect();
    return Array.from(e.touches, t => ({ x: t.clientX - r.left, y: t.clientY - r.top }));
  };
  const onLayerTouchStart = (e: ReactTouchEvent<HTMLDivElement>) => {
    const pts = layerPoints(e);
    tapRef.current = pts.length === 1 ? { ...pts[0], moved: false } : null;
    gesturesRef.current?.start(pts);
  };
  const onLayerTouchMove = (e: ReactTouchEvent<HTMLDivElement>) => {
    const pts = layerPoints(e);
    const t = tapRef.current;
    if (t && (pts.length !== 1 || Math.hypot(pts[0].x - t.x, pts[0].y - t.y) > TAP_SLOP_PX)) t.moved = true;
    gesturesRef.current?.move(pts);
  };
  const onLayerTouchEnd = (e: ReactTouchEvent<HTMLDivElement>) => {
    gesturesRef.current?.end(layerPoints(e));
    const t = tapRef.current;
    if (e.touches.length > 0) { if (t) t.moved = true; return; }
    tapRef.current = null;
    if (t && !t.moved && e.type === "touchend") gesturesRef.current?.tap(t);
  };

  if (!emailModal) return null;

  const { email, htmlBody, isLoading } = emailModal;
  const showHtml = !isLoading && !!htmlBody;
  const showText = !isLoading && !htmlBody;
  // 外部の画像を毎回読み込むかは、共通設定に従う
  const neverRemote = app.actions.neverLoadImagesFor(email.accountId);
  const allowRemote = !neverRemote && (app.actions.alwaysLoadImagesFor(email.accountId) || remoteAllowedFor === email.id);
  const remoteBlocked = showHtml && !allowRemote && !neverRemote && hasRemoteContent(htmlBody!);

  return (
    <Sheet page onClose={closeEmailModal} label="メール" className="sm:max-w-3xl h-[calc(100dvh-3.5rem)]">
        {/* 見出し（件名と ×）は固定。設定・検索と同じ部品 */}
        <SheetHeader title={email.subject || "(件名なし)"} onClose={closeEmailModal} />
        <div className="px-4 pb-3 border-b border-line flex-shrink-0">
          <div className="text-xs text-muted truncate">{email.from}</div>
          {/* 宛先は設定に関係なく出す。Bcc は自分が送ったメール（送信済み）にだけ残っている */}
          {([["To", email.to], ["Cc", email.cc], ["Bcc", email.bcc]] as const).map(([label, value]) => value ? (
            <div key={label} className="text-xs text-muted truncate" title={value}>
              <span className="text-faint">{label}: </span>{value}
            </div>
          ) : null)}
          <div className="text-xs text-faint">
            {new Date(email.date).toLocaleString("ja-JP")}
            {/* 場所は色ではなく文字で出す（場所の色分けは廃止した） */}
            <span className="ml-2">場所: {BOX_LABELS[getFindBarBoxKey(email)]}</span>
          </div>
        </div>

        {/* 外部の画像は既定で読み込まない（読み込むと送信者に開封が伝わるため） */}
        {remoteBlocked && (
          <div className="flex items-center gap-2 px-4 py-2 text-xs text-fg-3 bg-sunken border-b border-line flex-shrink-0">
            <span className="flex-1 min-w-0">外部の画像を読み込んでいません</span>
            <button onClick={() => setRemoteAllowedFor(email.id)} className="flex-shrink-0 font-bold px-2 py-0.5 rounded border border-line text-fg-2 hover:text-fg">
              画像を表示
            </button>
          </div>
        )}

        {/* コンテンツ - 両モードとも h-full で同一高さ */}
        <div className="relative flex-1 min-h-0">
          {isLoading && (
            <div className="flex items-center justify-center h-full text-muted text-sm">
              {LOADING}
            </div>
          )}
          {/* 取り直しても本文を読めなかったとき（useEmailModals.ts）。読めた分（冒頭など）は下にそのまま出す */}
          {!isLoading && emailModal.failed && (
            <LoadFailed target="本文" className="justify-center px-4 py-2 bg-surface-2 border-b border-line" onRetry={() => app.actions.retryEmailModal(email)} />
          )}
          {showHtml && (
            <iframe
              ref={iframeRef}
              srcDoc={prepareEmailHtml(htmlBody!, allowRemote)}
              sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin"
              className="w-full h-full border-none block bg-white"
              title="メール本文"
              onLoad={onIframeLoad}
            />
          )}
          {showHtml && touchLayer && (
            <div
              aria-hidden="true"
              className="absolute inset-0"
              style={{ touchAction: "none" }}
              onTouchStart={onLayerTouchStart}
              onTouchMove={onLayerTouchMove}
              onTouchEnd={onLayerTouchEnd}
              onTouchCancel={onLayerTouchEnd}
            />
          )}
          {showText && (
            <div className="overflow-y-auto overscroll-contain h-full p-4 bg-white">
              <pre className="text-gray-800 text-sm whitespace-pre-wrap break-words font-sans leading-relaxed select-text">
                <BodyWithLinks text={email.body || ""} />
              </pre>
            </div>
          )}
        </div>
    </Sheet>
  );
}
