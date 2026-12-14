// メールの吹き出しの下に出すリンクプレビュー（README §13.18）。呼ぶ側（TalkView）は、共通設定がオンのときだけ描く。
// 画面に入ったものから順に取り、結果はこのタブのメモリーにだけ置く（端末に保存しない）。失敗は黙って何も出さない
import { useEffect, useMemo, useRef, useState } from "react";
import { previewCandidates, type LinkPreview } from "../lib/linkPreview";
import type { Email } from "../types/email";

const CACHE_MAX = 100;
const CONCURRENCY = 2;
type Entry = { promise: Promise<LinkPreview | null>; watchers: Set<() => boolean> };
const cache = new Map<string, Entry>();
const queue: (() => void)[] = [];
let running = 0;

function pump() {
  while (running < CONCURRENCY && queue.length > 0) queue.shift()!();
}

function load(url: string, alive: () => boolean): Promise<LinkPreview | null> {
  const found = cache.get(url);
  if (found) { found.watchers.add(alive); return found.promise; }
  const watchers = new Set([alive]);
  const promise = new Promise<LinkPreview | null>(resolve => {
    queue.push(() => {
      // 順番が来たときに、もう誰も見ていなければ取りに行かない（チャットを移った・設定をオフにした）
      if (![...watchers].some(w => w())) { cache.delete(url); resolve(null); return; }
      running++;
      fetch("/api/link-preview", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ url }) })
        .then(async res => {
          if (!res.ok) { cache.delete(url); return null; }
          return ((await res.json()) as { preview: LinkPreview | null }).preview;
        })
        .catch(() => { cache.delete(url); return null; })
        .then(preview => { running--; resolve(preview); pump(); });
    });
  });
  cache.set(url, { promise, watchers });
  if (cache.size > CACHE_MAX) cache.delete(cache.keys().next().value!);
  pump();
  return promise;
}

function PreviewCard({ url }: { url: string }) {
  const [preview, setPreview] = useState<LinkPreview | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    let mounted = true;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(e => e.isIntersecting)) return;
      observer.disconnect();
      void load(url, () => mounted).then(p => { if (mounted) setPreview(p); });
    });
    observer.observe(el);
    return () => { mounted = false; observer.disconnect(); };
  }, [url]);
  return (
    // 取る前の目印は高さ1px（高さ0だと「画面に入った」と判定されないブラウザがある）
    <div ref={ref} className="min-h-px min-w-px max-w-full">
      {preview && (
        <a href={url} target="_blank" rel="noopener noreferrer" onClick={e => e.stopPropagation()}
          className="flex gap-3 w-80 max-w-full mt-2 p-3 rounded-lg bg-[#2B2D31] border-l-4 border-[#5865F2] hover:bg-[#35373C] transition">
          <span className="flex-1 min-w-0 block">
            <span className="block text-[11px] text-gray-400 truncate">{preview.host}</span>
            <span className="text-sm font-bold text-gray-200 line-clamp-2 break-words">{preview.title}</span>
            {preview.description && <span className="text-xs text-gray-400 line-clamp-2 break-words">{preview.description}</span>}
          </span>
          {preview.image && (
            // eslint-disable-next-line @next/next/no-img-element -- サーバーが取った data: の画像。next/image は使えない
            <img src={preview.image} alt="" className="w-16 h-16 rounded object-cover flex-shrink-0" />
          )}
        </a>
      )}
    </div>
  );
}

export function LinkPreviews({ email }: { email: Email }) {
  // 本文をまだ取っていないメール（partial）と、迷惑メール・ゴミ箱は取りに行かない
  const skip = !!email.partial || !!email.labelIds?.some(l => l === "SPAM" || l === "TRASH");
  const urls = useMemo(() => (skip ? [] : previewCandidates(email.body, email.htmlLinks)), [skip, email.body, email.htmlLinks]);
  if (urls.length === 0) return null;
  return (
    <div className="flex flex-col max-w-full mx-1">
      {urls.map(url => <PreviewCard key={url} url={url} />)}
    </div>
  );
}
