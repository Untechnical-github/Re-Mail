// 配信停止ボタン（README §13.23）。アクションバーの項目として常に出し（選んだメールに List-Unsubscribe のあるものが1通も無いときだけグレーアウト）、押すと確認画面を経てから配信停止する。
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

type Target = { key: string; action: UnsubscribeAction; accountEmail: string };

// 選んだメールから対象だけを取り出し、同じ停止先は1つにまとめる（対象外は飛ばす）
function collectTargets(emails: Email[], fallbackAccount: string): Target[] {
  const seen = new Set<string>();
  const out: Target[] = [];
  for (const email of emails) {
    const action = hasUnsubscribe(email) ? pickUnsubscribe(email.listUnsubscribe, email.oneClick ? "List-Unsubscribe=One-Click" : undefined) : null;
    if (!action) continue;
    const accountEmail = email.accountId || fallbackAccount;
    const key = action.kind === "mailto" ? `m:${accountEmail}\n${action.to}\n${action.subject}\n${action.body}` : `${action.kind === "post" ? "p" : "o"}:${action.url}`;
    if (seen.has(key)) continue;
    seen.add(key);
    out.push({ key, action, accountEmail });
  }
  return out;
}

// https のページを開く形は、タブを増やしすぎないよう1回に3つまで開く（残りは失敗として数え、再試行で続きを開く）
const MAX_OPEN_TABS = 3;

// 選んだメールの中に対象が1通も無い（または何も選んでいない）ときは、グレーアウトして押せない
export function UnsubscribeButton({ app, emails }: { app: MailAppHook; emails: Email[] }) {
  const [asking, setAsking] = useState(false);
  const targets = collectTargets(emails, app.auth?.session?.user?.email || "");
  if (targets.length === 0) return <ActionBarButton label="配信停止" icon={<UnsubscribeIcon className={ACTION_BAR_ICON} />} disabled onClick={() => {}} />;
  const run = async (list: Target[]) => {
    const failed: Target[] = [];
    // 新しいタブは、押した操作の中で開く（待ってから開くとブロックされる）
    let opened = 0;
    for (const t of list) {
      if (t.action.kind !== "open") continue;
      if (opened < MAX_OPEN_TABS) { window.open(t.action.url, "_blank", "noopener,noreferrer"); opened++; } else failed.push(t);
    }
    let done = 0;
    for (const t of list) {
      if (t.action.kind === "open") continue;
      if (await unsubscribe(t.action, t.accountEmail)) done++; else failed.push(t);
    }
    if (failed.length > 0) app.actions.showErrorToast(list.length === 1 ? FAILED : `${failed.length}件の配信停止に失敗しました`, () => { void run(failed); });
    else if (done > 0) app.actions.showInfoToast("配信停止しました", 3000);
  };
  return (
    <>
      <ActionBarButton label="配信停止" icon={<UnsubscribeIcon className={ACTION_BAR_ICON} />} onClick={() => setAsking(true)} />
      {asking && (
        <div onClick={(e) => e.stopPropagation()}>
        <SubSheet open onClose={() => setAsking(false)} label="配信停止" z="z-[70]" closeSelfOnly
          footer={<SheetFooter><CancelButton onClick={() => setAsking(false)} /><Button onClick={() => { setAsking(false); void run(targets); }}>配信停止</Button></SheetFooter>}>
          <p className="text-sm text-fg-3 leading-relaxed">{targets.length === 1 && emails.length === 1 ? emails[0].from : `${targets.length}件`}</p>
        </SubSheet>
        </div>
      )}
    </>
  );
}
