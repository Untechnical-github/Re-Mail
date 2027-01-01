"use client";

import React, { useEffect, useRef, useState } from "react";
import { isActionBoxRestricted, getFindBarBoxKey } from "../lib/filterMatch";
import type { MailAppHook } from "../hooks/useMailApp";
import type { Email } from "../types/email";
import type { RoomKeyStr } from "../lib/roomKey";
import { shouldShowActionBar } from "../lib/accountTabs";
import { actionBarTabState } from "../lib/chatListUi";
import { allStarred, allImportant, bulkCount, bulkTargets } from "../lib/searchSelection";
import { isReadSyncOn } from "../lib/readSync";
import { hasUnsubscribe } from "../lib/unsubscribe";
import { UnsubscribeButton } from "./Unsubscribe";
import { Toast } from "./kit";
import { isSelectAllKey, isTextEntryTarget } from "../lib/shortcutKeys";
import { canForward } from "../lib/replyCompose";

// field/matchCountBefore/activeField/activeIndex は、メッセージ画面の検索バーで
// 「今対象として表示されている一致箇所」だけをオレンジにするための仕組み。
// matchCountBefore はこの text より前（同じfield内の前のセグメント）に何件既に一致があったかを表し、
// 各 <mark> のグローバルな出現番号 = matchCountBefore + このtext内でのローカルな出現番号 で判定する
export const HighlightText = ({ text, highlight, field, matchCountBefore = 0, activeField, activeIndex }: {
  text: string;
  highlight: string;
  field?: "subject" | "body";
  matchCountBefore?: number;
  activeField?: "subject" | "body";
  activeIndex?: number;
}) => {
  if (!highlight) return <>{text}</>;
  // 検索語は利用者が入力した文字列なので、正規表現の記号として解釈させない
  // （「(」1文字で例外になり画面が真っ白になる・「(a+)+$」のような語で固まるのを防ぐ）
  const escaped = highlight.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, 'gi'));
  let localMatchIdx = 0;
  return (
    <>
      {parts.map((part, i) => {
        if (part.toLowerCase() !== highlight.toLowerCase()) return part;
        const globalIdx = matchCountBefore + localMatchIdx;
        localMatchIdx++;
        const isActive = field !== undefined && activeField === field && activeIndex === globalIdx;
        return (
          <mark
            key={i}
            data-field={field}
            data-match-index={globalIdx}
            data-find-active={isActive ? "true" : undefined}
            className={isActive ? "bg-highlight-active text-black font-bold px-0.5 rounded-sm" : "bg-highlight text-black font-bold px-0.5 rounded-sm"}
          >
            {part}
          </mark>
        );
      })}
    </>
  );
};

// text内でhighlightが大文字小文字区別なく出現する回数を数える（BodyWithLinksでのセグメントごとの件数集計用）
function countHighlightOccurrences(text: string, highlight: string): number {
  if (!highlight) return 0;
  const lower = text.toLowerCase();
  const kw = highlight.toLowerCase();
  let count = 0;
  let pos = 0;
  while (true) {
    const idx = lower.indexOf(kw, pos);
    if (idx === -1) break;
    count++;
    pos = idx + kw.length;
  }
  return count;
}

