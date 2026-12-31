"use client";
// 返信チップ・転送チップ（吹き出しの上。Discord 風）。行は「差出人: 山田 太郎」の形（lib/mailChip.ts の chipLines）。
// onClick が無ければ押せない表示だけのチップ。found でない（返信元が見つからない・読み込み中）ときは枠の色をグレーにする
import { ReplyArrowIcon, ForwardArrowIcon } from "./ui";
import type { Email } from "../types/email";
import { chipLines, replyChipInfo, type ChipField } from "../lib/mailChip";
import { useReplyTargetInfo } from "../hooks/useReplyTargetInfo";

export function MailChip({ kind, isMe, found, lines, onClick }: { kind: "reply" | "forward"; isMe: boolean; found: boolean; lines: string[]; onClick?: () => void }) {
  const cls = `flex items-center gap-2 mb-1 max-w-full pl-3 pr-4 min-h-9 py-1.5 rounded-xl bg-sunken border-l-4 text-left ${isMe ? 'self-end' : 'self-start'}`;
  const style = { borderColor: found ? 'var(--rm-primary-strong)' : 'var(--rm-faint)' };
  const body = (
    <>
      {kind === "reply" ? <ReplyArrowIcon className="w-4 h-4 flex-shrink-0 text-muted" /> : <ForwardArrowIcon className="w-4 h-4 flex-shrink-0 text-muted" />}
      {lines.length > 0 && (
        <span className="min-w-0 flex flex-col">
          {lines.map((l, i) => <span key={i} className="text-xs text-fg-3 truncate">{l}</span>)}
        </span>
      )}
    </>
  );
  if (!onClick) return <div className={cls} style={style}>{body}</div>;
  return (
    <button type="button" className={`${cls} hover:bg-hover transition`} style={style}
      onClick={(e) => { e.stopPropagation(); onClick(); }}>
      {body}
    </button>
  );
}

// 返信チップ。返信元が読み込まれていなければ Message-ID で取って中身を出す（読み込み中・見つからないときは矢印だけの灰色の枠。文字は出さない）
export function ReplyChip({ email, target, account, isMe, fields, onClick }: { email: Email; target: Email | null; account: string; isMe: boolean; fields: readonly ChipField[]; onClick: () => void }) {
  const fetched = useReplyTargetInfo(target ? undefined : email.inReplyTo, account);
  const shown = target ?? fetched;
  return <MailChip kind="reply" isMe={isMe} found={!!shown} lines={shown ? chipLines(replyChipInfo(shown), fields) : []} onClick={onClick} />;
}
