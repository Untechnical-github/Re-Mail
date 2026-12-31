// メールの翻訳（共通設定 uiPrefs.translate。既定はオフ。README §13.21）。呼ぶ側（TalkView・EmailModal）は、設定がオンのときだけ描く。
// 訳はこのタブのメモリーにだけ置く（端末にもサーバーにも保存しない）。月の上限を超えたと分かったら、このタブではもう取りに行かない（鍵が無いのは覚えず、「再試行」で取り直せる）。
// 読み込みを妨げないよう、送るのは1件ずつで、自動の翻訳はメールの読み込み（/api/emails。lib/requestGate.ts）が流れている間は待つ
// （ただし待つのは IDLE_MAX_WAIT_MS まで。押した「翻訳」「再試行」は待たない）。2026-12-31 本人報告
import { useCallback, useEffect, useMemo, useRef, useSyncExternalStore, type MouseEvent, type ReactNode, type Ref } from "react";
import {
  alreadyInLang, countChars, nowrapRuns, planTranslation, resolveTranslateLang, MAX_TRANSLATE_CHARS, MAX_TRANSLATE_SEGMENTS,
  TRANSLATE_FAILED, TRANSLATE_MAIL_LIMIT, TRANSLATE_MONTH_LIMIT,
} from "../lib/translate";
import { gateStats } from "../lib/requestGate";

// texts は訳（元と同じ言語だったなら null＝訳を出さない）
type Entry = { status: "loading" } | { status: "done"; texts: string[] | null } | { status: "error"; message: string; retry: boolean };
const CACHE_MAX = 200;
const CONCURRENCY = 1;
const IDLE_POLL_MS = 400;
const IDLE_MAX_WAIT_MS = 5_000;
const entries = new Map<string, Entry>();
const original = new Set<string>(); // 訳したあと原文に戻したもの
const listeners = new Map<string, Set<() => void>>();
const queue: { start: () => void; manual: boolean; since: number }[] = [];
let running = 0;
let idleTimer: ReturnType<typeof setTimeout> | null = null;
let blocked: string | null = null;

const notify = (key: string) => listeners.get(key)?.forEach(l => l());
const setEntry = (key: string, e: Entry) => {
  entries.delete(key);
  entries.set(key, e);
  // 古いものから捨てる（取っている途中のものは残す）
  for (const [k, v] of entries) {
    if (entries.size <= CACHE_MAX) break;
    if (v.status !== "loading") { entries.delete(k); original.delete(k); }
  }
  notify(key);
};
const pump = () => {
  while (running < CONCURRENCY && queue.length > 0) {
    // 押したものを先に送る
    const i = Math.max(0, queue.findIndex(q => q.manual));
    const next = queue[i];
    const gate = gateStats();
    if (!next.manual && gate.running + gate.waiting > 0 && Date.now() - next.since < IDLE_MAX_WAIT_MS) {
      if (!idleTimer) idleTimer = setTimeout(() => { idleTimer = null; pump(); }, IDLE_POLL_MS);
      return;
    }
    queue.splice(i, 1);
    next.start();
  }
};

// 同じメール・同じ言語・同じ中身なら同じキー（本文を取り直して中身が変われば別のキー）
export function translationKey(id: string, lang: string, texts: readonly string[]): string {
  let h = 0x811c9dc5;
  for (const t of texts) for (let i = 0; i < t.length; i++) h = Math.imul(h ^ t.charCodeAt(i), 0x01000193);
  return `${id}\u0000${lang}\u0000${countChars(texts)}:${(h >>> 0).toString(36)}`;
}

function requestTranslation(key: string, texts: readonly string[], to: string, manual = false) {
  const cur = entries.get(key);
  if (cur && cur.status !== "error") return;
  if (blocked) { setEntry(key, { status: "error", message: blocked, retry: false }); return; }
  const plan = planTranslation(texts);
  if (plan.cores.length === 0) { setEntry(key, { status: "done", texts: null }); return; }
  // 上限を超えるメールは送らない（サーバーも同じ判定で断る）
  if (plan.cores.length > MAX_TRANSLATE_SEGMENTS || countChars(plan.cores) > MAX_TRANSLATE_CHARS) {
    setEntry(key, { status: "error", message: TRANSLATE_MAIL_LIMIT, retry: false }); return;
  }
  original.delete(key); // 翻訳を押し直したら訳を出し、ボタンは「原文」にする
  setEntry(key, { status: "loading" });
  queue.push({ manual, since: Date.now(), start: () => {
    running++;
    fetch("/api/translate", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ texts: plan.cores, to }) })
      .then(async (res): Promise<Entry> => {
        if (res.status === 429) { blocked = TRANSLATE_MONTH_LIMIT; return { status: "error", message: blocked, retry: false }; }
        if (!res.ok) return { status: "error", message: TRANSLATE_FAILED, retry: true };
        const body = (await res.json()) as { texts?: unknown; from?: unknown };
        if (!Array.isArray(body.texts) || body.texts.length !== plan.cores.length) return { status: "error", message: TRANSLATE_FAILED, retry: true };
        const from = Array.isArray(body.from) ? body.from.filter((f): f is string => typeof f === "string") : [];
        return { status: "done", texts: alreadyInLang(from, to) ? null : plan.apply(body.texts as string[]) };
      })
      .catch((): Entry => ({ status: "error", message: TRANSLATE_FAILED, retry: true }))
      .then(e => { running--; setEntry(key, e); pump(); });
  } });
  pump();
}