export function BodyWithLinks({ text, highlight, htmlLinks, field, activeField, activeIndex }: {
  text: string;
  highlight?: string;
  htmlLinks?: Array<{ text: string; href: string }>;
  field?: "subject" | "body";
  activeField?: "subject" | "body";
  activeIndex?: number;
}) {

  const src = text || "";

  // クリック可能な範囲を収集
  type Range =
    | { kind: "url"; start: number; end: number; rawEnd: number; url: string; trailing: string }
    | { kind: "html"; start: number; end: number; href: string; linkText: string };

  const ranges: Range[] = [];

  // 生URLの範囲を収集
  const urlRe = /https?:\/\/[^\s<>"]+/g;
  let um: RegExpExecArray | null;
  while ((um = urlRe.exec(src)) !== null) {
    const url = um[0].replace(/[.,;:!?)\]>'"。、，；：！？）]+$/, "");
    if (url) {
      ranges.push({ kind: "url", start: um.index, end: um.index + url.length, rawEnd: um.index + um[0].length, url, trailing: um[0].slice(url.length) });
    }
  }

  // HTML リンクの範囲を収集（既存範囲と重複しない最初の出現箇所）
  if (htmlLinks?.length) {
    const isUsed = (s: number, e: number) =>
      ranges.some(r => r.start < e && (r.kind === "url" ? r.rawEnd : r.end) > s);
    for (const { text: lt, href } of htmlLinks) {
      if (!lt) continue;
      let from = 0;
      while (from < src.length) {
        const idx = src.indexOf(lt, from);
        if (idx === -1) break;
        const end = idx + lt.length;
        if (!isUsed(idx, end)) {
          ranges.push({ kind: "html", start: idx, end, href, linkText: lt });
          break;
        }
        from = idx + 1;
      }
    }
  }

  ranges.sort((a, b) => a.start - b.start);

  const parts: React.ReactNode[] = [];
  let lastIdx = 0;
  // 分割された各セグメントより前に既に何件一致したかを追跡する（オレンジ表示位置の判定用）
  let matchesSoFar = 0;

  for (const r of ranges) {
    if (r.start < lastIdx) continue;
    if (r.start > lastIdx) {
      const seg = src.slice(lastIdx, r.start);
      parts.push(highlight ? <HighlightText key={`t-${lastIdx}`} text={seg} highlight={highlight} field={field} matchCountBefore={matchesSoFar} activeField={activeField} activeIndex={activeIndex} /> : seg);
      if (highlight) matchesSoFar += countHighlightOccurrences(seg, highlight);
    }
    if (r.kind === "url") {
      const url = r.url;
      parts.push(
        <a key={`u-${r.start}`} href={url} target="_blank" rel="noopener noreferrer"
          className="text-primary underline underline-offset-2 hover:text-primary-strong break-all"
          onClick={(e) => e.stopPropagation()}
        >
          {highlight ? <HighlightText text={url} highlight={highlight} field={field} matchCountBefore={matchesSoFar} activeField={activeField} activeIndex={activeIndex} /> : url}
        </a>
      );
      if (highlight) matchesSoFar += countHighlightOccurrences(url, highlight);
      if (r.trailing) parts.push(r.trailing);
      lastIdx = r.rawEnd;
    } else {
      // HTMLリンク: 下線+クリック
      parts.push(
        <a key={`h-${r.start}`} href={r.href} target="_blank" rel="noopener noreferrer"
          className="text-primary underline underline-offset-2 hover:text-primary-strong"
          onClick={(e) => e.stopPropagation()}
        >
          {highlight ? <HighlightText text={r.linkText} highlight={highlight} field={field} matchCountBefore={matchesSoFar} activeField={activeField} activeIndex={activeIndex} /> : r.linkText}
        </a>
      );
      if (highlight) matchesSoFar += countHighlightOccurrences(r.linkText, highlight);
      lastIdx = r.end;
    }
  }

  if (lastIdx < src.length) {
    const remaining = src.slice(lastIdx);
    parts.push(highlight ? <HighlightText key="t-tail" text={remaining} highlight={highlight} field={field} matchCountBefore={matchesSoFar} activeField={activeField} activeIndex={activeIndex} /> : remaining);
  }

  return (
    <>
      {parts}
    </>
  );
}

// 絵文字はOS/フォントによって見た目が大きく異なる（Windows/Mac/Androidで別デザインになる）ため、
// ピン留め・添付ファイル関連のアイコンは既存の設定/フィルターボタンと同じ単色SVGに統一する

export function PinIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M12 2C8.13 2 5 5.13 5 9c0 5.25 7 13 7 13s7-7.75 7-13c0-3.87-3.13-7-7-7zm0 9.5c-1.38 0-2.5-1.12-2.5-2.5s1.12-2.5 2.5-2.5 2.5 1.12 2.5 2.5-1.12 2.5-2.5 2.5z" />
    </svg>
  );
}

// 人（予定カードのゲスト）。単色 fill
export function PersonIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M12 12c2.21 0 4-1.79 4-4s-1.79-4-4-4-4 1.79-4 4 1.79 4 4 4zm0 2c-2.67 0-8 1.34-8 4v2h16v-2c0-2.66-5.33-4-8-4z" />
    </svg>
  );
}

// カレンダー（予定カードの重複する予定）。単色 fill
export function CalendarIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className} aria-hidden="true">
      <path d="M19 4h-1V2h-2v2H8V2H6v2H5a2 2 0 0 0-2 2v14a2 2 0 0 0 2 2h14a2 2 0 0 0 2-2V6a2 2 0 0 0-2-2zm0 16H5V10h14v10zM5 8V6h14v2H5z" />
    </svg>
  );
}

// スター（Gmail のスターと同じ星。付いているときは塗りつぶし）
export function StarIcon({ className = "w-4 h-4", filled = true }: { className?: string; filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth={filled ? 0 : 2} strokeLinejoin="round" className={className}>
      <path d="M12 2.5l2.9 6.1 6.6.9-4.8 4.6 1.2 6.6L12 17.5l-5.9 3.2 1.2-6.6-4.8-4.6 6.6-.9L12 2.5z" />
    </svg>
  );
}

// 重要マーク（Gmail の重要マークと同じ、右向きの札の形）
export function ImportantIcon({ className = "w-4 h-4", filled = true }: { className?: string; filled?: boolean }) {
  return (
    <svg viewBox="0 0 24 24" fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth={filled ? 0 : 2} strokeLinejoin="round" className={className}>
      <path d="M3 6h12.5l5.5 6-5.5 6H3l4.5-6L3 6z" />
    </svg>
  );
}

// ラベル（札の形）
export function LabelIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M4 7a2 2 0 0 1 2-2h9.5a2 2 0 0 1 1.6.8L21 12l-3.9 6.2a2 2 0 0 1-1.6.8H6a2 2 0 0 1-2-2V7z" />
    </svg>
  );
}

export function PaperclipIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M16.5 6v11.5c0 2.21-1.79 4-4 4s-4-1.79-4-4V5c0-1.38 1.12-2.5 2.5-2.5s2.5 1.12 2.5 2.5v10.5c0 .55-.45 1-1 1s-1-.45-1-1V6H10v9.5c0 1.38 1.12 2.5 2.5 2.5s2.5-1.12 2.5-2.5V5c0-2.21-1.79-4-4-4S7 2.79 7 5v12.5c0 3.31 2.69 6 6 6s6-2.69 6-6V6h-2.5z" />
    </svg>
  );
}

export function WarningIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M1 21h22L12 2 1 21zm12-3h-2v-2h2v2zm0-4h-2v-4h2v4z" />
    </svg>
  );
}

