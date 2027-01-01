// 「未返信」タブ（README §14.3）。Gmail の催促（3日以上たった受信に返信していない・送信に返事が来ていない）に合わせ、
// 個人チャットの最後のメール（受信でも自分の送信でも）が3日以上前のものを出す。端末の中だけで判定し、サーバーには保存しない
import type { Email } from "../types/email";
import { CATEGORY_TAB_LABELS } from "./otpDetect";

export const UNREPLIED_DAYS = 3;
export const UNREPLIED_MS = UNREPLIED_DAYS * 24 * 60 * 60 * 1000;

const CATEGORY_LABELS: readonly string[] = Object.values(CATEGORY_TAB_LABELS);

// 数えるメールか（ゴミ箱・迷惑メール・下書き・送信中の仮のメールは数えない）
function isCounted(e: Pick<Email, "id" | "labelIds">): boolean {
  const l = e.labelIds || [];
  return !e.id.startsWith("fake-") && !l.includes("TRASH") && !l.includes("SPAM") && !l.includes("DRAFT");
}

// そのチャットの最後のメールの日時（ミリ秒）。数えるメールが無い・プロモーション等のカテゴリのメールだけなら null
export function unrepliedLastAt(emails: readonly Pick<Email, "id" | "labelIds" | "date">[]): number | null {
  let last = -Infinity;
  let plain = false;
  for (const e of emails) {
    if (!isCounted(e)) continue;
    if (!(e.labelIds || []).some(l => CATEGORY_LABELS.includes(l))) plain = true;
    const t = new Date(e.date).getTime();
    if (Number.isFinite(t) && t > last) last = t;
  }
  return plain && last > -Infinity ? last : null;
}

// 未返信のチャット。最後のメールが now から UNREPLIED_MS 以上前（ちょうど3日も含む）のもの。
// グループ（isGroup）とアーカイブしたチャットは出さない。並びはピン留めが先、そのあとは最後のメールの新しい順
export function unrepliedRooms<K extends string>(
  grouped: Readonly<Record<K, readonly Email[]>>,
  opts: { archived: (room: K) => boolean; pinned: (room: K) => boolean; isGroup: (room: K) => boolean; now: number },
): K[] {
  const at = new Map<K, number>();
  for (const room of Object.keys(grouped) as K[]) {
    if (opts.archived(room) || opts.isGroup(room)) continue;
    const t = unrepliedLastAt(grouped[room] || []);
    if (t !== null && opts.now - t >= UNREPLIED_MS) at.set(room, t);
  }
  return [...at.keys()].sort((a, b) => Number(opts.pinned(b)) - Number(opts.pinned(a)) || (at.get(b) || 0) - (at.get(a) || 0));
}
