// 何か所かで同じ形になる通知文（2026-12-28 本人指示で統一）

// 画面で先に変えた操作が Gmail で断られた（結果が分からないときは読み直して確かめ、済んでいなければこれ。lib/writeVerify.ts）
export const gmailSyncFailed = (what: string) => `${what}に失敗しました`;
// 別日時の提案のメール（予定のカード）の送信の失敗（結果が分からず送信済みにも無いときも。送り直しは本人が「再試行」で）
export const PROPOSAL_FAILED = "新しい時間の提案の送信に失敗しました";
