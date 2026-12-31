"use client";
// 返信チップ用：一覧に読み込まれていない返信元のメールを Message-ID で1通ずつ取り、差出人・日時・宛先・件名だけを覚える（2026-12-31 本人指示）。
// 覚えるのはメモリの中だけ（端末にも D1 にも置かない）。見つからない・取れないときは null のまま（エラー文は出さず、取り直しもしない）。
// 同時に問い合わせるのは MAX_PARALLEL 件まで、覚える件数は MAX_KEPT 件まで（Gmail API の呼び出しを増やしすぎない）
import { useEffect, useState } from "react";
import type { Email } from "../types/email";

export type ReplyTargetInfo = Pick<Email, "from" | "to" | "date" | "subject">;

const MAX_PARALLEL = 3;
const MAX_KEPT = 300;
const done = new Map<string, ReplyTargetInfo | null>();
const waiting = new Map<string, Promise<ReplyTargetInfo | null>>();
const queue: (() => void)[] = [];
let running = 0;

function pump() {
  while (running < MAX_PARALLEL && queue.length > 0) {
    running++;
    queue.shift()!();
  }
}

async function lookup(header: string, account: string): Promise<ReplyTargetInfo | null> {
  try {
    const res = await fetch(`/api/emails?${new URLSearchParams({ lookupByMessageId: header, accountEmail: account })}`);
    if (!res.ok) return null;
    const data = (await res.json()) as { found?: boolean; email?: Email };
    const m = data.found ? data.email : undefined;
    return m ? { from: m.from, to: m.to, date: m.date, subject: m.subject } : null;
  } catch {
    return null;
  }
}

function load(key: string, header: string, account: string): Promise<ReplyTargetInfo | null> {
  const pending = waiting.get(key);
  if (pending) return pending;
  const p = new Promise<ReplyTargetInfo | null>((resolve) => {
    queue.push(() => {
      void lookup(header, account).then((r) => {
        if (done.size >= MAX_KEPT) done.delete(done.keys().next().value as string);
        done.set(key, r);
        waiting.delete(key);
        running--;
        pump();
        resolve(r);
      });
    });
  });
  waiting.set(key, p);
  pump();
  return p;
}

export function useReplyTargetInfo(header: string | undefined, account: string): ReplyTargetInfo | null {
  const key = header ? `${account.toLowerCase()}|${header}` : "";
  const [, bump] = useState(0);
  useEffect(() => {
    if (!header || done.has(key)) return;
    let alive = true;
    void load(key, header, account).then(() => { if (alive) bump((n) => n + 1); });
    return () => { alive = false; };
  }, [key, header, account]);
  return key ? done.get(key) ?? null : null;
}
