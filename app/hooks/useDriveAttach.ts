// Google ドライブからの添付（README §14.4。2027-01-01 本人指示）。判定は lib/driveAttach.ts、Picker は lib/drivePicker.ts、サーバーは /api/drive。
// - 「ドライブから添付」：Picker で選んだファイルのうち、添付の合計（本文中の画像を含む）25MB に収まる通常のファイルは中身を取って普通の添付にし
//   （チップ・削除・下書き・送信は既存の添付と同じ）、25MB を超えるもの・Google 形式はカーソルの位置にファイル名のリンクとして入れる
// - 送る前：本文のドライブのリンクが宛先に共有されていなければ、共有するか（閲覧権限）を聞く。確かめられなかったときは聞かずに送る（送信を止めない）
// - drive.file に同意する前にログインしたアカウントは、ドライブからの添付だけが使えず再ログインを促す（ほかの機能はそのまま）
// 値（トークン・ファイルの中身・名前）はメモリにだけ持ち、どこにも保存せず、ログにも出さない
import type { MutableRefObject } from "react";
import type { Session } from "next-auth";
import { loadFailed } from "../lib/loadRetry";
import { logWarn } from "../lib/safeLog";
import { decodeRoomKey, type RoomKeyStr } from "../lib/roomKey";
import { driveFileIdsInCompose, driveLinksHtml, planDriveFiles, shareFailed, type PickedDriveFile } from "../lib/driveAttach";
import { pickDriveFiles } from "../lib/drivePicker";
import type { ComposeEditorApi } from "../components/ComposeEditor";
import type { InlineImage } from "../lib/composeEditor";
import type { ComposeDialog } from "./useMailApp";
import type { SetState } from "./mailAppTypes";

type PickerConfig = { apiKey?: unknown; appId?: unknown; token?: unknown; error?: unknown };

