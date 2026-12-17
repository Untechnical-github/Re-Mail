// 種類タブを開いたときの追加取得の計画（README §14.3）。
// 検索式より速い Gmail の labelIds 指定を使えるタブはラベルで取り、アーカイブ（除外検索）と添付（has:attachment）だけ検索式で取る。
// 最初の表示を速くするため、最初のページは小さくして先に当て、残りは後から足す（合計の上限は従来どおり200通）。
import { CATEGORY_TAB_LABELS, type CategoryTab } from "./otpDetect";

export type TabFetchPlan = {
  // Gmail の labelIds で絞るラベル（検索式は使わない）
  labelId?: string;
  // ラベルで表せないタブ（アーカイブ）の検索式
  query?: string;
  // 迷惑メール・ゴミ箱は Gmail の既定では一覧から除かれるので、含める指定が要る
  includeSpamTrash?: boolean;
  // has:attachment で取ったメールに hasAttachment の印を付ける（軽い取得では添付の有無が分からないため）
  markAttachment?: boolean;
};

// 1アカウントあたりのページの大きさ（先頭が小さい。合計200通で従来の上限と同じ）
export const TAB_FETCH_PAGE_SIZES = [30, 70, 100] as const;
export const TAB_FETCH_MAX = TAB_FETCH_PAGE_SIZES.reduce((a, b) => a + b, 0);
export const TAB_FETCH_REFRESH_MS = 60_000;

const ARCHIVE_QUERY = "-in:inbox -in:sent -in:drafts -in:spam -in:trash";

// 開いている種類タブの追加取得の計画。追加取得しないタブ（個人・グループ・OTP・追加したタブ）は null。
// ラベルタブは呼び出し側がそのラベルIDを渡す
export function tabFetchPlan(chatTab: string, labelTabLabelId?: string): TabFetchPlan | null {
  if (labelTabLabelId) return { labelId: labelTabLabelId };
  switch (chatTab) {
    case "archive": return { query: ARCHIVE_QUERY };
    case "spam": return { labelId: "SPAM", includeSpamTrash: true };
    case "trash": return { labelId: "TRASH", includeSpamTrash: true };
    case "starred": return { labelId: "STARRED" };
    case "important": return { labelId: "IMPORTANT" };
    case "unread": return { labelId: "UNREAD" };
    case "attachment": return { query: "has:attachment", markAttachment: true };
    case "promotions": case "social": case "forums": case "updates":
      return { labelId: CATEGORY_TAB_LABELS[chatTab as CategoryTab] };
    default: return null;
  }
}

// 同じ取得を60秒のあいだ取り直さないための鍵
export function tabFetchKey(plan: TabFetchPlan, account: string): string {
  return `${plan.labelId ? `label:${plan.labelId}` : `q:${plan.query || ""}`}|${account.toLowerCase()}`;
}
