// 何か所かで同じ形になる通知文（2026-12-28 本人指示で統一）
import { COMPOSE_LIMITS } from "./composeHtml";

// 添付ファイルと本文中の画像の合計の上限（入れるとき・送るとき・転送のとき）
export const TOTAL_SIZE_LIMIT = `添付ファイルと本文中の画像は合わせて${Math.round(COMPOSE_LIMITS.maxTotalBytes / 1024 / 1024)}MBまでです`;
// People API が無効（ラベルの読み書き・連絡先の検索のどれでも同じ文）
export const CONTACTS_UNAVAILABLE = "Google コンタクトが使えません";
// Calendar API が無効（予定のカードの回答）
export const CALENDAR_UNAVAILABLE = "Google カレンダーが使えません";
// 画面で先に変えた操作が Gmail で断られた（結果が分からないときは読み直して確かめ、済んでいなければこれ。lib/writeVerify.ts）
export const gmailSyncFailed = (what: string) => `${what}に失敗しました`;
// 別日時の提案のメール（予定のカード）の送信の失敗（結果が分からず送信済みにも無いときも。送り直しは本人が「再試行」で）
export const PROPOSAL_FAILED = "新しい時間の提案の送信に失敗しました";
