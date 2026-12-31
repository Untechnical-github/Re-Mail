// 転送：宛先を選んだら、そのまま送らずに相手のチャットを開き、入力欄に元のメールの引用（転送の見出し付き）・件名「Fwd: 元の件名」・
// 元のメールの添付を入れる（2026-12-31 本人指示。README §10.5）。書き換え・付け加え・削除をしてから、通常の送信（useSend.ts の handleSend）で送る。
// 下書き（端末・Gmail）も通常の入力と同じ。元のスレッドには入れない（In-Reply-To・References・threadId を付けない）
import type { MutableRefObject } from "react";
import type { Session } from "next-auth";
import type { Email } from "../types/email";
import { LOADING, loadFailed } from "../lib/loadRetry";
import { decodeRoomKey, type RoomKeyStr } from "../lib/roomKey";
import { withQuote } from "../lib/composeHtml";
import type { InlineImage } from "../lib/composeEditor";
import type { ComposeRecipient } from "../lib/composeRecipients";
import { canForward, forwardQuoteHtml, forwardSubjectFor, pickSendAs, quoteTimeOf } from "../lib/replyCompose";
import { forwardAttachments, planForwardImages } from "../lib/forwardCompose";
import { normalizeDraftCids } from "../lib/gmailDrafts";
import { hasDraftContent, loadDraft, type ComposeDraft } from "../lib/drafts";
import { EMPTY_LINK } from "../lib/gmailDrafts";
import { logWarn } from "../lib/safeLog";
import type { useSendAs } from "./useSendAs";
import type { Attachment, CarriedDraft } from "./useDrafts";
import { DRAFT_SAVE_FAILED, type GmailDraftSyncApi } from "./useGmailDraftSync";
import type { OriginalFull } from "./useCompose";
import type { SetState } from "./mailAppTypes";

type SendAsApi = ReturnType<typeof useSendAs>;

