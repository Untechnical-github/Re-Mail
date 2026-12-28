// Gmail の下書きとの同期（Re:Mail → Gmail）：書きかけを Gmail の下書きに保存する・中身が既定に戻ったら消す。
// 保存するのは「チャットを離れたとき」「タブ・アプリを離れたとき」「タブを閉じるとき」「起動したとき（残っていた分）」
// 「入力が1分止まったとき」だけ（打つたびには呼ばない）。中身は Gmail にだけ置き、Worker は通すだけ（絶対ルール1）。
// 端末の下書き（drafts.ts）は今どおり残し、Gmail への保存が失敗しても次の機会に送り直す（絶対ルール3）
import { useEffect, useRef, useState, type MutableRefObject } from "react";
import type { Email } from "../types/email";
import type { ChatConfig } from "../types/mail";
import type { InlineImage } from "../lib/composeEditor";
import type { ComposeRecipient } from "../lib/composeRecipients";
import { type RoomKeyStr, decodeRoomKey } from "../lib/roomKey";
import { loadDraft, saveDraft, updateDraftLink, draftRooms, markPendingCreate, hasPendingCreate, clearPendingCreate, isDefaultRecipients, type ComposeDraft } from "../lib/drafts";
import { EMPTY_LINK, draftFingerprint, normalizedFingerprint, hasUnsavedChanges, planDraftSave, planCarriedLink, isDefaultContent, fitsKeepalive, isRetryableSaveStatus, isSentLeftover, sentMarkOf, SAVE_RETRY_DELAYS_MS, type DraftContent, type GmailDraftLink, type SentMark } from "../lib/gmailDrafts";
import { makeMessageId } from "../lib/sendVerify";
import { logWarn } from "../lib/safeLog";
import { loadFailed, RETRY } from "../lib/loadRetry";
import type { Attachment, CarriedDraft } from "./useDrafts";
import type { OutgoingContent, PreparedOutgoing } from "./useSend";

export type DraftLinkRef = MutableRefObject<{ room: string; link: GmailDraftLink } | null>;
// 入力欄の近くに小さく出す知らせ。押せる文字（actionLabel）を付けられる
export type DraftNotice = { text: string; actionLabel?: string; onAction?: () => void };
type PrepareFn = (c: OutgoingContent, opts?: { noFetch?: boolean; truncate?: boolean }) => Promise<PreparedOutgoing>;

// 入力欄の近くに小さく出す知らせ（トーストは出さない）。2026-12-27 本人指示で「下書きの保存に失敗しました」の1つだけにした（2026-12-28 本人指示で一度「下書きを保存できませんでした」にし、同日「〇〇に失敗しました」の形に戻した）。
// 署名と差出人の設定・下書きの添付が読めないときは繰り返さず、「〇〇の読み込みに失敗しました」と「再試行」を出す（2026-12-28 本人指示）。
// 25MB は入れるときに止め、長すぎる本文は末尾を切って保存する。
// Gmail で送信・削除されていたときは知らせない（送るときの確認で聞く）。ログインが切れていたらログイン画面へ移る（onUnauthorized）
export const DRAFT_SAVE_FAILED = "下書きの保存に失敗しました";
// 読み込みに失敗した知らせ（再試行で保存をもう一度行う）
const loadFailedNotice = (target: string, retry: () => void): DraftNotice => ({ text: loadFailed(target), actionLabel: RETRY, onAction: retry });

// 1分止まったら保存する
const IDLE_SAVE_MS = 60_000;
// タブを閉じるときに送る中身は、打つのが止まってから作っておく
const KEEPALIVE_PREP_MS = 2_000;
// 起動したときに残っていた分は、1件ずつ間をあけて保存する
const STARTUP_GAP_MS = 2_000;

export type RoomContent = { content: DraftContent & { insertedSignature: string | null; images: InlineImage[]; attachments: Attachment[]; replyToMessage: Email | null; recipients: ComposeRecipient[] | null; recipientsBase: ComposeRecipient[] | null }; link: GmailDraftLink };

