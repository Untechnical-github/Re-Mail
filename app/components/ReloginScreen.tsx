// ログイン画面（2026-12-27 本人指示）。ログイン切れ・権限なしは通知文を出さず、この画面で「再ログインが必要です」
// 「再ログインと権限の同意が必要です」とだけ案内する（lib/relogin.ts）。ログインしていないとき（HomePage）と、
// ほかのアカウント・権限なしのときに画面の上に重ねるとき（onBack あり。入力中の内容とほかのアカウントはそのまま）の両方で使う
import { signIn } from "next-auth/react";
import { Button, Logo } from "./kit";
import { reloginForScope } from "./modals/shared";
import { reloginMessage, type ReloginReason } from "../lib/relogin";

export function ReloginScreen({ reason, account, sessionEmail, onBack }: {
  reason: ReloginReason | null;
  // 重ねて出すときのアカウント（無ければログインのセッションのログイン）
  account?: string;
  sessionEmail?: string;
  onBack?: () => void;
}) {
  const login = () => {
    if (account) reloginForScope(account, sessionEmail || "");
    else void signIn("google", { callbackUrl: "/" });
  };
  return (
    <div role={onBack ? "dialog" : undefined} aria-modal={onBack ? true : undefined}
      className={`${onBack ? "fixed inset-0 z-[100]" : "h-[100lvh]"} flex flex-col items-center justify-center bg-app text-fg px-6`}>
      <h1 className="mb-10"><Logo className="text-7xl" /></h1>
      {reason && <p className="mb-2 text-base font-bold text-center">{reloginMessage(reason)}</p>}
      {reason && account && <p className="mb-6 text-sm text-muted text-center break-all">{account}</p>}
      {reason && !account && <div className="mb-6" />}
      <Button onClick={login} className="px-8 min-h-12 text-base">{reason ? "Googleでログイン" : "Googleでログインして始める"}</Button>
      {onBack
        ? <button type="button" onClick={onBack} className="mt-6 min-h-tap inline-flex items-center text-sm text-muted underline">戻る</button>
        : <a href="/privacy" className="mt-6 min-h-tap inline-flex items-center text-sm text-muted underline">プライバシーポリシー</a>}
    </div>
  );
}
