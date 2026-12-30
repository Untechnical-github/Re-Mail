// メッセージ画面の各メールの差出人名の下に出す「メールの表示」（設定の「メッセージ」の「メールの表示」。2026-12-22 本人指示。lib/mailMeta.ts）。
// 転送元：転送メールに「〇〇から転送」（〇〇は元の差出人）。押すと元の差出人 → … → 差出人（→ 自分）の順番をモーダルで出す。
// To/Cc/Bcc：送ったメールは「To 1・Cc 2・Bcc 1」、受け取ったメールは自分がいた欄（To / Cc / 宛先に自分なし）。To・Cc があるときは押すと To・Cc ごとの人（自分には「自分」）をモーダルで出す
import { useCallback, useState, type MouseEvent, type ReactNode } from "react";
import type { Email } from "../types/email";
import { forwardChain, toCcRecipients, type MailPerson } from "../lib/mailMeta";
import { receivedRole, sentRecipientCounts } from "../lib/composeRecipients";
import { Button, Sheet, SheetFooter, SheetHeader } from "./kit";

const CHIP = "px-1.5 rounded-full bg-sunken text-fg-3";
const CHIP_BUTTON = `${CHIP} transition hover:bg-hover focus-visible:bg-hover max-w-[240px] truncate`;

function PersonRow({ p, me = false }: { p: MailPerson; me?: boolean }) {
  return (
    <div className="min-w-0 py-2">
      <div className="text-base text-fg-2 truncate">{p.name || p.address}{me && <span className="text-sm text-muted ml-1">自分</span>}</div>
      {p.name && <div className="text-xs text-muted truncate">{p.address}</div>}
    </div>
  );
}

function InfoSheet({ title, onClose, children }: { title: string; onClose: () => void; children: ReactNode }) {
  return (
    <Sheet onClose={onClose} label={title} z="z-[95]" page portal>
      <SheetHeader title={title} onClose={onClose} />
      <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-2 pb-4">{children}</div>
      <SheetFooter><Button variant="primary" onClick={onClose}>閉じる</Button></SheetFooter>
    </Sheet>
  );
}

export function MailMetaLine({ email, isMe, myAddresses, myName, showForward, showRecipients }: {
  email: Email; isMe: boolean; myAddresses: string[]; myName?: string; showForward: boolean; showRecipients: boolean;
}) {
  const [open, setOpen] = useState<"forward" | "recipients" | null>(null);
  const close = useCallback(() => setOpen(null), []);
  const chain = showForward ? forwardChain(email, myAddresses, isMe, myName) : null;
  const counts = showRecipients && isMe ? sentRecipientCounts(email) : "";
  const role = showRecipients && !isMe ? receivedRole(email, myAddresses) : null;
  const people = showRecipients ? toCcRecipients(email) : { to: [], cc: [] };
  // 押して To・Cc を見られるのは To・Cc のとき（受け取ったメールで自分がどちらにもいない・送ったメールが Bcc だけのときは押せない）
  const recipientsTappable = isMe ? people.to.length + people.cc.length > 0 : role === "To" || role === "Cc";
  const recipientsText = isMe ? counts : role || "";
  if (!chain && !recipientsText) return null;
  const tap = (kind: "forward" | "recipients") => (e: MouseEvent) => { e.stopPropagation(); setOpen(kind); };
  const origin = chain?.[0];
  const mine = new Set(myAddresses.map(a => a.trim().toLowerCase()));
  return (
    <div className={`flex flex-wrap items-center gap-x-1.5 gap-y-1 mt-0.5 mx-2 text-[11px] text-muted select-none ${isMe ? "justify-end" : "justify-start"}`}>
      {chain && origin && (
        <button type="button" className={CHIP_BUTTON} onClick={tap("forward")}>{origin.name || origin.address}から転送</button>
      )}
      {recipientsText && (recipientsTappable
        ? <button type="button" className={CHIP_BUTTON} onClick={tap("recipients")}>{recipientsText}</button>
        : <span className={CHIP}>{recipientsText}</span>)}
      {open === "forward" && chain && (
        <InfoSheet title="転送元" onClose={close}>
          <ol>
            {chain.map((p, i) => (
              <li key={`${i}:${p.address}`}>
                {i > 0 && <div aria-hidden="true" className="text-muted pl-1">↓</div>}
                <PersonRow p={p} me={mine.has(p.address.trim().toLowerCase())} />
              </li>
            ))}
          </ol>
        </InfoSheet>
      )}
      {open === "recipients" && (
        <InfoSheet title="To/Cc" onClose={close}>
          {(["to", "cc"] as const).filter(k => people[k].length > 0).map(k => (
            <section key={k} className="mb-3">
              <h3 className="text-xs font-bold text-muted pt-2">{k === "to" ? "To" : "Cc"}</h3>
              {people[k].map(p => <PersonRow key={p.address} p={p} me={mine.has(p.address.trim().toLowerCase())} />)}
            </section>
          ))}
        </InfoSheet>
      )}
    </div>
  );
}
