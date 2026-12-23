// メールの詳細と添付のプレビューのモーダル（本文中の画像の読み込みを含む）・メッセージの折りたたみ。
// useMailApp.ts から分けた（動きは変えない。React のフックは使わない関数だけ）
import type { Session } from "next-auth";
import type { Email } from "../types/email";
import { getCachedAttachment, setCachedAttachment, attachmentIdCacheKey } from "../lib/attachmentCache";
import { attachmentBase64FromGmail, withTimeout } from "../lib/attachmentData";
import { replaceCidImages } from "../lib/emailHtml";
import type { SetState, EmailModalState, AttachmentModalState } from "./mailAppTypes";
import { searchResume } from "../lib/searchResume";
import { LOCKED_VIEWPORT_CONTENT } from "../lib/viewportMeta";

// 添付の取得の期限（端末の保存先の読み出し／通信。サーバーは Gmail の制限時に最大 14 秒ほど待つ）
const ATTACHMENT_CACHE_TIMEOUT_MS = 3_000;
const ATTACHMENT_FETCH_TIMEOUT_MS = 40_000;

// メールの本文中の画像（cid: で参照されるもの）
type InlineImageRef = { contentId: string; attachmentId: string; mimeType: string; size: number };
// 本文中に出す画像の1枚あたりの上限。これより大きいものは出さず、Gmail で開く案内にする（端末のメモリを守るため）
const INLINE_IMAGE_MAX_BYTES = 10 * 1024 * 1024;

export function useEmailModals({
  session, setEmailModal, setAttachmentModal, setExpandedMsgIds, showErrorToast, loadBodies, isModalOpen,
}: {
  session: Session | null;
  /** 下に開いているモーダル（検索・返信元など）があるか */
  isModalOpen: () => boolean;
  setEmailModal: SetState<EmailModalState>;
  setAttachmentModal: SetState<AttachmentModalState>;
  setExpandedMsgIds: SetState<string[]>;
  showErrorToast: (message: string) => void;
  loadBodies: (emails: Email[], opts?: { force?: boolean }) => Promise<{ loaded: Email[]; failed: Email[] }>;
}) {
  // 本文中の画像を1枚ずつ取りにいき、取れたものを本文に差し込む（本文は先に出しておき、あとから画像を足す）。
  // 取りにいくのは画像の数だけ（同時に3枚まで）。サーバーにもこの端末にも保存しない
  const loadInlineImages = async (email: Email, html: string, refs: InlineImageRef[], accountParam: string | null) => {
    const images: Record<string, string> = {};
    let failed = 0;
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
        }
      }
    };
    await Promise.all([worker(), worker(), worker()]);
    // 待っているあいだに別のメールを開いていたら差し込まない
    if (Object.keys(images).length > 0) {
      setEmailModal(prev => prev && prev.email.id === email.id && prev.htmlBody === html ? { ...prev, htmlBody: replaceCidImages(html, images) } : prev);
    }
    if (failed > 0) showErrorToast(`本文中の画像を ${failed} 枚表示できませんでした。「Gmail で開く」から純正 Gmail で確認できます。`);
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
    // 本文をまだ取っていないメール（「メールの本文を表示」オフのとき）は、このときに本文を取り、モーダルの本文・一覧の吹き出しの添付に反映する
    if (email.partial) {
      void loadBodies([email], { force: true }).then(({ loaded, failed }) => {
        if (loaded[0]) setEmailModal(prev => prev && prev.email.id === email.id ? { ...prev, email: loaded[0] } : prev);
        else if (failed.length > 0) showErrorToast("本文を読み込めませんでした。少し待ってからもう一度お試しください。");
      });
    }
    try {
      // キャッシュされた古いレスポンス（引用除去ロジック更新前のもの等）を掴まないよう、
      // 毎回ユニークなURLになるキャッシュバスターを付ける
      const htmlParams = new URLSearchParams({ messageId: email.id, html: "true", _t: Date.now().toString() });
      const emailAccountEmail = email.accountId || session?.user?.email || "";
      if (emailAccountEmail !== (session?.user?.email || "")) htmlParams.append("accountEmail", emailAccountEmail);
      const res = await fetch(`/api/emails?${htmlParams.toString()}`);
      if (res.ok) {
        const data = (await res.json()) as { htmlBody?: string | null; inlineImages?: InlineImageRef[] };
        setEmailModal(prev => prev ? { ...prev, htmlBody: data.htmlBody || null, isLoading: false } : null);
        if (data.htmlBody && data.inlineImages?.length) {
          void loadInlineImages(email, data.htmlBody, data.inlineImages, htmlParams.get("accountEmail"));
        }
      } else {
        setEmailModal(prev => prev ? { ...prev, isLoading: false } : null);
      }
    } catch {
      setEmailModal(prev => prev ? { ...prev, isLoading: false } : null);
    }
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
    let base64: string | null = null;
    try {
      base64 = await loadAttachmentBase64(attachment);
    } catch { /* 通信の失敗・期限切れは下で失敗として伝える */ }
    setAttachmentModal(prev => {
      if (!prev || prev.messageId !== attachment.messageId || prev.attachmentId !== attachment.attachmentId) return prev;
      return base64 ? { ...prev, base64, isLoading: false, failed: false } : { ...prev, isLoading: false, failed: true };
    });
    if (!base64) showErrorToast("添付ファイルを読み込めませんでした。通信を確かめて、プレビューの「再試行」を押してください。");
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

  const toggleMsgExpand = (id: string) => {
    setExpandedMsgIds(prev => prev.includes(id) ? prev.filter(x => x !== id) : [...prev, id]);
  };

  return { openEmailModal, closeEmailModal, openAttachmentModal, retryAttachmentModal, closeAttachmentModal, toggleMsgExpand };
}
