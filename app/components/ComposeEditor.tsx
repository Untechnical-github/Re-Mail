"use client";
// 書式付きの入力欄（画面の部品）。編集の処理は app/lib/composeEditor.ts、HTML の安全化・整形は app/lib/composeHtml.ts。
// 書式のボタンは無い（貼り付けた書式を安全化して保つ・Ctrl+B などのキー操作・リンク（Ctrl+K）だけ。README §14.4）
import { useEffect, useMemo, useRef, useState } from "react";
import { flushSync } from "react-dom";
import { ComposeEditorController, editorSrcDoc, isLinkUrl, type EditorFormatState, type InlineImage } from "../lib/composeEditor";
import { loadFailed, LOAD_RETRY_DELAYS_MS } from "../lib/loadRetry";
import { Button, FIELD_INPUT, Sheet, SheetFooter, SheetPage } from "./kit";

export type ComposeEditorApi = {
  getHtml: () => string;
  getImages: () => InlineImage[];
  setContent: (html: string, images: InlineImage[]) => void;
  // カーソルの位置に入れる（ドライブへ上げたファイルのリンク。安全化は composeEditor.ts）
  insertHtml: (html: string) => boolean;
  focus: () => void;
};

type Props = {
  // 中身を入れ替えるときに増やす（チャットの切り替え・下書きの読み戻し・署名や引用の入れ替え）
  loadSeq: number;
  loadHtml: string;
  loadImages: InlineImage[];
  allowRemoteImages: boolean;
  disabled: boolean;
  placeholder: string;
  bodyEmpty: boolean;
  apiRef: React.MutableRefObject<ComposeEditorApi | null>;
  onChange: (html: string, images: InlineImage[]) => void;
  onFocus: () => void;
  // onRetry：その操作をもう一度行う（入力欄の読み込みに失敗したときなど。上限の知らせには付けない）
  onError: (message: string, onRetry?: () => void) => void;
  onDropFiles: (files: File[]) => void;
  // 添付ファイルの合計バイト数（本文中の画像と合わせて25MBまで。超える画像はドライブのリンクにする）
  attachmentBytes: () => number;
  onLargeImages: (files: File[]) => void;
  // Enter で送る（渡したときだけ。送れたら true。Shift+Enter は改行）
  onEnterSend?: () => boolean;
  // Ctrl/⌘+F（メッセージ画面の検索を開けたら true。false ならブラウザ標準の検索）
  onFindKey?: () => boolean;
  light?: boolean;
};

const EMPTY_STATE: EditorFormatState = { bold: false, italic: false, underline: false, strike: false, ol: false, ul: false, align: "left", face: null, size: null, link: null, hasSelection: false, rect: null, image: null };

