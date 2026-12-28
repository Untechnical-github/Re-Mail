// 送る：送信 API の呼び出し（自動で再試行しない。結果が分からなければ送信済みと照合する）・送る前の確認・返信・転送。
// useMailApp.ts から分けた（動きは変えない。中身は場所を移しただけ）
import { LOADING, loadFailed, loadWithRetry } from "../lib/loadRetry";
import { TOTAL_SIZE_LIMIT } from "../lib/noticeText";
import { normalizeUndoSeconds, openUndoWindow, type UndoWindow } from "../lib/sendUndo";
import { useEffect, useRef, type MutableRefObject } from "react";
import type { Session } from "next-auth";
import type { ChatConfig } from "../types/mail";
import type { Email } from "../types/email";
import { setCachedAttachment, attachmentCacheKey } from "../lib/attachmentCache";
import { removeDraft } from "../lib/drafts";
import { isComposeBodyEmpty, withSignature, withQuote, signatureOf, buildQuoteHtml, hasQuote } from "../lib/composeHtml";
import type { InlineImage } from "../lib/composeEditor";
import { type RoomKeyStr, asLocalKey, encodeRoomKey, decodeRoomKey } from "../lib/roomKey";
import { makeMessageId, isRateLimitReason, sendFailureRetryable } from "../lib/sendVerify";
import { excludesPartner, splitByRole, type ComposeRecipient, type RecipientRole } from "../lib/composeRecipients";
import { buildReferences, pickSendAs, chatSendAs, formatQuoteHeader, quoteTimeOf, extractHtmlBodyInner, forwardSubjectFor, composeForwardBodies } from "../lib/replyCompose";
import { finalizeOutgoing, headersOf, fromHeaderOf, type SendApiPayload } from "../lib/outgoingMail";
import { judgeDraftSend, type DraftSendVerdict } from "../lib/gmailDrafts";
import { logError, logWarn } from "../lib/safeLog";
import { createSendTrace, nextSendRequest, type SendTrace } from "../lib/sendTrace";
import type { useSendAs } from "./useSendAs";
import type { useDrafts, Attachment } from "./useDrafts";
import type { GmailDraftSyncApi } from "./useGmailDraftSync";
import type { SetState } from "./mailAppTypes";

// unconfirmed: 送れたか分からず、送信済みにも見つからなかった / unverifiable: 送信済みを確かめることもできなかった
type SendApiResult = { ok: true; id?: string; threadId?: string } | { ok: false; reason: "failed" | "unconfirmed" | "unverifiable"; status?: number; code?: string; gmailReason?: string };
// 送る中身（開いているチャットの入力。Gmail の下書きに保存するときは、開いていないチャットの端末の下書き）
export type OutgoingContent = {
  room: RoomKeyStr;
  subject: string;
  html: string;
  images: InlineImage[];
  insertedSignature: string | null;
  replyToMessage: Email | null;
  attachments: Attachment[];
  // 宛先（既定のときは開いているチャットの相手を To に1人）
  recipients: ComposeRecipient[];
  // Gmail から読み込んだ下書きで、返信元のメールが見つからなかったときに残すスレッドの情報
  threadRef?: { threadId?: string; inReplyTo?: string; references?: string };
  // Gmail から読み込んだ下書きの差出人のアドレス（純正で選んだエイリアスのまま保存・送信する）
  fromAddress?: string;
};
export type PreparedOutgoing =
  | { ok: true; payload: SendApiPayload; bodyText: string; subject: string; threadId?: string; to: string; cc: string; bcc: string }
  | { ok: false; kind: "noSendAs" | "noQuote" | "tooLong" | "tooLarge" };
type SendAsApi = ReturnType<typeof useSendAs>;
type DraftsApi = ReturnType<typeof useDrafts>;

