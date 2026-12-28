// チャット単位の操作の対象を、Gmail の検索でたどったそのチャットのメール全体（表示範囲の場所のもの）から集める（README §13.10）。
// 決まり（表示範囲・検索式・チャットの判定）は app/lib/chatCollect.ts。ここは Gmail への通信と、場所の選択・確認の画面で使う収集の状態だけ。
// 収集は操作ごとに1回（場所の選択の画面を開いたときに集め、確認のあとは集め直さない）
import { useState, type MutableRefObject } from "react";
import type { Session } from "next-auth";
import type { ChatConfig } from "../types/mail";
import type { Email } from "../types/email";
import { type LocalKey, type RoomKeyStr, decodeRoomKey, keysOf } from "../lib/roomKey";
import { extractFromAddress, type FindBarBoxKey } from "../lib/filterMatch";
import { boxesFor, type BoxesInput } from "../lib/visibleBoxes";
import type { OwnAddressBook } from "../lib/ownAddresses";
import { gatedFetch } from "../lib/requestGate";
import { logError, logWarn } from "../lib/safeLog";
import { COLLECT_LIST_PAGE, collectChatMail, dedupeMail, collectScopeOf, type CollectDeps, type CollectRoom, type CollectSpec } from "../lib/chatCollect";

export type ChatCollection = {
  rooms: RoomKeyStr[];
  extra: FindBarBoxKey[];
  status: "loading" | "error" | "ok";
  byRoom: Map<RoomKeyStr, Email[]>;
  emails: Email[];
  // 同じ対象でも、操作を始め直したら集め直す（古い収集を使わない）
  seq: number;
};

const sameExtra = (a: readonly string[], b: readonly string[]) => a.length === b.length && a.every(x => b.includes(x));

