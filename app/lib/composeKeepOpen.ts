// 送信スペースの外を押してもたたまない場所（確認画面・モーダル・下からのシート、body に出した選択肢の一覧）
// 選択肢の一覧（kit.tsx の Select の PC 用ポップアップ）は body 直下に出るので、送信スペースの外として扱われてたたまれていた（2026-12-15 本番）
export const COMPOSE_KEEP_OPEN_SELECTOR = '[role="dialog"], [role="listbox"], .fixed.inset-0';

export function isInsideComposeKeepOpen(target: { closest?: (selector: string) => unknown } | null): boolean {
  return !!target?.closest?.(COMPOSE_KEEP_OPEN_SELECTOR);
}