function ImageFileIcon({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M21 19V5c0-1.1-.9-2-2-2H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2zM8.5 13.5l2.5 3.01L14.5 12l4.5 6H5l3.5-4.5z" />
    </svg>
  );
}

function AudioFileIcon({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M12 3v10.55c-.59-.34-1.27-.55-2-.55-2.21 0-4 1.79-4 4s1.79 4 4 4 4-1.79 4-4V7h4V3h-6z" />
    </svg>
  );
}

function VideoFileIcon({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M12 2C6.48 2 2 6.48 2 12s4.48 10 10 10 10-4.48 10-10S17.52 2 12 2zm-2 14.5v-9l6 4.5-6 4.5z" />
    </svg>
  );
}

function GenericFileIcon({ className }: { className: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M6 2c-1.1 0-1.99.9-1.99 2L4 20c0 1.1.89 2 1.99 2H18c1.1 0 2-.9 2-2V8l-6-6H6zm7 7V3.5L18.5 9H13z" />
    </svg>
  );
}

export function getFileIcon(mimeType: string, className: string = "w-5 h-5"): React.ReactNode {
  if (mimeType.startsWith('image/')) return <ImageFileIcon className={className} />;
  if (mimeType.startsWith('audio/')) return <AudioFileIcon className={className} />;
  if (mimeType.startsWith('video/')) return <VideoFileIcon className={className} />;
  return <GenericFileIcon className={className} />;
}

// アクションバー・ボックスフィルター・送信ボタン用のアイコン一式（設定でON/OFFできる「文字→アイコン」表示切替用）。
// 既存のPinIcon等と同じく単色fillのSVGで統一する

export function SelectAllIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M19 3H5c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm-9 14l-5-5 1.41-1.41L10 14.17l7.59-7.59L19 8l-9 9z" />
    </svg>
  );
}

export function CloseIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M19 6.41L17.59 5 12 10.59 6.41 5 5 6.41 10.59 12 5 17.59 6.41 19 12 13.41 17.59 19 19 17.59 13.41 12z" />
    </svg>
  );
}

export function PlusIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M19 13H13v6h-2v-6H5v-2h6V5h2v6h6v2z" />
    </svg>
  );
}

export function EditIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M3 17.25V21h3.75L17.81 9.94l-3.75-3.75L3 17.25zM20.71 7.04c.39-.39.39-1.02 0-1.41l-2.34-2.34c-.39-.39-1.02-.39-1.41 0l-1.83 1.83 3.75 3.75 1.83-1.83z" />
    </svg>
  );
}

// 名前の変更：角丸の枠の中に「A」、右側に枠へ重なるテキストカーソル（Iビーム）。単色（currentColor）。編集の EditIcon とは別
export function RenameIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="3.2 3.2 17.6 17.6" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinejoin="round" strokeLinecap="round" className={className}>
      <rect x="4" y="6" width="16" height="12" rx="3" />
      <path d="M6.7 15.5L9.9 8.8l3.2 6.7M7.9 13.2h4" />
      <path d="M15.8 4v16M14.2 4h3.2M14.2 20h3.2" />
    </svg>
  );
}

export function CopyIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M16 1H4c-1.1 0-2 .9-2 2v14h2V3h12V1zm3 4H8c-1.1 0-2 .9-2 2v14c0 1.1.9 2 2 2h11c1.1 0 2-.9 2-2V7c0-1.1-.9-2-2-2zm0 16H8V7h11v14z" />
    </svg>
  );
}

export function PrintIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M19 8H5c-1.66 0-3 1.34-3 3v6h4v4h12v-4h4v-6c0-1.66-1.34-3-3-3zm-3 11H8v-5h8v5zm3-7c-.55 0-1-.45-1-1s.45-1 1-1 1 .45 1 1-.45 1-1 1zM18 3H6v4h12V3z" />
    </svg>
  );
}

export function FolderIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M20 20a2 2 0 0 0 2-2V8a2 2 0 0 0-2-2h-7.9a2 2 0 0 1-1.7-.9l-.8-1.2A2 2 0 0 0 7.9 3H4a2 2 0 0 0-2 2v13a2 2 0 0 0 2 2z" />
      <path d="M8 13h8M13 10l3 3-3 3" />
    </svg>
  );
}

export function TrashIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M6 19c0 1.1.9 2 2 2h8c1.1 0 2-.9 2-2V7H6v12zM19 4h-3.5l-1-1h-5l-1 1H5v2h14V4z" />
    </svg>
  );
}

// 右向きに曲がる矢印（転送、↪の形）。丸みのある線
export function ForwardArrowIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M15 14l5-5-5-5M20 9H10a6 6 0 0 0 0 12h3" />
    </svg>
  );
}

// 左向きに曲がる矢印（返信・リプライ、↩の形）。ForwardArrowIconの左右反転版
export function ReplyArrowIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2} strokeLinecap="round" strokeLinejoin="round" className={className}>
      <path d="M9 14L4 9l5-5M4 9h10a6 6 0 0 1 0 12h-3" />
    </svg>
  );
}

// 既読（開いた封筒）
export function ReadIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M12 2 3 7.5V20a1 1 0 0 0 1 1h16a1 1 0 0 0 1-1V7.5L12 2zm0 2.3 6.7 4.1L12 12.6 5.3 8.4 12 4.3zM5 19v-8.4l6.5 4a1 1 0 0 0 1 0l6.5-4V19H5z" />
    </svg>
  );
}