export function useChatCollect({
  session, groupedEmails, allUniqueEmails, chatConfigsRef, getRoomAddress, getGroupMembers, ownBookFor, visibleBoxes, revealedCrossPrompts, normalizeMail,
}: {
  session: Session | null;
  groupedEmails: Record<RoomKeyStr, Email[]>;
  allUniqueEmails: Email[];
  chatConfigsRef: MutableRefObject<Record<RoomKeyStr, ChatConfig>>;
  getRoomAddress: (room: RoomKeyStr) => string;
  getGroupMembers: (room: RoomKeyStr) => { address: string; name: string }[];
  ownBookFor: (account: string) => OwnAddressBook;
  visibleBoxes: BoxesInput;
  revealedCrossPrompts: string[];
  // 一覧に入れるときと同じ整え方（エイリアスから届いたメールの送信済みを外す。useMailApp.ts の allUniqueEmails）
  normalizeMail: (e: Email, account: string) => Email;
}) {
  const sessionEmail = session?.user?.email || "";
  const accountParam = (account: string) => (account && account !== sessionEmail ? `&accountEmail=${encodeURIComponent(account)}` : "");

  // 個人＝相手と、読み込み済みの受け取ったメールの差出人（Reply-To で相手が決まったメールの差出人）。グループ＝メンバー
  const specOf = (room: RoomKeyStr): CollectSpec | null => {
    if (chatConfigsRef.current[room]?.isGroup) {
      const members = getGroupMembers(room).map(m => m.address).filter(Boolean);
      return members.length > 0 ? { kind: "group", members } : null;
    }
    const partner = getRoomAddress(room);
    if (!partner) return null;
    const senders = (groupedEmails[room] || []).filter(e => !e.isMe && !e.labelIds?.includes("SENT")).map(e => extractFromAddress(e.from || "")).filter(Boolean);
    return { kind: "personal", addresses: [partner, ...new Set(senders)] };
  };
  const configsOf = (account: string): Record<LocalKey, ChatConfig> => {
    const out = {} as Record<LocalKey, ChatConfig>;
    keysOf(chatConfigsRef.current).forEach(key => {
      try { const d = decodeRoomKey(key); if (d.accountEmail === account) out[d.localKey] = chatConfigsRef.current[key]; } catch { /* 複合キーでない古いデータは無視する */ }
    });
    return out;
  };

  const deps = (extra: readonly FindBarBoxKey[]): CollectDeps => ({
    list: async (account, q, includeSpamTrash, pageToken) => {
      try {
        const res = await gatedFetch(`/api/emails?idsOnly=1&maxResults=${COLLECT_LIST_PAGE}&q=${encodeURIComponent(q)}${includeSpamTrash ? "&includeTrash=true" : ""}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}${accountParam(account)}`, undefined, "normal");
        if (!res.ok) { logWarn("chatCollect.list", { status: res.status }); return null; }
        const data = await res.json() as { ids?: string[]; nextPageToken?: string | null };
        return { ids: data.ids || [], nextPageToken: data.nextPageToken || null };
      } catch (e) { logError("chatCollect.list", {}, e); return null; }
    },
    details: async (account, ids) => {
      try {
        const res = await gatedFetch(`/api/emails?ids=${ids.join(",")}&lite=1${accountParam(account)}`, undefined, "normal");
        if (!res.ok) { logWarn("chatCollect.detail", { status: res.status, count: ids.length }); return null; }
        const data = await res.json() as { messages?: Email[]; failedIds?: string[] };
        // 一時的に取れなかったものがあれば、集め終えていない（消えたメール〔missing〕は返らないだけ）
        if ((data.failedIds || []).length > 0) { logWarn("chatCollect.detail", { count: data.failedIds?.length }); return null; }
        return (data.messages || []).map(m => normalizeMail({ ...m, accountId: account }, account));
      } catch (e) { logError("chatCollect.detail", {}, e); return null; }
    },
    accountEmails: (account) => allUniqueEmails.filter(e => (e.accountId || sessionEmail).toLowerCase() === account.toLowerCase()),
    book: ownBookFor,
    configs: configsOf,
    scope: (account) => collectScopeOf(boxesFor(visibleBoxes, account), extra),
    revealed: new Set(revealedCrossPrompts),
    fallbackAccount: sessionEmail,
  });

  const roomsOf = (rooms: readonly RoomKeyStr[]): CollectRoom[] => rooms.flatMap(room => {
    try {
      const { accountEmail } = decodeRoomKey(room);
      return [{ room, account: accountEmail, spec: specOf(room), loaded: groupedEmails[room] || [] }];
    } catch { return []; }
  });

  // 選んだチャットのメールを集める（既読・スター・重要・ラベルは画面を変えたあとにこれで残りを集めて Gmail へ送る）
  const collectRooms = (rooms: readonly RoomKeyStr[], extra: readonly FindBarBoxKey[]) => collectChatMail(roomsOf(rooms), deps(extra));

  // 場所の選択・確認の画面で使う収集（画面を開いたら集め、確認の画面では同じものを使う）
  const [collection, setCollection] = useState<ChatCollection | null>(null);
  const [seq, setSeq] = useState(0);
  // 対象（場所の選択で絞ったあとのチャットも）を含む、同じ場所の条件の収集
  const collectionFor = (rooms: readonly RoomKeyStr[], extra: readonly FindBarBoxKey[]): ChatCollection | null =>
    collection && collection.seq === seq && sameExtra(collection.extra, extra) && rooms.every(r => collection.rooms.includes(r)) ? collection : null;
  const startCollection = (rooms: RoomKeyStr[], extra: FindBarBoxKey[]) => {
    const mine = seq;
    setCollection({ rooms, extra, status: "loading", byRoom: new Map(), emails: [], seq: mine });
    void collectRooms(rooms, extra).then(r => {
      setCollection(prev => (prev && prev.seq === mine && prev.rooms === rooms
        ? (r.ok ? { ...prev, status: "ok", byRoom: r.byRoom, emails: r.emails } : { ...prev, status: "error" })
        : prev));
    });
  };
  // 集め終えた対象のメール（rooms のもの。アカウント×ID で1通）。集め終えていなければ null
  const collectedMail = (rooms: readonly RoomKeyStr[], extra: readonly FindBarBoxKey[]): Email[] | null => {
    const c = collectionFor(rooms, extra);
    if (!c || c.status !== "ok") return null;
    return dedupeMail(rooms.flatMap(r => c.byRoom.get(r) || []), sessionEmail);
  };
  // 操作を始めるとき（場所の選択・解除の確認を開く前）に呼ぶ。前の収集は使わない
  const resetCollection = () => { setSeq(s => s + 1); setCollection(null); };

  return { collectRooms, collectionFor, collectedMail, startCollection, resetCollection };
}
