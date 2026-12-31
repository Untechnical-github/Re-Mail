// 転送を入力欄に入れるときの中身の決め方（2026-12-31 本人指示。README §10.5）。
// 元のメールの添付は中身を持たず（forwardFrom に元のメッセージ ID）、保存・送信のときにサーバーが元のメールから取り直す。
// 本文中の画像（cid:）は入力欄の決まり（枚数・1枚の大きさ・種類）に入るものだけ画面で取って入力欄の画像にし、入らないものは転送の添付として引き継ぐ
// （サーバーは本文から参照されている画像をインラインにする。黙って落とさない）
import { COMPOSE_LIMITS } from "./composeHtml";

export type ForwardImageRef = { contentId: string; attachmentId: string; mimeType: string; size: number; filename: string };
export type ForwardAttachment = { filename: string; mimeType: string; size: number; data: string; forwardFrom: string };

const IMAGE_TYPES = /^image\/(png|jpeg|gif|webp|bmp)$/;

// 入力欄に入れる画像（画面で取る）と、転送の添付として引き継ぐ画像に分ける
export function planForwardImages(refs: readonly ForwardImageRef[]): { download: ForwardImageRef[]; carry: ForwardImageRef[] } {
  const download: ForwardImageRef[] = [];
  const carry: ForwardImageRef[] = [];
  for (const r of refs) {
    const fits = IMAGE_TYPES.test(r.mimeType.toLowerCase()) && r.size > 0 && r.size <= COMPOSE_LIMITS.maxImageBytes && download.length < COMPOSE_LIMITS.maxImages;
    (fits ? download : carry).push(r);
  }
  return { download, carry };
}

// 入力欄の添付（元のメールの添付と、入力欄に入らない本文中の画像）。送信直後の仮 ID（fake-）のメールからは取り直せないので付けない
// （添付のある fake- のメールは転送のボタンを押せない：replyCompose.ts の canForward）
export function forwardAttachments(messageId: string, attachments: readonly { filename: string; mimeType: string; size: number }[], carriedImages: readonly ForwardImageRef[]): ForwardAttachment[] {
  if (messageId.startsWith("fake-")) return [];
  return [
    ...attachments.map(a => ({ filename: a.filename, mimeType: a.mimeType, size: a.size, data: "", forwardFrom: messageId })),
    ...carriedImages.map(r => ({ filename: r.filename, mimeType: r.mimeType, size: r.size, data: "", forwardFrom: messageId })),
  ];
}
