// メッセージ画面（トーク）の上の帯：スター・重要マーク・ラベル（2026-12-20 本人指示。README §13.10・§14.4）。
// どれを出すかと、スクロールしたときにまとめて隠すかは共通設定 uiPrefs（starBand / importantBand / labelBand / hideBandsOnScroll）。
// スターの帯は以前からあるので既定は表示、重要・ラベルの帯とスクロールで隠すのは既定オフ
import type { Email } from "../types/email";
import { messageUserLabels, type GmailLabel } from "./gmailLabels";
import type { UiPrefs } from "./uiPrefs";

export type TalkBands = { starred: boolean; important: boolean; labels: boolean; hideOnScroll: boolean };

export function talkBandsOf(p: UiPrefs): TalkBands {
  return { starred: p.starBand !== false, important: !!p.importantBand, labels: !!p.labelBand, hideOnScroll: !!p.hideBandsOnScroll };
}

// ラベルの帯に出すラベルの数の上限（Gmail のユーザーのラベルは多く作れるので、帯が長くなりすぎないように）
export const MAX_LABEL_BAND_CHIPS = 50;

export type LabelBandItem = { key: string; name: string; messageIds: string[] };

// 開いているチャットのメールに付いている、作成済みのユーザーのラベルを、名前の順に1つずつ（同じ名前でもアカウントが違えば別）。
// messageIds は渡した順（呼ぶ側の並び）のまま。ゴミ箱・迷惑メール・送信直後の仮 ID のメールは数えない（スターの帯と同じ）
export function labelBandItems(
  emails: readonly Pick<Email, "id" | "labelIds" | "accountId">[],
  labelsOf: (accountId: string | undefined) => readonly GmailLabel[] | undefined,
): LabelBandItem[] {
  const items = new Map<string, LabelBandItem>();
  for (const e of emails) {
    if (e.id.startsWith("fake-") || e.labelIds?.includes("TRASH") || e.labelIds?.includes("SPAM")) continue;
    for (const l of messageUserLabels(e, labelsOf(e.accountId))) {
      const key = `${(e.accountId || "").toLowerCase()}:${l.id}`;
      const item = items.get(key);
      if (item) item.messageIds.push(e.id);
      else items.set(key, { key, name: l.name, messageIds: [e.id] });
    }
  }
  return [...items.values()].sort((a, b) => a.name.localeCompare(b.name, "ja")).slice(0, MAX_LABEL_BAND_CHIPS);
}

// スクロールしたときに帯をまとめて隠すか。distance は最新のメッセージ（一番下）からの距離（px）。
// 古いほうへ BAND_TOGGLE_DELTA 以上動かしたら隠し、新しいほうへ同じだけ戻すか一番下の近くに来たら出す（小さな揺れでは切り替えない）。
// anchor は向きを数え始めた位置（出しているあいだは一番新しい側、隠しているあいだは一番古い側へ寄せる）
export const BAND_SHOW_NEAR_BOTTOM = 80;
export const BAND_TOGGLE_DELTA = 24;
export type BandScrollState = { hidden: boolean; anchor: number };
export function bandsAfterScroll(s: BandScrollState, distance: number): BandScrollState {
  if (!Number.isFinite(distance) || distance <= BAND_SHOW_NEAR_BOTTOM) return { hidden: false, anchor: Number.isFinite(distance) ? distance : 0 };
  if (!s.hidden) return distance - s.anchor >= BAND_TOGGLE_DELTA ? { hidden: true, anchor: distance } : { hidden: false, anchor: Math.min(s.anchor, distance) };
  return s.anchor - distance >= BAND_TOGGLE_DELTA ? { hidden: false, anchor: distance } : { hidden: true, anchor: Math.max(s.anchor, distance) };
}
