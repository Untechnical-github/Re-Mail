"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import { useEffect, useState } from "react";
import { undoSecondsLeft } from "../lib/sendUndo";
import dynamic from "next/dynamic";
import type { MailAppHook } from "../hooks/useMailApp";
import { getFileIcon, formatFileSize, PaperclipIcon, SendIcon } from "./ui";
import { summarizeRecipients } from "../lib/composeRecipients";
import { replySubjectEdited, replySubjectFor } from "../lib/replyCompose";
import { Button, ChevronDown } from "./kit";

// 書式付きの入力欄は、チャットを開いたときに読み込む（最初の表示を遅くしない）
const ComposeEditor = dynamic(() => import("./ComposeEditor").then(m => m.ComposeEditor), { ssr: false, loading: () => <div className="flex-1 h-8" /> });

// 入力欄（送信スペース：差出人・宛先・返信元・件名・添付・書式・本文・送信ボタン）。page.tsx から分けたもの（動きは同じ）。
// 見た目（2026-12-15 UI刷新の段階3）：下の行は左に添付、真ん中に丸いピル型の本文、右に紫の丸い送信ボタン。下はセーフエリアの分だけ空ける
// 送信スペースの開閉の状態（宛先の欄・書式のバー）と、外を押したらたたむ処理は、チャットを移っても続くよう page.tsx に置いたまま
// 書式のツールバー（「Aa」で開くすべての書式）を出すか。2026-12-14 に一旦やめた（README §14.4）。部品（ComposeEditor の fullBar）は残してある。
// 貼り付けた書式（太字・リンク・箇条書きなど）は、今までどおり安全化して残し、HTML パートとして送る
const FORMAT_TOOLBAR_ENABLED = false;
// 送信スペースの欄（差出人・宛先・返信元の∨と件名の入力）の枠・丸み・文字の大きさ・背景。画面を取らないようほかの画面の欄（FIELD_INPUT）より低いまま、
// この4つは同じにする（2026-12-21 本人指示で入力欄と∨の欄を揃える。∨の欄は小さい文字だった）
const COMPOSE_FIELD_FRAME = "bg-surface rounded-xl text-sm mb-1.5 border border-line";

