"use client";

import type { Dispatch, RefObject, SetStateAction } from "react";
import { useEffect, useState } from "react";
import { undoSecondsLeft } from "../lib/sendUndo";
import dynamic from "next/dynamic";
import type { MailAppHook } from "../hooks/useMailApp";
import { getFileIcon, formatFileSize, PaperclipIcon, SendIcon } from "./ui";
import { summarizeRecipients, ROLE_LABELS, ROLE_HINTS, type RecipientRole } from "../lib/composeRecipients";
// 書式付きの入力欄は、チャットを開いたときに読み込む（最初の表示を遅くしない）
const ComposeEditor = dynamic(() => import("./ComposeEditor").then(m => m.ComposeEditor), { ssr: false, loading: () => <div className="flex-1 h-8" /> });

// 入力欄（送信スペース：送信元・送信先・返信元・件名・添付・書式・本文・送信ボタン）。page.tsx から分けたもの（動きは同じ）。
// 送信スペースの開閉の状態（送信先の欄・書式のバー）と、外を押したらたたむ処理は、チャットを移っても続くよう page.tsx に置いたまま
// 書式のツールバー（「Aa」で開くすべての書式）を出すか。2026-12-14 に一旦やめた（README §14.4）。部品（ComposeEditor の fullBar）は残してある。
// 貼り付けた書式（太字・リンク・箇条書きなど）は、今までどおり安全化して残し、HTML パートとして送る
const FORMAT_TOOLBAR_ENABLED = false;

// 送信取り消しの帯：「n秒後に送信します」と「取り消す」。秒は1秒ごとに数え直す
function SendUndoBanner({ until, onCancel }: { until: number; onCancel: () => void }) {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const t = setInterval(() => setNow(Date.now()), 250);
    return () => clearInterval(t);
  }, []);
  return (
    <div role="status" className="flex items-center gap-3 mb-2 px-3 py-2 rounded bg-[#2B2D31] border border-[#4752C4] text-sm text-gray-200">
      <span className="flex-1">{undoSecondsLeft(until, now)}秒後に送信します</span>
      <button type="button" onClick={(e) => { e.stopPropagation(); onCancel(); }} className="px-3 py-1 rounded bg-[#5865F2] hover:bg-[#4752C4] text-white text-xs font-bold">取り消す</button>
    </div>
  );
}