export function InboxIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M19 3H4.99c-1.11 0-1.98.9-1.98 2L3 19c0 1.1.89 2 1.99 2H19c1.1 0 2-.9 2-2V5c0-1.1-.9-2-2-2zm0 12h-4c0 1.66-1.35 3-3 3s-3-1.34-3-3H4.99V5H19v10z" />
    </svg>
  );
}

export function ArchiveIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M20.54 5.23l-1.39-1.68C18.88 3.21 18.47 3 18 3H6c-.47 0-.88.21-1.16.55L3.46 5.23C3.17 5.57 3 6.02 3 6.5V19c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V6.5c0-.48-.17-.93-.46-1.27zM6.24 5h11.52l.81.97H5.44l.8-.97zM5 19V8h14v11H5zm8.45-9h-2.9v3H8l4 4 4-4h-2.55z" />
    </svg>
  );
}

// アーカイブ解除（箱から上へ出す矢印。ArchiveIcon の矢印を逆向きにしたもの。2026-12-17）
export function UnarchiveIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M20.54 5.23l-1.39-1.68C18.88 3.21 18.47 3 18 3H6c-.47 0-.88.21-1.16.55L3.46 5.23C3.17 5.57 3 6.02 3 6.5V19c0 1.1.9 2 2 2h14c1.1 0 2-.9 2-2V6.5c0-.48-.17-.93-.46-1.27zM6.24 5h11.52l.81.97H5.44l.8-.97zM5 19V8h14v11H5zm7-9l4 4h-2.55v3h-2.9v-3H8z" />
    </svg>
  );
}

export function SendIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="currentColor" className={className}>
      <path d="M2.01 21L23 12 2.01 3 2 10l15 2-15 2z" />
    </svg>
  );
}

// 配信停止（封筒に斜線）
export function UnsubscribeIcon({ className = "w-4 h-4" }: { className?: string }) {
  return (
    <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className={className}>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 7l9 6 9-6" />
      <path d="M4 20L20 4" />
    </svg>
  );
}

export function formatFileSize(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  if (bytes < 1048576) return `${(bytes / 1024).toFixed(1)} KB`;
  return `${(bytes / 1048576).toFixed(1)} MB`;
}

// アクションバーの部品（一覧・トーク・検索結果で共通。2026-12-15 に検索も同じ部品にし、ボタンを大きくした）。
// ボタンはアイコン（24px）の下に名前（12px）を出し、タッチ端末では高さ64px（それ以外は56px）。はみ出す分は横にスクロールする。
// 幅は名前の長さに合わせる（flex-auto＝中身の幅を基準に広がる。最小60px）。等分（flex-1）にすると
// 「アーカイブ解除」のような長い名前がボタンからはみ出して左右のボタンと重なる（2026-12-17）
export const ACTION_BAR_ICON = "w-6 h-6";
export const ACTION_BAR_BTN_BASE = "flex-auto shrink-0 min-w-[60px] min-h-14 pointer-coarse:min-h-16 px-2 rounded-xl text-xs font-bold transition active:scale-[0.97]";
export const ACTION_BAR_PLAIN = "bg-transparent text-fg-3 hover:bg-hover hover:text-fg";
// 重ねるバーの外枠（cover＝親の上にぴったり、float＝親の下端から下へ）。横スクロールは中の行（ACTION_BAR_ROW）だけがする。
// 「n件選択中」は横スクロールしない外枠に置くので、ボタンを横に送っても中央に固定される（2026-12-16）
export const ACTION_BAR_COVER = "absolute inset-0 z-20 border-b border-line bg-surface cursor-default";
export const ACTION_BAR_FLOAT = "absolute top-0 inset-x-0 z-20 border-b border-line bg-surface shadow-md cursor-default";
// バーの中のボタン行（はみ出す分は横にスクロールする）。「n件選択中」の分の余白を下に取る
export const ACTION_BAR_ROW = "flex h-full flex-nowrap items-center overflow-x-auto px-2 pb-4 gap-0.5 [scrollbar-width:none]";
// 「n件選択中」：アクションバーのアイコンの下・中央固定（一覧・トーク・検索結果で共通。場所を取らず、バーの高さを変えない）
export function SelectedCountLabel({ n }: { n: number }) {
  return <div className="absolute bottom-1 inset-x-0 text-center text-[10px] leading-[11px] font-bold text-primary pointer-events-none">{n}件選択中</div>;
}
// アクションバーの外枠＋横スクロールするボタン行＋中央固定の「n件選択中」（一覧・トーク・検索結果で共通）
export function ActionBarShell({ className, rowClassName, count, onClick, children }: {
  className: string; rowClassName?: string; count?: number; onClick?: (e: React.MouseEvent) => void; children: React.ReactNode;
}) {
  return (
    <div className={className} onClick={onClick}>
      <div className={rowClassName ?? ACTION_BAR_ROW}>{children}</div>
      {count !== undefined && count > 0 && <SelectedCountLabel n={count} />}
    </div>
  );
}
export function ActionBarButton({ label, icon, plain, disabled, onClick }: {
  label: string; icon: React.ReactNode; count?: number; plain?: boolean; disabled?: boolean; onClick: () => void;
}) {
  const tone = disabled ? "opacity-30 pointer-events-none" : plain ? ACTION_BAR_PLAIN : "text-fg-2 hover:bg-hover hover:text-fg";
  return (
    <button type="button" onClick={onClick} disabled={disabled} className={`${ACTION_BAR_BTN_BASE} ${tone}`}>
      <span className="flex flex-col items-center justify-center gap-0.5" title={label}>
        {icon}
        <span className="leading-tight whitespace-nowrap">{label}</span>
      </span>
    </button>
  );
}