export function useSend({
  session, accountNameOf, selectedSender, selectedSenderRef, chatConfigs, chatConfigsRef, groupedEmails, getRoomRecipient, setEmails,
  currentCompose, loadCompose, insertedSignatureRef, effectiveRecipients, partnerAddressOf, askMoveForRecipients, fetchOriginalFull, MAX_TOTAL_ATTACHMENT_BYTES,
  replyToMessage, setReplyToMessage, replySubject, setReplySubject, replyAttachments, setReplyAttachments, setAttachError, setRecipients, setRecipientsBase,
  setIsSending, setSendConfirm, getSendAs, draftChatsRef, removeDraftChat, showInfoToast, setInfoToast, showErrorToast, gmailDrafts, loadBodies,
  sendUndoSeconds, setPendingSend, pendingSendRef, requestRelogin,
}: {
  session: Session | null;
  // ログイン切れの案内（useMailApp.ts。案内を出したら true）
  requestRelogin: (account: string, reason: "expired" | "scope", opts?: { overlay?: boolean }) => Promise<boolean>;
  // アカウントの名前（Google アカウントの名前。プラスエイリアスから送るときの表示名）
  accountNameOf: (account: string) => string | undefined;
  selectedSender: RoomKeyStr | null;
  selectedSenderRef: MutableRefObject<RoomKeyStr | null>;
  chatConfigs: Record<RoomKeyStr, ChatConfig>;
  chatConfigsRef: MutableRefObject<Record<RoomKeyStr, ChatConfig>>;
  groupedEmails: Record<RoomKeyStr, Email[]>;
  roomAccountEmail: (room: string) => string;
  getRoomRecipient: (room: RoomKeyStr) => string;
  setEmails: SetState<Email[]>;
  currentCompose: () => { html: string; images: InlineImage[] };
  loadCompose: (html: string, images: InlineImage[]) => void;
  insertedSignatureRef: MutableRefObject<string | null>;
  effectiveRecipients: ComposeRecipient[];
  partnerAddressOf: (room: RoomKeyStr | null) => string;
  askMoveForRecipients: (list: ComposeRecipient[]) => void;
  // 本文をまだ取っていないメールの本文を取る（useBodyLoader.ts）
  loadBodies: (emails: Email[], opts?: { force?: boolean }) => Promise<{ loaded: Email[]; failed: Email[] }>;
  fetchOriginalFull: (message: Email, account: string) => Promise<{ html: string | null; text: string | null; internalDate?: number; receivedAt?: number }>;
  MAX_TOTAL_ATTACHMENT_BYTES: number;
  replyToMessage: Email | null;
  setReplyToMessage: SetState<Email | null>;
  replySubject: string;
  setReplySubject: SetState<string>;
  replyAttachments: Attachment[];
  setReplyAttachments: SetState<Attachment[]>;
  setAttachError: SetState<string | null>;
  setRecipients: SetState<ComposeRecipient[] | null>;
  setRecipientsBase: SetState<ComposeRecipient[] | null>;
  setIsSending: SetState<boolean>;
  setSendConfirm: SetState<{ message: string; resend: () => Promise<void>; actionLabel?: string } | null>;
  getSendAs: SendAsApi["getSendAs"];
  draftChatsRef: DraftsApi["draftChatsRef"];
  removeDraftChat: DraftsApi["removeDraftChat"];
  showInfoToast: (message: string | null, durationMs?: number) => void;
  setInfoToast: SetState<string | null>;
  showErrorToast: (message: string, onRetry?: () => void) => void;
  gmailDrafts: GmailDraftSyncApi;
  // 送信取り消しの秒数（0＝オフ。共通設定。lib/sendUndo.ts）と、待っているあいだの表示・取り消しの窓
  sendUndoSeconds: number;
  setPendingSend: SetState<{ room: RoomKeyStr; until: number } | null>;
  pendingSendRef: MutableRefObject<UndoWindow | null>;
}) {
  // 送信 API を呼ぶ。送信は自動で再試行しない（二重送信になるため）。
  // 結果が分からないとき（ブラウザと Worker の通信断、Worker が途中で落ちた）は送信済みフォルダと照合する。
  // 呼ぶたびに送信の印（sendId・requestId・attempt）を付ける（二重送信の切り分け用。sendTrace.ts）
  const postSendApi = async (payload: SendApiPayload, messageId: string, trace: SendTrace): Promise<SendApiResult> => {
    const req = nextSendRequest(trace);
    const sentAfterMs = Date.now();
    const verify = async (): Promise<SendApiResult> => {
      try {
        const v = await fetch("/api/emails", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "verifySent", accountEmail: payload.accountEmail, messageId, to: payload.to, cc: payload.cc, bcc: payload.bcc, subject: payload.subject, body: payload.body, sentAfterMs }),
        });
        if (!v.ok) return { ok: false, reason: "unverifiable" };
        const d = (await v.json()) as { found?: boolean; id?: string; threadId?: string };
        return d.found ? { ok: true, id: d.id, threadId: d.threadId } : { ok: false, reason: "unconfirmed" };
      } catch {
        return { ok: false, reason: "unverifiable" };
      }
    };

    let res: Response;
    try {
      res = await fetch("/api/emails", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send", ...payload, messageId, ...req }),
      });
    } catch {
      return verify();
    }
    if (res.ok) {
      const d = (await res.json().catch(() => ({}))) as { id?: string; threadId?: string };
      return { ok: true, id: d.id, threadId: d.threadId };
    }
    const err = (await res.json().catch(() => ({}))) as { error?: string; reason?: string; stage?: string; status?: number };
    if (err.error === "SEND_UNCONFIRMED") return { ok: false, reason: "unconfirmed" };
    // JSON を返さない 5xx は Worker が途中で落ちた可能性があり、送れたかどうか分からないので照合する
    if (res.status >= 500 && !err.error) return verify();
    // 原因を追えるよう、段階・ステータス・Gmail の理由コードだけを残す
    logWarn(`send.failed.${err.stage || "send"}`, { status: err.status ?? res.status, reason: err.reason, ...req });
    return { ok: false, reason: "failed", status: res.status, code: err.error, gmailReason: err.reason };
  };

  // 送信して、成功なら onSent、失敗ならトースト、結果が分からなければ再送するかを確認する。
  // 再送するときは同じ Message-ID を使う（最初の分が遅れて届いていた場合に、同じメールとして扱われやすくするため）。
  // 送信の印（trace）も再送では引き継ぐ（同じ sendId で attempt が増える）
  const sendWithConfirm = async (
    payload: SendApiPayload,
    label: "送信" | "転送",
    onSent: (sent: { id?: string; threadId?: string }) => void,
    messageId: string = makeMessageId(crypto.getRandomValues(new Uint8Array(40))),
    trace: SendTrace = createSendTrace(),
    onRetry?: () => void,
  ): Promise<void> => {
    const r = await postSendApi(payload, messageId, trace);
    if (r.ok) { onSent(r); return; }
    if (r.reason === "failed") {
      showSendFailure(r, label, payload.accountEmail, onRetry);
      return;
    }
    const message = r.reason === "unconfirmed"
      ? `${label}されていません。再送しますか？`
      : `${label}できたか確認できませんでした。Gmail の送信済みを確認してから、必要なら再送してください。`;
    setSendConfirm({
      message,
      resend: async () => {
        setSendConfirm(null);
        setIsSending(true);
        try { await sendWithConfirm(payload, label, onSent, messageId, trace, onRetry); } finally { setIsSending(false); }
      },
    });
  };

  // 送る中身を組み立てる（送信と Gmail の下書きの保存で同じものを使う：絶対ルール2）。
  // 差出人（エイリアス）と署名は Gmail の設定に従い、引用がまだ入っていなければ元のメールから取りにいく。
  // noFetch のときは通信が要る補い（引用の取り直し）をせず、要るなら失敗にする（タブを閉じるときの保存の下ごしらえ用）
  // truncate は Gmail の下書きの保存のとき（本文が長すぎれば末尾を切って保存する。送信では切らない）
  const prepareOutgoing = async (c: OutgoingContent, opts: { allowNoSendAs?: boolean; noFetch?: boolean; truncate?: boolean } = {}): Promise<PreparedOutgoing> => {
    const { accountEmail, ownAddress } = decodeRoomKey(c.room);
    let to = "";
    let cc = "";
    let bcc = "";
    // 宛先は入力欄の宛先そのもの（個人チャットは相手、グループはメンバー全員を To にした初期値を入れてあり、To／Cc／Bcc を変えられる。
    // 返信元を選んだときは、純正 Gmail と同じ決まりで初期値を入れてある）。送ったメールは宛先の組み合わせでチャットに振り分ける
    ({ to, cc, bcc } = headersOf(c.recipients));
    // 差出人（エイリアス）と署名は Gmail の設定に従う。元のメールが自分のエイリアス宛てなら、そのエイリアスから返す
    const sendAsList = await getSendAs(accountEmail);
    // 読めなかったときは、純正と違う形（署名なし・既定の差出人）になる。送信なら送る前に確かめる（絶対ルール2）
    if (sendAsList === null && !opts.allowNoSendAs) return { ok: false, kind: "noSendAs" };
    // 差出人はチャットの自分のアドレスで固定する（README §7.7）。送れないアドレス（受信専用・確認待ち）のチャットは主アドレスから送り、
    // 入力欄にその旨を出してある。Gmail の下書きは From でチャットに振り分けているので、下書きの差出人もこれと同じになる
    const alias = chatSendAs(sendAsList || [], ownAddress, accountEmail, accountNameOf(accountEmail));

    // 署名を一度も入れられていない（差出人の設定が今まで読めなかった）のに入力欄に署名が無ければ、ここで入れる
    // （黙って署名なしで送らない。自分で消した署名は入れ直さない）
    let html = c.html;
    if (alias?.signature?.trim() && c.insertedSignature === null && signatureOf(html) === null) {
      html = withSignature(html, alias.signature, c.replyToMessage ? "reply" : "new");
    }
    // 本文・署名・引用は組み立て直さず、入力欄の HTML を純正の形に整えて送る。
    // 引用がまだ入っていない（返信元を選んだときに読み込めなかった）ときは、ここでもう一度取りにいく
    if (c.replyToMessage && !hasQuote(html)) {
      if (opts.noFetch) return { ok: false, kind: "noQuote" };
      const original = await fetchOriginalFull(c.replyToMessage, accountEmail);
      if (!original.html && !original.text) return { ok: false, kind: "noQuote" };
      html = withQuote(html, buildQuoteHtml(formatQuoteHeader(quoteTimeOf(c.replyToMessage, original), c.replyToMessage.from), original.html ? extractHtmlBodyInner(original.html).inner : null, original.text || c.replyToMessage.body || ""));
    }
    const r = finalizeOutgoing({
      accountEmail, html, images: c.images, attachments: c.attachments, to, cc, bcc, subject: c.subject,
      replyToMessage: c.replyToMessage, alias, maxTotalBytes: MAX_TOTAL_ATTACHMENT_BYTES, threadRef: c.threadRef, truncate: opts.truncate,
    });
    if (!r.ok) return { ok: false, kind: r.error };
    return { ok: true, payload: r.payload, bodyText: r.bodyText, subject: r.subject, threadId: r.threadId, to, cc, bcc };
  };

  // 送れなかった理由を伝える（次の行動を添える）
  // 401 は文を出さずログイン画面で「再ログインが必要です」と案内する（入力欄は残したまま画面の上に重ね、「戻る」で戻れる。2026-12-27 本人指示）。
  // ログインが切れていなかった（一時的）ときだけ、送れなかったことを伝える
  // onRetry はトーストの「再試行」（送信ボタンと同じ道を通して送り直す。自動では送り直さない）。宛先・大きさ・下書きの添付など、
  // 直さないと通らない失敗には付けない（lib/sendVerify.ts の sendFailureRetryable）
  const showSendFailure = (r: { status?: number; code?: string; gmailReason?: string }, label: "送信" | "転送", account?: string, onRetry?: () => void) => {
    const retry = onRetry && sendFailureRetryable(r) ? onRetry : undefined;
    if (r.status === 401) {
      void requestRelogin(account || session?.user?.email || "", "expired", { overlay: true }).then(shown => {
        if (!shown) showErrorToast(`${label}できませんでした`, retry);
      });
      return;
    }
    showErrorToast(
      isRateLimitReason(r.gmailReason) || r.status === 429 ? `Gmail の利用上限に一時的に達したため${label}できませんでした`
      : r.code === "DRAFT_ATTACHMENTS_FAILED" && r.status === 409 ? "Gmail の下書きにあった添付ファイルを取り出せないため、送信しませんでした。その添付を外すと送れます"
      : r.code === "FORWARD_ATTACHMENTS_FAILED" || r.code === "DRAFT_ATTACHMENTS_FAILED" ? `添付ファイルの読み込みに失敗したため、${label}しませんでした`
      : r.status === 413 ? TOTAL_SIZE_LIMIT
      : r.code === "NO_RECIPIENTS" ? "宛先がありません"
      : r.code === "TOO_MANY_RECIPIENTS" ? "宛先は500件までです"
      : r.code === "INVALID_RECIPIENTS" ? "メールアドレスの形になっていない宛先があります"
      : `${label}できませんでした`,
      retry,
    );
  };

  // Gmail の下書きを送る（drafts.send）。下書きがある入力は必ずこれで送り、失敗しても messages.send に勝手に切り替えない。
  // 最後の保存から変わっていれば今の中身を付けて送る（withContent）。自動では再送しない
  // 中身を付けないときは、最後に読んだ・保存した下書きのメッセージ ID（expectMessageId）を渡し、Gmail 側で書き換えられていたら送らない
  // （画面に無い中身を送らない）
  const postDraftSendApi = async (payload: SendApiPayload, draftId: string, withContent: boolean, messageId: string, expectMessageId: string | null, trace: SendTrace): Promise<DraftSendVerdict> => {
    const req = nextSendRequest(trace);
    const sentAfterMs = Date.now();
    // 中身を付けないときは、照合に使う宛先・件名・本文の文字だけを渡す（添付・画像は送らない）
    const body = withContent ? payload : { ...payload, bodyHtml: undefined, attachments: undefined, inlineImages: undefined, draftAttachments: undefined };
    const verify = async () => {
      try {
        const v = await fetch("/api/emails", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "verifySent", accountEmail: payload.accountEmail, draftId, messageId, to: payload.to, cc: payload.cc, bcc: payload.bcc, subject: payload.subject, body: payload.body, sentAfterMs }),
        });
        return v.ok ? ((await v.json()) as { found: boolean; id?: string; threadId?: string; draftExists?: boolean }) : null;
      } catch {
        return null;
      }
    };
    let res: Response;
    try {
      res = await fetch("/api/emails", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "draftSend", ...body, draftId, withContent, messageId, expectMessageId: expectMessageId || undefined, ...req }),
      });
    } catch {
      return judgeDraftSend({ status: null, verify: await verify() });
    }
    const d = (await res.json().catch(() => ({}))) as { error?: string; reason?: string; id?: string; threadId?: string };
    // JSON を返さない 5xx は Worker が途中で落ちた可能性があり、送れたかどうか分からないので照合する
    if (res.status >= 500 && !d.error) return judgeDraftSend({ status: null, verify: await verify() });
    const verdict = judgeDraftSend({ status: res.status, error: d.error, reason: d.reason, id: d.id, threadId: d.threadId });
    if (verdict.kind === "failed") logWarn("draft.send.failed", { status: res.status, reason: d.reason, ...req });
    return verdict;
  };

  // 下書きを送って、結果に応じて伝える・確かめる。onAlreadySent は「ほかで送信済み」のとき（入力欄を空に戻す）。
  // 送信中の印（sendingRoomsRef）は呼ぶ側が付け外しする。競合のときは true を返すので、呼ぶ側は印を外した「後で」
  // reportConflict を呼ぶ（印が付いたままだと読み直しがこのチャットを飛ばし、古い messageId が残って 409 が繰り返される）
  const sendDraftWithConfirm = async (
    payload: SendApiPayload, draft: { room: RoomKeyStr; draftId: string; withContent: boolean; messageId: string; expectMessageId: string | null },
    onSent: (sent: { id?: string; threadId?: string }) => void, onAlreadySent: () => void,
    trace: SendTrace = createSendTrace(),
    onRetry?: () => void,
  ): Promise<boolean> => {
    const v = await postDraftSendApi(payload, draft.draftId, draft.withContent, draft.messageId, draft.expectMessageId, trace);
    if (v.kind === "sent") { onSent(v); return false; }
    if (v.kind === "conflict") {
      // 読み直しで、書き換えていない入力は最新の中身に入れ替わり、書き換えている入力には衝突の画面を出す
      showErrorToast("この下書きは Gmail で書き換えられていたため、送信しませんでした");
      return true;
    }
    if (v.kind === "alreadySent") { showInfoToast("このメールはRe:Mail 以外から送信されました", 4000); onAlreadySent(); return false; }
    if (v.kind === "failed") { showSendFailure({ status: v.status, code: v.code, gmailReason: v.reason }, "送信", payload.accountEmail, onRetry); return false; }
    if (v.kind === "askResend") {
      setSendConfirm({
        message: "送信されていません。再送しますか？",
        resend: async () => {
          setSendConfirm(null);
          setIsSending(true);
          gmailDrafts.sendingRoomsRef.current.add(draft.room);
          let conflict = false;
          try { conflict = await sendDraftWithConfirm(payload, draft, onSent, onAlreadySent, trace, onRetry); } finally {
            gmailDrafts.sendingRoomsRef.current.delete(draft.room);
            setIsSending(false);
          }
          if (conflict) gmailDrafts.reportConflict(draft.room);
        },
      });
      return false;
    }
    // 下書きが無くなっていた（ほかで削除・送信された）。送信済みに見つからなければ、新しいメールとして送るかを聞く。
    // 送れたか確かめられなかったときも、Gmail の送信済みを見てから決めてもらう。どちらも「送る」のときだけ messages.send
    gmailDrafts.forgetLink(draft.room);
    setSendConfirm({
      message: v.kind === "askNew"
        ? "この下書きは別の場所で削除されたか、送信済みです。新しいメールとして送りますか？"
        : "送信できたか確認できませんでした。Gmail の送信済みを確認してから、必要なら再送してください。",
      actionLabel: v.kind === "askNew" ? "送る" : undefined,
      resend: async () => {
        setSendConfirm(null);
        setIsSending(true);
        // 新しいメールは新しい Message-ID で送る（確かめられなかったときの再送は、同じメールとして扱われやすいよう同じものを使う）
        // 送信の印は引き継ぐ（ダイアログから続けた同じ送信操作として数える）
        try { await sendWithConfirm(payload, "送信", onSent, v.kind === "askNew" ? undefined : draft.messageId, trace, onRetry); } finally { setIsSending(false); }
      },
    });
    return false;
  };

  // 差出人の設定（署名・差出人）か、返信元の元のメール（引用）が読めていなければ、読んでから送る。取り直しても読めなければ送らず、
  // 「〇〇の読み込みに失敗しました」と「再試行」を出す（黙って署名・引用なしで送らない。2026-12-28 本人指示）。
  // 読んでいる間は送信中にして二重に送らない。チャットを移る・返信元を選び直すなど対象が変わったら、読み込みも送信もやめる
  const sendWaitRef = useRef(false);
  const handleSendRef = useRef<((o: { allowNoSendAs?: boolean }) => Promise<void>) | null>(null);
  const handleSendOuterRef = useRef<((o: { allowNoSendAs?: boolean }) => Promise<void>) | null>(null);
  const replyToMessageIdRef = useRef<string | null>(null);
  replyToMessageIdRef.current = replyToMessage?.id ?? null;
  const handleSend = async (opts: { allowNoSendAs?: boolean } = {}) => {
    const room = selectedSender;
    if (!room || sendWaitRef.current) return;
    const account = decodeRoomKey(room).accountEmail;
    const html = currentCompose().html;
    if (isComposeBodyEmpty(html)) return;
    const quoteSrc = replyToMessage && !hasQuote(html) ? replyToMessage : null;
    const replyId = replyToMessage?.id ?? null;
    const same = () => selectedSenderRef.current === room && replyToMessageIdRef.current === replyId;
    // 署名・差出人は getSendAs が一度だけ取り直す。引用は少しあけて取り直す（lib/loadRetry.ts）
    const sendAsPromise = getSendAs(account);
    if (!quoteSrc && (await sendAsPromise) !== null) return handleSendRef.current?.(opts);
    sendWaitRef.current = true;
    setIsSending(true);
    let failed: string | null = null;
    try {
      showInfoToast(LOADING, 4000);
      if ((await sendAsPromise) === null) failed = "署名・差出人";
      else if (quoteSrc) {
        const o = await loadWithRetry(() => fetchOriginalFull(quoteSrc, account), r => !!(r.html || r.text), { stop: () => !same() });
        if (!o.html && !o.text) failed = "引用";
      }
    } finally {
      sendWaitRef.current = false;
      setIsSending(false);
    }
    if (!same()) { showInfoToast(null); return; }
    if (failed) {
      // 再試行は同じチャット・同じ返信元のままのときだけ（移ったあとに押しても、移った先の入力を送らない）
      showErrorToast(loadFailed(failed), () => { if (same()) void handleSendOuterRef.current?.(opts); });
      return;
    }
    showInfoToast(null);
    // 画面の今の宛先・本文で送るため、最新の handleSend を呼ぶ（待っているあいだに宛先を直したときも、直した宛先で送る）
    await handleSendRef.current?.(opts);
  };
  useEffect(() => { handleSendOuterRef.current = handleSend; });
  useEffect(() => { handleSendRef.current = handleSendNow; });

  // 送っている間（送信取り消しの待ちを含む）。トーストの「再試行」は、送っている間は何もしない（二重に送らない）
  const sendingNowRef = useRef(false);
  const handleSendNow = async (opts: { allowNoSendAs?: boolean } = {}) => {
    if (!selectedSender || sendingNowRef.current) return;
    // 入力欄の今の中身（署名・引用を含む HTML と本文中の画像）。本文が空なら送らない
    const compose = currentCompose();
    if (isComposeBodyEmpty(compose.html)) return;
    const groupCfg = chatConfigs[selectedSender];
    // 送る直前にも宛先を確かめる（どこかで抜けていても、相手を含まない宛先のまま今のチャットから送らない）
    const sendRecipients = effectiveRecipients;
    {
      if (sendRecipients.length === 0) {
        showErrorToast("宛先がありません");
        return;
      }
      // 個人チャットでは、相手を含まない宛先のまま今のチャットから送らない（グループは送った宛先の組み合わせで振り分けるので確かめない）
      if (!groupCfg?.isGroup && excludesPartner(sendRecipients, partnerAddressOf(selectedSender))) { askMoveForRecipients(sendRecipients); return; }
    }
    setIsSending(true);
    sendingNowRef.current = true;
    try {
      // 差出人アカウントはチャット自身の複合キーから決める（開いているチャットがどの連携アカウント
      // 宛のやり取りかによって、送信に使うGmailアカウントを切り替えるため）
      const { accountEmail: sendAccountEmail, localKey: sendLocalKey } = decodeRoomKey(selectedSender);
      // 返信は純正 Gmail と同じ形にする（threadId・In-Reply-To・References を付ける。件名は欄のとおりで、既定は「Re: 元の件名」。
      // 書き換えると Gmail では別のスレッドになることがあるのは純正の「件名を編集」と同じで、欄の下で伝える）。
      // 本文の後に署名、その後に引用を付ける。Re:Mail の画面では、受信時の引用除去（stripQuotedReply・
      // stripHtmlQuote）で引用は折りたたまれ、代わりに「どのメッセージへの返信か」のチップで見せる
      const content: OutgoingContent = {
        room: selectedSender, subject: replySubject, html: compose.html, images: compose.images, insertedSignature: insertedSignatureRef.current,
        replyToMessage, attachments: replyAttachments, recipients: sendRecipients, threadRef: gmailDrafts.threadRefFor(selectedSender),
        fromAddress: gmailDrafts.fromAddressFor(selectedSender),
      };
      const prep = await prepareOutgoing(content, opts);
      if (!prep.ok) {
        // 差出人の設定・引用は送る前に読んでいるので、ここへ来るのは読んだあとにまた読めなくなったときだけ。確認は出さず、再試行で送り直してもらう
        const room = selectedSender;
        const retry = () => { if (selectedSenderRef.current === room) void handleSendOuterRef.current?.(opts); };
        if (prep.kind === "noSendAs") showErrorToast(loadFailed("署名・差出人"), retry);
        else if (prep.kind === "noQuote") showErrorToast(loadFailed("引用"), retry);
        else if (prep.kind === "tooLong") showErrorToast("本文は100万文字までです");
        else showErrorToast(TOTAL_SIZE_LIMIT);
        return;
      }
      const { payload, bodyText: finalBody, subject: finalSubject, threadId, to: actualTo, cc: actualCc, bcc: actualBcc } = prep;
      // 再送の確認ダイアログから呼ばれたときにも同じ内容で処理できるよう、送信時点の値を取っておく
      const sentReplyTo = replyToMessage;
      const sentAttachmentsData = replyAttachments;
      const sentRoom = selectedSender;
      // 送れなかったときの「再試行」：同じチャットのままなら、送信ボタンを押したときと同じく今の入力欄の中身で送る
      // （入力欄は送れなかったときは消えていないので、送れなかった中身がそのまま残っている）
      const retrySend = () => { if (selectedSenderRef.current === sentRoom && !sendingNowRef.current) void handleSendOuterRef.current?.(opts); };

      // 送信取り消し（設定でオンの人だけ）：確かめがすべて済んだここで、決めた秒数だけ待つ。まだ Gmail には何も送っていない
      // （Message-ID・送信中の印・下書きの送信はこのあと）ので、取り消したら何も届かず、入力欄も端末の下書きもそのまま残る。
      // 送信中（isSending）のあいだは送信ボタンを押せないので、待っているあいだにもう一度送ることはない
      const undoSeconds = normalizeUndoSeconds(sendUndoSeconds);
      if (undoSeconds > 0) {
        const w = openUndoWindow(undoSeconds, Date.now());
        pendingSendRef.current = w;
        setPendingSend({ room: sentRoom, until: w.until });
        const outcome = await w.done;
        pendingSendRef.current = null;
        setPendingSend(null);
        if (outcome === "cancelled") { showInfoToast("送信を取り消しました", 3000); return; }
      }

      // 送れた・ほかで送信済みだったときに、入力欄と端末の下書きを空に戻す。送信中に別のチャットへ移っていたら、そちらの入力欄は消さない
      const clearSentCompose = () => {
        gmailDrafts.markSent(sentRoom, { subject: content.subject, html: content.html, images: content.images, attachments: content.attachments, replyToMessage: content.replyToMessage });
        gmailDrafts.forgetLink(sentRoom);
        void removeDraft(sentRoom);
        if (selectedSenderRef.current === sentRoom) {
          setReplySubject(""); setReplyToMessage(null); setReplyAttachments([]); setAttachError(null); setRecipients(null); setRecipientsBase(null);
          // 入力欄を空にする（署名は下の決まりで入れ直す）
          insertedSignatureRef.current = null;
          loadCompose("", []);
        }
        // 送信できたので下書きチャットではなくなった（送信済みメールにより通常のチャットとして表示される）
        if (sentRoom && draftChatsRef.current.includes(sentRoom)) removeDraftChat(sentRoom);
      };
      const onSent = (sentData: { id?: string; threadId?: string }) => {
        // Gmailが実際に採番したIDを使う（リロード後の再取得でも同じメールとして同一視できるようにするため）。
        // 取得できなかった場合のみ、その場限りのフェイクIDにフォールバックする
        const sentId: string = sentData.id || `fake-${Date.now()}`;
        const sentAttachments = sentAttachmentsData.map(a => ({ filename: a.filename, mimeType: a.mimeType, size: a.size }));
        const sentFake = {
          id: sentId,
          threadId: sentData.threadId || threadId || "",
          subject: finalSubject || "(件名なし)",
          from: sendAccountEmail || "自分",
          to: actualTo,
          cc: actualCc || undefined,
          bcc: actualBcc || undefined,
          date: new Date().toUTCString(),
          body: finalBody,
          snippet: finalBody.slice(0, 60),
          senderRoom: sendLocalKey,
          isMe: true,
          labelIds: ["SENT"],
          inReplyTo: sentReplyTo?.messageIdHeader,
          replyToId: sentReplyTo?.id,
          accountId: sendAccountEmail,
          attachments: sentAttachments,
        };
        // 添付ファイルの中身は既にローカルで持っているため、再取得を待たずに
        // アタッチメントキャッシュへ先回りで書き込んでおく（再取得後の実IDでもキーが一致するように、
        // TalkView.tsx側のattachmentCacheKeyと同じ組み立て方＝messageId+添付順+ファイル名+サイズを使う）
        sentAttachmentsData.forEach((a, idx) => {
          // Gmail の下書きから取り直した添付は中身を持っていないので、先回りのキャッシュには入れない
          if (a.fromDraft) return;
          setCachedAttachment(attachmentCacheKey(sendAccountEmail, sentId, idx, a.filename, a.size), a.data);
        });
        setEmails(prev => [sentFake, ...prev]);
        clearSentCompose();
      };

      // Gmail の下書きがある入力は drafts.send で送る（純正の下書きと二重に残らない・二重に送られないように）。
      // 保存の途中なら終わるのを待ち、送っている間は保存しない
      gmailDrafts.sendingRoomsRef.current.add(sentRoom);
      let conflict = false;
      try {
        await gmailDrafts.waitIdle();
        const link = gmailDrafts.linkForSend(sentRoom);
        // Gmail から読み込んだ下書きは、こちらで付けた Message-ID を持たない（照合に使うだけなので、無ければここで決める）。
        // これが無いと messages.send に回っていた（Gmail の下書きが残り、下書きの添付も付けられずに止まっていた）
        if (link?.draftId) {
          const messageId = link.messageIdHeader || makeMessageId(crypto.getRandomValues(new Uint8Array(40)));
          conflict = await sendDraftWithConfirm(payload, { room: sentRoom, draftId: link.draftId, withContent: gmailDrafts.isDirtyNow(sentRoom), messageId, expectMessageId: link.messageId }, onSent, clearSentCompose, undefined, retrySend);
        } else {
          await sendWithConfirm(payload, "送信", onSent, undefined, undefined, retrySend);
        }
      } finally {
        gmailDrafts.sendingRoomsRef.current.delete(sentRoom);
      }
      // 送信中の印を外した後で読み直す（印があると refreshAccountNow がこのチャットを飛ばす）
      if (conflict) gmailDrafts.reportConflict(sentRoom);
    } catch (error) { logError("send.reply", {}, error); showErrorToast("送信できませんでした"); } finally { sendingNowRef.current = false; setIsSending(false); }
  };

  // メッセージを任意の宛先（既存のチャットに限らず、新規アドレスも含む）へ転送する。
  // 現在開いているチャットとは無関係に送信できるようにするため handleSend とは独立させている
  // roles は宛先ごとの立場（転送の宛先を選ぶ画面で選んだもの。無ければ To）
  const forwardMessageTo = async (message: Email, recipientIds: string[], opts: { roles?: Record<string, RecipientRole> } = {}) => {
    if (!message || recipientIds.length === 0) return;
    {
      // 本文をまだ取っていない（一覧の軽い取得の）メールは、添付の一覧と転送の判定が仮の値なので、先に本文を取る（添付を落として転送しない）
      let source = message;
      if (message.partial) {
        const { loaded } = await loadBodies([message], { force: true });
        if (!loaded[0]) { showErrorToast(loadFailed("メール"), () => { void forwardMessageTo(message, recipientIds, opts); }); return; }
        source = loaded[0];
      }
      await forwardMessageToInner(source, recipientIds, opts);
    }
  };

  const forwardMessageToInner = async (message: Email, recipientIds: string[], opts: { roles?: Record<string, RecipientRole> }) => {
    const myEmail = session?.user?.email || "";
    // 転送は元メッセージを受信したのと同じアカウントから送る（reply同様、相手から見て自然な差出人にするため）
    const sendAccountEmail = message.accountId || myEmail;
    // recipientIds は contactDirectory 由来の複合キーと、新規入力の生アドレスが混在する
    const toRoomKey = (id: string): RoomKeyStr => {
      try { decodeRoomKey(id); return id as RoomKeyStr; } catch { return encodeRoomKey(myEmail, asLocalKey(id)); }
    };
    const recipientRoomKeys = recipientIds.map(toRoomKey);
    // 既存のチャットの相手には、純正 Gmail と同じく表示名を付けて送る（「髙澤家 <a@example.com>」）
    // 宛先ごとの立場どおりに To / Cc / Bcc に分ける（選んでいなければ To）
    const { to, cc, bcc } = splitByRole(recipientRoomKeys.map((room, i) => ({
      header: groupedEmails[room] ? getRoomRecipient(room) : recipientIds[i].trim().toLowerCase(),
      role: opts.roles?.[recipientIds[i]],
    })));
    if (!to && !cc && !bcc) return;

    const subject = forwardSubjectFor(message.subject || "");

    // 元のメールの添付も一緒に転送する（純正 Gmail と同じ）。送信直後でまだ Gmail の ID が無いメールは
    // 添付を取り直せないので、添付を落として送らずに止める
    const hasAttachments = (message.attachments || []).length > 0;
    if (hasAttachments && (message.id.startsWith("fake-"))) {
      showErrorToast("送信直後のメールの添付ファイルはまだ転送できません");
      return;
    }

    // 差出人と署名は返信と同じく Gmail の設定に従う（元のメールが自分のエイリアス宛てなら、そのエイリアスから送る）
    // 読めなければ（getSendAs が一度取り直す）送らずに「署名・差出人の読み込みに失敗しました」と「再試行」を出す（送信と同じ。2026-12-28 本人指示）
    const sendAsList = await getSendAs(sendAccountEmail);
    if (sendAsList === null) {
      showErrorToast(loadFailed("署名・差出人"), () => { void forwardMessageToInner(message, recipientIds, opts); });
      return;
    }
    // 自分の送ったメール（送信済み。エイリアスから届いたメールの「送信済み」は allUniqueEmails で外してある〔normalizeAliasReceived〕）の転送は、
    // 送ったアドレスから送る（宛先の sendAs から送らない。replyCompose.ts の pickSendAs）
    const ownFrom = message.isMe || message.labelIds?.includes("SENT") ? (message.from || "") : undefined;
    const alias = pickSendAs(sendAsList, `${message.to}, ${message.cc || ""}`, sendAccountEmail, ownFrom);
    const fromHeader = fromHeaderOf(alias);

    // 画面用のテキストは整形済みで情報が欠けるため、元の HTML 本文を取り直してそのまま使う
    const originalFull = await fetchOriginalFull(message, sendAccountEmail);
    const originalHtml = originalFull.html;
    const bodies = composeForwardBodies({
      signatureHtml: alias?.signature,
      original: { from: message.from || "", date: quoteTimeOf(message, originalFull), subject: message.subject || "", to: message.to || "", cc: message.cc, text: originalFull.text || message.body || "", html: originalHtml || undefined },
    });
    const bodyText = bodies.text;
    const bodyHtml = bodies.html;

    // 純正 Gmail の転送は、元のメールへの In-Reply-To / References を付け、送った側では同じスレッドに入れる
    const isRealMessage = !message.id.startsWith("fake-");
    await sendWithConfirm({
      to, cc: cc || undefined, bcc: bcc || undefined, subject, body: bodyText, bodyHtml, accountEmail: sendAccountEmail,
      from: fromHeader, replyTo: alias?.replyToAddress || undefined,
      inReplyTo: message.messageIdHeader,
      references: buildReferences(message.references, message.messageIdHeader) || undefined,
      threadId: isRealMessage && message.threadId ? message.threadId : undefined,
      // 本文中の画像（cid:）だけがあるメールでも、サーバーに元のメールから取り直させる
      forwardAttachmentsFrom: isRealMessage && (hasAttachments || /cid:/i.test(originalHtml || "")) ? message.id : undefined,
    }, "転送", (sentData) => {
      // 転送先が既存の個別チャット1件だけの場合は、そのチャットにすぐ反映されるようローカルにも追加する
      // （複数宛先やグループ・新規アドレスの場合は、対応する単一のルームが存在しないため追加しない）
      if (recipientRoomKeys.length === 1 && groupedEmails[recipientRoomKeys[0]] && !chatConfigsRef.current[recipientRoomKeys[0]]?.isGroup) {
        const room = recipientRoomKeys[0];
        const sentFake = {
          id: sentData.id || `fake-${Date.now()}`,
          threadId: sentData.threadId || "",
          subject, from: sendAccountEmail || "自分", to, cc: cc || undefined, bcc: bcc || undefined,
          date: new Date().toUTCString(), body: bodyText, snippet: bodyText.slice(0, 60),
          senderRoom: decodeRoomKey(room).localKey, isMe: true, labelIds: ["SENT"],
          accountId: sendAccountEmail,
        };
        setEmails(prev => [sentFake, ...prev]);
      }
      showInfoToast("転送しました", 3000);
    // 転送できなかったときの「再試行」は、同じメールを同じ宛先へ、転送の操作をもう一度行う（新しい Message-ID で送る）
    }, undefined, undefined, () => { void forwardMessageToInner(message, recipientIds, opts); });
  };

  return { handleSend, forwardMessageTo, prepareOutgoing };
}
