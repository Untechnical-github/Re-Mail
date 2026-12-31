// メッセージ画面の各メールの差出人名の下に出す「メールの表示」の To/Cc/Bcc（設定の「メッセージ」の「メールの表示」。2026-12-22 本人指示。README §13.10・§14.6）。
// 既定オフ・送受信に関わらず出す。保存は共通設定の showSentRecipients / showReceivedRecipients（2つまとめてオン・オフ）。
// 「転送元」（〇〇から転送）は 2026-12-31 本人指示で廃止（設定の保存値 showForwardChain も読まない）
import type { Email } from "../types/email";
import { splitAddressList, parseAddress } from "./mime";

type MailMetaSettings = { showSentRecipients?: boolean; showReceivedRecipients?: boolean };

// 以前の2つのトグル（送ったメールの人数・受け取ったメールの自分の欄）のどちらかがオンなら、To/Cc/Bcc を選んでいる扱い
export function showsRecipients(s: MailMetaSettings | undefined): boolean {
  return !!s?.showSentRecipients || !!s?.showReceivedRecipients;
}
// 押したときの保存値（送受信の2つを揃えて反転する）
export function recipientsToggle(s: MailMetaSettings | undefined): MailMetaSettings {
  const on = !showsRecipients(s);
  return { showSentRecipients: on, showReceivedRecipients: on };
}

export type MailPerson = { name: string; address: string };

const HEADER_LIST_CHARS = 200_000;
const lower = (a: string) => a.trim().toLowerCase();

// To・Cc ごとの人（自分も含む。タップで開くモーダルの中身）。同じ欄の同じアドレスは1つにまとめる
export function toCcRecipients(email: Pick<Email, "to" | "cc">): { to: MailPerson[]; cc: MailPerson[] } {
  const list = (h?: string) => {
    const seen = new Set<string>();
    const out: MailPerson[] = [];
    for (const e of splitAddressList((h || "").slice(0, HEADER_LIST_CHARS))) {
      const p = parseAddress(e);
      const k = lower(p.address);
      if (!k || seen.has(k)) continue;
      seen.add(k);
      out.push({ name: p.name, address: p.address });
    }
    return out;
  };
  return { to: list(email.to), cc: list(email.cc) };
}