export function ComposeEditor(props: Props) {
  const { loadSeq, loadHtml, loadImages, allowRemoteImages, disabled, placeholder, bodyEmpty, apiRef } = props;
  const iframeRef = useRef<HTMLIFrameElement>(null);
  const ctrlRef = useRef<ComposeEditorController | null>(null);
  const cbRef = useRef(props);
  useEffect(() => { cbRef.current = props; });
  // テーマ（ライトなら入力欄の文字を暗くする）。iframe を付け直したときにも当てる
  const lightRef = useRef(!!props.light);
  useEffect(() => { lightRef.current = !!props.light; ctrlRef.current?.setLight(!!props.light); }, [props.light]);
  const [ready, setReady] = useState(false);
  // iframe の中の document に付け直した回数（付け直したら中身を入れ直す）
  const [attachSeq, setAttachSeq] = useState(0);
  const [fmt, setFmt] = useState<EditorFormatState>(EMPTY_STATE);
  // 入力してから中身の通知（onChange）が届くまで。日本語の変換中は onChange が来ないため、bodyEmpty だけで出すとプレースホルダが入力文に重なっていた（2026-12-15 本番）
  const [typing, setTyping] = useState(false);
  const [linkOpen, setLinkOpen] = useState(false);
  const [linkUrl, setLinkUrl] = useState("");
  const changeTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  // 「メールの外部の画像」の設定が変わったら iframe を作り直す（中の CSP は最初の HTML でしか決められないため）
  const srcDoc = useMemo(() => editorSrcDoc(allowRemoteImages), [allowRemoteImages]);

  // iframe を読み終わったら編集できる状態にする
  useEffect(() => {
    const iframe = iframeRef.current;
    if (!iframe) return;
    let ctrl: ComposeEditorController | null = null;
    // 準備に失敗したときの自動の作り直し（回数は LOAD_RETRY_DELAYS_MS まで。入力欄の中身は作り直しのあとに入れ直すので失われない）
    let tries = 0;
    let retryTimer: ReturnType<typeof setTimeout> | null = null;
    const onLoad = () => {
      // 読み込みの前の空のページ（about:blank）には付けない。中の CSP がある最初の HTML を読み終わってから付ける
      if (!iframe.contentDocument?.querySelector('meta[http-equiv="Content-Security-Policy"]')) return;
      ctrl?.destroy();
      ctrl = new ComposeEditorController(iframe, {
        onChange: () => {
          if (changeTimer.current) clearTimeout(changeTimer.current);
          changeTimer.current = setTimeout(() => {
            const c = ctrlRef.current;
            if (!c) return;
            cbRef.current.onChange(c.getHtml(), c.getImages());
            // ここからは bodyEmpty（いまの中身から作った値）でプレースホルダを決める
            setTyping(false);
          }, 250);
        },
        onFormatState: setFmt,
        onFocus: () => cbRef.current.onFocus(),
        // 押したときも送信スペースを開く（開くのは onFocus と同じ）。フォーカスより先に欄を出し終えておくため、その場で描き直す（composeEditor.ts）
        onPress: () => flushSync(() => cbRef.current.onFocus()),
        onError: (m) => cbRef.current.onError(m),
        onLinkRequest: () => { setLinkUrl(""); setLinkOpen(true); },
        onDropFiles: (files) => cbRef.current.onDropFiles(files),
        attachmentBytes: () => cbRef.current.attachmentBytes(),
        onLargeImages: (files) => cbRef.current.onLargeImages(files),
        onEnterKey: () => !!cbRef.current.onEnterSend?.(),
        onFindKey: () => !!cbRef.current.onFindKey?.(),
        onTyping: () => setTyping(true),
      });
      if (!ctrl.attach()) {
        ctrl.destroy(); ctrl = null;
        if (tries < LOAD_RETRY_DELAYS_MS.length) {
          retryTimer = setTimeout(onLoad, LOAD_RETRY_DELAYS_MS[tries++]);
        } else {
          cbRef.current.onError(loadFailed("入力欄"), () => { tries = 0; onLoad(); });
        }
        return;
      }
      tries = 0;
      ctrlRef.current = ctrl;
      ctrl.setLight(!!lightRef.current);
      setReady(true);
      setAttachSeq(n => n + 1);
    };
    iframe.addEventListener("load", onLoad);
    // すでに読み終わっていたとき
    if (iframe.contentDocument?.readyState === "complete" && iframe.contentDocument.body) onLoad();
    return () => {
      iframe.removeEventListener("load", onLoad);
      if (retryTimer) clearTimeout(retryTimer);
      // 知らせの待ち時間のうちに閉じた（メッセージ画面を閉じた・作り直した）ときも、打った分を知らせてから外す（入力を失わない）
      if (changeTimer.current && ctrl && ctrlRef.current === ctrl) {
        clearTimeout(changeTimer.current);
        changeTimer.current = null;
        cbRef.current.onChange(ctrl.getHtml(), ctrl.getImages());
      }
      ctrl?.destroy(); ctrlRef.current = null; setReady(false);
    };
  }, [srcDoc]);

  // 中身の入れ替え
  useEffect(() => {
    const c = ctrlRef.current;
    if (!ready || !c) return;
    c.setContent(loadHtml, loadImages);
    setTyping(false);
    // 引用・署名はたたんだまま（開く「…」ボタンは 2026-12-19 本人指示でやめた。送るときは含める）
    c.setFolded(true);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 入れ替えの番号が変わったとき・付け直したときだけ入れる（入力のたびに入れ直さない）
  }, [loadSeq, ready, attachSeq]);

  useEffect(() => {
    const api: ComposeEditorApi | null = ready && ctrlRef.current ? {
      getHtml: () => ctrlRef.current?.getHtml() ?? "",
      getImages: () => ctrlRef.current?.getImages() ?? [],
      setContent: (html, images) => ctrlRef.current?.setContent(html, images),
      insertHtml: (html) => ctrlRef.current?.insertHtml(html) ?? false,
      focus: () => ctrlRef.current?.focus(),
    } : null;
    apiRef.current = api;
    // 外したら（メッセージ画面を閉じた・作り直した）残さない。残すと空の中身を返し、下書きが空で上書きされていた（2026-12-19）
    return () => { if (apiRef.current === api) apiRef.current = null; };
  }, [ready, apiRef]);

  // 下書きの準備ができていない・送信取り消しを待っているあいだは編集させない
  useEffect(() => {
    if (ready) ctrlRef.current?.setEditable(!disabled);
  }, [disabled, ready]);

  return (
    <div className="flex-1 min-w-0 relative" onClick={(e) => e.stopPropagation()}>
      {/* 本文（引用・署名はたたんで隠す） */}
      <div className="flex items-end min-w-0">
      <div className="relative flex-1 min-w-0">
        <iframe
          ref={iframeRef}
          title="本文"
          // 入力欄だけは allow-scripts を付ける（Safari で入力のイベントを受けるため。README §18.3）。
          // 守りは中の CSP・画面の CSP・入れるときの安全化・見張り。メール本文を表示する iframe には付けない
          sandbox="allow-same-origin allow-scripts"
          srcDoc={srcDoc}
          className="block w-full border-0 bg-transparent"
          style={{ height: 32, maxHeight: "min(40dvh, 13rem)" }}
        />
        {bodyEmpty && !typing && (
          <div className="absolute left-0 top-1 text-[16px] leading-6 text-faint pointer-events-none truncate max-w-full px-2">{placeholder}</div>
        )}
      </div>

      </div>

      {/* リンクの入力（http・https・mailto だけ） */}
      {linkOpen && (
        <Sheet page z="z-[90]" label="リンク" onClose={() => setLinkOpen(false)}>
          <SheetPage title="リンク" onClose={() => setLinkOpen(false)}
            footer={
              <SheetFooter>
                {fmt.link && <Button variant="ghost" onClick={() => { ctrlRef.current?.exec("unlink"); setLinkOpen(false); }}>リンクを外す</Button>}
                <Button disabled={!isLinkUrl(linkUrl)} onClick={() => { if (ctrlRef.current?.insertLink(linkUrl)) setLinkOpen(false); }}>リンクにする</Button>
              </SheetFooter>
            }>
            <input autoFocus type="url" inputMode="url" value={linkUrl} onChange={(e) => setLinkUrl(e.target.value)} placeholder="https://" onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); if (ctrlRef.current?.insertLink(linkUrl)) setLinkOpen(false); } }} className={FIELD_INPUT} />
          </SheetPage>
        </Sheet>
      )}
    </div>
  );
}
