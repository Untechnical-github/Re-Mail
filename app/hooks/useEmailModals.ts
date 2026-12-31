// メールの詳細と添付のプレビューのモーダル（本文中の画像の読み込みを含む）・メッセージの折りたたみ。
// useMailApp.ts から分けた（動きは変えない。React のフックは使わない関数だけ）
import type { Session } from "next-auth";
import type { Email } from "../types/email";
import { getCachedAttachment, setCachedAttachment, attachmentIdCacheKey } from "../lib/attachmentCache";
import { attachmentBase64FromGmail, withTimeout } from "../lib/attachmentData";
import { replaceCidImages } from "../lib/emailHtml";
import { buildPrintHtml } from "../lib/printMail";
import { printHtmlDocument } from "../lib/printFrame";
import type { SetState, EmailModalState, AttachmentModalState } from "./mailAppTypes";
import { searchResume } from "../lib/searchResume";
import { LOCKED_VIEWPORT_CONTENT } from "../lib/viewportMeta";
import { loadWithRetry } from "../lib/loadRetry";

// 添付の取得の期限（端末の保存先の読み出し／通信。サーバーは Gmail の制限時に最大 14 秒ほど待つ）
const ATTACHMENT_CACHE_TIMEOUT_MS = 3_000;
const ATTACHMENT_FETCH_TIMEOUT_MS = 40_000;

// メールの本文中の画像（cid: で参照されるもの）
type InlineImageRef = { contentId: string; attachmentId: string; mimeType: string; size: number };
// 本文中に出す画像の1枚あたりの上限。これより大きいものは出さず、出さない（端末のメモリを守るため）
const INLINE_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

