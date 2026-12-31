// 下書き：チャットごとの入力中の内容を端末に保存して読み戻す・差出人や宛先を変えてほかのチャットへ移るときに持っていく・
// まだ1通も送っていない下書きチャット。useMailApp.ts から分けた（動きは変えない）。端末の下書きの中身は app/lib/drafts.ts
import { useState, useEffect, useRef, useSyncExternalStore, type Dispatch, type SetStateAction, type MutableRefObject } from "react";
import type { Email } from "../types/email";
import type { RoomKeyStr } from "../lib/roomKey";
import type { InlineImage } from "../lib/composeEditor";
import type { ComposeRecipient } from "../lib/composeRecipients";
import { loadDraft, saveDraft, removeDraft, hasDraftContent, draftContentRooms as readDraftContentRooms, scanDraftContent, subscribeDraftContent, loadStash, updateStash, scanStash, stashSnapshot, subscribeStash, type ComposeDraft } from "../lib/drafts";
import { dropStash, newStashId, pushStash, takeStash, type StashView } from "../lib/draftStash";
import { EMPTY_LINK, type GmailDraftLink } from "../lib/gmailDrafts";
import type { DraftLinkRef } from "./useGmailDraftSync";
import { isComposeBodyEmpty, hasForwardQuote } from "../lib/composeHtml";

// fromDraft は Gmail から読み込んだ下書きの添付（data は空。保存・送信のときにサーバーが下書きから取り直す）。
// forwardFrom は転送の元のメールの添付（data は空。保存・送信のときにサーバーがそのメッセージ ID のメールから取り直す。2026-12-31）
export type Attachment = { filename: string; mimeType: string; size: number; data: string; fromDraft?: boolean; forwardFrom?: string };
// 差出人の切り替え・宛先の変更でほかのチャットへ移るときに持っていく入力中の内容
export type CarriedDraft = {
  room: string;
  fromRoom: string;
  subject: string;
  // 入力欄の HTML（本文・引用・署名。画像は cid:）と本文中の画像
  html: string;
  images: InlineImage[];
  insertedSignature: string | null;
  attachments: Attachment[];
  recipients: ComposeRecipient[] | null;
  recipientsBase: ComposeRecipient[] | null;
  replyToMessage: Email | null;
  // 転送を入れるとき（移り先の書きかけは退かしてある：stash。移り元は無い〔fromRoom は空〕）
  replace?: boolean;
};
type SetState<T> = Dispatch<SetStateAction<T>>;

const EMPTY_ROOMS: ReadonlySet<string> = new Set();
const EMPTY_STASH_VIEWS: Readonly<Record<string, StashView>> = {};