function useEntry(key: string): { entry: Entry | undefined; showOriginal: boolean } {
  const subscribe = useCallback((l: () => void) => {
    const set = listeners.get(key) ?? new Set();
    set.add(l); listeners.set(key, set);
    return () => { set.delete(l); if (set.size === 0) listeners.delete(key); };
  }, [key]);
  const entry = useSyncExternalStore(subscribe, () => entries.get(key), () => undefined);
  const showOriginal = useSyncExternalStore(subscribe, () => original.has(key), () => false);
  return { entry, showOriginal };
}

// 翻訳先（設定の言語。デフォルトは端末の言語）
export function useTranslateLang(pref: string | undefined): string {
  return useMemo(() => resolveTranslateLang(pref, typeof navigator === "undefined" ? [] : navigator.languages ?? [navigator.language]), [pref]);
}

// 訳を出すときは訳、原文のとき（まだ訳していない・原文に戻した・元と同じ言語）は null
export function useTranslated(key: string): string[] | null {
  const { entry, showOriginal } = useEntry(key);
  return entry?.status === "done" && entry.texts && !showOriginal ? entry.texts : null;
}

// 吹き出しの中身：訳があれば訳を、無ければ原文を children に渡す
export function Translatable({ tkey, children }: { tkey: string; children: (translated: string[] | null) => ReactNode }) {
  return <>{children(useTranslated(tkey))}</>;
}

// 翻訳の操作（inline は吹き出しの中で「もっと見る」の右に並べる形）：自動なら画面に入ったら取る（watch が false の間は取らない。本文を取る前など）、ボタンなら「翻訳」を押したら取る。
// 訳したあとは「原文」「翻訳」で切り替える。失敗は最低限の文（取り直せるものは「再試行」）
export function TranslateControl({ tkey, texts, lang, auto, watch = true, className = "", observe = true, inline = false, floating = false }: {
  tkey: string; texts: readonly string[]; lang: string; auto: boolean; watch?: boolean; className?: string; observe?: boolean; inline?: boolean; floating?: boolean;
}) {
  const { entry, showOriginal } = useEntry(tkey);
  const ref = useRef<HTMLDivElement>(null);
  const textsRef = useRef(texts);
  useEffect(() => { textsRef.current = texts; });
  useEffect(() => {
    if (!auto || !watch) return;
    if (!observe) { requestTranslation(tkey, textsRef.current, lang); return; }
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(es => {
      if (!es.some(e => e.isIntersecting)) return;
      observer.disconnect();
      requestTranslation(tkey, textsRef.current, lang);
    });
    observer.observe(el);
    return () => observer.disconnect();
  }, [auto, watch, observe, tkey, lang]);
  const toggle = (e: MouseEvent) => {
    e.stopPropagation();
    if (original.has(tkey)) original.delete(tkey); else original.add(tkey);
    notify(tkey);
  };
  if (floating) return <FloatingTranslate ref={ref} className={className} entry={entry} showOriginal={showOriginal} auto={auto} onToggle={toggle} onRun={() => requestTranslation(tkey, texts, lang, true)} />;
  const btn = inline ? "text-sm underline opacity-80" : "text-xs font-bold text-fg-3 hover:text-fg underline";
  const note = inline ? "text-sm opacity-80" : "text-xs";
  let body: ReactNode = null;
  if (entry?.status === "done") {
    if (entry.texts) body = <button type="button" className={btn} onClick={toggle}>{showOriginal ? "翻訳" : "原文"}</button>;
  } else if (entry?.status === "loading") {
    body = <span className={`${note} ${inline ? "" : "text-faint"}`}>翻訳中</span>;
  } else if (entry?.status === "error") {
    body = (
      <span className={`${note} ${inline ? "" : "text-danger-fg"}`}>
        {entry.message}
        {entry.retry && <button type="button" className={`${btn} ml-2`} onClick={(e) => { e.stopPropagation(); requestTranslation(tkey, texts, lang, true); }}>再試行</button>}
      </span>
    );
  } else if (!auto) {
    body = <button type="button" className={btn} disabled={!watch} onClick={(e) => { e.stopPropagation(); requestTranslation(tkey, texts, lang, true); }}>翻訳</button>;
  }
  // 取る前の目印は高さ1px（高さ0だと「画面に入った」と判定されないブラウザがある）
  return <div ref={ref} className={`min-h-px min-w-px max-w-full ${className}`}>{body}</div>;
}