export function useDriveAttach({ session, selectedSenderRef, editorApiRef, currentCompose, loadCompose, attachedBytes, addReplyAttachments, requestRelogin, showErrorToast, setComposeDialog }: {
  session: Session | null;
  selectedSenderRef: MutableRefObject<RoomKeyStr | null>;
  editorApiRef: MutableRefObject<ComposeEditorApi | null>;
  currentCompose: () => { html: string; images: InlineImage[] };
  loadCompose: (html: string, images: InlineImage[]) => void;
  // 今の添付ファイルと本文中の画像の合計（バイト）
  attachedBytes: () => number;
  // 添付に足す（合計の上限を超える分は足さない。useCompose.ts）
  addReplyAttachments: (files: File[]) => Promise<void>;
  requestRelogin: (account: string, reason: "expired" | "scope") => void;
  showErrorToast: (message: string, onRetry?: () => void) => void;
  setComposeDialog: SetState<ComposeDialog | null>;
}) {
  const me = session?.user?.email || "";
  const acct = (account: string) => (account && account !== me ? `&accountEmail=${encodeURIComponent(account)}` : "");
  const bodyAccount = (account: string) => (account && account !== me ? { accountEmail: account } : {});

  const insertLinks = (files: PickedDriveFile[]) => {
    if (files.length === 0) return;
    const html = driveLinksHtml(files);
    const api = editorApiRef.current;
    if (api) { api.insertHtml(html); return; }
    // 入力欄の準備ができていない（開き直している）ときは本文の最後に足す
    const c = currentCompose();
    loadCompose(c.html + html, c.images);
  };

  // 1つのファイルの中身を取って File にする。大きすぎる・Google 形式だったときは "link"（リンクにする）
  const fetchFile = async (account: string, f: PickedDriveFile): Promise<File | "link" | { status: number }> => {
    try {
      const res = await fetch(`/api/drive?kind=file&id=${encodeURIComponent(f.id)}${acct(account)}`, { cache: "no-store" });
      if (res.status === 413 || res.status === 400) {
        const err = (await res.json().catch(() => null)) as { error?: unknown } | null;
        if (err?.error === "TOO_LARGE" || err?.error === "NOT_FILE") return "link";
      }
      if (!res.ok) return { status: res.status };
      const blob = await res.blob();
      const mime = decodeURIComponent(res.headers.get("X-Drive-Mime") || "") || f.mimeType || "application/octet-stream";
      return new File([blob], f.name, { type: mime });
    } catch (e) {
      logWarn("drive.file", {}, e);
      return { status: 0 };
    }
  };

  // 選んだファイルを添付・リンクにする。チャットを移ったら、移った先には入れない
  const placeFiles = async (room: RoomKeyStr, account: string, files: PickedDriveFile[]) => {
    const plan = planDriveFiles(files, attachedBytes());
    const links = [...plan.link];
    const got: File[] = [];
    for (const f of plan.attach) {
      const r = await fetchFile(account, f);
      if (selectedSenderRef.current !== room) return;
      if (r === "link") { links.push(f); continue; }
      if (r instanceof File) { got.push(r); continue; }
      if (r.status === 401) { requestRelogin(account, "expired"); continue; }
      if (r.status === 403) { requestRelogin(account, "scope"); continue; }
      // 見つからない・開けない（権限なし）は取り直しても同じなので再試行を付けない
      showErrorToast(loadFailed(f.name), r.status === 404 ? undefined : () => { if (selectedSenderRef.current === room) void placeFiles(room, account, [f]); });
    }
    insertLinks(links);
    if (got.length > 0) await addReplyAttachments(got);
  };

  // 入力欄の「ドライブから添付」
  const addDriveFiles = async () => {
    const room = selectedSenderRef.current;
    if (!room) return;
    const account = decodeRoomKey(room).accountEmail;
    const retry = () => { if (selectedSenderRef.current === room) void addDriveFiles(); };
    let cfg = null as PickerConfig | null;
    let status = 0;
    try {
      const res = await fetch(`/api/drive?kind=picker${acct(account)}`, { cache: "no-store" });
      status = res.status;
      cfg = (await res.json().catch(() => null)) as PickerConfig | null;
    } catch (e) {
      logWarn("drive.picker.config", {}, e);
    }
    if (status === 401) { requestRelogin(account, "expired"); return; }
    if (status === 403 && cfg?.error === "SCOPE_MISSING") { requestRelogin(account, "scope"); return; }
    if (status !== 200 || typeof cfg?.apiKey !== "string" || typeof cfg.appId !== "string" || typeof cfg.token !== "string") {
      logWarn("drive.picker.config", { status });
      showErrorToast(loadFailed("ドライブ"), retry);
      return;
    }
    let files: PickedDriveFile[];
    try {
      files = await pickDriveFiles({ apiKey: cfg.apiKey, appId: cfg.appId, token: cfg.token });
    } catch (e) {
      logWarn("drive.picker", {}, e);
      showErrorToast(loadFailed("ドライブ"), retry);
      return;
    }
    if (files.length === 0 || selectedSenderRef.current !== room) return;
    await placeFiles(room, account, files);
  };

  // 送る前：本文のドライブのリンクのうち宛先に共有されていないものがあれば、共有するかを聞いて false（答えたら resume で送り直す）。
  // 無い・確かめられなかったときは true（そのまま送る）
  const confirmDriveShares = async (room: RoomKeyStr, html: string, recipients: string[], resume: () => void): Promise<boolean> => {
    const ids = driveFileIdsInCompose(html);
    if (ids.length === 0 || recipients.length === 0) return true;
    const account = decodeRoomKey(room).accountEmail;
    let files: { id: string; name: string; missing: string[] }[] = [];
    try {
      const res = await fetch("/api/drive", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "access", fileIds: ids, recipients, ...bodyAccount(account) }),
      });
      const data = (await res.json().catch(() => null)) as { files?: unknown } | null;
      if (!res.ok || !Array.isArray(data?.files)) { logWarn("drive.access", { status: res.status }); return true; }
      files = data.files as typeof files;
    } catch (e) {
      logWarn("drive.access", {}, e);
      return true;
    }
    if (files.length === 0 || selectedSenderRef.current !== room) return selectedSenderRef.current === room;
    const share = async () => {
      let failed: string[] = files.map(f => f.id);
      try {
        const res = await fetch("/api/drive", {
          method: "POST", headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ action: "share", shares: files.map(f => ({ fileId: f.id, emails: f.missing })), ...bodyAccount(account) }),
        });
        const data = (await res.json().catch(() => null)) as { failed?: unknown } | null;
        if (res.status === 401) { requestRelogin(account, "expired"); return; }
        if (res.ok && Array.isArray(data?.failed)) failed = data.failed.filter((x): x is string => typeof x === "string");
        else logWarn("drive.share", { status: res.status });
      } catch (e) {
        logWarn("drive.share", {}, e);
      }
      if (selectedSenderRef.current !== room) return;
      if (failed.length === 0) { resume(); return; }
      showErrorToast(shareFailed(files.filter(f => failed.includes(f.id)).map(f => f.name).join("、")), () => { if (selectedSenderRef.current === room) void share(); });
    };
    setComposeDialog({
      kind: "confirm",
      title: "ドライブのファイルを共有",
      message: `${files.map(f => f.name).join("、")}は宛先に共有されていません`,
      confirmLabel: "共有して送信",
      onConfirm: () => { void share(); },
      secondaryLabel: "共有せずに送信",
      onSecondary: resume,
    });
    return false;
  };

  return { addDriveFiles, confirmDriveShares };
}