export function useForward({
  session, loadBodies, getSendAs, fetchOriginalFull, resolveDirectRoom, carryDraftRef, addDraftChat, openChat, selectedSenderRef, gmailDrafts, stashInput, skipGateRef,
  showInfoToast, showErrorToast, setReplySubject, insertedSignatureRef, loadCompose, setReplyToMessage, setReplyAttachments, setRecipients, setRecipientsBase, setAttachError,
}: {
  session: Session | null;
  loadBodies: (emails: Email[], opts?: { force?: boolean }) => Promise<{ loaded: Email[]; failed: Email[] }>;
  getSendAs: SendAsApi["getSendAs"];
  fetchOriginalFull: (message: Email, account: string) => Promise<OriginalFull>;
  resolveDirectRoom: (identifier: string, accountEmail?: string, ownAddress?: string) => { room: RoomKeyStr; existing: boolean } | null;
  carryDraftRef: MutableRefObject<CarriedDraft | null>;
  addDraftChat: (room: string) => void;
  openChat: (sender: RoomKeyStr, opts?: { replaceHistory?: boolean }) => Promise<void>;
  selectedSenderRef: MutableRefObject<RoomKeyStr | null>;
  gmailDrafts: GmailDraftSyncApi;
  // 開くチャットのもともとの入力を退かす（useDrafts.ts の stash.stashInput）
  stashInput: (room: string, d: ComposeDraft, forwarding: boolean) => Promise<boolean>;
  // 転送の内容を入れるチャットを、開いたときに「下書きを選択」で隠さない（useGmailDraftInbound.ts の skipGate）
  skipGateRef: MutableRefObject<((room: string) => void) | null>;
  showInfoToast: (message: string | null, durationMs?: number) => void;
  showErrorToast: (message: string, onRetry?: () => void) => void;
  setReplySubject: SetState<string>;
  insertedSignatureRef: MutableRefObject<string | null>;
  loadCompose: (html: string, images: InlineImage[]) => void;
  setReplyToMessage: SetState<Email | null>;
  setReplyAttachments: SetState<Attachment[]>;
  setRecipients: SetState<ComposeRecipient[] | null>;
  setRecipientsBase: SetState<ComposeRecipient[] | null>;
  setAttachError: SetState<string | null>;
}) {
  // 本文中の画像を1枚取る（base64url を MIME 用の base64 に直す）。取れなければ null
  const fetchImage = async (messageId: string, attachmentId: string, account: string): Promise<string | null> => {
    try {
      const params = new URLSearchParams({ messageId, attachmentId });
      if (account !== (session?.user?.email || "")) params.append("accountEmail", account);
      const res = await fetch(`/api/emails?${params.toString()}`);
      if (!res.ok) { logWarn("forward.image", { status: res.status }); return null; }
      const data = ((await res.json()) as { data?: string | null }).data;
      if (!data) return null;
      const b64 = data.replace(/-/g, "+").replace(/_/g, "/");
      return b64 + "===".slice((b64.length + 3) % 4);
    } catch (e) {
      logWarn("forward.image", {}, e);
      return null;
    }
  };

  // 入力欄に入れる（開いているチャットならそのまま入れ、ほかのチャットなら開いたときに入れる：useDrafts.ts の carryDraftRef）
  const apply = async (dest: { room: RoomKeyStr; existing: boolean }, carry: CarriedDraft) => {
    if (selectedSenderRef.current === dest.room) {
      setReplySubject(carry.subject);
      insertedSignatureRef.current = carry.insertedSignature;
      loadCompose(carry.html, carry.images);
      setReplyToMessage(null);
      setReplyAttachments(carry.attachments);
      setRecipients(carry.recipients);
      setRecipientsBase(null);
      setAttachError(null);
      // 書きかけは退かしてあるので、入れた内容は新しい下書きとして保存する（退かした入力の Gmail の下書きとつなぎ直さない）
      if (carry.replace) gmailDrafts.core.setLink(dest.room, { ...EMPTY_LINK });
      return;
    }
    carryDraftRef.current = carry;
    if (!dest.existing) addDraftChat(dest.room);
    await openChat(dest.room);
  };

  // target はチャットを開く相手（宛先を選ぶ画面の pickChatTarget）、recipients は選んだ宛先と立場（To・Cc・Bcc）
  const startForward = async (message: Email, target: string, recipients: ComposeRecipient[]): Promise<void> => {
    if (!canForward(message)) return;
    const account = message.accountId || session?.user?.email || "";
    const retry = () => { void startForward(message, target, recipients); };
    showInfoToast(LOADING, 8000);
    // 本文をまだ取っていない（一覧の軽い取得の）メールは、添付の一覧が仮の値なので、先に本文を取る（添付を落として転送しない）
    let source = message;
    if (message.partial) {
      const { loaded } = await loadBodies([message], { force: true });
      if (!loaded[0]) { showErrorToast(loadFailed("メール"), retry); return; }
      source = loaded[0];
    }
    // 差出人は今までの転送と同じ決め方（元のメールが自分のエイリアス宛てならそのエイリアス。自分の送ったメールは送ったアドレス。replyCompose.ts の pickSendAs）。
    // 決めた差出人のアドレスのチャットを開く（チャットは自分のアドレスごと。送るときの差出人はチャットのアドレス）
    const sendAsList = await getSendAs(account);
    if (sendAsList === null) { showErrorToast(loadFailed("署名・差出人"), retry); return; }
    const ownFrom = source.isMe || source.labelIds?.includes("SENT") ? (source.from || "") : undefined;
    const alias = pickSendAs(sendAsList, `${source.to}, ${source.cc || ""}`, account, ownFrom);
    const ownAddress = (alias?.sendAsEmail || account).trim().toLowerCase();

    // 画面用のテキストは整形済みで情報が欠けるため、元の HTML 本文を取り直してそのまま使う（送信直後の仮のメールは取れないので画面のテキスト）
    const isReal = !source.id.startsWith("fake-");
    const original: OriginalFull = isReal ? await fetchOriginalFull(source, account) : { html: null, text: null };
    if (isReal && !original.html && !original.text) { showErrorToast(loadFailed("メール"), retry); return; }
    const { download, carry: carriedImages } = planForwardImages(original.html ? original.inlineImages || [] : []);
    const fetched: { contentId: string; image: Omit<InlineImage, "cid"> }[] = [];
    for (const ref of download) {
      const data = await fetchImage(source.id, ref.attachmentId, account);
      if (data === null) { showErrorToast(loadFailed("メール"), retry); return; }
      fetched.push({ contentId: ref.contentId, image: { filename: ref.filename || "image.png", mimeType: ref.mimeType.toLowerCase(), size: ref.size, data } });
    }
    // 取った画像は入力欄の決まりの ID（ii_）に付け替える。入らなかった画像は元の cid のまま残し、送るときにサーバーが元のメールから付ける
    const { html: originalHtml, map } = original.html
      ? normalizeDraftCids(original.html, fetched.map(f => f.contentId), () => Math.random().toString(36).slice(2))
      : { html: null, map: {} as Record<string, string> };
    const images: InlineImage[] = fetched.map(f => ({ cid: map[f.contentId], ...f.image }));
    const quote = forwardQuoteHtml({
      from: source.from || "", date: quoteTimeOf(source, original), subject: source.subject || "", to: source.to || "", cc: source.cc,
      text: original.text || source.body || "", html: originalHtml || undefined,
    });
    const carry: CarriedDraft = {
      room: "", fromRoom: "", subject: forwardSubjectFor(source.subject || ""),
      // 入力欄に入れるときに安全化する（composeHtml.ts の withQuote）
      html: withQuote("", quote), images, insertedSignature: null,
      attachments: forwardAttachments(source.id, source.attachments || [], carriedImages),
      recipients, recipientsBase: null, replyToMessage: null,
    };
    const dest = resolveDirectRoom(target, account, ownAddress);
    if (!dest || decodeRoomKey(dest.room).accountEmail !== account) { showInfoToast(null); return; }
    carry.room = dest.room;
    // 開くチャットにもともとの入力があれば、同期のオン・オフにかかわらず端末に退かしてから転送の内容に入れ替える（確認は出さない）。
    // 転送を送った・転送の入力を消したら入力欄に戻し、送らずに離れたら次に開いたときに「下書きを選択」に並べる（useDrafts.ts の stash・
    // lib/draftStash.ts。2026-12-31 本人指示）。同期がオンなら先に Gmail の下書きとして保存し、つながりごと退かす（戻したらその下書きを
    // 書き換える。保存できなくても端末に退かしてあるので止めない）。退かせない（上限・端末に書けない）ときは、書きかけを失わないよう入れ替えない
    const { core } = gmailDrafts;
    const readDest = async () => {
      if (selectedSenderRef.current === dest.room) return { content: core.liveContent(), link: core.linkOf(dest.room), updatedAt: null };
      const d = await loadDraft(dest.room);
      return d ? { content: core.fromDraft(d), link: d.gmail ?? EMPTY_LINK, updatedAt: d.updatedAt } : null;
    };
    const before = await readDest();
    if (before && hasDraftContent(before.content)) {
      if (core.enabledFor(dest.room)) await core.enqueue(dest.room);
      const now = (await readDest()) ?? before;
      const updatedAt = now.updatedAt ?? (await loadDraft(dest.room))?.updatedAt ?? Date.now();
      if (!(await stashInput(dest.room, { ...now.content, updatedAt, gmail: now.link }, true))) { showErrorToast(DRAFT_SAVE_FAILED, retry); return; }
      carry.replace = true;
    }
    showInfoToast(null);
    skipGateRef.current?.(dest.room);
    await apply(dest, carry);
  };

  return { startForward };
}