// メッセージの本文をコピーする（アクションバーの「コピー」と、トークの吹き出しの長押しメニューで同じ）。
// 本文をまだ取っていない（冒頭だけの）メールは、本文を取ってからコピーする（冒頭だけをコピーしない）。コピーできたら true
// 本文を取れなかったときはトーストの「再試行」でもう一度コピーする（コピーできたら onCopied）
export async function copyMessageBody(app: MailAppHook, msg: Email, onCopied?: () => void): Promise<boolean> {
  let text = msg.body || "";
  if (msg.partial) {
    const { loaded } = await app.actions.loadBodies([msg], { force: true });
    if (!loaded[0]) {
      app.actions.showErrorToast("コピーに失敗しました", () => { void copyMessageBody(app, msg, onCopied).then(ok => { if (ok) onCopied?.(); }); });
      return false;
    }
    text = loaded[0].body || "";
  }
  return navigator.clipboard.writeText(text).then(() => true, () => false);
}

// overlay：場所を取らずに重ねて出す（選択モードに入っても下の内容の位置が動かない。ボタンは1行で横にスクロールする）。
// "cover"＝親（position: relative）の上にぴったり重ねる（一覧ではアドレスタブ・種類タブの2行の上）
// "float"＝親（高さ0の position: relative の枠）の下端から下へ重ねる（トークではヘッダーの下。メッセージが動かない）
export function ActionBar({ app, isChat, overlay }: { app: MailAppHook, isChat: boolean, overlay?: "cover" | "float" }) {
  const modePrefix = isChat ? "chat" : "msg";
  const { selectionMode, selectedIds } = app.state;
  const { handleMenuBarClick, setModal, setSelectedIds, setRenameInput,
          chooseReplyTarget, setComposeActive, safeBack, enterSelectionMode } = app.actions;

  const [showCopiedToast, setShowCopiedToast] = useState(false);

  const isAnySelection = selectionMode === `${modePrefix}_select`;
  const hasItems = selectedIds.length > 0;

  // チャットのピン留め・アーカイブは制限なし。メッセージは場所で決まる
  const isActionRestrictedForAll = (action: string): boolean => {
    if (!hasItems) return false;
    return selectedIds.every((id: string) => {
      if (isChat) {
        // 削除・移動も、読み込み済みのメールだけでは対象の有無を決められない（読み込んでいないものがありうる）のでグレーアウトしない。
        // 対象が無いことは場所の選択の画面の収集結果で示す（2026-12-29 本人指示）
        return false;
      } else {
        // 開いているチャットのアカウントの写しで判定する（連携アカウントどうしで同じ ID のメールがあり、ID だけだとほかのアカウントの写しを見る）
        const msg = app.actions.messageCopy(id);
        if (!msg) return true;
        // 場所ごとの決まりは filterMatch.ts の isActionBoxRestricted（場所は getFindBarBoxKey。ゴミ箱にある送ったメールはゴミ箱として受信箱へ戻せる）。
        // スターはどの場所のメールにも付けられる（純正 Gmail と同じ）。アーカイブはアーカイブ済み、削除はゴミ箱、移動は送信済みのメールには使えない（送信済みのアーカイブ・削除は 2026-12-14 から使える）
        // アーカイブタブでは「アーカイブ解除」になるので、アーカイブ済みのメールでも押せる（2026-12-17）
        if (action === "archive" && app.state.activeChatTab === "archive") return false;
        if (action === "archive" || action === "delete" || action === "move") return isActionBoxRestricted(action, getFindBarBoxKey(msg));
      }
      return false;
    });
  };

  const isDisabled = (action: string): boolean => {
    if (!isAnySelection || !hasItems) return true;
    return isActionRestrictedForAll(action);
  };

  // アイコンの下に名前を出した大きいボタン（タッチ端末で高さ64px。2026-12-15 に大きくした）を並べる（チャットは 2026-12-15 UI刷新の段階2、メッセージは段階3から）
  const btnBase = ACTION_BAR_BTN_BASE;
  const plainBtn = ACTION_BAR_PLAIN;

  const getBtnClass = (action: string) => {
    const off = isDisabled(action);
    return `${btnBase} ${off ? "opacity-30 pointer-events-none" : "text-fg-2 hover:bg-hover hover:text-fg"}`;
  };

  // ボタンは常にアイコン（文字／アイコンの切り替えは 2026-12-14 に廃止）で、アイコンの下に名前も出す。
  // ツールチップに件数は添えない（件数はアイコンの下の「n件選択中」で出す。2026-12-27 本人指示）。withCount は呼び出しの区別のため残す
  const renderLabel = (text: string, icon: React.ReactNode, _withCount = false) => {
    return (
      <span className="flex flex-col items-center justify-center gap-0.5" title={text}>
        {icon}
        <span className="leading-tight whitespace-nowrap">{text}</span>
      </span>
    );
  };
  const iconSize = ACTION_BAR_ICON;

  const containerClass = overlay === "float"
    ? ACTION_BAR_FLOAT
    : overlay
    ? ACTION_BAR_COVER
    : "relative border-b border-line bg-surface cursor-default";
  const rowClass = overlay === "float"
    ? `${ACTION_BAR_ROW} pt-1`
    : overlay
    ? ACTION_BAR_ROW
    : "flex flex-wrap px-2 pt-1 pb-4 gap-0.5";

  // 全選択は選択するだけ（解除はしない）。解除して選択モードを抜けるのは左のキャンセル（2026-12-18 本人指示）
  const handleSelectAll = () => {
    if (isChat) {
      // 現在表示中のタブ（個人 / グループ / フィルター）に含まれるチャットだけを対象にする
      const allIds = app.computed.listForChatTab(app.state.activeChatTab, app.state.activeAccountTab);
      if (!isAnySelection) enterSelectionMode("chat", allIds[0]);
      setSelectedIds(allIds);
    } else {
      const allIds = (app.state.selectedSender ? (app.computed.groupedEmails[app.state.selectedSender] || []) : []).map((e) => e.id);
      if (!isAnySelection) enterSelectionMode("msg", allIds[0]);
      setSelectedIds(allIds);
    }
  };

  // Ctrl/⌘+A：選択中（このバーが出ている間）は「全選択」ボタンと同じ。文字入力欄の中ではブラウザ標準のまま
  const selectAllRef = useRef(handleSelectAll);
  useEffect(() => { selectAllRef.current = handleSelectAll; });
  const barShown = shouldShowActionBar(selectionMode, isChat);
  useEffect(() => {
    if (!barShown) return;
    const onKey = (e: KeyboardEvent) => {
      if (!isSelectAllKey(e) || isTextEntryTarget(e.target)) return;
      e.preventDefault();
      selectAllRef.current();
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [barShown]);

  const selectedMsg = !isChat && selectedIds.length === 1
    ? app.actions.messageCopy(selectedIds[0])
    : null;

  // チャットのピン留め（選んだものがすべてそうなら「ピン解除」になる）
  const allPinned = isChat && isAnySelection && hasItems && selectedIds.every((id: string) => app.state.chatConfigs[id as RoomKeyStr]?.isPinned);
  // メッセージのスター・重要マーク（選んだものがすべて付いていれば「スター解除」「重要解除」。検索結果のバーと同じ。lib/searchSelection.ts）
  const selectedMsgs: Email[] = !isChat && isAnySelection && hasItems
    ? selectedIds.map((id: string) => app.actions.messageCopy(id)).filter((e): e is Email => !!e) : [];
  const msgsStarred = allStarred(selectedMsgs);
  const msgsImportant = allImportant(selectedMsgs);
  // 送信直後の仮 ID だけなど、対象が0件になるときはグレーアウトする（検索結果のバーと同じ）
  const noStarTarget = selectedMsgs.length > 0 && bulkCount(bulkTargets(msgsStarred ? "unstar" : "star", selectedMsgs, "")) === 0;
  const noImportantTarget = selectedMsgs.length > 0 && bulkCount(bulkTargets(msgsImportant ? "unimportant" : "important", selectedMsgs, "")) === 0;

  const showBanner = isAnySelection && hasItems;
  // 選んだチャットがすべてアーカイブ済み（継続ルールがある）か
  const allChatsArchived = isChat && isAnySelection && hasItems && selectedIds.every((id: string) => app.actions.isArchivedRoom(id as RoomKeyStr));
  // タブごとの向き（2026-12-17）：アーカイブタブでは常に「アーカイブ解除」、ゴミ箱タブでは「削除」を押せない
  const tabState = actionBarTabState(app.state.activeChatTab, allChatsArchived);

  // 既読・未読にする対象（チャットなら、そのチャットに表示されているメールすべて）。すべて既読なら「未読にする」になる。
  // チャットは向きをこの読み込み済みのメールで決め、当てるのは表示範囲のそのチャットのメール全体なので、読み込み済みのメールが無くても押せる（2026-12-29 本人指示）
  const readTargets: Email[] = isAnySelection && hasItems ? app.actions.getActionableEmails(selectedIds, isChat ? "chat" : "msg", isChat ? app.actions.chatScopeExtra : []) : [];
  const allRead = readTargets.length > 0 && readTargets.every((e) => !e.labelIds?.includes("UNREAD"));
  // チャットのスター・重要マーク（表示中の読み込み済みのメールがすべて付いていれば「スター解除」「重要解除」）
  const chatMails = isChat ? readTargets.filter(e => !e.id.startsWith("fake-")) : [];
  const chatsStarred = allStarred(chatMails);
  const chatsImportant = allImportant(chatMails);


  return (
    <>
      {showCopiedToast && <Toast>コピーしました</Toast>}
      {/* アクションバーはチャットかメールを選んでいる間だけ出す（作成は右下の＋ボタン、リセットは設定のアカウントのタブへ移した） */}
      {shouldShowActionBar(selectionMode, isChat) && (
      <ActionBarShell className={containerClass} rowClassName={rowClass} count={showBanner ? selectedIds.length : undefined} onClick={(e) => e.stopPropagation()}>

      {/* キャンセル（選択を解除して選択モードを抜ける。全選択の左。2026-12-18） */}
      <button onClick={() => safeBack()} className={`${btnBase} ${plainBtn}`}>
        {renderLabel("キャンセル", <CloseIcon className={iconSize} />)}
      </button>
      {/* 全選択（選択するだけ。解除はキャンセル） */}
      <button onClick={handleSelectAll} className={`${btnBase} ${plainBtn}`}>
        {renderLabel("全選択", <SelectAllIcon className={iconSize} />)}
      </button>

      {/* チャット: 名前変更（チャット選択モードで1件選択時のみ有効。selectedIds はメッセージ選択と
          共有のstateのため、selectionMode 自体もチェックしないとメッセージを1件選択しただけで
          このボタンが（メッセージIDを対象に）押せてしまっていた */}
      {isChat && (
        <button
          onClick={() => {
            if (!isAnySelection || selectedIds.length !== 1) return;
            const id = selectedIds[0];
            setRenameInput(app.actions.roomDisplayName(id));
            setModal({ type: "rename", targetMode: "chat", targets: [id] });
            window.history.pushState({ action: "modal" }, "", window.location.href);
          }}
          className={`${btnBase} ${plainBtn} ${!isAnySelection || selectedIds.length !== 1 ? "opacity-30 pointer-events-none grayscale" : ""}`}
        >
          {renderLabel("名前の変更", <RenameIcon className={iconSize} />)}
        </button>
      )}

      {/* メッセージ: 転送・リプライ・コピー（1件選択時のみ有効） */}
      {!isChat && (
        <>
          <button
            onClick={() => {
              if (!selectedMsg || !canForward(selectedMsg)) return;
              // 「作成」と同じ宛先選択モーダルを転送モードで開く。選択モードの履歴の上に
              // モーダルの履歴を重ねるだけにし、選択の終了はモーダル側の完了処理に任せる
              // （先にここで選択を終了すると、その非同期popstateがモーダルを巻き込んで閉じてしまうため）
              setModal({ type: "compose_new_chat", targetMode: "current_chat", targets: [], composeMode: "forward", forwardMessage: selectedMsg });
              window.history.pushState({ action: "modal" }, "", window.location.href);
            }}
            className={`${btnBase} ${plainBtn} ${!selectedMsg || !canForward(selectedMsg) ? "opacity-30 pointer-events-none grayscale" : ""}`}
          >
            {renderLabel("転送", <ForwardArrowIcon className={iconSize} />)}
          </button>
          <button
            onClick={() => {
              if (!selectedMsg) return;
              // 返信元の画面で選んだときと同じく、宛先の置き換え（返信／全員に返信の選択）まで行う
              chooseReplyTarget(selectedMsg);
              // 送信スペースを開いたままにする（送信スペース以外を押すかスクロールするまでたたまない）
              setComposeActive(true);
              if (isAnySelection) safeBack();
            }}
            className={`${btnBase} ${plainBtn} ${!selectedMsg ? "opacity-30 pointer-events-none grayscale" : ""}`}
          >
            {renderLabel("リプライ", <ReplyArrowIcon className={iconSize} />)}
          </button>
          <button
            onClick={async () => {
              if (!selectedMsg) return;
              if (isAnySelection) safeBack();
              const showCopied = () => {
                setShowCopiedToast(true);
                setTimeout(() => setShowCopiedToast(false), 1500);
              };
              if (await copyMessageBody(app, selectedMsg, showCopied)) showCopied();
            }}
            className={`${btnBase} ${plainBtn} ${!selectedMsg ? "opacity-30 pointer-events-none grayscale" : ""}`}
          >
            {renderLabel("コピー", <CopyIcon className={iconSize} />)}
          </button>
          <button
            onClick={() => {
              if (!selectedMsg) return;
              if (isAnySelection) safeBack();
              // 外部の画像はメールの表示と同じ設定に従う（「非表示」「ボタンを押して表示」は読み込まない）
              const acc = selectedMsg.accountId;
              void app.actions.printEmail(selectedMsg, !app.actions.neverLoadImagesFor(acc) && app.actions.alwaysLoadImagesFor(acc));
            }}
            className={`${btnBase} ${plainBtn} ${!selectedMsg ? "opacity-30 pointer-events-none grayscale" : ""}`}
          >
            {renderLabel("印刷", <PrintIcon className={iconSize} />)}
          </button>
          {/* 配信停止（List-Unsubscribe があるメール1通を選んだときだけ。README §13.23） */}
          {selectedMsg && hasUnsubscribe(selectedMsg) && <UnsubscribeButton app={app} email={selectedMsg} />}
        </>
      )}

      {/* 既読 / 未読（Gmail の既読と同じ。選んだものがすべて既読なら「未読」になる）。Gmail と既読を同期しているときだけ出す（2026-12-21 本人指示。lib/readSync.ts） */}
      {isReadSyncOn(app.state.commonMailSettings) && <button
        onClick={() => { if (isChat || readTargets.length > 0) handleMenuBarClick(`${modePrefix}_${allRead ? "unread" : "read"}`); }}
        className={`${getBtnClass("read")} ${!isChat && readTargets.length === 0 ? "opacity-30 pointer-events-none grayscale" : ""}`}
      >
        {renderLabel(allRead ? "未読" : "既読", <ReadIcon className={iconSize} />, true)}
      </button>}

      {/* チャットはピン留め / ピン解除。メッセージは、Gmail のスター・重要マーク（どちらも確認なしですぐ付け外し。
          メッセージのピン留めは 2026-12-13 にスターへ一本化し、2026-12-20 に一度戻したが同日の本人指示で完全に廃止）と、ラベル（Gmail のユーザーのラベルを選ぶ画面 label_edit を開く）。
          スター・重要マークは 2026-12-20 本人指示でラベルの画面から独立させ、検索結果のバーと同じボタンにした */}
      {isChat ? (
        <>
          <button onClick={() => handleMenuBarClick(`${modePrefix}_${allPinned ? "unpin" : "pin"}`)} className={getBtnClass("pin")}>
            {renderLabel(allPinned ? "ピン解除" : "ピン留め", <PinIcon className={iconSize} />, true)}
          </button>
          {/* チャットのスター・重要マーク・ラベル（表示範囲のそのチャットのメールすべてに当てる。メールの選択と同じ並び。2026-12-29 本人指示） */}
          <button onClick={() => handleMenuBarClick(`${modePrefix}_${chatsStarred ? "unstar" : "star"}`)} className={getBtnClass("star")}>
            {renderLabel(chatsStarred ? "スター解除" : "スター", <StarIcon className={iconSize} filled={chatsStarred} />, true)}
          </button>
          <button onClick={() => handleMenuBarClick(`${modePrefix}_${chatsImportant ? "unimportant" : "important"}`)} className={getBtnClass("star")}>
            {renderLabel(chatsImportant ? "重要解除" : "重要", <ImportantIcon className={iconSize} filled={chatsImportant} />, true)}
          </button>
          <button onClick={() => handleMenuBarClick(`${modePrefix}_labels`)} className={getBtnClass("star")}>
            {renderLabel("ラベル", <LabelIcon className={iconSize} />, true)}
          </button>
        </>
      ) : (
        <>
          <button onClick={() => handleMenuBarClick(`${modePrefix}_${msgsStarred ? "unstar" : "star"}`)} className={`${getBtnClass("star")} ${noStarTarget ? "opacity-30 pointer-events-none grayscale" : ""}`}>
            {renderLabel(msgsStarred ? "スター解除" : "スター", <StarIcon className={iconSize} filled={msgsStarred} />, true)}
          </button>
          <button onClick={() => handleMenuBarClick(`${modePrefix}_${msgsImportant ? "unimportant" : "important"}`)} className={`${getBtnClass("star")} ${noImportantTarget ? "opacity-30 pointer-events-none grayscale" : ""}`}>
            {renderLabel(msgsImportant ? "重要解除" : "重要", <ImportantIcon className={iconSize} filled={msgsImportant} />, true)}
          </button>
          <button onClick={() => handleMenuBarClick(`${modePrefix}_labels`)} className={getBtnClass("star")}>
            {renderLabel("ラベル", <LabelIcon className={iconSize} />, true)}
          </button>
        </>
      )}

      {/* 移動（場所ごとの確認画面で、場所ごとに移動先を選ぶ。アーカイブは移動先に出さない。2026-12-17 に復活） */}
      <button onClick={() => handleMenuBarClick(`${modePrefix}_move`)} className={getBtnClass("move")}>
        {renderLabel("移動", <FolderIcon className={iconSize} />, true)}
      </button>

      {/* アーカイブ（Gmail のアーカイブ。Re:Mail 独自の非表示は廃止した）。メールはその1通だけ、チャットは今までのメールすべて＋これから届くメール。
          選んだチャットがすべてアーカイブ済みなら「アーカイブ解除」。アーカイブタブでは常に「アーカイブ解除」で、
          選んだチャット／メールのアーカイブを解除して受信箱・送信済みへ戻す（2026-12-17） */}
      <button onClick={() => handleMenuBarClick(`${modePrefix}_${tabState.unarchive ? "unarchive" : "archive"}`)} className={getBtnClass("archive")}>
        {renderLabel(tabState.unarchive ? "アーカイブ解除" : "アーカイブ",
          app.state.activeChatTab === "archive" ? <UnarchiveIcon className={iconSize} /> : <ArchiveIcon className={iconSize} />, true)}
      </button>

      {/* 削除（ゴミ箱タブではグレーアウトして押せない。ゴミ箱の中のメールはそれ以上削除できないため。2026-12-17） */}
      <button onClick={() => { if (!tabState.deleteDisabled) handleMenuBarClick(`${modePrefix}_delete`); }}
        disabled={tabState.deleteDisabled}
        className={tabState.deleteDisabled ? `${btnBase} opacity-30 pointer-events-none grayscale` : getBtnClass("delete")}>
        {renderLabel("削除", <TrashIcon className={iconSize} />, true)}
      </button>

      </ActionBarShell>
      )}
    </>
  );
}

// 設定の歯車（2026-12-19 本人指示：線だけの8歯の歯車。filled のときは塗りつぶし、中央の輪は抜く）。
// ナビゲーションバー・一覧ヘッダー（もともとのUI）で共通
export function GearIcon({ className = "h-6 w-6", filled = false }: { className?: string; filled?: boolean }) {
  const d = "M10.32 5.00L10.67 2.09L13.33 2.09L13.68 5.00L15.76 5.86L18.07 4.05L19.95 5.93L18.14 8.24L19.00 10.32L21.91 10.67L21.91 13.33L19.00 13.68L18.14 15.76L19.95 18.07L18.07 19.95L15.76 18.14L13.68 19.00L13.33 21.91L10.67 21.91L10.32 19.00L8.24 18.14L5.93 19.95L4.05 18.07L5.86 15.76L5.00 13.68L2.09 13.33L2.09 10.67L5.00 10.32L5.86 8.24L4.05 5.93L5.93 4.05L8.24 5.86z";
  return (
    <svg aria-hidden="true" viewBox="0 0 24 24" className={className} fill={filled ? "currentColor" : "none"} stroke="currentColor" strokeWidth={filled ? 0 : 1.6} strokeLinejoin="round">
      {filled ? <path fillRule="evenodd" d={d + "M12 8.6a3.4 3.4 0 100 6.8 3.4 3.4 0 000-6.8z"} /> : <><path d={d} /><circle cx="12" cy="12" r="3.4" /></>}
    </svg>
  );
}