// メールの画面の右下に浮かぶ丸いアイコンだけのボタン（文字は出さない）。訳を出している間は色付き・原文は通常・翻訳中は回る・失敗は押して取り直す
const GLOBE = <svg aria-hidden="true" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="w-5 h-5"><circle cx="12" cy="12" r="9" /><path d="M3 12h18M12 3c2.5 2.7 3.8 5.7 3.8 9s-1.3 6.3-3.8 9c-2.5-2.7-3.8-5.7-3.8-9S9.5 5.7 12 3z" /></svg>;
function FloatingTranslate({ ref, className, entry, showOriginal, auto, onToggle, onRun }: {
  ref: Ref<HTMLDivElement>; className: string; entry: Entry | undefined; showOriginal: boolean; auto: boolean; onToggle: (e: MouseEvent) => void; onRun: () => void;
}) {
  const base = "pointer-events-auto inline-flex items-center justify-center w-10 h-10 pointer-coarse:w-tap pointer-coarse:h-tap rounded-full border border-line bg-glass backdrop-blur-md shadow-pop transition disabled:opacity-40";
  let button: ReactNode = null;
  let note: string | null = null;
  const run = (e: MouseEvent) => { e.stopPropagation(); onRun(); };
  if (entry?.status === "done") {
    if (entry.texts) button = <button type="button" aria-label={showOriginal ? "翻訳" : "原文"} aria-pressed={!showOriginal} onClick={onToggle} className={`${base} ${showOriginal ? "text-muted hover:text-fg" : "text-primary border-primary"}`}>{GLOBE}</button>;
  } else if (entry?.status === "loading") {
    button = <span role="status" aria-label="翻訳中" className={`${base} text-primary`}><span className="w-4 h-4 border-2 border-line-strong border-t-primary rounded-full animate-spin" /></span>;
  } else if (entry?.status === "error") {
    note = entry.message;
    button = entry.retry
      ? <button type="button" aria-label="再試行" onClick={run} className={`${base} text-danger-fg`}>{GLOBE}</button>
      : <span className={`${base} text-danger-fg`}>{GLOBE}</span>;
  } else if (!auto) {
    button = <button type="button" aria-label="翻訳" onClick={run} className={`${base} text-muted hover:text-fg`}>{GLOBE}</button>;
  }
  // 取る前の目印は高さ1px（高さ0だと「画面に入った」と判定されないブラウザがある）
  return (
    <div ref={ref} className={`pointer-events-none min-h-px min-w-px flex flex-col items-end gap-1 ${className}`}>
      {note && <span className="pointer-events-auto text-xs text-danger-fg bg-glass backdrop-blur-md rounded px-2 py-0.5">{note}</span>}
      {button}
    </div>
  );
}

// HTML メールの本文の文字（見た目を保つため、タグ・属性・URL はそのままにして文字だけを訳す）。スクリプト・スタイル・コードの中は訳さない
const SKIP_TAGS = new Set(["SCRIPT", "STYLE", "NOSCRIPT", "TEMPLATE", "TEXTAREA", "CODE"]);
function textNodesOf(doc: Document): Text[] {
  const out: Text[] = [];
  if (!doc.body) return out;
  const walker = doc.createTreeWalker(doc.body, NodeFilter.SHOW_TEXT, {
    acceptNode: (n) => {
      for (let p = n.parentElement; p; p = p.parentElement) if (SKIP_TAGS.has(p.tagName)) return NodeFilter.FILTER_REJECT;
      return NodeFilter.FILTER_ACCEPT;
    },
  });
  for (let n = walker.nextNode(); n; n = walker.nextNode()) out.push(n as Text);
  return out;
}
const parseHtml = (html: string) => new DOMParser().parseFromString(html, "text/html");

// HTML の本文の、訳す文字の並び（DOMParser の document ではスクリプトは動かない・読み込みもしない）
export function htmlTexts(html: string): string[] {
  return textNodesOf(parseHtml(html)).map(n => n.data);
}

// 訳した文字を HTML の本文に戻す（文字の数が合わなければ元の HTML のまま）。
// 訳で文字が長くなっても、数字・時刻・日付は途中で改行させない（white-space: nowrap のまとまりにする。訳を省いて乱れを抑えることはしない）
export function applyHtmlTexts(html: string, texts: readonly string[]): string {
  const doc = parseHtml(html);
  const nodes = textNodesOf(doc);
  if (nodes.length !== texts.length) return html;
  nodes.forEach((n, i) => {
    if (n.data === texts[i]) return;
    const runs = nowrapRuns(texts[i]);
    if (!runs.some(r => r.nowrap)) { n.data = texts[i]; return; }
    const frag = doc.createDocumentFragment();
    for (const r of runs) {
      if (!r.nowrap) { frag.append(r.text); continue; }
      const span = doc.createElement("span");
      span.style.whiteSpace = "nowrap";
      span.textContent = r.text;
      frag.append(span);
    }
    n.replaceWith(frag);
  });
  return `<!DOCTYPE html>${doc.documentElement.outerHTML}`;
}
