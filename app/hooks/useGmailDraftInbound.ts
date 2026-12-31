// Gmail の下書きとの同期（Gmail → Re:Mail）：純正 Gmail の下書きを、その宛先とのチャットの入力欄に「書きかけ」として出す。
// - 知る：起動したとき（アカウントごとに drafts.list を1回）と、差分同期で下書きが変わったときだけ一覧を取る。
//   知らない・変わった下書きだけ中身を取る（同時に3件まで）
// - 出す：To の最初（無ければ Cc、Bcc）の人との同じアカウント・同じ自分のアドレス（From）の個人チャット。無ければ下書きチャットを作る。
//   入力欄が既定のままなら黙って入れ、何か書いてあれば「下書きを選択」に並べる（入力欄を開いたときに出す）
// - 両方で書き換えたら黙って上書きせず、知らせて閉じるまで待つ。純正で送信・削除されたら入力欄を戻す
// 中身は Gmail と画面のあいだを通すだけ（D1・ログに残さない）。HTML は入力欄に入れるときに安全化される（composeEditor.ts の load）
import { gatedFetch } from "../lib/requestGate";
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Email } from "../types/email";
import type { InlineImage } from "../lib/composeEditor";
import { recipientsFromHeader, type ComposeRecipient } from "../lib/composeRecipients";
import { type RoomKeyStr } from "../lib/roomKey";
import { loadDraft, saveDraft, removeDraft, draftRooms, hasDraftText, loadStash, stashSnapshot, type ComposeDraft } from "../lib/drafts";
import { isStashId, stashedDraftIds, type StashItem } from "../lib/draftStash";
import { textToComposeHtml, signatureOf, composeBodyText, composeHtmlToText, normalizeComposeHtml, COMPOSE_LIMITS } from "../lib/composeHtml";
import { outgoingReplySubject, replySubjectFor } from "../lib/replyCompose";
import { headersOf } from "../lib/outgoingMail";
import {
  EMPTY_LINK, draftFingerprint, normalizedFingerprint, hasUnsavedChanges, isDefaultContent, planDraftReconcile, draftTargetAddress, draftRecipients, recipientsOrDefault, newestDraft, normalizeDraftCids, sentMarkOf, isSentLeftover, draftMetaHasText,
  type GmailDraftMeta, type GmailDraftLink, type LocalDraftState,
} from "../lib/gmailDrafts";
import { logWarn } from "../lib/safeLog";
import { loadFailed } from "../lib/loadRetry";
import type { Attachment, useDrafts } from "./useDrafts";
import type { GmailDraftSyncApi, RoomContent } from "./useGmailDraftSync";
import type { ComposeDialog } from "./useMailApp";
import type { SetState } from "./mailAppTypes";

type StashApi = ReturnType<typeof useDrafts>["stash"];

type DraftFull = GmailDraftMeta & {
  from?: string;
  inReplyTo?: string;
  references?: string;
  html: string | null;
  text: string | null;
  inlineImages: { contentId: string; attachmentId: string; mimeType: string; size: number; filename?: string }[];
  attachments: { filename: string; mimeType: string; size: number }[];
};

// 「下書きを選択」の一覧の1件（宛先・件名・本文の冒頭・日時）
export type DraftChoice = { key: string; to: string; subject: string; preview: string; date: number };
// 一覧の、入力欄が持っている下書き（隠している入力欄の中身）の key。ほかは Gmail の下書き ID
const INPUT_KEY = "input";

const IMAGE_TYPES = /^image\/(png|jpeg|gif|webp|bmp)$/;
// 下書きの一覧を読めなかったときに読み直すまでの時間（ミリ秒）
const LIST_RETRY_MS = [30_000, 120_000, 300_000];
// 下書きの中身を取りにいく数（同時）
const META_CONCURRENCY = 3;
// Gmail 側だけの変更を黙って入れ直したときの知らせ（入力欄の近くに小さく。入力を Gmail に保存できた・送った・つながりを外したときに消える）

async function mapLimit<T, R>(items: T[], limit: number, fn: (x: T) => Promise<R>): Promise<R[]> {
  const out: R[] = new Array(items.length);
  let i = 0;
  const worker = async () => { for (let k = i++; k < items.length; k = i++) out[k] = await fn(items[k]); };
  await Promise.all(Array.from({ length: Math.min(limit, items.length) }, worker));
  return out;
}

// 今の時刻（描画の外で呼ぶ）
const nowMs = () => Date.now();
const shortPreview = (s: string) => s.replace(/\s+/g, " ").trim().slice(0, 60);
// 送る件名（返信は欄の件名、空なら返信元から作る。送信・Gmail への保存と同じ。outgoingMail.ts）
const subjectOf = (c: { subject: string; replyToMessage: Email | null }) => (c.replyToMessage ? outgoingReplySubject(c.subject, c.replyToMessage.subject) : c.subject);
// 転送で退かした書きかけ（lib/draftStash.ts）のうち、件名か本文のあるもの（「下書きを選択」に出す・数える）
const stashItemsOf = (room: string): StashItem[] => (stashSnapshot()[room]?.items || []).filter(draftMetaHasText);