export function useDrafts({
  selectedSender, showErrorToast, setReplySubject, insertedSignatureRef, loadCompose, setReplyToMessage, setReplyAttachments, setRecipients, setRecipientsBase, setAttachError, replySubject, composeHtml, composeImages, replyToMessage, replyAttachments, recipients, recipientsBase,
  linkRef, onCarriedRef,
}: {
  selectedSender: RoomKeyStr | null;
  showErrorToast: (message: string, onRetry?: () => void) => void;
  setReplySubject: SetState<string>;
  insertedSignatureRef: MutableRefObject<string | null>;
  loadCompose: (html: string, images: InlineImage[]) => void;
  setReplyToMessage: SetState<Email | null>;
  setReplyAttachments: SetState<Attachment[]>;
  setRecipients: SetState<ComposeRecipient[] | null>;
  setRecipientsBase: SetState<ComposeRecipient[] | null>;
  setAttachError: SetState<string | null>;
  replySubject: string;
  composeHtml: string;
  composeImages: InlineImage[];
  replyToMessage: Email | null;
  replyAttachments: Attachment[];
  recipients: ComposeRecipient[] | null;
  recipientsBase: ComposeRecipient[] | null;
  // 開いているチャットの Gmail の下書きとの同期の状態（useGmailDraftSync.ts と共有する）
  linkRef: DraftLinkRef;
  // 入力中の内容を持ってほかのチャットへ移れたとき（Gmail の下書きを持っていく・消す）
  onCarriedRef: MutableRefObject<((fromRoom: string, toRoom: string, fromLink: GmailDraftLink | undefined, hasDraftAttachments: boolean) => void) | null>;
}) {
  // 「作成」機能で作った、まだ1通も送信していない下書きチャット（未送信のまま離脱すると破棄する）
  // リロード/タブ復元では維持したいので localStorage に保存する
  const [draftChats, setDraftChats] = useState<string[]>(() => {
    if (typeof window === "undefined") return [];
    try {
      const saved = localStorage.getItem("remail_draft_chats");
      return saved ? JSON.parse(saved) : [];
    } catch {
      return [];
    }
  });

  // 入力中の返信はチャットごとの下書きとして端末に保存し、チャットを開いたら読み戻す（送信の失敗・通信断・
  // 再読み込みで失わないため。また、別のチャットで書きかけた文が今のチャットに残って誤送信されないため）。
  // draftReadyRoom が今のチャットになるまでは、入力欄と送信ボタンを使えないようにする
  const [draftReadyRoom, setDraftReadyRoom] = useState<string | null>(null);
  // 差出人のアカウントを切り替えたとき・宛先を変えてほかのチャットへ移るときに、移り先のチャットへ持っていく入力中の内容
  const carryDraftRef = useRef<CarriedDraft | null>(null);
  // 「チャットを作成」で複数の宛先を選んだとき、開いたチャットの宛先にする顔ぶれ（下書きを読み戻した後に入れる。2026-12-20 本人指示）
  const presetRecipientsRef = useRef<{ room: string; recipients: ComposeRecipient[] } | null>(null);
  useEffect(() => {
    const room = selectedSender;
    let cancelled = false;
    void (room ? loadDraft(room) : Promise.resolve(null)).then(d => {
      if (cancelled) return;
      const carry = carryDraftRef.current && carryDraftRef.current.room === room ? carryDraftRef.current : null;
      if (carry) carryDraftRef.current = null;
      // 転送で置き換えるときは、書きかけを退かしてあるので、つなぎ直さず新しい下書きにする
      if (room) linkRef.current = { room, link: carry?.replace ? { ...EMPTY_LINK } : d?.gmail ?? { ...EMPTY_LINK } };
      // 移り先に書きかけの下書きが無ければ、移り元で入力していた内容を使い、移り元の下書きは消す（両方に残って二重に送られないように）
      if (carry && (carry.replace || ((!d?.html || isComposeBodyEmpty(d.html)) && !d?.subject && !d?.attachments?.length && !d?.replyToMessage && !d?.recipients))) {
        setReplySubject(carry.subject);
        insertedSignatureRef.current = carry.insertedSignature;
        loadCompose(carry.html, carry.images);
        setReplyToMessage(carry.replyToMessage);
        // Gmail の下書きにしか無い添付は、別のアカウントの下書き・送信には付けられないが、知らせずに（2026-12-27 本人指示）黙って外しもせず入力欄に残す
        // （送るときに「× で外して付け直して」と伝える：useSend.ts）。元の下書きは Gmail に残す（useGmailDraftSync.ts の onCarried）
        setReplyAttachments(carry.attachments);
        setRecipients(carry.recipients);
        setRecipientsBase(carry.recipientsBase);
        setAttachError(null);
        setDraftReadyRoom(room);
        // 移り元の Gmail の下書きは、同じアカウントなら持っていき、違うアカウントなら消す（useGmailDraftSync.ts）
        if (!carry.fromRoom) return;
        void loadDraft(carry.fromRoom).then(from => {
          onCarriedRef.current?.(carry.fromRoom, room as string, from?.gmail, carry.attachments.some(a => a.fromDraft));
          return removeDraft(carry.fromRoom);
        });
        return;
      }
      // 移り先にも書きかけがあるときは、どちらも消さずに残す（入力を失わない）
      setReplySubject(d?.subject || "");
      insertedSignatureRef.current = d?.insertedSignature ?? null;
      loadCompose(d?.html || "", d?.images || []);
      setReplyToMessage(d?.replyToMessage || null);
      setReplyAttachments(d?.attachments || []);
      const preset = presetRecipientsRef.current && presetRecipientsRef.current.room === room ? presetRecipientsRef.current.recipients : null;
      if (preset) presetRecipientsRef.current = null;
      setRecipients(preset ?? d?.recipients ?? null);
      setRecipientsBase(d?.recipientsBase ?? null);
      setAttachError(null);
      setDraftReadyRoom(room);
    });
    return () => { cancelled = true; };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いているチャットが変わったときだけ読み戻す（useMailApp.ts にあったときと同じ。渡される関数は描画ごとに作り直されるため入れない）
  }, [selectedSender]);
  // 退かした書きかけを戻す（下の restoreStashed。保存のあとに呼ぶ）
  const restoreStashedRef = useRef<((room: string) => Promise<boolean>) | null>(null);
  const draftSaveFailedRef = useRef(false);
  // 端末に保存できなかったときの「再試行」（そのときの入力の中身でもう一度保存する）
  const [saveRetryTick, setSaveRetryTick] = useState(0);
  useEffect(() => {
    const room = selectedSender;
    if (!room || draftReadyRoom !== room) return;
    // 打つたびに書き込まないよう、少し待ってからまとめて保存する
    const timer = setTimeout(() => {
      const gmail = linkRef.current?.room === room ? linkRef.current.link : undefined;
      void saveDraft(room, { subject: replySubject, html: composeHtml, images: composeImages, insertedSignature: insertedSignatureRef.current, replyToMessage, attachments: replyAttachments, recipients, recipientsBase, updatedAt: Date.now(), gmail }).then(ok => {
        // 転送で入れた内容を送った・消したら、転送で退かした書きかけ（一番新しいもの）を入力欄に戻す（2026-12-31 本人指示）。
        // 転送の引用だけ残っているあいだは消したことにしない。宛先だけ残っていても消したことにする（宛先は転送で選んだもの）
        const cleared = !hasDraftContent({ subject: replySubject, html: composeHtml, replyToMessage, attachments: replyAttachments }) && !hasForwardQuote(composeHtml);
        if (ok && cleared && stashSnapshot()[room]?.forwarding) void restoreStashedRef.current?.(room);
        if (!ok && !draftSaveFailedRef.current) {
          draftSaveFailedRef.current = true;
          showErrorToast("下書きの保存に失敗しました", () => { draftSaveFailedRef.current = false; setSaveRetryTick(t => t + 1); });
        }
      });
    }, 300);
    return () => clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 入力の中身が変わったときだけ保存する（showErrorToast は描画ごとに作り直されるため入れない。ref は入れなくてよい）
  }, [selectedSender, draftReadyRoom, replySubject, composeHtml, composeImages, replyToMessage, replyAttachments, recipients, recipientsBase, saveRetryTick]);

  // 転送で入れ替えた書きかけ（lib/draftStash.ts。2026-12-31 本人指示）
  const stashViews = useSyncExternalStore(subscribeStash, stashSnapshot, () => EMPTY_STASH_VIEWS);
  useEffect(() => { void scanStash(); }, []);
  const openRoomRef = useRef<{ room: string | null; ready: string | null }>({ room: selectedSender, ready: draftReadyRoom });
  useEffect(() => { openRoomRef.current = { room: selectedSender, ready: draftReadyRoom }; });
  // 下書きをチャットの入力に入れる（開いて読み戻し済みなら入力欄も。Gmail の下書きとのつながりも一緒に）
  const applyLocalDraft = async (room: string, d: ComposeDraft): Promise<boolean> => {
    const link = d.gmail ?? { ...EMPTY_LINK };
    if (openRoomRef.current.room === room && openRoomRef.current.ready === room) {
      linkRef.current = { room, link };
      setReplySubject(d.subject);
      insertedSignatureRef.current = d.insertedSignature ?? null;
      loadCompose(d.html, d.images || []);
      setReplyToMessage(d.replyToMessage);
      setReplyAttachments(d.attachments);
      setRecipients(d.recipients ?? null);
      setRecipientsBase(d.recipientsBase ?? null);
      setAttachError(null);
    }
    return saveDraft(room, { ...d, gmail: link });
  };
  // 退かした書きかけを入力欄に戻す（id を省くと一番新しいもの）。戻せてから退かした分を消す（途中で失わない）
  const restoringRef = useRef(new Set<string>());
  const restoreStashed = async (room: string, id?: string): Promise<boolean> => {
    if (restoringRef.current.has(room)) return false;
    restoringRef.current.add(room);
    try {
      const { entry } = takeStash(await loadStash(room), id);
      if (!entry || !(await applyLocalDraft(room, entry.draft))) return false;
      await updateStash(room, cur => takeStash(cur, entry.id).rest);
      return true;
    } finally {
      restoringRef.current.delete(room);
    }
  };
  useEffect(() => { restoreStashedRef.current = restoreStashed; });
  // 入力を退かす（forwarding：このあと転送の内容を入れる）。上限を超えた・端末に書けなかったら false（入れ替えない）
  const stashInput = async (room: string, d: ComposeDraft, forwarding: boolean): Promise<boolean> => {
    const entry = { id: newStashId(() => Math.random().toString(36).slice(2)), draft: d };
    return !!(await updateStash(room, cur => pushStash(cur, entry, forwarding)));
  };
  // 「下書きを選択」で退かした書きかけを選んだ：今の入力（中身があれば）を退かしてから入れ替える
  const pickStashed = async (room: string, id: string, current: ComposeDraft | null): Promise<boolean> => {
    if (current && hasDraftContent(current) && !(await stashInput(room, current, false))) return false;
    return restoreStashed(room, id);
  };
  // ほかの下書きを選んだ（入力欄は転送の内容ではなくなった）
  const clearForwarding = (room: string) => updateStash(room, cur => (cur.forwarding ? { ...cur, forwarding: false } : null));
  const removeStashed = async (room: string, id: string): Promise<boolean> => !!(await updateStash(room, cur => dropStash(cur, id)));

  const draftChatsRef = useRef(draftChats);
  useEffect(() => { draftChatsRef.current = draftChats; }, [draftChats]);

  const persistDraftChats = (next: string[]) => {
    if (typeof window !== "undefined") localStorage.setItem("remail_draft_chats", JSON.stringify(next));
  };

  const addDraftChat = (room: string) => {
    setDraftChats(prev => {
      if (prev.includes(room)) return prev;
      const next = [...prev, room];
      persistDraftChats(next);
      return next;
    });
  };

  const removeDraftChat = (room: string) => {
    setDraftChats(prev => {
      if (!prev.includes(room)) return prev;
      const next = prev.filter(r => r !== room);
      persistDraftChats(next);
      return next;
    });
  };

  // 中身のある下書きがあるチャット（一覧の下書きの数・下書きタブ。保存・削除・送信・Gmail からの取り込みで drafts.ts が合わせる）
  const draftContentRooms = useSyncExternalStore(subscribeDraftContent, readDraftContentRooms, () => EMPTY_ROOMS);
  useEffect(() => { void scanDraftContent(); }, []);
  // 開くチャットの宛先を決めておく。もう開いて読み戻し済みのチャットなら、その場で置き換える
  const presetRecipients = (room: string, list: ComposeRecipient[]) => {
    if (room === selectedSender && draftReadyRoom === room) { setRecipients(list); return; }
    presetRecipientsRef.current = { room, recipients: list };
  };

  return {
    draftChats, draftChatsRef, addDraftChat, removeDraftChat, draftReadyRoom, carryDraftRef, draftContentRooms, presetRecipients,
    stash: { views: stashViews, stashInput, restoreStashed, clearForwarding, pickStashed, removeStashed },
  };
}