export function Composer({ app, composeRef, selectedRoom, recipientsOpen, setRecipientsOpenRoom, fullBarOpen, setFullBarOpen, showComposeExtras, noRecipients }: {
  app: MailAppHook;
  composeRef: RefObject<HTMLDivElement | null>;
  selectedRoom: MailAppHook["state"]["selectedSender"];
  recipientsOpen: boolean;
  setRecipientsOpenRoom: Dispatch<SetStateAction<string | null>>;
  fullBarOpen: boolean;
  setFullBarOpen: Dispatch<SetStateAction<boolean>>;
  showComposeExtras: boolean;
  noRecipients: boolean;
}) {
  const { auth, state, actions, computed, refs } = app;
  return (
              <div
                ref={composeRef}
                className="p-4 bg-[#313338] cursor-default"
                onClick={(e) => e.stopPropagation()}
                onPointerDown={() => actions.setComposeActive(true)}
                onFocus={() => actions.setComposeActive(true)}
              >
                {/* 送信取り消しを待っているあいだ（設定でオンの人だけ）。ほかのチャットを開いていても、送るまで出す */}
                {state.pendingSend && <SendUndoBanner until={state.pendingSend.until} onCancel={actions.cancelPendingSend} />}
                <div
                  className="bg-[#383A40] rounded-lg p-3 border border-[#1E1F22]"
                >
                  {/* 送信元：実際に使う From（元のメールが自分のエイリアス宛てなら、そのエイリアス）を、アカウントのアイコン・名前と一緒に出す（送り間違えを防ぐ）。
                      押すと送信元のアドレスを選ぶ画面を開く。差出人に使えるアドレスが全アカウントで1つだけなら押せない */}
                  {showComposeExtras && computed.sendFrom && (() => {
                    const from = computed.sendFrom!;
                    const me = auth.session?.user?.email || "";
                    const profile = from.account === me ? { name: auth.session?.user?.name || undefined, picture: auth.session?.user?.image || undefined } : state.linkedAccountProfiles[from.account];
                    // 差出人に使えるアドレスが全アカウントで2つ以上あれば切り替えられる（連携アカウント・エイリアス）。
                    // グループでは送信元を切り替えない（グループはアカウント・自分のアドレスごとのため）
                    const canSwitch = !(selectedRoom && state.chatConfigs[selectedRoom]?.isGroup) && state.senderChoiceList.length > 1;
                    return (
                      <button
                        type="button"
                        disabled={!canSwitch}
                        title={canSwitch ? "押すと送信元を変更します" : undefined}
                        onClick={(e) => {
                          e.stopPropagation();
                          if (!canSwitch) return;
                          actions.setModal({ type: "select_send_account", targetMode: "current_chat", targets: [] });
                          window.history.pushState({ action: "modal" }, "", window.location.href);
                        }}
                        className={`w-full flex items-center gap-2 bg-[#2B2D31] text-gray-300 p-2 rounded text-xs mb-2 border-l-4 border-[#5865F2] text-left transition ${canSwitch ? "hover:bg-[#35373C]" : "cursor-default"}`}
                      >
                        <span className="text-gray-400 flex-shrink-0">送信元:</span>
                        {/* eslint-disable-next-line @next/next/no-img-element -- アカウントの小さなプロフィール画像。next/image の最適化は Worker の中継が増えるので使わない（ほかのアカウント画像と同じ） */}
                        <img src={profile?.picture || `/api/avatar?name=${encodeURIComponent(profile?.name || from.account)}`} alt="" referrerPolicy="no-referrer" className="w-5 h-5 rounded-full flex-shrink-0" />
                        <span className="truncate flex-1" title={from.address}>
                          {/* 差出人の表示名がアカウントの名前と同じ（主アドレス・プラスエイリアスなど）なら、名前は1回だけ出す */}
                          {profile?.name && profile.name.trim() !== (from.displayName || "").trim() && <span className="font-bold text-gray-200 mr-1">{profile.name}</span>}
                          {from.displayName ? `${from.displayName} <${from.address}>` : from.address}
                          {from.isAlias && <span className="text-gray-500">（{from.account} のエイリアス）</span>}
                        </span>
                      </button>
                    );
                  })()}
                  {/* Gmail の送信元に無いアドレス（手で足したアドレス・確認待ちのアドレス）のチャットでは、そのアドレスからは送れないので主アドレスから送ることを伝える（絶対ルール2）。主アドレスのプラスエイリアスは送れるので出ない */}
                  {showComposeExtras && computed.sendFrom?.cannotSendFrom && (
                    <div className="text-[11px] text-gray-400 mb-2 px-1">
                      このアドレス（{computed.sendFrom.cannotSendFrom}）からは送信できないため、{computed.sendFrom.address} から送信されます
                    </div>
                  )}
                  {/* 送信先：たたんでいるときは1行の要約。開くと1人ずつのチップ（押すと確認を挟んで外す）と「＋ 送信先を追加」 */}
                  {/* グループでも個人チャットと同じく To／Cc／Bcc を編集できる（初期値はメンバー全員の To。送った宛先の組み合わせでチャットに振り分ける） */}
                  {showComposeExtras && (
                    <div className="bg-[#2B2D31] text-gray-300 rounded text-xs mb-2 border-l-4 border-[#5865F2]">
                      <button
                        type="button"
                        onClick={(e) => { e.stopPropagation(); setRecipientsOpenRoom(recipientsOpen ? null : selectedRoom); }}
                        className="w-full flex items-center gap-2 p-2 text-left hover:bg-[#35373C] rounded transition"
                        aria-expanded={recipientsOpen}
                        title={recipientsOpen ? "押すと送信先をたたみます" : "押すと送信先を1人ずつ表示します"}
                      >
                        <span className="text-gray-400 flex-shrink-0">送信先:</span>
                        <span className={`truncate flex-1 ${noRecipients ? "text-red-400 font-bold" : ""}`}>
                          {noRecipients ? "送信先がありません" : summarizeRecipients(state.recipients)}
                        </span>
                      </button>
                      {recipientsOpen && (
                        <div className="px-2 pb-2 flex flex-col gap-1 max-h-[30dvh] overflow-y-auto">
                          {state.recipients.map(r => (
                            // 1人ずつ：立場（To / Cc / Bcc）をその場で変えられ、× で外す（確認あり）。個人・グループで同じ部品
                            <div
                              key={r.address}
                              title={r.address}
                              className="flex items-center gap-2 px-2 py-1.5 rounded bg-black/20 border border-white/10 text-left"
                            >
                              {/* eslint-disable-next-line @next/next/no-img-element -- 名前から作る小さなアイコン（Re:Mail 自身の /api/avatar。外部には通信しない） */}
                              <img src={`/api/avatar?name=${encodeURIComponent(r.name || r.address)}`} alt="" className="w-5 h-5 rounded-full flex-shrink-0" />
                              <span className="min-w-0 flex-1">
                                <span className="block truncate text-gray-200 font-bold">{r.name || r.address}</span>
                                {ROLE_HINTS[r.role] && <span className="block truncate text-[11px] text-gray-500">{ROLE_HINTS[r.role]}</span>}
                              </span>
                              <select
                                aria-label={`${r.name || r.address}の立場`}
                                value={r.role}
                                onClick={(e) => e.stopPropagation()}
                                onChange={(e) => actions.setComposeRecipientRole(r.address, e.target.value as RecipientRole)}
                                className="bg-[#1E1F22] text-[11px] text-gray-200 rounded px-1.5 py-1 flex-shrink-0 max-w-[11rem]"
                              >
                                {(Object.keys(ROLE_LABELS) as RecipientRole[]).map(role => <option key={role} value={role}>{ROLE_LABELS[role]}</option>)}
                              </select>
                              <button
                                type="button"
                                title={`${r.name || r.address}を送信先から外す`}
                                aria-label={`${r.name || r.address}を送信先から外す`}
                                onClick={(e) => { e.stopPropagation(); actions.removeComposeRecipient(r.address); }}
                                className="text-gray-400 hover:text-white font-bold px-1 flex-shrink-0"
                              >
                                ×
                              </button>
                            </div>
                          ))}
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              actions.setModal({ type: "select_recipients", targetMode: "current_chat", targets: [] });
                              window.history.pushState({ action: "modal" }, "", window.location.href);
                            }}
                            className="font-bold px-2 py-1.5 text-left text-[#5865F2] hover:text-white"
                          >
                            ＋ 送信先を追加
                          </button>
                        </div>
                      )}
                    </div>
                  )}
                  {showComposeExtras && (
                  <div className="flex items-center bg-[#2B2D31] text-gray-300 rounded text-xs mb-2 border-l-4 border-[#5865F2]">
                    {/* 欄を押すと返信元を選ぶ画面を開く */}
                    <button
                      type="button"
                      title={state.replyToMessage ? "押すと返信元を変更します" : "押すと返信元を選びます"}
                      onClick={(e) => {
                        e.stopPropagation();
                        actions.setModal({ type: "select_reply_target", targetMode: "current_chat", targets: [] });
                        window.history.pushState({ action: "modal" }, "", window.location.href);
                      }}
                      className="flex-1 min-w-0 flex items-center gap-2 p-2 text-left hover:bg-[#35373C] rounded transition"
                    >
                      <span className="text-gray-400 flex-shrink-0">返信元:</span>
                      <span className={`truncate flex-1 ${state.replyToMessage ? "" : "text-gray-500"}`}>
                        {state.replyToMessage ? (state.replyToMessage.subject || state.replyToMessage.snippet || "(件名なし)") : "なし（新しいメール）"}
                      </span>
                    </button>
                    {state.replyToMessage && (
                      <button title="返信元を外す" onClick={(e) => {
                        e.stopPropagation();
                        // 引用と、返信元を選んだときに自動で入れた件名（Re: 元の件名）も一緒に消す。自分で書き換えた件名は残す
                        actions.clearReplyTarget();
                      }} className="font-bold px-2 py-2 hover:text-white flex-shrink-0">×</button>
                    )}
                  </div>
                  )}
                  {/* 件名は返信元が無いとき（新しいメール）だけ。返信の件名はスレッドが分かれないよう元の件名に揃える */}
                  {showComposeExtras && !state.replyToMessage && <input type="text" placeholder="件名 (省略可)" value={state.replySubject} onChange={(e) => actions.setReplySubject(e.target.value)} onClick={(e) => e.stopPropagation()} className="w-full text-sm px-2 py-1 mb-2 bg-transparent text-white focus:outline-none placeholder-gray-500 font-medium border-b border-[#2B2D31]" />}
                  {state.replyAttachments.length > 0 && (
                    <div className="flex flex-wrap gap-2 mb-2">
                      {state.replyAttachments.map((att, idx) => (
                        <div key={`${att.filename}-${idx}`} className="flex items-center gap-2 px-2.5 py-1.5 rounded-lg bg-black/20 border border-white/10 max-w-[220px]">
                          <span className="flex-shrink-0">{getFileIcon(att.mimeType, "w-4 h-4")}</span>
                          <div className="min-w-0">
                            <div className="text-xs font-bold truncate text-gray-200">{att.filename}</div>
                            <div className="text-[10px] text-gray-400">{formatFileSize(att.size)}</div>
                          </div>
                          <button onClick={(e) => { e.stopPropagation(); actions.removeReplyAttachment(idx); }} className="text-gray-400 hover:text-white font-bold px-1 flex-shrink-0">×</button>
                        </div>
                      ))}
                    </div>
                  )}
                  {state.attachError && (
                    <div className="text-xs text-red-400 mb-2">{state.attachError}</div>
                  )}
                  {/* Gmail の下書きとの同期の知らせ（保存できていない・ほかで変更された など）。トーストは出さない。入力は端末に残っている */}
                  {state.gmailDraftNotice && (
                    <div className="text-[11px] text-gray-400 mb-1">
                      {state.gmailDraftNotice.text}
                      {state.gmailDraftNotice.actionLabel && state.gmailDraftNotice.onAction && (
                        <button onClick={(e) => { e.stopPropagation(); state.gmailDraftNotice?.onAction?.(); }} className="ml-2 text-[#5865F2] hover:underline font-bold">{state.gmailDraftNotice.actionLabel}</button>
                      )}
                    </div>
                  )}
                  {/* 同じ相手への Gmail の下書きがほかにもあるとき（押すと一覧から選べる） */}
                  {state.gmailDraftOthers > 0 && (
                    <button onClick={(e) => { e.stopPropagation(); actions.openGmailDraftOthers(); }} className="text-[11px] text-gray-400 hover:text-gray-200 hover:underline mb-1 block">ほかに下書きが{state.gmailDraftOthers}件</button>
                  )}
                  <div className="flex items-end gap-2">
                    <label
                      title="ファイルを添付"
                      className="flex-shrink-0 text-gray-400 hover:text-white transition p-2 rounded cursor-pointer"
                      onClick={(e) => e.stopPropagation()}
                    >
                      <input
                        type="file"
                        multiple
                        className="hidden"
                        onChange={(e) => { if (e.target.files && e.target.files.length > 0) actions.addReplyAttachments(e.target.files); e.target.value = ""; }}
                      />
                      <PaperclipIcon className="w-5 h-5" />
                    </label>
                    {/* 書式（送信スペースを開いているときだけ出す） */}
                    {FORMAT_TOOLBAR_ENABLED && showComposeExtras && (
                      <button type="button" title="書式" aria-label="書式" aria-pressed={fullBarOpen} onPointerDown={(e) => e.preventDefault()} onClick={(e) => { e.stopPropagation(); setFullBarOpen(!fullBarOpen); }} className={`flex-shrink-0 px-1.5 py-2 rounded text-sm font-bold transition ${fullBarOpen ? "text-white bg-[#5865F2]" : "text-gray-400 hover:text-white"}`}>
                        Aa
                      </button>
                    )}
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
                      // Enter で送信（共通設定。オフなら Enter は改行のまま）。送信ボタンを押せないとき（本文が空・送信先なし・送信中）は改行にする
                      onEnterSend={state.uiPrefs.enterToSend ? () => {
                        if (state.isSending || !state.isDraftReady || state.composeBodyEmpty || noRecipients) return false;
                        actions.handleSend();
                        return true;
                      } : undefined}
                    />
                    <button title={noRecipients ? "送信先がありません" : "送信"} onClick={(e) => { e.stopPropagation(); actions.handleSend(); }} disabled={state.isSending || !state.isDraftReady || state.composeBodyEmpty || noRecipients} className="text-white px-4 py-2 rounded font-bold text-sm bg-[#5865F2] hover:bg-[#4752C4] transition disabled:bg-[#3f4147] disabled:text-gray-500 active:scale-95">
                      {state.isSending ? "..." : <SendIcon className="w-4 h-4" />}
                    </button>
                  </div>
                </div>
              </div>
  );
}