// 送信取り消しの帯：「n秒後に送信します」と「取り消す」。秒は1秒ごとに数え直す
function SendUndoBanner({ until, onCancel }: { until: number; onCancel: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  return (
    <div role="status" className="flex items-center gap-3 mb-2 pl-4 pr-1.5 py-1.5 rounded-card bg-surface border border-line text-sm text-fg-2">
      <span className="flex-1">{undoSecondsLeft(until, now)}秒後に送信します</span>
      <Button size="sm" onClick={(e) => { e.stopPropagation(); onCancel(); }}>取り消す</Button>
    </div>
  );
}

export function Composer({ app, composeRef, selectedRoom, fullBarOpen, setFullBarOpen, showComposeExtras, noRecipients }: {
  app: MailAppHook;
  composeRef: RefObject<HTMLDivElement | null>;
  selectedRoom: MailAppHook["state"]["selectedSender"];
  fullBarOpen: boolean;
  setFullBarOpen: Dispatch<SetStateAction<boolean>>;
  showComposeExtras: boolean;
  noRecipients: boolean;
}) {
  const { auth, state, actions, computed, refs } = app;
  // 下書きが2つ以上あり、まだ選んでいない（useGmailDraftInbound.ts）
  const pickFirst = state.draftPickerPending;
  return (
              <div
                ref={composeRef}
                className={`px-2 pointer-fine:px-4 pt-2 pb-[calc(0.5rem+env(safe-area-inset-bottom)+var(--rm-browser-bottom))] bg-app border-t border-line cursor-default pointer-events-auto`}
                onClick={(e) => e.stopPropagation()}
                onPointerDown={() => actions.setComposeActive(true)}
                onFocus={() => actions.setComposeActive(true)}
              >
                {/* 送信取り消しを待っているあいだ（設定でオンの人だけ）。ほかのチャットを開いていても、送るまで出す */}
                {state.pendingSend && <SendUndoBanner until={state.pendingSend.until} onCancel={actions.cancelPendingSend} />}
                <div>
                  {/* 差出人：実際に使う From（元のメールが自分のエイリアス宛てなら、そのエイリアス）を、アカウントのアイコン・名前と一緒に出す（送り間違えを防ぐ）。
                      押すと差出人のアドレスを選ぶ画面を開く。差出人に使えるアドレスが全アカウントで1つだけなら押せない */}
                  {showComposeExtras && computed.sendFrom && (() => {
                    const from = computed.sendFrom!;
                    const me = auth.session?.user?.email || "";
                    const profile = from.account === me ? { name: auth.session?.user?.name || undefined, picture: auth.session?.user?.image || undefined } : state.linkedAccountProfiles[from.account];
                    // 表示する差出人が2つ以上あるか、今の差出人が非表示でほかに表示するものがあれば切り替えられる（連携アカウント・エイリアス）。
                    // グループでは差出人を切り替えない（グループはアカウント・自分のアドレスごとのため）
                    const canSwitch = (state.senderChoiceList.length > 1
                        || (state.senderChoiceList.length === 1 && !(state.senderChoiceList[0].account.toLowerCase() === from.account.toLowerCase() && state.senderChoiceList[0].address === from.address.toLowerCase())));
                    return (
                      <button
                        type="button"
                        disabled={!canSwitch}
                        title={canSwitch ? "押すと差出人を変更します" : undefined}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!canSwitch) return;
                          actions.setModal({ type: "select_send_account", targetMode: "current_chat", targets: [] });
                          window.history.pushState({ action: "modal" }, "", window.location.href);
                        }}
                        className={`w-full flex items-center gap-2 ${COMPOSE_FIELD_FRAME} text-fg-3 min-h-10 px-3 py-1.5 text-left transition ${canSwitch ? "hover:bg-hover" : "cursor-default"}`}
                      >
                        <span className="text-muted flex-shrink-0">差出人:</span>
                        {/* eslint-disable-next-line @next/next/no-img-element -- アカウントの小さなプロフィール画像。next/image の最適化は Worker の中継が増えるので使わない（ほかのアカウント画像と同じ） */}
                        <img src={profile?.picture || `/api/avatar?name=${encodeURIComponent(profile?.name || from.account)}`} alt="" referrerPolicy="no-referrer" className="w-5 h-5 rounded-full flex-shrink-0" />
                        <span className="flex-1 min-w-0 break-all" title={from.address}>
                          {/* 差出人の表示名がアカウントの名前と同じ（主アドレス・プラスエイリアスなど）なら、名前は1回だけ出す */}
                          {profile?.name && profile.name.trim() !== (from.displayName || "").trim() && <span className="font-bold text-fg-2 mr-1">{profile.name}</span>}
                          {from.displayName ? `${from.displayName} <${from.address}>` : from.address}
                          {from.isAlias && <span className="text-faint">（{from.account} のエイリアス）</span>}
                        </span>
                        <ChevronDown />
                      </button>
                    );
                  })()}
                  {/* Gmail の差出人に無いアドレス（手で足したアドレス・確認待ちのアドレス）のチャットでは、そのアドレスからは送れないので主アドレスから送ることを伝える（絶対ルール2）。主アドレスのプラスエイリアスは送れるので出ない */}
                  {showComposeExtras && computed.sendFrom?.cannotSendFrom && (
                    <div className="text-[11px] text-muted mb-1.5 px-2">
                      このアドレス（{computed.sendFrom.cannotSendFrom}）からは送信できないため、{computed.sendFrom.address} から送信されます
                    </div>
                  )}
                  {/* 宛先：押すと「宛先を追加」モーダルを直接開く（2026-12-20 本人指示）。中身は作成の宛先画面と同じで、候補はチェックボックス */}
                  {showComposeExtras && (
                    <div className={`${COMPOSE_FIELD_FRAME} text-fg-3`}>
                      <button
                        type="button"
                        onClick={(e) => {
                          e.stopPropagation();
                          actions.setModal({ type: "select_recipients", targetMode: "current_chat", targets: [] });
                          window.history.pushState({ action: "modal" }, "", window.location.href);
                        }}
                        className="w-full flex items-center gap-2 min-h-10 px-3 py-1.5 text-left hover:bg-hover rounded-xl transition"
                        title="押すと宛先を追加します"
                      >
                        <span className="text-muted flex-shrink-0">宛先:</span>
                        <span className={`flex-1 min-w-0 break-all ${noRecipients ? "text-danger-fg font-bold" : ""}`}>
                          {noRecipients ? "宛先がありません" : summarizeRecipients(state.recipients)}
                        </span>
                        <ChevronDown />
                      </button>
                    </div>
                  )}
                  {showComposeExtras && (
                  <div className={`flex items-center ${COMPOSE_FIELD_FRAME} text-fg-3`}>
                    {/* 欄を押すと返信元を選ぶ画面を開く */}
                    <button
                      type="button"
                      title={state.replyToMessage ? "押すと返信元を変更します" : "押すと返信元を選びます"}
                      onClick={(e) => {
                        e.stopPropagation();
                        actions.setModal({ type: "select_reply_target", targetMode: "current_chat", targets: [] });
                        window.history.pushState({ action: "modal" }, "", window.location.href);
                      }}
                      className="flex-1 min-w-0 flex items-center gap-2 min-h-10 px-3 py-1.5 text-left hover:bg-hover rounded-xl transition"
                    >
                      <span className="text-muted flex-shrink-0">返信元:</span>
                      <span className={`truncate flex-1 ${state.replyToMessage ? "" : "text-faint"}`}>
                        {state.replyToMessage ? (state.replyToMessage.subject || state.replyToMessage.snippet || "(件名なし)") : "なし（新しいメール）"}
                      </span>
                      <ChevronDown />
                    </button>
                    {state.replyToMessage && (
                      <button title="返信元を外す" onClick={(e) => {
                        e.stopPropagation();
                        // 引用と、返信元を選んだときに自動で入れた件名（Re: 元の件名）も一緒に消す。自分で書き換えた件名は残す
                        actions.clearReplyTarget();
                      }} aria-label="返信元を外す" className="font-bold w-10 h-10 rounded-full hover:bg-hover hover:text-fg flex-shrink-0">×</button>
                    )}
                  </div>
                  )}
                  {/* 件名。返信元を選んでいても変えられる（2026-12-20 本人指示。選ぶと「Re: 元の件名」が入る。空のまま送ると「Re: 元の件名」） */}
                  {showComposeExtras && <input type="text" placeholder={state.replyToMessage ? replySubjectFor(state.replyToMessage.subject || "") : "件名 (省略可)"} aria-label="件名" value={state.replySubject} onChange={(e) => actions.setReplySubject(e.target.value)} onClick={(e) => e.stopPropagation()} className={`w-full px-3 min-h-10 ${COMPOSE_FIELD_FRAME} text-fg focus:outline-none focus:border-primary placeholder-faint font-medium`} />}
                  {/* 返信の件名を書き換えたとき：純正 Gmail の「件名を編集」と同じく、相手や自分の Gmail で別のスレッドになることがあるのを送る前に伝える（絶対ルール2） */}
                  {showComposeExtras && state.replyToMessage && replySubjectEdited(state.replySubject, state.replyToMessage.subject || "") && (
                    <div className="text-[11px] text-muted mb-1.5 px-2">件名を変えると、Gmail では別のスレッドとして表示されることがあります（純正 Gmail で件名を編集したときと同じ）</div>
                  )}
                  {state.replyAttachments.length > 0 && (
                    <div className="flex flex-wrap gap-2 mb-2">
                      {state.replyAttachments.map((att, idx) => (
                        <div key={`${att.filename}-${idx}`} className="flex items-center gap-2 pl-2 pr-1 py-1.5 rounded-card bg-surface border border-line max-w-[240px]">
                          <span className="flex-shrink-0 w-8 h-8 rounded-lg bg-sunken flex items-center justify-center">{getFileIcon(att.mimeType, "w-4 h-4")}</span>
                          <div className="min-w-0">
                            <div className="text-xs font-bold truncate text-fg-2">{att.filename}</div>
                            <div className="text-[10px] text-muted">{formatFileSize(att.size)}</div>
                          </div>
                          <button aria-label={`${att.filename}を外す`} onClick={(e) => { e.stopPropagation(); actions.removeReplyAttachment(idx); }} className="text-muted hover:text-fg hover:bg-hover font-bold w-9 h-9 rounded-full flex-shrink-0">×</button>
                        </div>
                      ))}
                    </div>
                  )}
                  {state.attachError && (
                    <div className="text-xs text-danger-fg mb-2">{state.attachError}</div>
                  )}
                  {/* Gmail の下書きとの同期の知らせ（保存できていない・ほかで変更された など）。トーストは出さない。入力は端末に残っている */}
                  {state.gmailDraftNotice && (
                    <div className="text-[11px] text-muted mb-1">
                      {state.gmailDraftNotice.text}
                      {state.gmailDraftNotice.actionLabel && state.gmailDraftNotice.onAction && (
                        <button onClick={(e) => { e.stopPropagation(); state.gmailDraftNotice?.onAction?.(); }} className="ml-2 text-primary hover:underline font-bold">{state.gmailDraftNotice.actionLabel}</button>
                      )}
                    </div>
                  )}
                  <div className="flex items-end gap-1.5">
                    <label
                      title="ファイルを添付"
                      aria-label="ファイルを添付"
                      className="flex-shrink-0 w-tap h-tap rounded-full flex items-center justify-center text-muted hover:text-fg hover:bg-hover transition cursor-pointer"
                      // 下書きを選ぶまでは、添付も先に「下書きを選ぶ」を出す（どの下書きに付けるかを決めてから）
                      onPointerDown={pickFirst ? (e) => e.stopPropagation() : undefined}
                      onClick={(e) => { e.stopPropagation(); if (pickFirst) { e.preventDefault(); actions.openDraftPicker(); } }}
                    >
                      <input
                        type="file"
                        multiple
                        className="hidden"
                        onChange={(e) => { if (e.target.files && e.target.files.length > 0) actions.addReplyAttachments(e.target.files); e.target.value = ""; }}
                      />
                      <PaperclipIcon className="w-6 h-6" />
                    </label>
                    {/* 書式（送信スペースを開いているときだけ出す） */}
                    {FORMAT_TOOLBAR_ENABLED && showComposeExtras && (
                      <button type="button" title="書式" aria-label="書式" aria-pressed={fullBarOpen} onPointerDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); setFullBarOpen(!fullBarOpen); }} className={`flex-shrink-0 px-1.5 py-2 rounded text-sm font-bold transition ${fullBarOpen ? "text-white bg-primary" : "text-muted hover:text-fg"}`}>
                        Aa
                      </button>
                    )}
                    {/* 本文の丸いピル（複数行で伸びる。高さの上限は ComposeEditor の iframe が持つ） */}
                    <div className={`relative flex-1 min-w-0 flex items-center min-h-tap px-2 py-1.5 rounded-[22px] bg-sunken border border-line focus-within:border-primary transition-colors ${pickFirst ? "h-tap overflow-hidden" : ""}`}>
                    <ComposeEditor
                      loadSeq={state.editorLoad.seq}
                      loadHtml={state.editorLoad.html}
                      loadImages={state.editorLoad.images}
                      allowRemoteImages={actions.alwaysLoadImagesFor(actions.roomAccountEmail(state.selectedSender!))}
                      // 送信取り消しを待っているあいだは書き換えない（送る中身は押した時点のもの）
                      disabled={!state.isDraftReady || state.pendingSend?.room === state.selectedSender}
                      placeholder={`Message to ${actions.roomDisplayName(state.selectedSender!)}`}
                      bodyEmpty={state.composeBodyEmpty}
                      fullBarOpen={FORMAT_TOOLBAR_ENABLED && fullBarOpen && showComposeExtras}
                      apiRef={refs.editorApiRef}
                      onChange={actions.onEditorChange}
                      onFocus={() => actions.setComposeActive(true)}
                      onError={(m) => actions.showErrorToast(m)}
                      onDropFiles={(files) => actions.addReplyAttachments(files)}
                      onOpenFullBar={FORMAT_TOOLBAR_ENABLED ? () => { actions.setComposeActive(true); setFullBarOpen(true); } : undefined}
                      light={state.resolvedTheme === "light"}
                      // Enter で送信（共通設定。オフなら Enter は改行のまま）。送信ボタンを押せないとき（本文が空・宛先なし・送信中）は改行にする
                      onFindKey={() => { if (!state.selectedSender || state.modal) return false; actions.openFindBar(); return true; }}
                      onEnterSend={state.uiPrefs.enterToSend ? () => {
                        if (state.isSending || !state.isDraftReady || state.composeBodyEmpty || noRecipients) return false;
                        actions.handleSend();
                        return true;
                      } : undefined}
                    />
                    {/* 下書きが2つ以上あるあいだは中身を出さず、押したら「下書きを選ぶ」（入力欄は開かない。2026-12-19 本人指示） */}
                    {pickFirst && (
                      <button type="button" aria-label="下書きを選ぶ" className="absolute inset-0 w-full text-left px-4 text-[16px] text-faint truncate bg-sunken"
                        onPointerDown={(e) => e.stopPropagation()} onFocus={(e) => e.stopPropagation()}
                        onClick={(e) => { e.stopPropagation(); actions.openDraftPicker(); }}>
                        {`Message to ${actions.roomDisplayName(state.selectedSender!)}`}
                      </button>
                    )}
                    </div>
                    <button title={noRecipients ? "宛先がありません" : "送信"} aria-label={noRecipients ? "宛先がありません" : "送信"} onClick={(e) => { e.stopPropagation(); actions.handleSend(); }} disabled={pickFirst || state.isSending || !state.isDraftReady || state.composeBodyEmpty || noRecipients} className="flex-shrink-0 w-tap h-tap rounded-full flex items-center justify-center text-white font-bold text-sm bg-primary hover:bg-primary-strong transition disabled:bg-control disabled:text-faint active:scale-95">
                      {state.isSending ? "..." : <SendIcon className="w-5 h-5" />}
                    </button>
                  </div>
                </div>
              </div>
  );
}
