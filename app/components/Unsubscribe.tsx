// 配信停止ボタン（README §13.23）。アクションバーの項目として常に出し（List-Unsubscribe のあるメールを1通だけ選んだとき以外はグレーアウト）、押すと確認画面を経てから配信停止する。
// 動きは lib/unsubscribe.ts の pickUnsubscribe：ワンクリック（/api/unsubscribe へ。サーバーが POST する）→ mailto（自分のアカウントから1回だけ送る。自動で再試行しない）→ https の URL（新しいタブで開く）
import { useState } from "react";
import { Button, SheetFooter, SubSheet } from "./kit";
import { ActionBarButton, ACTION_BAR_ICON, UnsubscribeIcon } from "./ui";
import { CancelButton } from "./modals/ConfirmModals";
import type { MailAppHook } from "../hooks/useMailApp";
import type { Email } from "../types/email";
import { hasUnsubscribe, pickUnsubscribe, type UnsubscribeAction } from "../lib/unsubscribe";
import { makeMessageId } from "../lib/sendVerify";
import { createSendTrace, nextSendRequest } from "../lib/sendTrace";

const FAILED = "配信停止に失敗しました";

async function unsubscribe(action: UnsubscribeAction, accountEmail: string): Promise<boolean> {
  try {
    if (action.kind === "post") {
      const res = await fetch("/api/unsubscribe", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url: action.url }) });
      return res.ok;
    }
    if (action.kind === "mailto") {
      const res = await fetch("/api/emails", {
        method: "POST", headers: { "Content-Type": "application/json" },
        body: JSON.stringify({ action: "send", accountEmail, to: action.to, subject: action.subject, body: action.body, messageId: makeMessageId(crypto.getRandomValues(new Uint8Array(40))), ...nextSendRequest(createSendTrace()) }),
      });
      return res.ok;
    }
    return true;
  } catch {
    return false;
  }
}

// email が無い（対象外のメール・複数選択）ときは、グレーアウトして押せない
export function UnsubscribeButton({ app, email }: { app: MailAppHook; email: Email | null }) {
  const [asking, setAsking] = useState(false);
  const action = email && hasUnsubscribe(email) ? pickUnsubscribe(email.listUnsubscribe, email.oneClick ? "List-Unsubscribe=One-Click" : undefined) : null;
  if (!email || !action) return <ActionBarButton label="配信停止" icon={<UnsubscribeIcon className={ACTION_BAR_ICON} />} disabled onClick={() => {}} />;
  const accountEmail = email.accountId || app.auth?.session?.user?.email || "";
  const run = async () => {
    // 新しいタブは、押した操作の中で開く（待ってから開くとブロックされる）
    if (action.kind === "open") { window.open(action.url, "_blank", "noopener,noreferrer"); return; }
    if (await unsubscribe(action, accountEmail)) app.actions.showInfoToast("配信停止しました", 3000);
    else app.actions.showErrorToast(FAILED, () => { void run(); });
  };
  return (
    <>
      <ActionBarButton label="配信停止" icon={<UnsubscribeIcon className={ACTION_BAR_ICON} />} onClick={() => setAsking(true)} />
      {asking && (
        <div onClick={(e) => e.stopPropagation()}>
        <SubSheet open onClose={() => setAsking(false)} label="配信停止" z="z-[70]" closeSelfOnly
          footer={<SheetFooter><CancelButton onClick={() => setAsking(false)} /><Button onClick={() => { setAsking(false); void run(); }}>配信停止</Button></SheetFooter>}>
          <p className="text-sm text-fg-3 leading-relaxed">{email.from}</p>
        </SubSheet>
        </div>
      )}
    </>
  );
}
