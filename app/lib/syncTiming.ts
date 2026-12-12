// 自動更新の間隔（README §13.4）。差分確認（Gmail の history.list。1回2ユニットで、新着があるときだけ詳細を取る）は短く、
// 連携アカウントの状態確認（/api/accounts）は長くてよい。どちらも画面が見えている間だけ動かす
export const SYNC_INTERVAL_MS = 15_000;
export const LINKED_STATUS_INTERVAL_MS = 60_000;