export function useDraftChatCleanup({
  selectedSender, selectedSenderRef, draftChatsRef, groupedEmailsRef, carryDraftRef, draftReadyRoom, currentCompose, replySubject, insertedSignatureRef, replyToMessage, replyAttachments, recipients, recipientsBase, removeDraftChat,
}: {
  selectedSender: RoomKeyStr | null;
  selectedSenderRef: MutableRefObject<RoomKeyStr | null>;
  draftChatsRef: MutableRefObject<string[]>;
  groupedEmailsRef: MutableRefObject<Record<RoomKeyStr, Email[]>>;
  carryDraftRef: MutableRefObject<CarriedDraft | null>;
  draftReadyRoom: string | null;
  currentCompose: () => { html: string; images: InlineImage[] };
  replySubject: string;
  insertedSignatureRef: MutableRefObject<string | null>;
  replyToMessage: Email | null;
  replyAttachments: Attachment[];
  recipients: ComposeRecipient[] | null;
  recipientsBase: ComposeRecipient[] | null;
  removeDraftChat: (room: string) => void;
}) {
  // 下書きチャットから他のチャットへ離脱した際、まだ何も送信しておらず、入力中の内容（下書き）も無ければ破棄する
  // （リロード/タブ復元では selectedSender が変化しないのでここは発火せず維持される）。
  // 下書きが残っているのに一覧から消すと、移った先・差出人を切り替えた先に持っていった本文や添付に戻れなくなる
  const prevDraftCheckSenderRef = useRef<RoomKeyStr | null>(selectedSender);
  // メールも下書きも無ければ一覧から消す。開き直していたら消さない
  // 書いた内容（本文・件名・返信元・添付）もやり取りも無ければ、一覧から消す。宛先を変えただけの下書きも一緒に消す。
  // known は離れる直前の入力（保存の待ち時間のうちに消した分を、古い下書きで上書きして判断しないため）。開き直していたら消さない
  const dropDraftChatIfEmpty = async (room: RoomKeyStr, known?: ComposeDraft) => {
    if (!draftChatsRef.current.includes(room)) return;
    if ((groupedEmailsRef.current[room] || []).length > 0) return;
    const d = known ?? await loadDraft(room);
    if (d && hasDraftContent(d)) return;
    // 転送で退かした書きかけが残っていれば消さない（次に開いたときに選べるように）
    if (stashSnapshot()[room]) return;
    if (selectedSenderRef.current === room) return;
    await removeDraft(room);
    removeDraftChat(room);
  };
  useEffect(() => {
    const prev = prevDraftCheckSenderRef.current;
    prevDraftCheckSenderRef.current = selectedSender;
    if (!prev || prev === selectedSender || !draftChatsRef.current.includes(prev)) return;
    // 入力中の内容を持って移ったときは、移り先で読み戻して移り元の下書きを消したあと（少し待ってから）で判断する。
    // 移り先に書きかけがあって持っていけなかったときは、移り元に下書きが残るので消さない
    if (carryDraftRef.current?.fromRoom === prev) { setTimeout(() => { void dropDraftChatIfEmpty(prev); }, 2000); return; }
    if (draftReadyRoom !== prev) { void dropDraftChatIfEmpty(prev); return; }
    // 打ってすぐ（保存の待ち時間のうち）に離れた分も失わないよう、書いた内容があれば今の入力をすぐ保存する（そのチャットは消さない）
    const now = currentCompose();
    const typed: ComposeDraft = { subject: replySubject, html: now.html, images: now.images, insertedSignature: insertedSignatureRef.current, replyToMessage, attachments: replyAttachments, recipients, recipientsBase, updatedAt: Date.now() };
    if (hasDraftContent(typed)) { void saveDraft(prev, typed); return; }
    void dropDraftChatIfEmpty(prev, typed);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いているチャットが変わったときだけ見る（入力のたびには動かさない）
  }, [selectedSender]);
}
