// メッセージ画面（トーク）の上の帯：スター・重要マーク・ラベル（2026-12-20 本人指示。README §13.10・§14.4）。
// どれを出すかと、スクロールしたときにまとめて隠すかは共通設定 uiPrefs（starBand / importantBand / labelBand / hideBandsOnScroll）。
// スターの帯は以前からあるので既定は表示、重要・ラベルの帯とスクロールで隠すのは既定オフ
import type { Email } from "../types/email";
import { messageUserLabels, type GmailLabel } from "./gmailLabels";
import type { UiPrefs } from "./uiPrefs";
import { labelTabValue } from "./labelTabs";

export type TalkBands = { starred: boolean; important: boolean; labels: boolean; hideOnScroll: boolean };

export function talkBandsOf(p: UiPrefs): TalkBands {
  return { starred: p.starBand !== false, important: !!p.importantBand, labels: !!p.labelBand, hideOnScroll: !!p.hideBandsOnScroll };
}

// ラベルの帯に出すラベルの数の上限（Gmail のユーザーのラベルは多く作れるので、帯が長くなりすぎないように）
export const MAX_LABEL_BAND_CHIPS = 50;

export type LabelBandItem = { key: string; name: string; messageIds: string[] };

// 開いているチャットのメールに付いている、作成済みのユーザーのラベルを、名前の順に1つずつ（同じ名前でもアカウントが違えば別）。
// messageIds は渡した順（呼ぶ側の並び）のまま。ゴミ箱・迷惑メール・送信直後の仮 ID のメールは数えない（スターの帯と同じ）。
// hidden（uiPrefs.hiddenBandLabels。設定のラベルごとのトグルでオフにしたもの）のラベルは出さない。accountId の無いメールは defaultAccount のもの
export function labelBandItems(
  emails: readonly Pick<Email, "id" | "labelIds" | "accountId">[],
  labelsOf: (accountId: string | undefined) => readonly GmailLabel[] | undefined,
  hidden: readonly string[] = [], defaultAccount = "",
): LabelBandItem[] {
  const items = new Map<string, LabelBandItem>();
  const hiddenSet = new Set(hidden);
  for (const e of emails) {
    if (e.id.startsWith("fake-") || e.labelIds?.includes("TRASH") || e.labelIds?.includes("SPAM")) continue;
    for (const l of messageUserLabels(e, labelsOf(e.accountId))) {
      if (hiddenSet.size > 0 && hiddenSet.has(labelTabValue(e.accountId || defaultAccount, l.id))) continue;
      const key = `${(e.accountId || "").toLowerCase()}:${l.id}`;
      const item = items.get(key);
      if (item) item.messageIds.push(e.id);
      else items.set(key, { key, name: l.name, messageIds: [e.id] });
    }
  }
  return [...items.values()].sort((a, b) => a.name.localeCompare(b.name, "ja")).slice(0, MAX_LABEL_BAND_CHIPS);
}

// メッセージ画面でスクロールしたときに隠すもの（設定の「メッセージ」の「スクロールで隠す」。2026-12-21 本人指示）。
// 帯（以前から）に、ヘッダーと入力欄を足した。入力欄・帯は共通設定 uiPrefs で既定オフ。PC でも効き、どの端末でも同じ。
// ヘッダーは 2026-12-22 の本人指示で「共通」の「ヘッダー」（この端末の scrollHide.homeHeader。lib/scrollHide.ts）1つで全画面を切り替えるので、引数で受け取る
export type TalkScrollHide = { header: boolean; composer: boolean; bands: boolean };

export function talkScrollHideOf(p: UiPrefs, header: boolean): TalkScrollHide {
  return { header, composer: !!p.hideComposerOnScroll, bands: !!p.hideBandsOnScroll };
}

export function anyTalkScrollHide(h: TalkScrollHide): boolean {
  return h.header || h.composer || h.bands;
}

// スクロールしたときに帯（とヘッダー・入力欄）を隠す・出す。タブバー・ナビゲーションバーと同じ共通の仕組み（hooks/useNavProgress.ts）に、
// 「最新のメッセージ（一番下）からの距離（px）」を scrollTop の代わりに渡す（古いほうへ進むと増え、増えた分だけ1対1で引っ込む。2026-12-21 本人指示）。
// 一番下の近く（BAND_SHOW_NEAR_BOTTOM 以内）では常に出すので、その分を引いた値にする
export const BAND_SHOW_NEAR_BOTTOM = 80;
export function bandScrollTop(distance: number): number {
  return Number.isFinite(distance) ? Math.max(0, distance - BAND_SHOW_NEAR_BOTTOM) : 0;
}
