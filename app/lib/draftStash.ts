// 転送で入れ替えた書きかけ（チャットごとに端末に置く。2026-12-31 本人指示。README §10.5）。
// 転送を入れるチャットにもともとの入力があれば、同期のオン・オフにかかわらずここへ退かす。転送を送った・転送の入力を消したら、
// 一番新しいものを入力欄に戻す。転送を送らずに離れたら、次にそのチャットを開いたときに「下書きを選択」に並べる。
// Gmail の下書きとつながっていた入力は、つながり（gmail）ごと退かす（戻したらその下書きをそのまま書き換える。二重にしない）。
// 中身の置き場所は drafts.ts（端末の下書きと同じくアカウント別・ログアウトで消える）。ここは形と並べ方だけ
import type { ComposeDraft } from "./drafts";
import { composeBodyText } from "./composeHtml";
import { outgoingReplySubject } from "./replyCompose";

// 1つのチャットに退かしておける数（超えたら転送を入れずに伝える。黙って古いものを捨てない）
export const STASH_LIMIT = 10;

// forwarding（1件）：退かしたとき、その入力も転送で入れた内容だった（戻したあと、それを送った・消したら次のものを戻す）
export type StashEntry = { id: string; draft: ComposeDraft; forwarding?: boolean };
// forwarding：入力欄が転送で入れた内容のまま（送った・消したら一番新しいものを戻す）
export type StashState = { entries: StashEntry[]; forwarding: boolean };
export const EMPTY_STASH: StashState = { entries: [], forwarding: false };

// 「下書きを選択」・チャットの行の下書きの数に使う1件（中身は持たない）
export type StashItem = { id: string; draftId: string | null; subject: string; snippet: string; to: string | null; date: number };
export type StashView = { items: StashItem[]; forwarding: boolean };

const ID_RE = /^stash_[0-9a-z]{1,24}$/;
export const newStashId = (rand: () => string): string => `stash_${rand().replace(/[^0-9a-z]/g, "").slice(0, 24) || "0"}`;
export const isStashId = (key: string): boolean => ID_RE.test(key);

// 今の入力を退かす（forwarding：このあと入力欄に転送の内容を入れる）。上限を超えるなら null（呼び出し側で伝える）
export function pushStash(s: StashState, entry: Omit<StashEntry, "forwarding">, forwarding: boolean, limit = STASH_LIMIT): StashState | null {
  if (s.entries.length >= limit) return null;
  return { entries: [...s.entries, { ...entry, ...(s.forwarding ? { forwarding: true } : {}) }], forwarding };
}

// 入力欄に戻すものを取り出す（id を省くと一番新しいもの）。入力欄は取り出したものになるので、forwarding はそれが転送の内容だったかで決める
export function takeStash(s: StashState, id?: string): { entry: StashEntry | null; rest: StashState } {
  const i = id === undefined ? s.entries.length - 1 : s.entries.findIndex(e => e.id === id);
  if (i < 0) return { entry: null, rest: s };
  const entries = s.entries.filter((_, k) => k !== i);
  return { entry: s.entries[i], rest: { entries, forwarding: !!s.entries[i].forwarding && entries.length > 0 } };
}

// 「下書きを選択」で消す（入力欄はそのまま）
export function dropStash(s: StashState, id: string): StashState {
  const entries = s.entries.filter(e => e.id !== id);
  return { entries, forwarding: s.forwarding && entries.length > 0 };
}

// 端末から読んだ値の形を確かめる（壊れた分・上限を超えた分は捨てる）。readDraft は drafts.ts の下書きの読み戻し
export function readStash(v: unknown, readDraft: (d: unknown) => ComposeDraft | null): StashState {
  if (!v || typeof v !== "object") return EMPTY_STASH;
  const o = v as { entries?: unknown; forwarding?: unknown };
  const entries: StashEntry[] = [];
  for (const e of Array.isArray(o.entries) ? o.entries.slice(0, STASH_LIMIT) : []) {
    const id = e && typeof e === "object" ? (e as { id?: unknown }).id : null;
    const draft = e && typeof e === "object" ? readDraft((e as { draft?: unknown }).draft) : null;
    const fwd = e && typeof e === "object" && (e as { forwarding?: unknown }).forwarding === true;
    if (typeof id === "string" && ID_RE.test(id) && draft) entries.push({ id, draft, ...(fwd ? { forwarding: true } : {}) });
  }
  return { entries, forwarding: o.forwarding === true && entries.length > 0 };
}

// 一覧に出す形（件名は送るときと同じ。返信は返信元から作る「Re: …」）
export function stashItemOf(e: StashEntry): StashItem {
  const d = e.draft;
  return {
    id: e.id,
    draftId: d.gmail?.draftId || null,
    subject: d.replyToMessage ? outgoingReplySubject(d.subject, d.replyToMessage.subject) : d.subject,
    snippet: composeBodyText(d.html).replace(/\s+/g, " ").trim().slice(0, 60),
    to: d.recipients?.[0]?.address || null,
    date: d.updatedAt,
  };
}

// 退かした入力がつながっている Gmail の下書き（Gmail から読んだ「ほかの下書き」と二重に並べない・入力欄に入れない）
export function stashedDraftIds(snapshot: Readonly<Record<string, StashView>>): Set<string> {
  const ids = new Set<string>();
  for (const v of Object.values(snapshot)) for (const it of v.items) if (it.draftId) ids.add(it.draftId);
  return ids;
}