export function useGmailDraftSync({
  selectedSender, draftReadyRoom, replySubject, composeHtml, composeImages, replyToMessage, replyAttachments, recipients, recipientsBase,
  insertedSignatureRef, currentCompose, linkRef, carryDraftRef, chatConfigsRef, partnerRecipient, prepareRef, isEnabled, settingsReady, accounts, onUnauthorized,
}: {
  selectedSender: RoomKeyStr | null;
  draftReadyRoom: string | null;
  replySubject: string;
  composeHtml: string;
  composeImages: InlineImage[];
  replyToMessage: Email | null;
  replyAttachments: Attachment[];
  recipients: ComposeRecipient[] | null;
  recipientsBase: ComposeRecipient[] | null;
  insertedSignatureRef: MutableRefObject<string | null>;
  currentCompose: () => { html: string; images: InlineImage[] };
  linkRef: DraftLinkRef;
  carryDraftRef: MutableRefObject<CarriedDraft | null>;
  chatConfigsRef: MutableRefObject<Record<RoomKeyStr, ChatConfig>>;
  partnerRecipient: (room: RoomKeyStr | null) => ComposeRecipient | null;
  prepareRef: MutableRefObject<PrepareFn | null>;
  // 同期するか（共通設定。既定はオン）
  isEnabled: (account: string) => boolean;
  // アカウント設定を読み終えたか（読み終えるまでは同期しない。オフにしている人の分を保存しないため）
  settingsReady: boolean;
  // ログインしているアカウント（起動時に残っていた分を保存する対象）
  accounts: string[];
  // 保存が 401 だったとき。ログインが本当に切れていればログイン画面へ移り true、一時的なら false（失敗として知らせて取り直す）
  onUnauthorized: () => Promise<boolean>;
}) {
  const [notices, setNotices] = useState<Record<string, DraftNotice>>({});
  const setNotice = (room: string, notice: string | DraftNotice | null) => setNotices(prev => {
    const n = typeof notice === "string" ? { text: notice } : notice;
    if (!n && !prev[room]) return prev;
    if (n && prev[room] && prev[room].text === n.text && !n.onAction && !prev[room].onAction) return prev;
    const next = { ...prev };
    if (n) next[room] = n; else delete next[room];
    return next;
  });
  // ほかで書き換えられて、衝突を知らせているチャット（閉じるまで Gmail に上書きしない）
  const conflictRoomsRef = useRef(new Set<string>());
  // 保存が 409（ほかで書き換えられた）になったとき（useGmailDraftInbound.ts が下書きを読み直して聞く）
  const onConflictRef = useRef<((room: string) => void) | null>(null);

  // 送っている間は保存しない（送信と保存が入れ違って、送ったあとに下書きが残る・二重にできるのを防ぐ）
  const sendingRoomsRef = useRef(new Set<string>());
  // 保存は1件ずつ順に行う（同じ下書きを同時に書き換えて、自分どうしで競合にしないため）
  const queueRef = useRef<Promise<void>>(Promise.resolve());
  const queuedRef = useRef(new Set<string>());
  const retryRef = useRef(new Map<string, { count: number; timer: ReturnType<typeof setTimeout> | null }>());

  // 開いているチャットの今の入力（描画のたびに更新する。非同期の保存から読む）
  const live = { room: selectedSender, ready: !!selectedSender && draftReadyRoom === selectedSender, replySubject, replyToMessage, replyAttachments, recipients, recipientsBase };
  const liveRef = useRef(live);

  // 相手のアドレスは、メールを読み込むと分かる（名前で作られたチャットなど）。タイマーから呼ばれても古いものを使わないよう ref で持つ
  const partnerRef = useRef(partnerRecipient);
  useEffect(() => { partnerRef.current = partnerRecipient; });
  const settingsRef = useRef({ isEnabled, settingsReady });
  useEffect(() => { settingsRef.current = { isEnabled, settingsReady }; });
  const onUnauthorizedRef = useRef(onUnauthorized);
  useEffect(() => { onUnauthorizedRef.current = onUnauthorized; });

  const accountOf = (room: string) => { try { return decodeRoomKey(room).accountEmail; } catch { return ""; } };
  const enabledForAccount = (account: string) => settingsRef.current.settingsReady && !!account && settingsRef.current.isEnabled(account);
  const enabledFor = (room: string) => enabledForAccount(accountOf(room));
  const isOpen = (room: string) => liveRef.current.ready && liveRef.current.room === room;

  const linkOf = (room: string): GmailDraftLink => (linkRef.current?.room === room ? linkRef.current.link : EMPTY_LINK);
  // 同期の状態を書き換える（開いているチャットなら手元の分も、端末の下書きにも）
  const setLink = (room: string, link: GmailDraftLink) => {
    if (linkRef.current?.room === room) linkRef.current = { room, link };
    void updateDraftLink(room, link);
  };

  const liveContent = (): RoomContent["content"] => {
    const l = liveRef.current;
    const now = currentCompose();
    return {
      subject: l.replySubject, html: now.html, images: now.images, insertedSignature: insertedSignatureRef.current,
      replyToMessage: l.replyToMessage, attachments: l.replyAttachments, recipients: l.recipients, recipientsBase: l.recipientsBase,
    };
  };
  const fromDraft = (d: ComposeDraft): RoomContent["content"] => ({
    subject: d.subject, html: d.html, images: d.images || [], insertedSignature: d.insertedSignature ?? null,
    replyToMessage: d.replyToMessage, attachments: d.attachments, recipients: d.recipients ?? null, recipientsBase: d.recipientsBase ?? null,
  });
  const effectiveRecipientsOf = (room: string, list: ComposeRecipient[] | null): ComposeRecipient[] => {
    if (list) return list;
    const p = partnerRef.current(room as RoomKeyStr);
    return p ? [p] : [];
  };
  const toOutgoing = (room: string, c: RoomContent["content"], link?: GmailDraftLink): OutgoingContent => ({
    room: room as RoomKeyStr, subject: c.subject, html: c.html, images: c.images, insertedSignature: c.insertedSignature,
    replyToMessage: c.replyToMessage, attachments: c.attachments, recipients: effectiveRecipientsOf(room, c.recipients),
    threadRef: link?.threadRef, fromAddress: link?.fromAddress,
  });

  const scheduleRetry = (room: string) => {
    const r = retryRef.current.get(room) || { count: 0, timer: null };
    if (r.count >= SAVE_RETRY_DELAYS_MS.length) return;
    if (r.timer) clearTimeout(r.timer);
    r.timer = setTimeout(() => { r.timer = null; void enqueue(room); }, SAVE_RETRY_DELAYS_MS[Math.min(r.count, SAVE_RETRY_DELAYS_MS.length - 1)]);
    r.count++;
    retryRef.current.set(room, r);
  };
  const resetRetry = (room: string) => {
    const r = retryRef.current.get(room);
    if (r?.timer) clearTimeout(r.timer);
    retryRef.current.delete(room);
  };

  type SaveResponse = { error?: string; reason?: string; draftId?: string; gmailMessageId?: string };
  const post = async (body: Record<string, unknown>): Promise<{ status: number | null; data: SaveResponse }> => {
    try {
      const res = await fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify(body) });
      return { status: res.status, data: (await res.json().catch(() => ({}))) as SaveResponse };
    } catch {
      return { status: null, data: {} };
    }
  };

  // 失敗の知らせと送り直し。401 はログイン画面へ（一時的なら失敗として取り直す）、404 はほかで送信・削除された、409 はほかで書き換えられた
  const handleFailure = async (room: string, status: number | null, error: string | undefined, reason: string | undefined, link: GmailDraftLink) => {
    if (status === 401 && await onUnauthorizedRef.current()) return;
    if (error === "DRAFT_GONE") {
      // 入力は消さず、Gmail の下書きとのつながりだけ外す（次の保存では新しい下書きになる）。スレッドと差出人は残す。知らせない（送るときの確認で聞く）
      setLink(room, { ...EMPTY_LINK, threadRef: link.threadRef, fromAddress: link.fromAddress });
      setNotice(room, null);
      return;
    }
    if (error === "DRAFT_CONFLICT") { onConflictRef.current?.(room); return; }
    if (error === "DRAFT_ATTACHMENTS_FAILED") {
      // 「添付の読み込みに失敗しました」と「再試行」。409 は、添付を取り出す Gmail の下書きがもう無い（読み直しても取れない）ので出さない
      // （その添付は入力欄に残り、送るときに「× で外して付け直して」と伝える：useSend.ts）
      setNotice(room, status === 409 ? null : loadFailedNotice("添付", () => { setNotice(room, null); void enqueue(room); }));
      return;
    }
    logWarn("draft.save.failed", { status: status ?? undefined, reason: reason || error });
    setNotice(room, DRAFT_SAVE_FAILED);
    if (status === 401 || isRetryableSaveStatus(status, reason)) scheduleRetry(room);
  };

  // 送ったばかりの中身（宛先を除いた指紋）。送ったあと画面が空に戻るまでのあいだや、移るときの保存が割り込んでも、
  // 同じ中身で Gmail に下書きを作り直さない（送ったのに純正に下書きが残っていた：2026-10-25 に実機で確認）
  // 送った中身の一部だけが残った状態（件名だけ・本文だけなど）も同じに扱う（isSentLeftover）
  const sentRef = useRef(new Map<string, SentMark>());

  const saveRoom = async (room: string, given?: RoomContent) => {
    if (sendingRoomsRef.current.has(room) || conflictRoomsRef.current.has(room) || !enabledFor(room)) return;
    if (chatConfigsRef.current[room as RoomKeyStr]?.isGroup) return;
    let c: RoomContent["content"];
    let link: GmailDraftLink;
    if (given) ({ content: c, link } = given);
    else if (isOpen(room)) { c = liveContent(); link = linkOf(room); }
    else {
      const d = await loadDraft(room);
      if (!d) return;
      c = fromDraft(d);
      link = d.gmail ?? EMPTY_LINK;
    }
    // タブを閉じるときに作ろうとした印（localStorage）があれば、作ったかもしれないものとして扱う
    if (!link.draftId && !link.createAttempted && hasPendingCreate(room)) link = { ...link, createAttempted: true };
    if (isSentLeftover(c, sentRef.current.get(room))) return;
    // Gmail から読み込んだばかりで、入力欄が整えただけ（書き換えていない）なら保存しない
    if (link.fromGmail && link.baseNormFp && normalizedFingerprint(c) === link.baseNormFp) return;
    const list = effectiveRecipientsOf(room, c.recipients);
    // 既定の宛先（チャットの相手）がまだ分からない（メールの読み込み前）ときは、飛ばさずに少しあとで試し直す
    if (list.length === 0 && c.recipients === null && !isDefaultContent(c)) { scheduleRetry(room); return; }
    const plan = planDraftSave({ enabled: true, isGroup: false, content: c, link, recipientCount: list.length, recipientsDefault: isDefaultRecipients(c.recipients, room) });
    if (plan === "skip") return;
    const fp = draftFingerprint(c);
    if (plan === "forget") { setLink(room, { ...link, syncedFingerprint: fp }); setNotice(room, null); return; }
    if (plan === "delete") {
      const r = await post({ action: "draftDelete", accountEmail: accountOf(room), draftId: link.draftId, expectMessageId: link.messageId });
      if (r.status === 200) { resetRetry(room); setNotice(room, null); clearPendingCreate(room); setLink(room, { ...EMPTY_LINK, syncedFingerprint: fp }); return; }
      await handleFailure(room, r.status, r.data.error, r.data.reason, link);
      return;
    }
    const prepare = prepareRef.current;
    if (!prepare) return;
    // 本文が長すぎれば末尾を切って保存する（端末の下書きは切らない）
    const prep = await prepare(toOutgoing(room, c, link), { truncate: true });
    if (!prep.ok) {
      // 完成形にできないときは保存しない（署名・引用の欠けた下書きを Gmail に置かない）。
      // 署名と差出人の設定が読めなければ「署名・差出人の読み込みに失敗しました」と「再試行」。25MB を超える分は入れるときに止めている（Gmail から読み込んだ下書きなどで超えていれば黙って保存しない）
      if (prep.kind === "noSendAs") setNotice(room, loadFailedNotice("署名・差出人", () => { setNotice(room, null); void enqueue(room); }));
      else setNotice(room, prep.kind === "noQuote" ? DRAFT_SAVE_FAILED : null);
      if (prep.kind === "noQuote") scheduleRetry(room);
      return;
    }
    // Message-ID は下書きごとに1つ決めて付ける（Gmail は保存・送信のときに付け替えるので、照合には使えない。§10.6）。
    // 新しく作るときは「作ろうとした」ことを先に残す
    // （結果を受け取れなかったら、次は同じ中身の下書きを探してから作る。二重にしないため）
    const header = link.messageIdHeader || makeMessageId(crypto.getRandomValues(new Uint8Array(40)));
    const mayExist = !link.draftId && !!link.createAttempted;
    // 印は localStorage にもすぐ書く（タブを閉じる途中で保存が切れても、次の起動で探せるように）
    if (!link.draftId) { markPendingCreate(room); link = { ...link, messageIdHeader: header, createAttempted: true }; setLink(room, link); }
    const r = await post({ action: "draftSave", ...prep.payload, messageId: header, draftId: link.draftId, expectMessageId: link.messageId, mayExist });
    if (r.status === 200 && r.data.draftId) {
      resetRetry(room);
      setNotice(room, null);
      clearPendingCreate(room);
      setLink(room, { draftId: r.data.draftId, messageId: r.data.gmailMessageId || null, messageIdHeader: header, syncedFingerprint: fp, threadRef: link.threadRef, fromAddress: link.fromAddress });
      return;
    }
    await handleFailure(room, r.status, r.data.error, r.data.reason, link);
  };

  // 保存と同じ列で順に行う処理（Gmail の下書きの読み直し。保存と入れ違って、自分で作った下書きを「知らない下書き」と見ないため）
  const enqueueTask = (fn: () => Promise<void>): Promise<void> => {
    queueRef.current = queueRef.current.then(async () => {
      try { await fn(); } catch (e) { logWarn("draft.sync.task", {}, e); }
    });
    return queueRef.current;
  };

  // 今 Gmail に保存しているチャット（タブを閉じるときの保存と重ねて、二重に作らないため）
  const savingRef = useRef<string | null>(null);
  const enqueue = (room: string, given?: RoomContent): Promise<void> => {
    if (!given && queuedRef.current.has(room)) return queueRef.current;
    queuedRef.current.add(room);
    queueRef.current = queueRef.current.then(async () => {
      queuedRef.current.delete(room);
      savingRef.current = room;
      try { await saveRoom(room, given); } catch (e) { logWarn("draft.sync", {}, e); } finally { savingRef.current = null; }
    });
    return queueRef.current;
  };

  // ---- 保存のきっかけ ----
  // 1. ほかのチャットへ移るとき（差出人の切り替え・宛先を変えて移るときは、持っていった先で保存するのでここでは保存しない）。
  // liveRef を今の入力に書き換える前に、移る前のチャットの入力を保存する（入力欄はまだ移る前の中身のまま。移り先の下書きは非同期で読み戻す）
  useEffect(() => {
    const before = liveRef.current;
    liveRef.current = live;
    const prev = before.room;
    if (!prev || prev === live.room || !before.ready || carryDraftRef.current?.fromRoom === prev) return;
    const now = currentCompose();
    const content: RoomContent["content"] = {
      subject: before.replySubject, html: now.html, images: now.images, insertedSignature: insertedSignatureRef.current,
      replyToMessage: before.replyToMessage, attachments: before.replyAttachments, recipients: before.recipients, recipientsBase: before.recipientsBase,
    };
    // 送ったばかりの中身の名残（送った直後に移ると、前の件名と空の本文が混ざる）は、端末にも Gmail にも残さない
    if (isSentLeftover(content, sentRef.current.get(prev))) return;
    const link = linkOf(prev);
    // 打ってすぐ（端末の保存の待ち時間のうち）に移った分も端末に残す
    void saveDraft(prev, { ...content, updatedAt: Date.now(), gmail: link });
    void enqueue(prev, { content, link });
  });

  // 5. 入力が1分止まったとき
  const keepaliveRef = useRef<{ room: string; fp: string; body: string } | null>(null);
  useEffect(() => {
    const room = selectedSender;
    if (!room || draftReadyRoom !== room) return;
    const idle = setTimeout(() => { void enqueue(room); }, IDLE_SAVE_MS);
    // タブを閉じるときに送る中身を作っておく（閉じるときは待てないため）。通信が要る補いはしない
    const prep = setTimeout(() => {
      void (async () => {
        keepaliveRef.current = null;
        if (!enabledFor(room) || chatConfigsRef.current[room]?.isGroup || sendingRoomsRef.current.has(room)) return;
        const c = liveContent();
        let link = linkOf(room);
        const list = effectiveRecipientsOf(room, c.recipients);
        if (planDraftSave({ enabled: true, isGroup: false, content: c, link, recipientCount: list.length, recipientsDefault: isDefaultRecipients(c.recipients, room) }) !== "save") return;
        const prepare = prepareRef.current;
        const p = prepare ? await prepare(toOutgoing(room, c, link), { noFetch: true, truncate: true }) : null;
        if (!p?.ok) return;
        if (!link.messageIdHeader) { link = { ...link, messageIdHeader: makeMessageId(crypto.getRandomValues(new Uint8Array(40))) }; setLink(room, link); }
        const body = JSON.stringify({ action: "draftSave", ...p.payload, messageId: link.messageIdHeader, draftId: link.draftId, expectMessageId: link.messageId, mayExist: !link.draftId && !!link.createAttempted });
        // 大きいもの（添付・画像付き・長い本文）は keepalive の上限を超えるので送らない（次に起動したときに保存する）
        if (fitsKeepalive(body)) keepaliveRef.current = { room, fp: draftFingerprint(c), body };
      })();
    }, KEEPALIVE_PREP_MS);
    return () => { clearTimeout(idle); clearTimeout(prep); };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 入力の中身が変わったときだけ数え直す
  }, [selectedSender, draftReadyRoom, replySubject, composeHtml, composeImages, replyToMessage, replyAttachments, recipients]);

  // 2. タブ・アプリを離れたとき  3. タブを閉じる・再読み込みするとき（fetch の keepalive）
  useEffect(() => {
    // タブを閉じるとき、ブラウザは pagehide のあとに visibilitychange（hidden）を出す（2026-10-25 に実機で確認）。
    // 閉じる途中なら通常の保存は出さない（keepalive の保存と両方で、下書きが2つできていたため）
    let unloading = false;
    const onHidden = () => {
      const room = liveRef.current.room;
      if (unloading) return;
      if (document.visibilityState === "hidden" && room && liveRef.current.ready) void enqueue(room);
    };
    // 戻る・進むのキャッシュから戻ってきたときは、閉じる途中ではなくなる
    const onPageShow = () => { unloading = false; };
    const onPageHide = () => {
      unloading = true;
      const k = keepaliveRef.current;
      const room = liveRef.current.room;
      // 保存の途中・待ちがあれば送らない（先に離れたとき〔visibilitychange〕の保存と重ねて二重に作らない。届かなければ次の起動で拾う）
      if (!k || !room || k.room !== room || !liveRef.current.ready || queuedRef.current.has(room) || savingRef.current === room) return;
      const c = liveContent();
      const link = linkOf(room);
      // 作っておいた中身が今の入力と同じで、まだ保存していないときだけ送る
      if (draftFingerprint(c) !== k.fp || link.syncedFingerprint === k.fp) return;
      try {
        void fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, body: k.body, keepalive: true }).catch(() => {});
      } catch { /* 送れなくても、端末の下書きから次に起動したときに保存する */ }
      // 結果は受け取れないので、新しく作ったかもしれないことだけ残す（次は同じ中身の下書きを探してから作る）
      if (!link.draftId) { markPendingCreate(room); setLink(room, { ...link, createAttempted: true }); }
    };
    document.addEventListener("visibilitychange", onHidden);
    window.addEventListener("pagehide", onPageHide);
    window.addEventListener("pageshow", onPageShow);
    return () => {
      document.removeEventListener("visibilitychange", onHidden);
      window.removeEventListener("pagehide", onPageHide);
      window.removeEventListener("pageshow", onPageShow);
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 中で使う値は ref から読む
  }, []);

  // 4. 起動したとき：端末にまだ保存していない下書きが残っていれば、差出人の設定を読み終えてから1件ずつ保存する
  // アカウントは後から読み込まれる（連携しているアカウント）ので、まだ見ていないアカウントの分だけを見る
  const flushedAccountsRef = useRef(new Set<string>());
  const onStartupFlushedRef = useRef<((account: string) => void) | null>(null);
  const accountsKey = accounts.join(",");
  useEffect(() => {
    if (!settingsReady || !accountsKey) return;
    const fresh = new Set(accountsKey.split(",").map(a => a.toLowerCase()).filter(a => a && !flushedAccountsRef.current.has(a)));
    if (fresh.size === 0) return;
    fresh.forEach(a => flushedAccountsRef.current.add(a));
    void (async () => {
      const rooms = (await draftRooms()).filter(r => fresh.has(accountOf(r).toLowerCase()));
      const todo: { room: string; attempted: boolean }[] = [];
      for (const room of rooms) {
        const d = await loadDraft(room);
        if (!d || !enabledFor(room)) continue;
        if (draftFingerprint(fromDraft(d)) === d.gmail?.syncedFingerprint) continue;
        const attempted = !d.gmail?.draftId && (!!d.gmail?.createAttempted || hasPendingCreate(room));
        // 開いているチャットは1分止まったときに保存するので飛ばす。ただし前に作ろうとして結果を受け取れなかった
        // （タブを閉じたときの保存など）ものは、書き換えられる前に先に照合する（中身が変わると同じ下書きを探せず、二重にできる・消せなくなる）
        if (isOpen(room) && !attempted) continue;
        todo.push({ room, attempted });
      }
      todo.sort((a, b) => Number(b.attempted) - Number(a.attempted));
      for (const { room } of todo) {
        await enqueue(room);
        await new Promise(r => setTimeout(r, STARTUP_GAP_MS));
      }
      // 残っていた分を保存し終えたら、Gmail の下書きを読みにいく（useGmailDraftInbound.ts）
      fresh.forEach(a => onStartupFlushedRef.current?.(a));
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 設定を読み終えたとき・アカウントが増えたときだけ
  }, [settingsReady, accountsKey]);

  // ---- 送信から使うもの ----
  const api = {
    sendingRoomsRef,
    // 保存の途中なら終わるのを待つ
    waitIdle: () => queueRef.current,
    // 送るときに使う Gmail の下書き（同期していない・下書きが無ければ null）
    linkForSend: (room: string): GmailDraftLink | null => {
      if (!enabledFor(room) || chatConfigsRef.current[room as RoomKeyStr]?.isGroup) return null;
      const link = linkOf(room);
      return link.draftId ? link : null;
    },
    // 最後に Gmail に保存してから、入力を変えたか
    // Gmail から読み込んだばかりで、入力欄が整えただけなら書き換えていない（中身を付けずに送り、純正のままの形で送る）
    isDirtyNow: (room: string): boolean => isOpen(room) && hasUnsavedChanges(liveContent(), linkOf(room)),
    // 中身を付けずに送ろうとしたら Gmail 側で書き換えられていた：読み直して、新しい中身を画面に出す（useGmailDraftInbound.ts）
    reportConflict: (room: string) => { onConflictRef.current?.(room); },
    // 送った・ほかで送信済みだった・下書きが無くなっていた：Gmail の下書きとのつながりを外す
    // 送れた・ほかで送信済みだった中身を覚える（同じ中身では保存しない）
    markSent: (room: string, c: DraftContent) => {
      sentRef.current.set(room, sentMarkOf(c));
      if (sentRef.current.size > 20) sentRef.current.delete(sentRef.current.keys().next().value as string);
    },
    forgetLink: (room: string) => { resetRetry(room); setNotice(room, null); clearPendingCreate(room); setLink(room, { ...EMPTY_LINK }); },
    // 入力中の内容を持ってほかのチャットへ移ったとき：同じアカウントなら Gmail の下書きもそのまま持っていく
    // （移り先が既に下書きとつながっていても差し替え、移り先のもとの下書きは消す。添付を持ってきた下書きから取り出せるように・2つ残らないように）。
    // 差出人のアカウントを変えたときは、元のアカウントの下書きを消す（同じ内容が2つのアカウントに残らないように）
    // 元の下書きにしか無い添付（fromDraft）を持っていくときは、元の下書きを消さない（消すと添付を取り出せなくなる）
    onCarried: (fromRoom: string, toRoom: string, fromLink: GmailDraftLink | undefined, hasDraftAttachments: boolean) => {
      if (!fromLink?.draftId) return;
      const deleteFrom = () => {
        if (hasDraftAttachments) return;
        void post({ action: "draftDelete", accountEmail: accountOf(fromRoom), draftId: fromLink.draftId, expectMessageId: fromLink.messageId });
      };
      if (accountOf(fromRoom).toLowerCase() !== accountOf(toRoom).toLowerCase()) { deleteFrom(); return; }
      void (async () => {
        let toLink: GmailDraftLink | undefined;
        if (linkRef.current?.room === toRoom) toLink = linkRef.current.link;
        else {
          // 移り先のチャットをもう離れていた：端末の下書きのつながりを書き換える。端末の下書きがまだ無ければ書き込めないので、これまでどおり
          const d = await loadDraft(toRoom);
          if (!d) { deleteFrom(); return; }
          toLink = d.gmail;
        }
        const ownOf = (room: string) => { try { return decodeRoomKey(room).ownAddress; } catch { return ""; } };
        const plan = planCarriedLink(fromLink, toLink, ownOf(fromRoom) === ownOf(toRoom));
        setLink(toRoom, plan.link);
        const stale = plan.staleDraft;
        if (!stale) return;
        // 移り先のもとの下書きは、保存と同じ列で消す（並行に動くと競合になる）。移り先の入力は既定だったので、消しても入力は失われない。
        // 純正で書き換えられていた（409）・消せなかったときは残す（次の読み直しで「下書きを選択」に出る）
        void enqueueTask(async () => {
          const r = await post({ action: "draftDelete", accountEmail: accountOf(toRoom), draftId: stale.draftId, expectMessageId: stale.messageId });
          if (r.status !== 200 && r.status !== 409) logWarn("draft.carry.delete", { status: r.status ?? undefined, reason: r.data.reason || r.data.error });
        });
      })();
    },
    // Gmail から読み込んだ下書きで、返信元が見つからなかったときに残すスレッドの情報
    threadRefFor: (room: string) => linkOf(room).threadRef,
    // Gmail から読み込んだ下書きの差出人（エイリアス）
    fromAddressFor: (room: string) => linkOf(room).fromAddress,
    // 開いているチャットの知らせ
    notice: selectedSender ? notices[selectedSender] ?? null : null,
    // Gmail → Re:Mail（useGmailDraftInbound.ts）から使うもの
    core: {
      enqueue, enqueueTask, setLink, linkOf, isOpen, liveContent, fromDraft, setNotice, enabledFor, enabledForAccount, accountOf, sendingRoomsRef,
      conflictRoomsRef, sentRef,
      // Gmail の下書きを消す（Gmail で書き換えられていれば消さない）。HTTP ステータス（通信できなければ null）
      deleteGmailDraft: async (account: string, draftId: string, messageId: string): Promise<number | null> =>
        (await post({ action: "draftDelete", accountEmail: account, draftId, expectMessageId: messageId })).status,
      setInboundHandlers: (h: { onStartupFlushed: (account: string) => void; onConflict: (room: string) => void }) => {
        onStartupFlushedRef.current = h.onStartupFlushed;
        onConflictRef.current = h.onConflict;
      },
    },
  };
  return api;
}

export type GmailDraftSyncApi = ReturnType<typeof useGmailDraftSync>;
