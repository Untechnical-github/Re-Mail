// 削除・アーカイブの確認の文（「受信箱2件、アーカイブ3件のメールをゴミ箱に移動します。」。0件の場所は出さない。2026-12-25 本人指示）と、
// 場所ごとの選択画面（CategorizedActionSelect）で選んだ場所のメールだけに絞る決まり
import { BOX_KEY_TO_LABEL, getFindBarBoxKey, type FindBarBoxKey } from "./filterMatch";
import type { Email } from "../types/email";

const BOX_ORDER: FindBarBoxKey[] = ["inbox", "archive", "sent", "spam", "trash"];
const BOX_NAME: Record<FindBarBoxKey, string> = { inbox: "受信箱", archive: "アーカイブ", sent: "送信済み", spam: "迷惑メール", trash: "ゴミ箱" };

// 場所ごとの件数の並び（「受信箱2件、送信済み3件」）。同じ ID のメールは1件に数える
export function boxCountsText(emails: readonly Partial<Email>[]): string {
  const counts = new Map<FindBarBoxKey, Set<string>>();
  for (const e of emails) {
    const box = getFindBarBoxKey(e);
    const ids = counts.get(box) ?? new Set<string>();
    ids.add(`${e.accountId ?? ""}\n${e.id ?? ""}`);
    counts.set(box, ids);
  }
  return BOX_ORDER.filter(b => (counts.get(b)?.size ?? 0) > 0).map(b => `${BOX_NAME[b]}${counts.get(b)!.size}件`).join("、");
}

// 確認の文。対象が無ければ空
export function moveConfirmText(emails: readonly Partial<Email>[], dest: "ゴミ箱" | "アーカイブ"): string {
  const counts = boxCountsText(emails);
  return counts ? `${counts}のメールを${dest}に移動します。` : "";
}

// 選択画面のキー（アカウント×場所。CategorizedActionSelect の boxKey と同じ形）
export const BOX_SELECTION_SEP = "::";
export const boxSelectionKey = (account: string, box: string) => `${account}${BOX_SELECTION_SEP}${box}`;

// 選んだ場所のメールだけに絞る（boxes が無ければそのまま）
export function inSelectedBoxes<T extends Partial<Email>>(emails: readonly T[], boxes: readonly string[] | undefined, fallbackAccount: string): T[] {
  if (!boxes) return [...emails];
  const set = new Set(boxes);
  return emails.filter(e => set.has(boxSelectionKey(e.accountId || fallbackAccount, BOX_KEY_TO_LABEL[getFindBarBoxKey(e)])));
}

// アーカイブの解除の確認の文（「3件のメールを受信箱に移動します。」。受け取ったメールは受信箱、送ったメールは送信済みへ戻す
// （archiveMove.ts の moveGroupsFor と同じ分け方）。0件の行き先は出さない。同じ ID のメールは1件に数える。2026-12-25 本人指示）
export function unarchiveConfirmText(emails: readonly Partial<Email>[]): string {
  const inbox = new Set<string>(), sent = new Set<string>();
  for (const e of emails) (e.labelIds?.includes("SENT") ? sent : inbox).add(`${e.accountId ?? ""}\n${e.id ?? ""}`);
  const parts = ([[inbox, "受信箱"], [sent, "送信済み"]] as const).filter(([s]) => s.size > 0).map(([s, name]) => `${s.size}件のメールを${name}に`);
  return parts.length ? `${parts.join("、")}移動します。` : "";
}