export function useEmailModals({
  session, setEmailModal, setAttachmentModal, showErrorToast, loadBodies, isModalOpen, shownEmailId, attachmentShown,
}: {
  session: Session | null;
  /** いま開いているメールの ID（閉じた・別のメールに替わったら取り直さない） */
  shownEmailId: () => string | undefined;
  /** その添付のプレビューを開いているか（閉じたら取り直さない） */
  attachmentShown: (a: { messageId: string; attachmentId?: string }) => boolean;
  /** 下に開いているモーダル（検索・返信元など）があるか */
  isModalOpen: () => boolean;
  setEmailModal: SetState<EmailModalState>;
  setAttachmentModal: SetState<AttachmentModalState>;
  showErrorToast: (message: string, onRetry?: () => void) => void;
  loadBodies: (emails: Email[], opts?: { force?: boolean }) => Promise<{ loaded: Email[]; failed: Email[] }>;
}) {
  // 本文中の画像を1枚ずつ取りにいき、取れたものを本文に差し込む（本文は先に出しておき、あとから画像を足す）。
  // 取りにいくのは画像の数だけ（同時に3枚まで）。サーバーにもこの端末にも保存しない
  const fetchInlineImages = async (email: Email, refs: InlineImageRef[], accountParam: string | null) => {
    const images: Record<string, string> = {};
    let failed = 0;
    // 大きすぎる画像は取り直しても出せないので、再試行するのは取りにいって失敗した分だけ
    const retryRefs: InlineImageRef[] = [];
    const queue = [...refs];
    const worker = async () => {
      for (let ref = queue.shift(); ref; ref = queue.shift()) {
        if (ref.size > INLINE_IMAGE_MAX_BYTES) { failed++; continue; }
        try {
          const params = new URLSearchParams({ messageId: email.id, attachmentId: ref.attachmentId });
          if (accountParam) params.append("accountEmail", accountParam);
          const res = await fetch(`/api/emails?${params.toString()}`);
          const data = res.ok ? ((await res.json()) as { data?: string | null }) : null;
          if (!data?.data) { failed++; continue; }
          // data: URL に入れる種類は、形の正しいものだけにする（属性を壊す文字を入れない）
          const mime = /^image\/[\w.+-]{1,50}$/i.test(ref.mimeType) ? ref.mimeType : "image/png";
          images[ref.contentId.toLowerCase()] = `data:${mime};base64,${data.data.replace(/-/g, "+").replace(/_/g, "/")}`;
        } catch {
          failed++;
          retryRefs.push(ref);
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    return { images, failed, retryRefs };
  };
  const loadInlineImages = async (email: Email, html: string, refs: InlineImageRef[], accountParam: string | null) => {
    const { images, failed, retryRefs } = await fetchInlineImages(email, refs, accountParam);
    // 待っているあいだに別のメールを開いていたら差し込まない
    const nextHtml = Object.keys(images).length > 0 ? replaceCidImages(html, images) : html;
    if (nextHtml !== html) {
      setEmailModal(prev => prev && prev.email.id === email.id && prev.htmlBody === html ? { ...prev, htmlBody: nextHtml } : prev);
    }
    if (failed > 0) showErrorToast("画像の表示に失敗しました", retryRefs.length > 0 ? () => { void loadInlineImages(email, nextHtml, retryRefs, accountParam); } : undefined);
  };

  // 本文（HTML）を1回取る。キャッシュされた古いレスポンス（引用除去ロジック更新前のもの等）を掴まないよう、
  // 毎回ユニークなURLになるキャッシュバスターを付ける
  const fetchEmailHtml = async (email: Email): Promise<{ ok: true; htmlBody: string | null; inlineImages?: InlineImageRef[]; accountParam: string | null } | { ok: false; final: boolean }> => {
    const emailAccountEmail = email.accountId || session?.user?.email || "";
    const htmlParams = new URLSearchParams({ messageId: email.id, html: "true", _t: Date.now().toString() });
    if (emailAccountEmail !== (session?.user?.email || "")) htmlParams.append("accountEmail", emailAccountEmail);
    try {
      const res = await fetch(`/api/emails?${htmlParams.toString()}`);
      if (!res.ok) return { ok: false, final: res.status === 401 || res.status === 403 || res.status === 404 };
      const data = (await res.json()) as { htmlBody?: string | null; inlineImages?: InlineImageRef[] };
      return { ok: true, htmlBody: data.htmlBody || null, inlineImages: data.inlineImages, accountParam: htmlParams.get("accountEmail") };
    } catch {
      return { ok: false, final: false };
    }
  };

  // reuseHistory: リロード後の復元で、今の履歴の記録が開いたときに積んだもの（{ action: "modal" }）なら積み足さない（戻る1回で閉じる）
  const openEmailModal = async (email: Email, reuseHistory = false) => {
    // メッセージをクリックした瞬間にブラウザのピンチズームを無効化（useLayoutEffect より前に実行）
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (meta) meta.content = LOCKED_VIEWPORT_CONTENT;
    setEmailModal({ email, htmlBody: null, isLoading: true });
    if (!(reuseHistory && window.history.state?.action === "modal")) {
      window.history.pushState({ action: "modal" }, "", window.location.href);
      if (isModalOpen()) searchResume.pushEmailOverlay(); // 戻る・×で、下のモーダルは閉じず上のモーダルだけ閉じる
    }
    if (email.id.startsWith("fake-")) {
      setEmailModal({ email, htmlBody: null, isLoading: false });
      return;
    }
    await fillEmailBody(email);
  };

  // 本文を取る。読めなければ少しあけて取り直し（lib/loadRetry.ts）、それでも読めなければ「本文の読み込みに失敗しました」と「再試行」を出す。
  // 閉じた・別のメールを開いたら取り直さない
  const isShowing = (email: Email) => shownEmailId() === email.id;
  const fillEmailBody = async (email: Email) => {
    let failed = false;
    // 本文をまだ取っていないメール（「メールの本文を表示」オフのとき）は、このときに本文を取り、モーダルの本文・一覧の吹き出しの添付に反映する
    if (email.partial) {
      void loadWithRetry(() => loadBodies([email], { force: true }), r => !!r.loaded[0], { stop: () => !isShowing(email) }).then(({ loaded }) => {
        if (loaded[0]) setEmailModal(prev => prev && prev.email.id === email.id ? { ...prev, email: loaded[0] } : prev);
        else setEmailModal(prev => prev && prev.email.id === email.id ? { ...prev, failed: true } : prev);
      });
    }
    // キャッシュされた古いレスポンス（引用除去ロジック更新前のもの等）を掴まないよう、
    // 毎回ユニークなURLになるキャッシュバスターを付ける
    const attempt = () => fetchEmailHtml(email);
    const r = await loadWithRetry(attempt, x => x.ok || x.final, { stop: () => !isShowing(email) });
    if (r.ok) {
      setEmailModal(prev => prev && prev.email.id === email.id ? { ...prev, htmlBody: r.htmlBody, isLoading: false } : prev);
      if (r.htmlBody && r.inlineImages?.length) void loadInlineImages(email, r.htmlBody, r.inlineImages, r.accountParam);
    } else {
      failed = true;
    }
    if (failed) setEmailModal(prev => prev && prev.email.id === email.id ? { ...prev, isLoading: false, failed: true } : prev);
  };
  // 印刷：本文（HTML・本文中の画像）を取り、印刷用の文書を作って印刷の画面を出す（lib/printMail.ts・lib/printFrame.ts）。
  // 本文を取っていない（partial）メールは先に取る。取れなければ印刷せず、失敗だけ伝える（再試行付き）。外部の画像は表示の設定（allowRemote）に従う
  const printEmail = async (email: Email, allowRemote: boolean) => {
    let target = email;
    let htmlBody: string | null = null;
    if (!email.id.startsWith("fake-")) {
      if (email.partial) {
        const { loaded } = await loadBodies([email], { force: true });
        if (!loaded[0]) { showErrorToast("印刷に失敗しました", () => { void printEmail(email, allowRemote); }); return; }
        target = loaded[0];
      }
      const r = await loadWithRetry(() => fetchEmailHtml(target), x => x.ok || x.final);
      if (!r.ok) { showErrorToast("印刷に失敗しました", () => { void printEmail(email, allowRemote); }); return; }
      htmlBody = r.htmlBody;
      if (htmlBody && r.inlineImages?.length) {
        const { images } = await fetchInlineImages(target, r.inlineImages, r.accountParam);
        htmlBody = replaceCidImages(htmlBody, images);
      }
    }
    printHtmlDocument(buildPrintHtml(target, htmlBody, allowRemote));
  };
  // 「再試行」
  const retryEmailModal = (email: Email) => {
    setEmailModal(prev => prev && prev.email.id === email.id ? { ...prev, isLoading: true, failed: false } : prev);
    void fillEmailBody(email);
  };

  const closeEmailModal = () => {
    // このモーダルを開いた際に積んだ履歴が残ったままだと、閉じた直後にブラウザバックしても
    // その履歴を消費するだけの「何も起きない1回」になってしまう（もう1回押してようやく
    // チャット画面から戻れる、という不具合の原因）。履歴が残っていればここで消費しておく
    const state = window.history.state;
    if (state && (state.action || state.chat)) {
      window.history.back(); // popstate側で emailModal のクリアも行われる
    } else {
      setEmailModal(null);
    }
  };

  // 添付を取りに行く。端末の保存先（IndexedDB）や通信が返らなくても「読み込み中」のまま止まらないよう、どちらにも期限を置く
  const loadAttachmentBase64 = async (attachment: { attachmentId?: string; messageId: string; accountId?: string; cacheKey?: string }): Promise<string | null> => {
    const cacheKey = attachment.cacheKey || attachmentIdCacheKey(attachment.accountId || session?.user?.email || "", attachment.messageId, attachment.attachmentId);
    const cached = await withTimeout(getCachedAttachment(cacheKey), ATTACHMENT_CACHE_TIMEOUT_MS).catch(() => null);
    if (cached) return cached;
    // 送信直後のローカルのメールは attachmentId を持たず、問い合わせても取得できない
    if (!attachment.attachmentId) return null;
    const attParams = new URLSearchParams({ messageId: attachment.messageId, attachmentId: attachment.attachmentId });
    if (attachment.accountId) attParams.append("accountEmail", attachment.accountId);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), ATTACHMENT_FETCH_TIMEOUT_MS);
    try {
      const res = await fetch(`/api/emails?${attParams.toString()}`, { signal: controller.signal });
      if (!res.ok) return null;
      const { data } = await res.json();
      if (typeof data !== "string" || !data) return null;
      const base64 = attachmentBase64FromGmail(data);
      setCachedAttachment(cacheKey, base64);
      return base64;
    } finally {
      clearTimeout(timer);
    }
  };

  const fillAttachmentModal = async (attachment: Parameters<typeof loadAttachmentBase64>[0]) => {
    // 読めなければ少しあけて取り直す（lib/loadRetry.ts）。それでも読めなければプレビューに「本文の読み込みに失敗しました」と「再試行」
    // （送信直後の自分のメールの添付＝attachmentId が無いものは取り直しても読めないので取り直さない）
    const base64 = await loadWithRetry(
      () => loadAttachmentBase64(attachment).catch(() => null),
      b => !!b || !attachment.attachmentId,
      { stop: () => !attachmentShown(attachment) },
    );
    setAttachmentModal(prev => {
      if (!prev || prev.messageId !== attachment.messageId || prev.attachmentId !== attachment.attachmentId) return prev;
      return base64 ? { ...prev, base64, isLoading: false, failed: false } : { ...prev, isLoading: false, failed: true };
    });
  };

  const openAttachmentModal = async (
    attachment: { filename: string; mimeType: string; size: number; attachmentId?: string; messageId: string; accountId?: string; cacheKey?: string },
    prefetchedBase64?: string,
    reuseHistory = false,
  ) => {
    const meta = document.querySelector<HTMLMetaElement>('meta[name="viewport"]');
    if (meta) meta.content = LOCKED_VIEWPORT_CONTENT;
    if (!(reuseHistory && window.history.state?.action === "modal")) {
      window.history.pushState({ action: "modal" }, "", window.location.href);
      if (isModalOpen()) searchResume.pushEmailOverlay(); // 戻る・×で、下のモーダルは閉じず上のモーダルだけ閉じる
    }
    if (prefetchedBase64) {
      setAttachmentModal({ ...attachment, base64: prefetchedBase64, isLoading: false });
      return;
    }
    setAttachmentModal({ ...attachment, base64: null, isLoading: true });
    await fillAttachmentModal(attachment);
  };

  const retryAttachmentModal = async (attachment: NonNullable<AttachmentModalState>) => {
    setAttachmentModal(prev => prev ? { ...prev, isLoading: true, failed: false } : null);
    await fillAttachmentModal(attachment);
  };

  const closeAttachmentModal = () => {
    // closeEmailModal と同じ理由で、開いた際に積んだ履歴が残っていればここで消費する
    const state = window.history.state;
    if (state && (state.action || state.chat)) {
      window.history.back(); // popstate側で attachmentModal のクリアも行われる
      return;
    }
    setAttachmentModal(null);
  };

  return { openEmailModal, printEmail, retryEmailModal, closeEmailModal, openAttachmentModal, retryAttachmentModal, closeAttachmentModal };
}