export function useGmailDraftInbound({
  gmailDrafts, settingsReady, selectedSender, draftReadyRoom, emailsRef, resolveDirectRoom, addDraftChat, partnerRecipient, draftOwnAddress,
  setReplySubject, setReplyToMessage, setReplyAttachments, setRecipients, setRecipientsBase, setAttachError, loadCompose, insertedSignatureRef,
  setComposeDialog, showInfoToast, showErrorToast, isMailReady, isEditorReady, composeActive, composeDialogOpen, stash,
}: {
  gmailDrafts: GmailDraftSyncApi;
  settingsReady: boolean;
  selectedSender: RoomKeyStr | null;
  draftReadyRoom: string | null;
  emailsRef: MutableRefObject<Email[]>;
  resolveDirectRoom: (identifier: string, accountEmail?: string, ownAddress?: string) => { room: RoomKeyStr; existing: boolean } | null;
  // 下書きを出す自分のアドレス（From が自分のアドレスならそれ。無ければ主アドレス。useMailApp.ts）
  draftOwnAddress: (account: string, from: string | undefined, threadId: string | undefined) => string;
  addDraftChat: (room: string) => void;
  partnerRecipient: (room: RoomKeyStr | null) => ComposeRecipient | null;
  setReplySubject: SetState<string>;
  setReplyToMessage: SetState<Email | null>;
  setReplyAttachments: SetState<Attachment[]>;
  setRecipients: SetState<ComposeRecipient[] | null>;
  setRecipientsBase: SetState<ComposeRecipient[] | null>;
  setAttachError: SetState<string | null>;
  loadCompose: (html: string, images: InlineImage[]) => void;
  insertedSignatureRef: MutableRefObject<string | null>;
  setComposeDialog: SetState<ComposeDialog | null>;
  showInfoToast: (message: string | null, durationMs?: number) => void;
  showErrorToast: (message: string, onRetry?: () => void) => void;
  // 最初のメールの一覧を読み終えたか（読み終える前は、出し先の既存のチャットが分からない）
  isMailReady: () => boolean;
  // 入力欄の部品が出たか（出るまでは入力欄が整えたあとの中身を読めない）
  isEditorReady: () => boolean;
  // 入力欄を使っているか（押した・返信を選んだ など）と、確認画面・選ぶ画面を出しているか
  composeActive: boolean;
  composeDialogOpen: boolean;
  // 転送で退かした書きかけ（useDrafts.ts）
  stash: StashApi;
}) {
  const core = gmailDrafts.core;
  // チャットごとの「ほかの下書き」（入力欄に出していない Gmail の下書き）
  const [others, setOthers] = useState<Record<string, GmailDraftMeta[]>>({});
  // 転送で退かした書きかけがつながっている下書きは除く（退かした側で並べる）
  const stashViews = stashSnapshot();
  const stashedIds = stashedDraftIds(stashViews);
  const othersOf = (room: string): GmailDraftMeta[] => (others[room] || []).filter(m => !stashedIds.has(m.draftId));
  const othersForCount: Record<string, Pick<GmailDraftMeta, "subject" | "snippet">[]> = {};
  for (const room of new Set([...Object.keys(others), ...Object.keys(stashViews)])) othersForCount[room] = [...othersOf(room), ...(stashViews[room]?.items || [])];
  // 取った下書きの宛先など（メッセージ ID ごと。変わっていなければ取り直さない）
  const metaCacheRef = useRef(new Map<string, GmailDraftMeta>());
  // 両方で書き換えられたチャットの、Gmail 側の下書き
  const conflictMetaRef = useRef(new Map<string, GmailDraftMeta>());
  // 「Gmail」で置き換える前の入力（「元に戻す」で1度だけ戻せる）
  // 今のアカウントごとの、知っている下書きのメッセージ ID（差分同期で消えたら一覧を取り直す）
  const knownMsgIdsRef = useRef(new Map<string, Set<string>>());
  const latest = useRef({ partnerRecipient, resolveDirectRoom, addDraftChat, draftOwnAddress });
  useEffect(() => { latest.current = { partnerRecipient, resolveDirectRoom, addDraftChat, draftOwnAddress }; });
  // 下書きが2つ以上あるチャットは、選ぶまで入力欄に何も出さず、押したら「下書きを選択」を出す（チャットを開くごと。リロードも含む。2026-12-19 本人指示）
  // pending：入力欄を隠している。picking：「下書きを選択」を出している。done：選んだ・閉じた・入力欄を使った（このチャットを開き直すまで出さない）
  const [gate, setGate] = useState<{ room: string; status: "pending" | "picking" | "done" } | null>(null);
  const [gateOpenRoom, setGateOpenRoom] = useState<string | null>(selectedSender);
  // 転送の内容を入れるチャット：開いても入力欄を隠さない（もともとの入力は退かしてあり、次に開いたときに選べる。useForward.ts）
  const [skipGateRoom, setSkipGateRoom] = useState<string | null>(null);
  if (gateOpenRoom !== selectedSender) {
    setGateOpenRoom(selectedSender);
    setGate(selectedSender && skipGateRoom === selectedSender ? { room: selectedSender, status: "done" } : null);
    if (skipGateRoom === selectedSender) setSkipGateRoom(null);
  }
  const skipGate = (room: string) => {
    if (room === selectedSender) { setGate({ room, status: "done" }); setSkipGateRoom(null); } else setSkipGateRoom(room);
  };
  const [pickBusy, setPickBusy] = useState<string | null>(null);
  const gateOf = gate && gate.room === selectedSender ? gate.status : null;
  if (selectedSender && gateOpenRoom === selectedSender) {
    // 入力欄を使い始めたら（下書きの一覧が届く前に打ち始めた・返信を選んだ など）、あとから割り込まない
    if (composeActive && gateOf !== "done") setGate({ room: selectedSender, status: "done" });
    // 選んだ・閉じた
    else if (gateOf === "picking" && !composeDialogOpen && pickBusy !== selectedSender) setGate({ room: selectedSender, status: "done" });
  }

  const getJson = async <T,>(params: Record<string, string>): Promise<{ status: number | null; data: T | null }> => {
    try {
      // Gmail の下書きの同期は、一覧・本文より後に流す（requestGate.ts）
      const res = await gatedFetch(`/api/emails?${new URLSearchParams(params).toString()}`, { cache: "no-store" }, "low");
      return { status: res.status, data: res.ok ? ((await res.json()) as T) : null };
    } catch {
      return { status: null, data: null };
    }
  };

  const getMeta = async (account: string, d: { draftId: string; messageId: string }): Promise<GmailDraftMeta | null> => {
    const hit = metaCacheRef.current.get(d.messageId);
    if (hit) return hit;
    const r = await getJson<GmailDraftMeta>({ draft: d.draftId, meta: "1", accountEmail: account });
    if (!r.data) return null;
    metaCacheRef.current.set(r.data.messageId, r.data);
    if (metaCacheRef.current.size > 500) metaCacheRef.current.delete(metaCacheRef.current.keys().next().value as string);
    return r.data;
  };

  // 端末の下書きの今の中身と、Gmail の下書きとのつながり（開いているチャットは画面の入力）
  const localOf = async (room: string): Promise<{ content: RoomContent["content"]; link: GmailDraftLink } | null> => {
    if (core.isOpen(room)) return { content: core.liveContent(), link: core.linkOf(room) };
    const d = await loadDraft(room);
    return d ? { content: core.fromDraft(d), link: d.gmail ?? EMPTY_LINK } : null;
  };
  // 今の中身の（HTML を整えたうえでの）指紋。読み込みのあいだに打った分があるかを、入力欄を書き換える直前に見る
  const currentNfp = async (room: string): Promise<string | null> => {
    const l = await localOf(room);
    return l ? normalizedFingerprint(l.content) : null;
  };

  // 返信元：下書きの In-Reply-To に一致するメール（読み込んでいなければ Gmail で探す）
  const findReplySource = async (account: string, inReplyTo: string | undefined): Promise<Email | null> => {
    if (!inReplyTo) return null;
    const mine = (e: Email) => (e.accountId || "").toLowerCase() === account.toLowerCase();
    const hit = emailsRef.current.find(e => e.messageIdHeader === inReplyTo && mine(e));
    if (hit) return hit;
    const r = await getJson<{ found?: boolean; email?: Email }>({ lookupByMessageId: inReplyTo, accountEmail: account });
    return r.data?.found && r.data.email ? { ...r.data.email, accountId: account } : null;
  };

  // 下書きを入力欄（と端末の下書き）に入れる。本文中の画像が1枚でも取れなければ入れない（黙って欠けた下書きにしない）。
  // expectNfp を渡したときは、書き換える直前に今の中身がその指紋のままかを見て、違えば（読み込みのあいだに打った）入れない（stale）
  // dropSentLeftover：このチャットで送ったばかりの中身の名残（件名だけ・本文だけなど。gmailDrafts.ts の isSentLeftover）なら、
  // 入力欄に入れずに Gmail の下書きを消す（送ったのに下書きが残らないように。中身は送ったメールにすべて入っている）
  const applyDraft = async (room: string, meta: GmailDraftMeta, opts: { newChat?: boolean; expectNfp?: string | null; dropSentLeftover?: boolean; beforeCommit?: () => Promise<boolean> } = {}): Promise<"ok" | "failed" | "stale" | "dropped" | "held"> => {
    const account = core.accountOf(room);
    const r = await getJson<DraftFull>({ draft: meta.draftId, accountEmail: account });
    const full = r.data;
    if (!full) return "failed";
    // 本文中の画像（cid:）は1枚ずつ取り、入力欄の決まりと同じ形（ii_ で始まる ID）にそろえる
    const imgs = full.inlineImages.slice(0, COMPOSE_LIMITS.maxImages);
    const fetched: { contentId: string; data: string; mimeType: string; size: number; filename: string }[] = [];
    for (const ref of imgs) {
      if (!IMAGE_TYPES.test(ref.mimeType.toLowerCase()) || ref.size > COMPOSE_LIMITS.maxImageBytes) { logWarn("draft.inbound.image", { count: imgs.length }); return "failed"; }
      const d = await getJson<{ data?: string | null }>({ messageId: full.messageId, attachmentId: ref.attachmentId, accountEmail: account });
      if (!d.data?.data) { logWarn("draft.inbound.image", { status: d.status ?? undefined }); return "failed"; }
      const b64 = d.data.data.replace(/-/g, "+").replace(/_/g, "/");
      fetched.push({ contentId: ref.contentId, data: b64 + "===".slice((b64.length + 3) % 4), mimeType: ref.mimeType.toLowerCase(), size: ref.size, filename: ref.filename || "image.png" });
    }
    const baseHtml = full.html || textToComposeHtml(full.text || "");
    const { html, map } = normalizeDraftCids(baseHtml, fetched.map(f => f.contentId), () => Math.random().toString(36).slice(2));
    const images: InlineImage[] = fetched.map(f => ({ cid: map[f.contentId], filename: f.filename, mimeType: f.mimeType, size: f.size, data: f.data }));
    // 宛先：下書きの To / Cc / Bcc をそのまま。チャットの相手を To に1人だけなら既定として扱う
    const list = draftRecipients(full);
    const partner = latest.current.partnerRecipient(room as RoomKeyStr)?.address || "";
    const recipients = recipientsOrDefault(list, partner);
    // 返信元：見つかって件名も「Re: 元の件名」のままなら返信元にする。見つからない・件名を変えてあれば、
    // 返信元なしで、スレッドの情報（threadId・In-Reply-To・References）と件名をそのまま残す
    const source = await findReplySource(account, full.inReplyTo);
    const replyTo = source && replySubjectFor(source.subject).replace(/\s+/g, "") === (full.subject || "").replace(/\s+/g, "") ? source : null;
    const threadRef = !replyTo && (full.inReplyTo || full.references) ? { threadId: full.threadId, inReplyTo: full.inReplyTo, references: full.references } : undefined;
    // 添付は一覧だけ（中身は保存・送信のときにサーバーが下書きから取り直す）
    const attachments: Attachment[] = full.attachments.map(a => ({ filename: a.filename, mimeType: a.mimeType, size: a.size, data: "", fromDraft: true }));
    const content: RoomContent["content"] = {
      subject: replyTo ? "" : full.subject, html, images, insertedSignature: signatureOf(html),
      replyToMessage: replyTo, attachments, recipients, recipientsBase: null,
    };
    const link: GmailDraftLink = {
      draftId: full.draftId, messageId: full.messageId, messageIdHeader: null, syncedFingerprint: draftFingerprint(content),
      threadRef, fromGmail: true, keepSignature: true, baseNormFp: normalizedFingerprint(content),
      // 純正で選んだ差出人（エイリアス）。保存・送信のときに同じ差出人を使う
      fromAddress: recipientsFromHeader(full.from || "", "to")[0]?.address || undefined,
    };
    if (opts.dropSentLeftover && isSentLeftover(content, core.sentRef.current.get(room))) {
      // 読んだときから Gmail で書き換えられていれば消さない（expectMessageId）。消せなくても入力欄には入れない（次に読んだときにもう一度試す）
      const del = await core.deleteGmailDraft(account, full.draftId, full.messageId);
      if (del !== 200) logWarn("draft.inbound.dropLeftover", { status: del ?? undefined });
      return "dropped";
    }
    // 入れ替える直前に済ませておくこと（入力欄の中身の保存）。false なら入れ替えない
    if (opts.beforeCommit && !(await opts.beforeCommit())) return "held";
    if (opts.expectNfp !== undefined && (await currentNfp(room)) !== opts.expectNfp) return "stale";
    // 件名も本文も無い下書きのためにチャットを作らない（一覧に出さない。中身は端末と Gmail に残す）
    if (opts.newChat && hasDraftText(content, room)) latest.current.addDraftChat(room);
    if (core.isOpen(room)) {
      // 開いているチャット：入力欄を入れ替える（入力欄が整えたあとの中身を、少しあとで「保存済み」とみなす）
      setReplySubject(content.subject);
      insertedSignatureRef.current = content.insertedSignature;
      setReplyToMessage(replyTo);
      setReplyAttachments(attachments);
      setRecipients(recipients);
      setRecipientsBase(null);
      setAttachError(null);
      core.setLink(room, link);
      loadCompose(html, images);
      rebaseSoon(room);
    }
    const draft: ComposeDraft = { ...content, updatedAt: full.internalDate || nowMs(), gmail: link };
    await saveDraft(room, draft);
    metaCacheRef.current.set(full.messageId, meta);
    return "ok";
  };

  // 入力欄が整えたあとの中身を「保存済み」とみなす。入力欄の部品が出るのを待ち（出るまでは画面の値しか読めない）、
  // 整えたうえでの指紋が読み込んだときと同じあいだだけ合わせる（自分で書いたものは合わせない）。15秒で終える
  const rebaseTimerRef = useRef<ReturnType<typeof setInterval> | null>(null);
  const rebaseSoon = (room: string) => {
    if (rebaseTimerRef.current) clearInterval(rebaseTimerRef.current);
    const startedAt = nowMs();
    rebaseTimerRef.current = setInterval(() => {
      const link = core.linkOf(room);
      const done = !core.isOpen(room) || !link.fromGmail || nowMs() - startedAt > 15_000;
      if (!done && isEditorReady()) {
        const live = core.liveContent();
        if (link.baseNormFp && normalizedFingerprint(live) === link.baseNormFp) {
          const fp = draftFingerprint(live);
          if (fp !== link.syncedFingerprint) core.setLink(room, { ...link, syncedFingerprint: fp });
        }
        return;
      }
      if (rebaseTimerRef.current) clearInterval(rebaseTimerRef.current);
      rebaseTimerRef.current = null;
      if (core.isOpen(room) && link.fromGmail) core.setLink(room, { ...link, fromGmail: undefined });
    }, 700);
  };
  // 開いていないあいだに衝突したチャットは、開いたときに選ぶ画面を出す
  useEffect(() => {
    const room = selectedSender;
    if (!room || draftReadyRoom !== room || !core.conflictRoomsRef.current.has(room)) return;
    askConflict(room);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたチャットの下書きを読み終えたときだけ
  }, [selectedSender, draftReadyRoom]);
  // Gmail から読み込んだ下書きのチャットを開いたときも同じ
  useEffect(() => {
    const room = selectedSender;
    if (!room || draftReadyRoom !== room) return;
    if (core.linkOf(room).fromGmail) rebaseSoon(room);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたチャットの下書きを読み終えたときだけ
  }, [selectedSender, draftReadyRoom]);

  // 一覧から消えた（純正で送信・削除された）下書き。nfp は消えたと判断したときの中身の指紋
  const handleVanished = async (v: LocalDraftState, nfp: string) => {
    const local = await localOf(v.room);
    if (!local) return;
    // 判断したあとに打った分があれば、書き換えていたものとして扱う（入力を消さない）
    if (v.dirty || normalizedFingerprint(local.content) !== nfp) { await keepInput(v.room, local); return; }
    // 送信済みに同じメールがあるときだけ「Re:Mail 以外から送信されました」と伝える（照合は宛先・件名・本文の冒頭。削除なら伝えず入力欄だけ空にする）
    const c = local.content;
    const list = c.recipients ?? (() => { const p = latest.current.partnerRecipient(v.room as RoomKeyStr); return p ? [p] : []; })();
    const h = headersOf(list);
    let sent = false;
    try {
      const res = await fetch("/api/emails", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({
          action: "verifySent", accountEmail: core.accountOf(v.room), messageId: "<CAdraft0000000000@mail.gmail.com>", to: h.to, cc: h.cc, bcc: h.bcc,
          subject: subjectOf(c),
          body: composeHtmlToText(normalizeComposeHtml(c.html)), sentAfterMs: nowMs() - 24 * 3600_000,
        }),
      });
      sent = res.ok && !!((await res.json()) as { found?: boolean }).found;
    } catch { /* 確かめられなくても、入力欄は戻す（下書きはもう無い） */ }
    // 照合を待つあいだに打った分があれば、消さずに残す
    const now = await localOf(v.room);
    if (now && normalizedFingerprint(now.content) !== nfp) { await keepInput(v.room, now); return; }
    core.sentRef.current.set(v.room, sentMarkOf(c));
    await resetInput(v.room);
    if (sent) showInfoToast("このメールはRe:Mail 以外から送信されました", 4000);
  };
  // 入力欄を既定に戻し、端末の下書きを消す
  const resetInput = async (room: string) => {
    if (core.isOpen(room)) {
      core.setLink(room, { ...EMPTY_LINK });
      setReplySubject(""); setReplyToMessage(null); setReplyAttachments([]); setAttachError(null); setRecipients(null); setRecipientsBase(null);
      insertedSignatureRef.current = null;
      loadCompose("", []);
    }
    await removeDraft(room);
  };
  // 消えた下書きの入力を残す：入力中の内容は消さず、下書きとのつながりだけ外す（次の保存では新しい下書きになる。スレッドと差出人は残す）。
  // 知らせない（「この下書きは Gmail で送信または削除されました」は 2026-12-27 本人指示で廃止。送るときの確認で聞く）。
  // Gmail の下書きにしか無かった添付（fromDraft）も黙って外さず入力欄に残す（送るときに「× で外して付け直して」と伝える：useSend.ts）
  const keepInput = async (room: string, local: { content: RoomContent["content"]; link: GmailDraftLink }) => {
    core.setLink(room, { ...EMPTY_LINK, threadRef: local.link.threadRef, fromAddress: local.link.fromAddress });
    core.setNotice(room, null);
  };

  // 両方で書き換えられた：知らせる（閉じるまで Gmail には上書きしない）
  const askConflict = (room: string) => {
    const meta = conflictMetaRef.current.get(room);
    if (!meta) return;
    void localOf(room).then(local => {
      if (!local) return;
      setComposeDialog({
        kind: "draftConflict",
        gmail: { preview: shortPreview(meta.snippet), date: meta.internalDate },
        local: { preview: shortPreview(composeBodyText(local.content.html)), date: nowMs() },
        onDismiss: () => { void dismissConflict(room); },
      });
    });
  };
  const raiseConflict = (room: string, meta: GmailDraftMeta) => {
    conflictMetaRef.current.set(room, meta);
    core.conflictRoomsRef.current.add(room);
    // 入力欄の上には出さず、必ず選ぶ画面を出す（開いていないチャットは、次に開いたときに出す：下の effect）
    if (core.isOpen(room)) askConflict(room);
  };
  // 選ばずに閉じた：入力は消さず、衝突を解いて同期を再開する。Gmail の今の版を土台にし、入力欄を操作したときだけ上書きする
  const dismissConflict = async (room: string) => {
    const meta = conflictMetaRef.current.get(room);
    conflictMetaRef.current.delete(room);
    core.conflictRoomsRef.current.delete(room);
    core.setNotice(room, null);
    if (!meta) return;
    const local = await localOf(room);
    if (!local) return;
    core.setLink(room, { ...local.link, draftId: meta.draftId, messageId: meta.messageId, syncedFingerprint: draftFingerprint(local.content), fromGmail: undefined });
  };

  // アカウントの Gmail の下書きを読み、チャットの入力欄と合わせる（保存と同じ列で順に行う）
  const refreshingRef = useRef(new Set<string>());
  const listRetryRef = useRef(new Map<string, number>());
  const refreshAccount = (account: string) => {
    const key = account.toLowerCase();
    if (!account || refreshingRef.current.has(key)) return;
    refreshingRef.current.add(key);
    void (async () => {
      try {
        // 最初のメールの一覧を読み終えるまで待つ（読む前に出し先を決めると、既存のチャットが見つからず
        // 同じ相手の下書きチャットを別に作ってしまっていた：2026-10-25 に実機で確認）。
        // 待つのは保存の列の外で行う（列の中で待つと、送信が保存の列を待って最大2分止まっていた）
        for (let i = 0; i < 120 && !isMailReady(); i++) await new Promise(r => setTimeout(r, 1000));
        if (!isMailReady()) { setTimeout(() => refreshAccount(account), LIST_RETRY_MS[0]); return; }
        await core.enqueueTask(() => refreshAccountNow(account));
      } finally {
        refreshingRef.current.delete(key);
      }
    })();
  };
  const refreshAccountNow = async (account: string) => {
    if (!core.enabledForAccount(account)) return;
    const list = await getJson<{ drafts: { id: string; messageId: string; threadId?: string }[]; more: number }>({ drafts: "1", accountEmail: account });
    if (!list.data) {
      logWarn("draft.inbound.list", { status: list.status ?? undefined });
      // 開いた直後のレート制限・通信断などは、少しあとで読み直す（3回まで）
      const n = listRetryRef.current.get(account.toLowerCase()) || 0;
      if (list.status !== 401 && n < LIST_RETRY_MS.length) {
        listRetryRef.current.set(account.toLowerCase(), n + 1);
        setTimeout(() => refreshAccount(account), LIST_RETRY_MS[n]);
      }
      return;
    }
    listRetryRef.current.delete(account.toLowerCase());
    const more = list.data.more || 0;
    const gmail = list.data.drafts.map(d => ({ draftId: d.id, messageId: d.messageId }));
    // 端末の下書き（このアカウントの分）
    const rooms = (await draftRooms()).filter(r => core.accountOf(r).toLowerCase() === account.toLowerCase());
    const locals: (LocalDraftState & { nfp: string })[] = [];
    for (const room of rooms) {
      if (core.sendingRoomsRef.current.has(room)) continue;
      const l = await localOf(room);
      if (!l) continue;
      // Gmail から読み込んだばかりで入力欄が整えただけのものは、書き換えたことにしない
      locals.push({ room, draftId: l.link.draftId, messageId: l.link.messageId, dirty: hasUnsavedChanges(l.content, l.link), nfp: normalizedFingerprint(l.content) });
    }
    // 判断したときの中身の指紋（入力欄を書き換える直前に、読み込みのあいだに打った分が無いかを見る）
    const nfpOf = (room: string) => locals.find(l => l.room === room)?.nfp ?? null;
    const plan = planDraftReconcile(gmail, locals);
    // 一覧は新しい順に100件まで。それより多いときは、一覧に無いだけで消えていないことがあるので1件ずつ確かめる
    // （404 のときだけ消えたとする。残っていれば変わったかを見る。確かめられなければ何もしない）
    let vanished = plan.vanished;
    const extraMsgIds: string[] = [];
    if (more > 0 && vanished.length) {
      const checked = await mapLimit(vanished, META_CONCURRENCY, async v => ({ v, r: await getJson<GmailDraftMeta>({ draft: v.draftId as string, meta: "1", accountEmail: account }) }));
      vanished = [];
      for (const { v, r } of checked) {
        if (r.status === 404) { vanished.push(v); continue; }
        if (!r.data) continue;
        extraMsgIds.push(r.data.messageId);
        metaCacheRef.current.set(r.data.messageId, r.data);
        if (r.data.messageId !== v.messageId) plan.changed.push({ local: v, draftId: r.data.draftId, messageId: r.data.messageId });
      }
    }
    for (const v of vanished) await handleVanished(v, nfpOf(v.room) ?? "");
    // 転送で退かした書きかけがつながっている下書きは、退かした側で持つ（入力欄に入れない・「ほかの下書き」に二重に並べない）
    const stashed = stashedDraftIds(stashSnapshot());
    const unknown = plan.unknown.filter(u => !stashed.has(u.draftId));
    const need = [...plan.changed.map(c => ({ draftId: c.draftId, messageId: c.messageId })), ...unknown];
    const metas = new Map<string, GmailDraftMeta>();
    (await mapLimit(need, META_CONCURRENCY, d => getMeta(account, d))).forEach(m => { if (m) metas.set(m.draftId, m); });
    // Gmail 側で書き換えられた：この画面で書き換えていなければ黙って入れ、書き換えていれば聞く。
    // 読み込みのあいだに打った分があれば（stale）、書き換えていたものとして聞く
    for (const c of plan.changed) {
      const meta = metas.get(c.draftId);
      if (!meta || core.conflictRoomsRef.current.has(c.local.room)) continue;
      if (c.local.dirty) { raiseConflict(c.local.room, meta); continue; }
      const res = await applyDraft(c.local.room, meta, { expectNfp: nfpOf(c.local.room) });
      // 入れ直したことは知らせない（「Gmail で変更された内容に更新しました」は 2026-12-27 本人指示で廃止）
      if (res === "stale") raiseConflict(c.local.room, meta);
    }
    // 知らない下書き：出し先のチャットを決める
    const byRoom = new Map<string, { metas: GmailDraftMeta[]; existing: boolean }>();
    for (const u of unknown) {
      const meta = metas.get(u.draftId);
      if (!meta) continue;
      const addr = draftTargetAddress(meta);
      // Gmail の下書きは From で、どの自分のアドレスのチャットに出すかを決める
      const dest = addr ? latest.current.resolveDirectRoom(addr, account, latest.current.draftOwnAddress(account, meta.from, meta.threadId)) : null;
      if (!dest) continue;
      const cur = byRoom.get(dest.room) || { metas: [], existing: dest.existing };
      cur.metas.push(meta);
      byRoom.set(dest.room, cur);
    }
    const nextOthers: Record<string, GmailDraftMeta[]> = {};
    for (const [room, { metas: list2, existing }] of byRoom) {
      // 入力欄が既定のまま（何も書いていない・ほかの下書きともつながっていない）なら、一番新しいものを黙って入れる。
      // 一覧を読んでいるあいだに打ち始めているかもしれないので、今の中身で決める
      const now = await localOf(room);
      const canTake = !now || (!now.link.draftId && isDefaultContent(now.content));
      if (canTake) {
        const newest = newestDraft(list2);
        const res = newest ? await applyDraft(room, newest, { newChat: !existing, expectNfp: now ? normalizedFingerprint(now.content) : null, dropSentLeftover: true }) : null;
        if (newest && (res === "ok" || res === "dropped")) {
          const rest = list2.filter(m => m.draftId !== newest.draftId);
          if (rest.length) nextOthers[room] = rest;
          continue;
        }
      }
      nextOthers[room] = list2;
    }
    setOthers(prev => {
      const next: Record<string, GmailDraftMeta[]> = {};
      for (const [room, v] of Object.entries(prev)) if (core.accountOf(room).toLowerCase() !== account.toLowerCase()) next[room] = v;
      return { ...next, ...nextOthers };
    });
    knownMsgIdsRef.current.set(account.toLowerCase(), new Set([...list.data.drafts.map(d => d.messageId), ...extraMsgIds]));
  };

  // 起動したとき（残っていた分を保存し終えたあと）に、アカウントごとに1回読む
  useEffect(() => {
    core.setInboundHandlers({
      onStartupFlushed: (account: string) => refreshAccount(account),
      // 保存が 409（ほかで書き換えられた）になったら、読み直して聞く
      onConflict: (room: string) => refreshAccount(core.accountOf(room)),
    });
  });

  // 差分同期で下書きが変わったとき（useMailSync.ts から呼ぶ）
  const onSyncResult = (account: string, draftChanged: boolean, deleted: string[]) => {
    if (!settingsReady) return;
    const known = knownMsgIdsRef.current.get(account.toLowerCase()) || new Set<string>();
    if (draftChanged || deleted.some(id => known.has(id))) refreshAccount(account);
  };

  // 選んだ Gmail の下書きを入力欄に出す
  const pickDraft = (room: string, list: GmailDraftMeta[], key: string) => {
    // 入力欄が持っている下書きを選んだら、そのまま入力欄に出す（入れ替えるものは無い）
    if (key === INPUT_KEY) return;
    const meta = list.find(m => m.draftId === key);
    if (!meta) return;
    // 選んだ下書きの読み込みと、入力欄の中身の保存を同時に進める（待ち時間を短くする）。保存できなかったときは入れ替えない。
    // 入れ替わるまで入力欄は古い中身を見せない（pickBusy）
    setPickBusy(room);
    void (async () => {
      try {
        const nfp = await currentNfp(room);
        const saved = (async (): Promise<boolean> => {
          const before = await localOf(room);
          if (before && !isDefaultContent(before.content)) {
            await core.enqueue(room);
            const after = await localOf(room);
            if (after && !isDefaultContent(after.content) && hasUnsavedChanges(after.content, after.link)) {
              showErrorToast("下書きの選択に失敗しました", () => { if (core.isOpen(room)) pickDraft(room, list, key); });
              return false;
            }
          }
          return true;
        })();
        const res = await applyDraft(room, meta, { expectNfp: nfp, beforeCommit: () => saved });
        if (res === "held") return;
        if (res === "stale") { showErrorToast("下書きの選択に失敗しました", () => { if (core.isOpen(room)) pickDraft(room, list, key); }); return; }
        // 読めなかったら繰り返さず、「下書きの読み込みに失敗しました」と「再試行」（押したら、そのチャットを開いている間だけ読み直す。2026-12-28 本人指示）
        if (res === "failed") {
          await saved;
          if (core.isOpen(room)) showErrorToast(loadFailed("下書き"), () => { if (core.isOpen(room)) pickDraft(room, list, key); });
          return;
        }
        void stash.clearForwarding(room);
        refreshAccount(core.accountOf(room));
      } finally {
        setPickBusy(b => (b === room ? null : b));
      }
    })();
  };

  // 転送で退かした書きかけを選んだ：今の入力は（同期がオンなら Gmail に保存してから）つながりごと退かして入れ替える。
  // 退かせなければ入れ替えない（入力を失わない）。Gmail に保存できなくても端末に退かしてあるので止めない
  const pickStashed = (room: string, id: string) => {
    setPickBusy(room);
    void (async () => {
      try {
        const before = await localOf(room);
        if (before && !isDefaultContent(before.content) && core.enabledFor(room)) await core.enqueue(room);
        const now = await localOf(room);
        const current: ComposeDraft | null = now ? { ...now.content, updatedAt: (await loadDraft(room))?.updatedAt || nowMs(), gmail: now.link } : null;
        if (!(await stash.pickStashed(room, id, current))) showErrorToast("下書きの選択に失敗しました", () => { if (core.isOpen(room)) pickStashed(room, id); });
      } finally {
        setPickBusy(b => (b === room ? null : b));
      }
    })();
  };

  // 下書きを選ぶ（同じ相手への Gmail の下書きがほかにもあるチャットの、隠した入力欄を押したとき）。
  // 入力欄が持っている下書きもほかの下書きと同じに並べ、どれも選べる・消せる（「今の入力」とは分けない。2026-12-19 20:52 本人指示）。
  // 件名も本文も無い下書きは出さない（Gmail には残す）
  const openPicker = (room: string, all: GmailDraftMeta[] = othersOf(room), fromGate = false) => {
    const list = all.filter(draftMetaHasText);
    const stashed = stashItemsOf(room);
    if (!list.length && !stashed.length) { if (fromGate) setGate({ room, status: "done" }); return; }
    void (async () => {
      const local = await localOf(room);
      const inputItem: DraftChoice[] = [];
      if (local && hasDraftText(local.content, room)) {
        const c = local.content;
        const to = (c.recipients ?? [latest.current.partnerRecipient(room as RoomKeyStr)].filter(r => !!r))[0]?.address || "";
        const date = (await loadDraft(room))?.updatedAt || nowMs();
        inputItem.push({ key: INPUT_KEY, to, subject: subjectOf(c), preview: shortPreview(composeBodyText(c.html)), date });
      }
      const items: DraftChoice[] = [
        ...inputItem,
        ...stashed.map(it => ({ key: it.id, to: it.to ?? latest.current.partnerRecipient(room as RoomKeyStr)?.address ?? "", subject: it.subject, preview: it.snippet, date: it.date })),
        ...list.map(m => ({ key: m.draftId, to: m.to, subject: m.subject, preview: shortPreview(m.snippet), date: m.internalDate })),
      ];
      const dialog: ComposeDialog = {
        kind: "draftPicker",
        items,
        onDelete: (key: string) => (key === INPUT_KEY ? confirmDeleteInput(room, list) : isStashId(key) ? confirmDeleteStashed(room, key) : confirmDelete(room, list, key)),
        onPick: (key: string) => (isStashId(key) ? pickStashed(room, key) : pickDraft(room, list, key)),
      };
      setComposeDialog(dialog);
      if (fromGate) setGate(g => (g && g.room === room && g.status === "pending" ? { room, status: "picking" } : g));
    })();
  };

  // チャットを開いて下書きを読み戻したら、下書きの数を見る：2つ以上なら入力欄を隠す。入力欄に出していない Gmail の下書きが1つだけ
  // （入力欄に件名も本文も無い）なら、それを入力欄に出す（入力欄の中身は Gmail に保存してから入れ替える）
  // 転送で退かした書きかけも同じに数える（入力欄が空で1つだけなら入力欄に戻す。2026-12-31 本人指示）
  const othersWithText = selectedSender ? othersOf(selectedSender).filter(draftMetaHasText) : [];
  const stashCount = selectedSender ? stashItemsOf(selectedSender).length : 0;
  useEffect(() => {
    const room = selectedSender;
    const total = othersWithText.length + stashCount;
    if (!room || draftReadyRoom !== room || composeActive || gateOf || !total) return;
    let alive = true;
    void localOf(room).then(local => {
      if (!alive) return;
      if ((local && hasDraftText(local.content, room)) || total >= 2) setGate(g => (g && g.room === room ? g : { room, status: "pending" }));
      else if (stashCount) { setGate({ room, status: "done" }); pickStashed(room, stashItemsOf(room)[0].id); }
      else { setGate({ room, status: "done" }); pickDraft(room, othersWithText, othersWithText[0].draftId); }
    });
    return () => { alive = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたチャット・読み戻し・下書きの数が変わったときだけ見る（関数は描画ごとに作り直される）
  }, [selectedSender, draftReadyRoom, composeActive, gateOf, othersWithText.length, stashCount]);

  // 下書きを選ぶ画面で、入力欄に出していない Gmail の下書きを消す（純正の「下書きを破棄」と同じ。Gmail で書き換えられていれば消さない）
  const confirmDelete = (room: string, list: GmailDraftMeta[], key: string) => {
    const meta = list.find(m => m.draftId === key);
    if (!meta) return;
    const reopen = (rest: GmailDraftMeta[]) => openPicker(room, rest);
    setComposeDialog({
      kind: "confirm",
      title: "下書きを削除",
      message: "この下書きを削除します。",
      confirmLabel: "削除する",
      onCancel: () => reopen(list),
      onConfirm: () => {
        // 消せなかったときはトーストの「再試行」でもう一度消す（ほかの場所で変更されていたときは付けない）
        const run = async () => {
          const status = await core.deleteGmailDraft(core.accountOf(room), meta.draftId, meta.messageId);
          const rest = list.filter(m => m.draftId !== meta.draftId);
          if (status === 200) {
            setOthers(prev => (prev[room] ? { ...prev, [room]: (prev[room] || []).filter(m => m.draftId !== meta.draftId) } : prev));
            reopen(rest);
          } else if (status === 409) {
            showErrorToast("下書きの削除に失敗しました");
          } else {
            logWarn("draft.inbound.deleteFailed", { status: status ?? undefined });
            showErrorToast("下書きの削除に失敗しました", () => { void run(); });
          }
          refreshAccount(core.accountOf(room));
        };
        void run();
      },
    });
  };

  // 下書きを選ぶ画面で、入力欄が持っている下書きを消す：Gmail の下書きを消して（Gmail で書き換えられていれば消さない）、入力欄を既定に戻す。
  // 保存と入れ違わないよう、保存と同じ列で行う（保存で下書きのメッセージ ID が変わっていても、そのときのつながりで消す）
  const confirmDeleteInput = (room: string, list: GmailDraftMeta[]) => {
    void localOf(room).then(local => {
      if (!local) return;
      setComposeDialog({
        kind: "confirm",
        title: "下書きを削除",
        message: "この下書きを削除します。",
        confirmLabel: "削除する",
        onCancel: () => openPicker(room, list),
        onConfirm: () => {
          // 消せなかったときはトーストの「再試行」でもう一度消す（ほかの場所で変更されていたときは付けない）
          const run = (): Promise<void> => core.enqueueTask(async () => {
            const now = await localOf(room);
            if (!now) return;
            const status = now.link.draftId ? await core.deleteGmailDraft(core.accountOf(room), now.link.draftId, now.link.messageId ?? "") : 200;
            // 404 は Gmail でもう送信・削除されていた
            if (status === 200 || status === 404) {
              await resetInput(room);
              core.setNotice(room, null);
              // 転送で入れた内容を消したら、退かした書きかけを入力欄に戻す（2026-12-31 本人指示）
              if (stashSnapshot()[room]?.forwarding) { await stash.restoreStashed(room); return; }
              openPicker(room, list);
            } else if (status === 409) {
              showErrorToast("下書きの削除に失敗しました");
              refreshAccount(core.accountOf(room));
            } else {
              logWarn("draft.inbound.deleteFailed", { status: status ?? undefined });
              showErrorToast("下書きの削除に失敗しました", () => { void run(); });
            }
          });
          void run();
        },
      });
    });
  };

  // 下書きを選ぶ画面で、転送で退かした書きかけを消す（Gmail の下書きとつながっていて同期がオンなら、その下書きも消す。書き換えられていれば消さない）
  const confirmDeleteStashed = (room: string, id: string) => {
    setComposeDialog({
      kind: "confirm",
      title: "下書きを削除",
      message: "この下書きを削除します。",
      confirmLabel: "削除する",
      onCancel: () => openPicker(room),
      onConfirm: () => {
        const run = async () => {
          const entry = (await loadStash(room)).entries.find(e => e.id === id);
          if (!entry) return;
          const link = entry.draft.gmail;
          const status = link?.draftId && core.enabledFor(room) ? await core.deleteGmailDraft(core.accountOf(room), link.draftId, link.messageId ?? "") : 200;
          if ((status === 200 || status === 404) && (await stash.removeStashed(room, id))) { openPicker(room); return; }
          if (status !== 409) logWarn("draft.inbound.deleteFailed", { status: status ?? undefined });
          showErrorToast("下書きの削除に失敗しました", status === 409 ? undefined : () => { void run(); });
        };
        void run();
      },
    });
  };

  return {
    // 下書きを選ぶまで入力欄を隠しているか（「下書きを選択」を出しているあいだも）
    pickerPending: gateOf === "pending" || gateOf === "picking",
    // 隠した入力欄を押したとき
    openPickerFromInput: () => { if (selectedSender && gateOf === "pending") openPicker(selectedSender, undefined, true); },
    // チャットごとの入力欄に出していない下書き（Gmail の下書きと転送で退かした書きかけ。チャットの行の「下書きが○件あります」に数える）
    others: othersForCount,
    skipGate,
    onSyncResult,
  };
}
