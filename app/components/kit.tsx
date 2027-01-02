"use client";

// 内製部品（README §14.1）。OS 標準の見た目の部品の代わりに、ここの部品を使う。
// 色・角丸・動きは globals.css のトークン（bg-app・text-fg・bg-primary・rounded-card など）だけで決め、ライト／ダークはトークンで切り替わる。
// タップ領域はタッチ端末で最低44px（min-h-tap）。キーボード操作・フォーカスの印・読み上げのラベルはここで持つ。
// 判定（矢印キーの移動・3つの状態・バッジの数・選択肢の検索）は app/lib/uiKit.ts、日付選択の判定は app/lib/calendar.ts
import { createContext, useCallback, useContext, useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { ariaChecked, badgeLabel, choicePickedBg, createOverlayStack, filterOptions, isNavKey, moveIndex, popoverPlacement, selectUsesModal, type CheckState } from "../lib/uiKit";
import { WEEKDAY_LABELS, displayDate, formatDateInput, inRange, isCalendarKey, monthGrid, moveDate, parseDateInput, shiftMonth, todayInput, type YMD } from "../lib/calendar";
import { avatarHue, avatarInitial } from "../lib/chatListUi";
import { menuHistory } from "../lib/menuHistory";
import { matchesMouse } from "../lib/selectionInput";
import { ACTION_BAR_ICON, ArchiveIcon, ImportantIcon, LabelIcon, PinIcon, StarIcon, TrashIcon } from "./ui";
import { useOverlayInset } from "../hooks/useOverlayInset";
import { LOADING, loadFailed, RETRY } from "../lib/loadRetry";

const cx = (...parts: (string | false | null | undefined)[]) => parts.filter(Boolean).join(" ");

// ---- ロゴ（「Re:」の文字だけ。読み上げはアプリ名） ----
export function Logo({ className = "text-xl" }: { className?: string }) {
  return (
    <span className={cx("font-extrabold tracking-tight text-fg select-none", className)}>
      <span aria-hidden="true">Re<span className="text-primary">:</span></span>
      <span className="sr-only">Re:Mail</span>
    </span>
  );
}

// ---- アバター（名前の頭文字と色。/api/avatar と同じ見た目を、通信せずに描く。app/lib/chatListUi.ts） ----
// 大きさは className で決める（一覧の行は48px／タッチ端末52px、トークのヘッダー40px、吹き出しの横32px）。
// selected（スマホの選択モードで選んだもの）は、同じ大きさの丸のまま中身をチェックに変える（左に選択ボタンを足さないので行の位置が動かない。2026-12-17）。
// チェックの形はチェックボックス（CheckMark）と同じ CheckGlyph
export function Avatar({ name, className = "w-12 h-12 text-lg", selected = false }: { name: string; className?: string; selected?: boolean }) {
  if (selected) {
    return (
      <span aria-hidden="true" className={cx("flex-shrink-0 rounded-full flex items-center justify-center bg-primary text-white select-none", className)}>
        <CheckGlyph className="w-1/2 h-1/2" />
      </span>
    );
  }
  return (
    <span aria-hidden="true" className={cx("flex-shrink-0 rounded-full flex items-center justify-center text-white font-bold select-none", className)}
      style={{ background: `hsl(${avatarHue(name)}, 55%, 45%)` }}>
      {avatarInitial(name)}
    </span>
  );
}

// ---- ボタン ----
export type ButtonVariant = "primary" | "secondary" | "ghost" | "danger";
const BUTTON_VARIANT: Record<ButtonVariant, string> = {
  primary: "bg-primary text-white hover:bg-primary-strong",
  secondary: "bg-control text-fg hover:bg-control-hover",
  ghost: "bg-transparent text-fg-3 hover:bg-hover hover:text-fg",
  danger: "bg-danger text-white hover:bg-danger-strong",
};
export function buttonClass(variant: ButtonVariant = "primary", size: "md" | "sm" = "md"): string {
  return cx(
    "inline-flex items-center justify-center gap-1.5 font-bold rounded-full transition active:scale-[0.97]",
    "disabled:opacity-40 disabled:pointer-events-none",
    size === "md" ? "min-h-tap px-5 text-sm" : "min-h-9 pointer-coarse:min-h-tap px-3.5 text-xs",
    BUTTON_VARIANT[variant],
  );
}
export function Button({ variant = "primary", size = "md", className, type = "button", ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: ButtonVariant; size?: "md" | "sm" }) {
  return <button type={type} className={cx(buttonClass(variant, size), className)} {...rest} />;
}

// アイコンだけのボタン（label は読み上げ・ツールチップ）
export function IconButton({ label, className, type = "button", children, ...rest }: Omit<ButtonHTMLAttributes<HTMLButtonElement>, "aria-label"> & { label: string; children: ReactNode }) {
  return (
    <button type={type} aria-label={label} title={label}
      className={cx("inline-flex items-center justify-center w-9 h-9 pointer-coarse:w-tap pointer-coarse:h-tap rounded-full text-muted hover:text-fg hover:bg-hover transition disabled:opacity-40 disabled:pointer-events-none", className)}
      {...rest}>
      {children}
    </button>
  );
}

// 2つ以上から1つを選ぶ並びのボタン（オン／オフ、並び順など）の1つぶんの色
export function segmentClass(on: boolean): string {
  return cx("flex-1 min-h-9 pointer-coarse:min-h-tap px-2 rounded-full text-sm font-bold transition", on ? "bg-primary text-white" : "bg-sunken text-muted hover:bg-hover hover:text-fg");
}

// ---- チップ（横に並べて選ぶ小さなピル） ----
export function Chip({ selected = false, className, type = "button", children, ...rest }: ButtonHTMLAttributes<HTMLButtonElement> & { selected?: boolean }) {
  return (
    <button type={type} aria-pressed={selected}
      className={cx("inline-flex items-center gap-1.5 flex-shrink-0 min-h-8 pointer-coarse:min-h-9 px-3.5 rounded-full text-xs font-bold whitespace-nowrap transition",
        selected ? "bg-primary text-white" : "bg-surface text-fg-3 hover:bg-hover border border-line", className)}
      {...rest}>
      {children}
    </button>
  );
}

// ---- バッジ（未読の数など。count が 0 なら出さない） ----
export function Badge({ count, children, tone = "primary", className }: { count?: number; children?: ReactNode; tone?: "primary" | "neutral" | "danger"; className?: string }) {
  const text = count !== undefined ? badgeLabel(count) : children;
  if (text === "" || text === undefined || text === null) return null;
  const toneClass = tone === "primary" ? "bg-primary text-white" : tone === "danger" ? "bg-danger text-white" : "bg-control text-fg-2";
  return <span className={cx("inline-flex items-center justify-center min-w-5 h-5 px-1.5 rounded-full text-[11px] font-bold leading-none tabular-nums", toneClass, className)}>{text}</span>;
}

// ---- トグル（スイッチ） ----
// スイッチの見た目はここだけで決める（SwitchMark。押せる行の中に置く）。単独で押すスイッチ（Toggle）は SwitchMark をボタンで包んだもの
export function SwitchMark({ checked, disabled }: { checked: boolean; disabled?: boolean }) {
  return (
    <span aria-hidden="true" className={cx("relative inline-flex flex-shrink-0 items-center w-[52px] h-8 rounded-full transition-colors", checked ? "bg-primary" : "bg-control", disabled && "opacity-40")}>
      <span className={cx("absolute left-1 w-6 h-6 rounded-full bg-white shadow-sm transition-transform", checked && "translate-x-5")} />
    </span>
  );
}
export function Toggle({ checked, onChange, label, disabled, className }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean; className?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx("inline-flex flex-shrink-0 rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-primary", className)}>
      <SwitchMark checked={checked} disabled={disabled} />
    </button>
  );
}

// ---- 選択の行（チェックボックス・ラジオボタン） ----
// 全画面の選択の行の形はここだけで決める（2026-12-23 本人指示で部品を統一）：印は CheckMark / RadioMark（24px）、行の最低の高さ72px（CHOICE_ROW_MIN＝min-h-choice。
// 返信元の選択肢の行と同じ。印を出さない設定でも同じ。文字が複数行なら、その分高くなる）、
// 左右の余白12px、印と文字の間12px、文字16px（text-fg-2）、角丸 rounded-xl、ホバー・フォーカスで bg-hover。選んでいるかは印だけで示し、背景は変えない（印を出さない設定のときは下の choiceRowClass）。
// CHOICE_ROW は押せる行（button・li）。CHOICE_ROW_BOX は行の中に入力欄などを置く押せない行（大きさ・余白・文字だけ同じ）。
// CHOICE_TEXT は印の右の文字（長い値も折り返す）。CHOICE_NOTE は印の下にそろえる注記・エラーの字下げ（左の余白＋印＋間）
export const CHOICE_ROW_MIN = "min-h-choice";
// 隣り合う選択の行の間の空白 4px（選んだ行の背景が上下の行と繋がらないように。2026-12-23 本人指示。最後の行には付けない）
export const CHOICE_ROW_GAP = "mb-1 last:mb-0";
export const CHOICE_ROW_BOX = `flex items-center gap-3 ${CHOICE_ROW_MIN} ${CHOICE_ROW_GAP} px-3 py-1 text-base text-fg-2`;
export const CHOICE_ROW = `w-full ${CHOICE_ROW_BOX} rounded-xl text-left transition hover:bg-hover focus:outline-none focus-visible:bg-hover disabled:opacity-40`;
export const CHOICE_TEXT = "flex-1 min-w-0 break-all";
export const CHOICE_NOTE = "pl-12 pr-3";
// CHOICE_HIT は行の外に印だけを置くときの押せる範囲（44px 四方の中央に印。一覧・メッセージ・検索結果の左のチェック、返信元のラジオ、リセットの「全部選ぶ」、新しいラベルのラジオ）。
// 一覧の行の形に合わせる外側の余白（負のマージン）は画面側で足す
export const CHOICE_HIT = "flex-shrink-0 inline-flex items-center justify-center min-w-tap min-h-tap disabled:opacity-40";

// 設定「ラジオボタンとチェックボックスを表示する」（uiPrefs.showChoiceMarks。既定オン）。オフのときは印を出さず、
// 選んでいる行の背景（開いているチャットと同じ bg-active。一部だけは弱い bg-active/50）で示し、文字は text-sm（2026-12-23 本人指示）。
// HomePage が全体に配り、オフでも今のままにする画面（チャット一覧・メッセージ・検索結果〔左のチェック・アバター〕と FindBar の∨）は
// 印を直接置くか、ChoiceMarksContext に true を渡す
export const ChoiceMarksContext = createContext(true);
export const useChoiceMarks = (): boolean => useContext(ChoiceMarksContext);
export { choicePickedBg };
export const CHOICE_ROW_BOX_PLAIN = `flex items-center gap-3 ${CHOICE_ROW_MIN} ${CHOICE_ROW_GAP} px-3 py-1 text-sm text-fg-2`;
const CHOICE_ROW_PLAIN = `w-full ${CHOICE_ROW_BOX_PLAIN} rounded-xl text-left transition focus:outline-none focus-visible:ring-2 focus-visible:ring-primary disabled:opacity-40`;
// 押せる選択の行の形。marks は useChoiceMarks()、state は選んでいるか（印を出すときは使わない）。選んでいない行はホバーで bg-hover
export function choiceRowClass(marks: boolean, state: CheckState | boolean): string {
  return marks ? CHOICE_ROW : `${CHOICE_ROW_PLAIN} ${choicePickedBg(state) || "hover:bg-hover"}`;
}
// 行の中に入力欄などを置く押せない行の形（エイリアスを指定・新しいラベル）
export function choiceRowBoxClass(marks: boolean, state: CheckState | boolean): string {
  return marks ? CHOICE_ROW_BOX : cx(CHOICE_ROW_BOX_PLAIN, "rounded-xl", choicePickedBg(state));
}

// ---- チェックボックス ----
// チェックの形（チェックボックスの印と、スマホの選択モードで選んだアバター）
function CheckGlyph({ className }: { className: string }) {
  return <svg aria-hidden="true" viewBox="0 0 16 16" className={className} fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-7" /></svg>;
}
// 見た目だけの印（押せる行の中に置く。全部＝✓、一部だけ＝−、無し＝空）
export function CheckMark({ state, className }: { state: CheckState | boolean; className?: string }) {
  const s: CheckState = state === true ? "all" : state === false ? "none" : state;
  return (
    <span aria-hidden="true" className={cx("inline-flex items-center justify-center w-6 h-6 rounded-md border-2 flex-shrink-0 transition-colors",
      s === "none" ? "border-line-strong bg-transparent" : "border-primary bg-primary text-white", className)}>
      {s === "all" && <CheckGlyph className="w-4 h-4" />}
      {s === "some" && <svg viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M4 8h8" /></svg>}
    </span>
  );
}
export function Checkbox({ checked, onChange, label, disabled, className }: { checked: CheckState | boolean; onChange: (next: boolean) => void; label: ReactNode; disabled?: boolean; className?: string }) {
  const on = checked === true || checked === "all";
  const marks = useChoiceMarks();
  return (
    <button type="button" role="checkbox" aria-checked={ariaChecked(checked)} disabled={disabled} onClick={() => onChange(!on)}
      className={cx(choiceRowClass(marks, checked), className)}>
      {marks && <CheckMark state={checked} />}
      <span className={CHOICE_TEXT}>{label}</span>
    </button>
  );
}

// ---- ラジオ ----
// 見た目だけのラジオの印（押せる行の中に置く）。ラジオの大きさはここだけで決める（チェックボックスの CheckMark と同じ大きさ）
export function RadioMark({ on, as: Tag = "span", htmlFor }: { on: boolean; as?: "span" | "label"; htmlFor?: string }) {
  return (
    <Tag aria-hidden="true" htmlFor={htmlFor} className={cx("inline-flex items-center justify-center w-6 h-6 rounded-full border-2 flex-shrink-0 transition-colors", on ? "border-primary" : "border-line-strong")}>
      {on && <span className="w-3 h-3 rounded-full bg-primary" />}
    </Tag>
  );
}
// text は検索できる選択（searchable）で、入力と照らす文字（label が文字列でないときに付ける）
export type ChoiceOption<T extends string> = { value: T; label: ReactNode; disabled?: boolean; text?: string };
export function RadioGroup<T extends string>({ value, options, onChange, label, className }: { value: T; options: readonly ChoiceOption<T>[]; onChange: (v: T) => void; label: string; className?: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = options.findIndex(o => o.value === value);
  const marks = useChoiceMarks();
  const onKeyDown = (e: KeyboardEvent) => {
    const key = e.key === "ArrowRight" ? "ArrowDown" : e.key === "ArrowLeft" ? "ArrowUp" : e.key;
    if (!isNavKey(key)) return;
    e.preventDefault();
    const next = moveIndex(options, current, key);
    if (next < 0) return;
    onChange(options[next].value);
    refs.current[next]?.focus();
  };
  return (
    <div role="radiogroup" aria-label={label} onKeyDown={onKeyDown} className={cx("flex flex-col", className)}>
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <button key={o.value} ref={el => { refs.current[i] = el; }} type="button" role="radio" aria-checked={on} disabled={o.disabled}
            tabIndex={on || (current < 0 && i === 0) ? 0 : -1} onClick={() => onChange(o.value)}
            className={choiceRowClass(marks, on)}>
            {marks && <RadioMark on={on} />}
            <span className={CHOICE_TEXT}>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// 設定・検索の画面の行き来（全体を閉じる・普通の画面か・ヘッダーの形）。
// floatBars はスマホの普通の画面（検索・設定）：見出し・フッターを枠に浮かせ、中身は枠の中でスクロールしてバーの裏に潜り込む
// （2026-12-22 本人指示。それまでは文書自体をスクロールさせていた）。
// legacyPage はもともとのUIの検索・設定の画面（ナビゲーションバーが無いので、左上に「＜」を常に出し、× は出さない。2026-12-19 本人指示）。
// その画面のヘッダーはチャット画面と同じ形（appHeader）で常時表示する。
// 上に重ねるシート（Sheet）の中では両方とも外す（シートは従来どおり枠の中でスクロールする）
// columnHeader は PC の新しいUIのカラムのヘッダーの形（2026-12-18 本人指示）：
// ナビゲーションバーの右隣の画面（チャット一覧・検索の条件・設定の最初の画面）は "none"（「＜」もヘッダーも出さない）、
// その右隣の画面（メッセージ・検索結果・設定の次の画面）は "back"（ヘッダーと「＜」を出し、最後はその画面を閉じる）
// inSheet は普通の画面の上に重ねたシートの中（ナビバーで行き来したときに戻すスクロール位置の対象にしない）
export type SheetNav = { closeAll: () => void; page?: boolean; columnHeader?: "none" | "back"; appHeader?: boolean; floatBars?: boolean; legacyPage?: boolean; inSheet?: boolean };
export const SheetNavContext = createContext<SheetNav | null>(null);
// PCの新しいUIのホームのアカウントのタブの上に置く、中身のないヘッダーの帯（メッセージ画面のヘッダーと同じ高さ・形。2026-12-31 本人指示）
export function EmptyHeaderBand() {
  return <header aria-hidden="true" className="flex-shrink-0 rm-top-header border-b border-line rm-solid-header" />;
}

// ---- シート（スマホは下から、PC は中央のダイアログ） ----
// Esc で閉じられる開いているシート（後ろほど上）
const escapeStack = createOverlayStack<object>();
// onClose を渡したときだけ、外側を押す・Esc で閉じる（渡さないときは中の「閉じる」だけで閉じる）。
// 高さの上限は、メイン画面のヘッダーの下端（3.5rem）まで（シートの上端がヘッダーとタブの境界に来る）。
// page のときは中を SheetPage（見出し・スクロールする中身・フッター）で組む（見出しとフッターは動かず、中身だけスクロールする）
export function Sheet({ open = true, onClose, label, className, children, z = "z-50", page = false, portal = false }: { open?: boolean; onClose?: () => void; label?: string; className?: string; children: ReactNode; z?: string; page?: boolean; portal?: boolean }) {
  const panelRef = useRef<HTMLDivElement>(null);
  const parentNav = useContext(SheetNavContext);
  useEffect(() => {
    if (!open) return;
    // 中の入力欄が autoFocus で先に取っていれば、そのままにする
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!open || !onClose) return;
    // Esc はいちばん上のシートだけを閉じる（設定の中の選択シートで Esc を押して、設定まで閉じないように）
    const me = {};
    escapeStack.push(me);
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape" && escapeStack.top() === me) { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => { window.removeEventListener("keydown", onKey); escapeStack.remove(me); };
  }, [open, onClose]);
  if (!open) return null;
  const sheet = (
    // touch-none：開いている間、背景の画面を指でスクロールさせない（中身のスクロールはパネル側で受ける）
    <div className={cx("fixed inset-0 bg-scrim flex items-end justify-center sm:items-center sm:p-4 sm:pb-4 rm-fade-in touch-none", z)}
      onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose?.(); }}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
        className={cx("relative w-full sm:max-w-sm max-h-[calc(100dvh-3.5rem)] overscroll-contain bg-app", page ? "flex flex-col overflow-hidden" : "overflow-y-auto", " text-fg-2 border border-line shadow-sheet sm:shadow-pop outline-none",
          "rounded-t-[20px] sm:rounded-card pb-[env(safe-area-inset-bottom)] sm:pb-0 rm-sheet-in touch-auto", className)}
        onClick={(e) => e.stopPropagation()}>
        <div aria-hidden="true" className="sm:hidden mx-auto mt-2 mb-1 w-9 h-1 rounded-full bg-line-strong flex-shrink-0" />
        <SheetNavContext.Provider value={parentNav ? { ...parentNav, columnHeader: undefined, appHeader: false, floatBars: false, legacyPage: false, inSheet: true } : parentNav}>
          {children}
        </SheetNavContext.Provider>
      </div>
    </div>
  );
  // portal のときは body の直下に出す。変形（transform・translate）のある祖先の中だと、fixed の位置がその祖先の箱を基準にずれて正しく表示されないため
  // （検索の「すべて」「含む」の∨で起きていた。選択肢・日付のシートは、開いているシートの上にもう1枚重ねるので portal にする）
  return portal && typeof document !== "undefined" ? createPortal(sheet, document.body) : sheet;
}

// ---- 画面の見出し・フッター（設定・検索とその中の画面・選択シート・日付で共通。README §14.1） ----
// 右上の × は常に出し、その画面全体（設定なら設定全体、検索なら検索全体）を閉じる。左上の ← は戻る画面があるときだけ出し、1つ前の画面へ戻る。
// × と ← は同じ大きさ（44px の丸いボタン・20px のアイコン）。設定・検索は SheetNavContext で「全体を閉じる」を渡し、
// 中の画面（移動先・削除の確認・ラベル）は ← でその画面だけを閉じて親に戻り、× で全体を閉じる。
// ∨の選択肢と日付選択は「モーダルの上のモーダル」で、← は無く、× はその上のモーダルだけを閉じる（下の設定・検索は閉じない。2026-12-15）
const NAV_BUTTON = "w-11 h-11 inline-flex items-center justify-center rounded-full text-muted hover:text-fg hover:bg-hover focus-visible:bg-hover transition flex-shrink-0";
const NavBackIcon = () => <svg aria-hidden="true" viewBox="0 0 20 20" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M12.5 4L6.5 10l6 6" /></svg>;
const NavCloseIcon = () => <svg aria-hidden="true" viewBox="0 0 20 20" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 5l10 10M15 5L5 15" /></svg>;
export function SheetHeader({ title, onBack, onClose, closeLabel = "閉じる" }: { title: ReactNode; onBack?: () => void; onClose?: () => void; closeLabel?: string }) {
  const nav = useContext(SheetNavContext);
  // 浮かせるヘッダー（appHeader）の高さを画面の枠に入れる（中身はその分の余白を取ってヘッダーの裏に潜り込む。hooks/useOverlayInset.ts）
  const floatRef = useOverlayInset("--rm-inset-top");
  // 新しいUIの普通の画面（page）では × を出さない（ナビバーと ← で行き来する。2026-12-18）
  const close = onClose ?? (nav?.page ? undefined : nav?.closeAll);
  // もともとのUIの検索・設定：左上に「＜」を常に出し（戻る画面があれば1つ戻り、最初の画面ではその画面を閉じる）、× は出さない。
  // スマホでは画面の上端に浮かせて消えない（2026-12-19 本人指示。2026-12-22 から枠に浮かせる）。
  // 設定の「共通」でヘッダーをスクロールで隠すときは、ホームのヘッダーと同じ進み具合で上へ引っ込める
  // （globals.css の .rm-home-header。進み具合は HomePage の useNavProgress。2026-12-21 22:22 本人指示）
  if (nav?.legacyPage) {
    return (
      <header ref={nav.appHeader ? floatRef : undefined} className={cx("flex items-center gap-1 px-2 rm-top-header flex-shrink-0 border-b border-line rm-glass", nav.appHeader && "absolute inset-x-0 top-0 z-30 rm-home-header")}>
        <button type="button" aria-label="戻る" title="戻る" onClick={onBack ?? onClose ?? nav.closeAll} className={NAV_BUTTON}><NavBackIcon /></button>
        <h2 className="flex-1 min-w-0 truncate text-lg font-bold text-fg">{title}</h2>
      </header>
    );
  }
  // PCの新しいUI：ナビゲーションバーの右隣の画面には「＜」を出さず、ヘッダーの帯（次の画面と同じ形）だけ置く。中身は何も出さない（画面名は読み上げ用だけ。2026-12-18、帯は 2026-12-31 本人指示）
  if (nav?.columnHeader === "none") return <header className="flex items-center px-2 rm-top-header flex-shrink-0 border-b border-line rm-solid-header"><h2 className="sr-only">{title}</h2></header>;
  // PCの新しいUI：ナビゲーションバーの2つ右隣の画面にはヘッダーと「＜」を出す。
  // 「＜」は1つずつ戻り、最後はその画面を閉じる（戻る先が無いときは押しても反応しない）。
  // ヘッダーの形（高さ・下の線）はメッセージ画面と共通で、半透明にせず不透明にする（rm-solid-header。2026-12-23 本人指示）
  if (nav?.columnHeader === "back") {
    return (
      <header className="flex items-center gap-1 px-2 rm-top-header flex-shrink-0 border-b border-line rm-solid-header">
        <button type="button" aria-label="戻る" title="戻る" onClick={onBack} className={NAV_BUTTON}><NavBackIcon /></button>
        <h2 className="flex-1 min-w-0 truncate text-lg font-bold text-fg">{title}</h2>
      </header>
    );
  }
  // スマホの新しいUIの検索・設定は、チャット画面と同じヘッダーを常時表示する（2026-12-18 本人指示）。
  // 高さ・半透明＋ぼかし・下の線はチャット一覧／メッセージ画面と共通。最初の画面はロゴをもとの位置（左端）に置き、
  // 「検索」「設定」の画面名は出さない（読み上げ用には残す）。中の画面は「＜」と画面名を出す。
  // 画面の上端に浮かせる（設定でヘッダーをスクロールで隠すときは、上と同じくホームのヘッダーと一緒に引っ込める）
  if (nav?.appHeader) {
    const hideTitle = !onBack && (title === "検索" || title === "設定");
    return (
      <header ref={floatRef} className="absolute inset-x-0 top-0 z-30 flex items-center gap-1 pl-4 pr-2 rm-top-header flex-shrink-0 rm-glass border-b border-line rm-home-header">
        {onBack
          ? <button type="button" aria-label="戻る" title="戻る" onClick={onBack} className={NAV_BUTTON}><NavBackIcon /></button>
          : <Logo className="text-[1.75rem] leading-none" />}
        <h2 className={hideTitle ? "sr-only" : "flex-1 min-w-0 truncate text-lg font-bold text-fg ml-1"}>{title}</h2>
        {close && <button type="button" aria-label={closeLabel} title={closeLabel} onClick={close} className={NAV_BUTTON}><NavCloseIcon /></button>}
      </header>
    );
  }
  return (
    <div className="flex items-center gap-1 px-2 py-1.5 flex-shrink-0">
      {onBack ? <button type="button" aria-label="戻る" title="戻る" onClick={onBack} className={NAV_BUTTON}><NavBackIcon /></button> : <span aria-hidden="true" className="w-2" />}
      <h2 className="flex-1 min-w-0 truncate text-lg font-bold text-fg">{title}</h2>
      {close && <button type="button" aria-label={closeLabel} title={closeLabel} onClick={close} className={NAV_BUTTON}><NavCloseIcon /></button>}
    </div>
  );
}
// 選択シート・日付など、画面の上に重ねるシートの ← と ×（設定・検索の中なら ← で親へ戻り × で全体を閉じる。外なら × でシートを閉じる）
export function useSubSheetNav(close: () => void): { onBack?: () => void; onClose: () => void } {
  const nav = useContext(SheetNavContext);
  return nav ? { onBack: close, onClose: nav.closeAll } : { onClose: close };
}
// 1画面（見出し・スクロールする中身・フッター）。Sheet の page と組む
export function SheetPage({ title, onBack, onClose, footer, children, bodyClassName }: { title: ReactNode; onBack?: () => void; onClose?: () => void; footer?: ReactNode; children: ReactNode; bodyClassName?: string }) {
  const nav = useContext(SheetNavContext);
  // 新しいUIの画面（設定）の枠の中のスクロール。ナビバーで行き来して戻ったとき同じ位置から出す（lib/navPageMemory.ts）
  const navScroll = nav?.page && !nav.inSheet ? (nav.columnHeader ?? "main") : undefined;
  return (
    <>
      <SheetHeader title={title} onBack={onBack} onClose={onClose} />
      {/* スマホの普通の画面（floatBars）では、本文の枠を浮かせた見出し・フッターの裏まで広げ、上下にその分とナビバーの分の余白を取る
          （globals.css の .rm-float-scroll。2026-12-22 本人指示） */}
      <div className={cx("flex-1 min-h-0 overflow-y-auto overscroll-contain", bodyClassName ?? "px-4 pt-2 pb-4", nav?.floatBars && "rm-float-scroll")} data-nav-scroll={navScroll}>{children}</div>
      {footer}
    </>
  );
}
// フッター：主ボタン（保存・次へ・決定・適用・削除する など）だけを中央に置く。主ボタンの無い画面には置かない。
// 左下のキャンセル・戻るは 2026-12-16 に無くした（見出しの ← ／ × と役割が重なるため）。確認画面だけ 2026-12-31 から主ボタンの左に「キャンセル」を置く。
// 主ボタンは中央（検索も固定表示のまま中央）。end を付けると右下
// スマホの普通の画面（floatBars）では画面の枠の下端に浮かせ（中身はその裏に潜り込む）、ナビバーと一緒に transform だけで上下する（globals.css の .rm-sticky-footer）
export function SheetFooter({ children, end = false }: { children: ReactNode; end?: boolean }) {
  const floatBars = useContext(SheetNavContext)?.floatBars;
  const floatRef = useOverlayInset("--rm-inset-bottom");
  return (
    <div ref={floatBars ? floatRef : undefined} className={cx("flex items-center gap-3 px-4 py-3 border-t border-line flex-shrink-0", end ? "justify-end" : "justify-center", floatBars && "absolute inset-x-0 bottom-0 rm-sticky-footer")}>
      <div className="flex items-center gap-2 min-w-0">{children}</div>
    </div>
  );
}

// 画面の上に重ねるシート（検索結果の移動先・削除の確認・ラベルなど）。見出しは ← でこのシートを閉じて親に戻り、× で全体を閉じる。
// 端末の「戻る」キーでも、このシートだけを閉じる（設定・検索の中のとき）。footer は SheetFooter（主ボタンがあるときだけ）。
// bare のときは、見出しの下に children をそのまま置く（中身が自分でスクロールとフッターを持つとき）
export function SubSheet({ open, onClose, label, footer, children, z = "z-[60]", className, bare = false, closeSelfOnly = false, onBack }: { open: boolean; onClose: () => void; label: string; footer?: ReactNode; children: ReactNode; z?: string; className?: string; bare?: boolean; closeSelfOnly?: boolean; onBack?: () => void }) {
  const nav = useSubSheetNav(onClose);
  // closeSelfOnly のときは × がこのシートだけを閉じ、下の設定・検索は閉じない（フィルター追加・編集とその確認。2026-12-17）。
  // 戻る画面が無いので ← は出さない。onBack を渡したときだけ ← を出す（戻る先のモーダルがあるとき。タブの条件の追加・編集。2026-12-18）
  const pageNav = useContext(SheetNavContext)?.page;
  // 普通の画面の上に重ねるシートは ← だけで閉じる（× で画面ごと閉じない）
  const subNav = closeSelfOnly ? { onBack, onClose } : pageNav ? { onBack: onClose } : nav;
  useBackCloses(open, onClose, !!useContext(SheetNavContext));
  const parentNav = useContext(SheetNavContext);
  return (
    <SheetNavContext.Provider value={parentNav ? { ...parentNav, columnHeader: undefined, appHeader: false, floatBars: false, legacyPage: false } : parentNav}>
    <Sheet open={open} onClose={onClose} label={label} z={z} page className={className}>
      {bare ? <><SheetHeader title={label} {...subNav} />{children}</> : <SheetPage title={label} {...subNav} footer={footer}>{children}</SheetPage>}
    </Sheet>
    </SheetNavContext.Provider>
  );
}

// 画面の上に重ねる1段（SubSheet と同じ行き来）。中身が自分で SheetPage を持つとき（場所の選択・確認の流れ。modals/actionFlow.ts）に使い、
// 見出しの ← ／ × は children に渡す。hidden のときは出さないが、端末の「戻る」の履歴は持ったまま（上の段を閉じたら戻ってくる）
export function StepSheet({ label, onBack, hidden = false, children, z = "z-[60]" }: { label: string; onBack: () => void; hidden?: boolean; children: (nav: { onBack?: () => void; onClose?: () => void }) => ReactNode; z?: string }) {
  const nav = useSubSheetNav(onBack);
  const parentNav = useContext(SheetNavContext);
  useBackCloses(true, onBack, !!parentNav);
  const subNav = parentNav?.page ? { onBack } : nav;
  return (
    <SheetNavContext.Provider value={parentNav ? { ...parentNav, columnHeader: undefined, appHeader: false, floatBars: false, legacyPage: false } : parentNav}>
      <Sheet open={!hidden} onClose={onBack} label={label} z={z} page>{children(subNav)}</Sheet>
    </SheetNavContext.Provider>
  );
}

// 1行の入力欄の見た目（どの画面の入力欄もこれに揃える。高さ48px・文字16px・丸い形・フォーカスの輪。2026-12-20 本人指示で全入力欄を同じ形・同じ高さに）。
// FIELD_SHAPE は幅を決めない形だけ（数の欄など幅の狭い欄に使う）。FIELD_BOX は前後に文字・ラベルを置く欄の外枠で、中の input は FIELD_BOX_INPUT（枠なし・背景なし）。
// placeholder の色は globals.css で全欄共通（画面側で指定しない）
const FIELD_COLOR = "min-w-0 bg-sunken text-base text-fg-2 px-4 min-h-12 disabled:opacity-40";
const FIELD_FOCUS = "focus:outline-none focus:ring-2 focus:ring-primary";
const FIELD_BASE = `${FIELD_COLOR} rounded-full`;
export const FIELD_SHAPE = `${FIELD_BASE} ${FIELD_FOCUS}`;
export const FIELD_INPUT = `w-full ${FIELD_SHAPE}`;
export const FIELD_BOX = `${FIELD_BASE} flex items-center focus-within:ring-2 focus-within:ring-primary`;
export const FIELD_BOX_INPUT = "flex-1 min-w-0 bg-transparent text-fg-2 focus:outline-none";
// ∨・トグルの要素は設定画面の行の形（2026-12-23 本人指示で全画面を統一。例外なし）：カード（ROW_CARD）と、行の高さ56px・横の余白（ROW_SIZE。設定画面の行 ROW_BODY も同じ数値）。
// FIELD_PICK は選択肢を選ぶ∨の欄（Select・PickField・DatePicker・送信スペースの差出人・宛先・返信元。幅を決めない形だけは FIELD_PICK_SHAPE。中身は PickRowText）
export const ROW_CARD = "bg-surface rounded-card border border-line";
const ROW_SIZE = "min-h-[56px] px-4";
// ∨・トグルの行の押したときの反応と文字（設定画面の行・∨の欄・折りたたみの見出しで共通。項目名 ROW_TITLE、値 ROW_VALUE）
const ROW_PRESS = "transition hover:bg-hover focus:outline-none focus-visible:bg-hover";
const ROW_TITLE_SIZE = "text-sm font-medium";
export const ROW_TITLE = `${ROW_TITLE_SIZE} text-fg`;
const ROW_VALUE = "text-sm text-muted";
export const FIELD_PICK_SHAPE = `min-w-0 ${ROW_CARD} ${ROW_SIZE} flex items-center gap-3 text-left ${ROW_PRESS} disabled:opacity-40`;
export const FIELD_PICK = `w-full ${FIELD_PICK_SHAPE}`;
// 値を出さない∨の欄（PickField hideValue）：項目名と∨だけを両端に置き、横の余白を詰める（320px 幅で3列並べても欄に収まる。2026-12-23 本人指示）
const FIELD_PICK_COMPACT = `w-full min-w-0 ${ROW_CARD} min-h-[56px] px-3 flex items-center justify-between gap-1 text-left ${ROW_PRESS} disabled:opacity-40`;
// ∨の欄の中身：項目名を左、値を右に、どちらも1行で（項目名は縮めず（欄の6割まで）、入らない分は値を…で省略する。狭い幅でも並べ替えず複数行にしない。2026-12-23 本人指示）、右端に∨。設定画面の行と同じ文字（項目名 text-sm font-medium text-fg、値 text-sm text-muted）。
// label が無いとき（Select）は値だけ。lead は値の前に置くもの（差出人のアイコン・日付のカレンダー）
export function PickRowText({ label, value, lead, valueClassName, open }: { label?: ReactNode; value: ReactNode; lead?: ReactNode; valueClassName?: string; open?: boolean }) {
  return (
    <>
      {label !== undefined && <span className={cx("shrink-0 max-w-[60%] truncate", ROW_TITLE)}>{label}</span>}
      <span className={cx("flex-1 min-w-4 flex items-center gap-2", ROW_VALUE, label !== undefined && "justify-end")}>
        {lead}
        <span className={cx("min-w-0 truncate", valueClassName)}>{value}</span>
      </span>
      <ChevronDown open={open} />
    </>
  );
}
// 複数行の欄（署名・自動返信の本文）。文字の大きさ・余白・背景・フォーカスの輪は1行の欄と同じで、丸みだけ行が増えても崩れない角丸にする
export const FIELD_AREA = `w-full ${FIELD_COLOR} py-3 rounded-3xl ${FIELD_FOCUS}`;
// 複数行の欄の外枠（中に入力欄の iframe を置く送信スペースの本文。FIELD_BOX の複数行版）
export const FIELD_AREA_BOX = `${FIELD_COLOR} py-1.5 rounded-3xl focus-within:ring-2 focus-within:ring-primary`;

// 端末の「戻る」キーで、開いているメニュー・シートだけを閉じる（app/lib/menuHistory.ts。開くと履歴を1つ積み、閉じたら戻す）
function useBackCloses(open: boolean, onClose: () => void, enabled = true) {
  const closeRef = useRef(onClose);
  useEffect(() => { closeRef.current = onClose; }, [onClose]);
  useEffect(() => {
    if (!open || !enabled) return;
    return menuHistory.enter(() => closeRef.current());
  }, [open, enabled]);
}

// ---- メニュー（シートの中に縦に並べる。矢印キーで移動、Enter で実行） ----
export type MenuItem = { key: string; label: ReactNode; icon?: ReactNode; danger?: boolean; disabled?: boolean; onSelect: () => void };
export function Menu({ open = true, onClose, items, label }: { open?: boolean; onClose: () => void; items: readonly MenuItem[]; label: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  useEffect(() => {
    if (!open) return;
    const first = moveIndex(items, -1, "ArrowDown");
    if (first >= 0) refs.current[first]?.focus();
  }, [open, items]);
  // 端末の「戻る」キーでメニューだけ閉じる（app/lib/menuHistory.ts）
  useBackCloses(open, onClose);
  const onKeyDown = (e: KeyboardEvent) => {
    if (!isNavKey(e.key)) return;
    e.preventDefault();
    const current = refs.current.findIndex(el => el === document.activeElement);
    const next = moveIndex(items, current, e.key);
    if (next >= 0) refs.current[next]?.focus();
  };
  return (
    <Sheet open={open} onClose={onClose} label={label}>
      <div role="menu" aria-label={label} onKeyDown={onKeyDown} className="p-2">
        {items.map((it, i) => (
          <button key={it.key} ref={el => { refs.current[i] = el; }} type="button" role="menuitem" disabled={it.disabled}
            onClick={() => { onClose(); it.onSelect(); }}
            className={cx(CHOICE_ROW, it.danger && "text-danger-fg")}>
            {it.icon && <span className="flex-shrink-0 w-6 h-6 flex items-center justify-center">{it.icon}</span>}
            <span className={CHOICE_TEXT}>{it.label}</span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

// ---- 選択肢のシート（選択の押した先。スマホは下から、PC は中央。searchable なら上に検索欄を出す〔選択肢が多いもの〕） ----
// 選んでいるものは左のラジオボタン（RadioMark）で示す（2026-12-21 本人指示で右端のチェックを廃止）
const optionText = <T extends string>(o: ChoiceOption<T>): string => o.text ?? (typeof o.label === "string" ? o.label : "");
export function OptionSheet<T extends string>({ onClose, label, options, value, onChange, searchable = false, z = "z-[95]" }: { onClose: () => void; label: string; options: readonly ChoiceOption<T>[]; value: T; onChange: (v: T) => void; searchable?: boolean; z?: string }) {
  const [query, setQuery] = useState("");
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const inputRef = useRef<HTMLInputElement>(null);
  const marks = useChoiceMarks();
  // 設定・検索の中では、端末の「戻る」キーでこのシートだけを閉じる（× と同じ。下の設定・検索は閉じない）
  useBackCloses(true, onClose, !!useContext(SheetNavContext));
  const shown = searchable ? filterOptions(options.map(o => ({ ...o, text: optionText(o) })), query) : options;
  useEffect(() => {
    // 検索欄は、キーボードで使う端末だけ最初から入力できる状態にする（スマホでは勝手にキーボードを出さない）
    if (searchable && matchesMouse()) inputRef.current?.focus();
    else refs.current.find(el => el?.getAttribute("aria-selected") === "true")?.scrollIntoView({ block: "center" });
  }, [searchable]);
  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key !== "ArrowDown" && e.key !== "ArrowUp") return;
    e.preventDefault();
    const current = refs.current.findIndex(el => el === document.activeElement);
    const next = moveIndex(shown, current, e.key);
    if (next >= 0) refs.current[next]?.focus();
  };
  return (
    <Sheet onClose={onClose} label={label} z={z} portal>
      <div onKeyDown={onKeyDown}>
        <SheetHeader title={label} onClose={onClose} />
        {searchable && (
          <div className="px-3 pb-2">
            <input ref={inputRef} type="search" value={query} maxLength={MAX_OPTION_SEARCH_INPUT} onChange={e => setQuery(e.target.value)} placeholder="検索" aria-label={`${label}を検索`}
              className={FIELD_INPUT} />
          </div>
        )}
        <ul role="listbox" aria-label={label} className="p-1.5">
          {shown.map((o, i) => {
            const on = o.value === value;
            return (
              <li key={o.value} role="presentation">
                <button ref={el => { refs.current[i] = el; }} type="button" role="option" aria-selected={on} disabled={o.disabled}
                  onClick={() => { onChange(o.value); onClose(); }}
                  className={choiceRowClass(marks, on)}>
                  {marks && <RadioMark on={on} />}
                  <span className={CHOICE_TEXT}>{o.label}</span>
                </button>
              </li>
            );
          })}
          {shown.length === 0 && <li role="presentation" className="px-3 py-6 text-sm text-faint text-center">見つかりませんでした</li>}
        </ul>
      </div>
    </Sheet>
  );
}
const MAX_OPTION_SEARCH_INPUT = 60;

// ---- 項目名と∨[値] の選択（検索の条件。2026-12-16）。設定画面の行のように項目名を左・値を右に出し（2026-12-23 本人指示）、押すと「モーダルの上のモーダル」で選ぶ ----
// × と「決定」はこのモーダルだけを閉じる（下の検索は閉じない）。選ぶとすぐ反映する。children に関数を渡すと閉じる関数を受け取り、下の「決定」は出さない（入力欄の無いラジオは選ぶと閉じる）。通常の要素を渡すと「決定」を出す（チェックボックス・入力欄を含むもの）。
// ∨の欄は設定画面の行の形（FIELD_PICK）。hideValue は欄に値を出さず項目名と∨だけにする（値は選ぶモーダルの中で見せる。読み上げの名前には値を残す）
export function PickField({ label, value, children, className, hideValue }: {
  label: string; value: string; hideValue?: boolean; children: ReactNode | ((close: () => void) => ReactNode); className?: string;
}) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = useCallback(() => { setOpen(false); buttonRef.current?.focus(); }, []);
  useBackCloses(open, close, !!useContext(SheetNavContext));
  return (
    <div className={className}>
      <button ref={buttonRef} type="button" aria-haspopup="dialog" aria-expanded={open} aria-label={`${label}: ${value}`} onClick={() => setOpen(true)}
        className={hideValue ? FIELD_PICK_COMPACT : FIELD_PICK}>
        {hideValue ? <><span className={cx("min-w-0 truncate", ROW_TITLE)}>{label}</span><ChevronDown /></> : <PickRowText label={label} value={value} />}
      </button>
      {open && (
        <Sheet onClose={close} label={label} z="z-[95]" page portal>
          <SheetHeader title={label} onClose={close} />
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-2 pb-4">
            {typeof children === "function" ? children(close) : children}
          </div>
          {typeof children !== "function" && <SheetFooter><Button variant="primary" onClick={close}>決定</Button></SheetFooter>}
        </Sheet>
      )}
    </div>
  );
}

// ---- 見出し付きの1行の入力欄（PickField の入力版。見出し・欄・注記の形を PickField と同じにする。2026-12-22 本人指示でタブの名前に使う） ----
// 入力欄の見出し（FIELD_LABEL）・エラー（FIELD_ERROR）。欄が1つでない見出し（連絡先のラベルのメンバー・署名）も同じ文字にする
export const FIELD_LABEL = "block text-xs font-bold text-muted mb-1";
export const FIELD_ERROR = "text-[11px] text-danger-fg mt-1 break-all";
// onEnter は Enter（変換確定の Enter は除く）で呼ぶ。inputLabel は見出しと違う読み上げ名にするとき
export function InputField({ label, value, onChange, placeholder, maxLength, error, disabled, autoFocus, onEnter, id: idProp, inputLabel, className }: {
  label: string; value: string; onChange: (v: string) => void; placeholder?: string; maxLength?: number; error?: ReactNode;
  disabled?: boolean; autoFocus?: boolean; onEnter?: () => void; id?: string; inputLabel?: string; className?: string;
}) {
  const autoId = useId();
  const id = idProp ?? autoId;
  return (
    <div className={className}>
      <label htmlFor={id} className={FIELD_LABEL}>{label}</label>
      <input id={id} type="text" value={value} maxLength={maxLength} placeholder={placeholder} disabled={disabled} autoFocus={autoFocus} aria-label={inputLabel}
        onChange={(e) => onChange(e.target.value)}
        onKeyDown={onEnter ? (e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); onEnter(); } } : undefined}
        className={FIELD_INPUT} />
      {error && <div className={FIELD_ERROR}>{error}</div>}
    </div>
  );
}

// 選択肢の左にチェックボックスを並べた一覧（PickField の中身。長い値も折り返す）。最後に残った1つは外せない（lib/searchPick.ts）。
// allowEmpty なら全部外せる（設定の複数選択の∨。SettingsMultiRow）
export function CheckList<T extends string>({ options, picked, onToggle, label, allowEmpty = false }: { options: readonly { value: T; label: ReactNode }[]; picked: readonly T[]; onToggle: (v: T) => void; label: string; allowEmpty?: boolean }) {
  const marks = useChoiceMarks();
  return (
    <div role="group" aria-label={label} className="flex flex-col">
      {options.map(o => {
        const on = picked.includes(o.value);
        const last = !allowEmpty && on && picked.length === 1;
        return (
          <button key={o.value} type="button" role="checkbox" aria-checked={on} aria-disabled={last || undefined} onClick={() => { if (!last) onToggle(o.value); }}
            className={cx(choiceRowClass(marks, on), last && "cursor-default")}>
            {marks && <CheckMark state={on} />}
            <span className={CHOICE_TEXT}>{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// ---- 選択（ドロップダウンの代わり。押すとスマホは下からのシート、PC はボタンの下に一覧を出す。searchable なら両方とも検索できるシート） ----
// ボタンは∨の欄の形（FIELD_PICK。項目名は出さず値だけ）。一覧は選んでいるものを左のラジオボタンで示す
export function Select<T extends string>({ value, options, onChange, label, disabled, className, searchable = false }: { value: T; options: readonly ChoiceOption<T>[]; onChange: (v: T) => void; label: string; disabled?: boolean; className?: string; searchable?: boolean }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const popRef = useRef<HTMLDivElement>(null);
  // PC の一覧の位置（body に出して画面に固定する。スクロールする箱に切られたり、後ろの欄の下に隠れたりしないように）
  const [place, setPlace] = useState<ReturnType<typeof popoverPlacement> | null>(null);
  const current = options.find(o => o.value === value);
  const marks = useChoiceMarks();
  const close = () => { setOpen(false); buttonRef.current?.focus(); };
  const openList = () => { setActive(options.findIndex(o => o.value === value)); setPlace(null); setOpen(true); };
  // 設定・検索などシートの中では、PC・スマホとも「モーダルの上のモーダル」（OptionSheet。戻るキーの履歴もそちらで積む）。
  // 外では、スマホは下からのシート、PC はボタンの下の一覧
  const inSheet = !!useContext(SheetNavContext);
  const modal = searchable || selectUsesModal(inSheet);
  const sheetRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open || modal) return;
    const onDown = (e: PointerEvent) => { const t = e.target as Node; if (!wrapRef.current?.contains(t) && !popRef.current?.contains(t) && !sheetRef.current?.contains(t)) setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open, modal]);
  useEffect(() => {
    if (!open || modal) return;
    const update = () => { const r = buttonRef.current?.getBoundingClientRect(); if (r) setPlace(popoverPlacement(r, window.innerHeight, 288)); };
    update();
    // 外側の箱をスクロール・画面の大きさを変えたら付いていく（一覧の中のスクロールは除く）
    const onScroll = (e: Event) => { if (!popRef.current?.contains(e.target as Node)) update(); };
    window.addEventListener("scroll", onScroll, true);
    window.addEventListener("resize", update);
    return () => { window.removeEventListener("scroll", onScroll, true); window.removeEventListener("resize", update); };
  }, [open, modal]);
  const pick = (i: number) => { const o = options[i]; if (!o || o.disabled) return; onChange(o.value); close(); };
  const onKeyDown = (e: KeyboardEvent) => {
    if (!open) {
      if (e.key === "ArrowDown" || e.key === "ArrowUp" || e.key === "Enter" || e.key === " ") { e.preventDefault(); openList(); }
      return;
    }
    if (e.key === "Escape") { e.preventDefault(); e.stopPropagation(); close(); return; }
    if (e.key === "Enter" || e.key === " ") { e.preventDefault(); pick(active); return; }
    if (isNavKey(e.key)) { e.preventDefault(); setActive(moveIndex(options, active, e.key)); }
  };
  const list = (
    <ul id={listId} role="listbox" aria-label={label} className="p-1.5">
      {options.map((o, i) => {
        const on = o.value === value;
        return (
          <li key={o.value} role="option" aria-selected={on} aria-disabled={o.disabled || undefined}
            onClick={() => pick(i)} onPointerEnter={() => setActive(i)}
            className={cx(choiceRowClass(marks, on), "cursor-pointer", o.disabled ? "opacity-40 cursor-default" : i === active && !(on && !marks) && "bg-hover")}>
            {marks && <RadioMark on={on} />}
            <span className={CHOICE_TEXT}>{o.label}</span>
          </li>
        );
      })}
    </ul>
  );
  return (
    <div ref={wrapRef} className={cx("relative", className)}>
      <button ref={buttonRef} type="button" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-label={label}
        onClick={() => (open ? close() : openList())} onKeyDown={onKeyDown}
        className={FIELD_PICK}>
        <PickRowText value={current?.label ?? ""} open={open} />
      </button>
      {open && modal && <OptionSheet label={label} options={options} value={value} onChange={onChange} onClose={close} searchable={searchable} />}
      {open && !modal && (
        <>
          {/* PC：ボタンの下（入らなければ上）に重ねる。body に出すのは、スクロールする箱（宛先の一覧など）に切られて Cc／Bcc が選べなかったため（2026-12-15） */}
          {place && createPortal(
            <div ref={popRef} className="hidden sm:block fixed z-[96] overflow-y-auto bg-app border border-line rounded-xl shadow-pop rm-pop-in"
              style={{ top: place.top, bottom: place.bottom, left: place.left, minWidth: place.width, maxHeight: place.maxHeight }}>{list}</div>,
            document.body,
          )}
          {/* スマホ：下からのシート */}
          <div ref={sheetRef} className="sm:hidden"><Sheet onClose={close} label={label} z="z-[95]" portal><SheetHeader title={label} onClose={close} />{list}</Sheet></div>
        </>
      )}
    </div>
  );
}

// ---- トースト（画面の下の中央に出る短い知らせ。error は押せる〔次の行動のボタンを入れられる〕） ----
export function Toast({ kind = "info", icon, children }: { kind?: "info" | "error"; icon?: ReactNode; children: ReactNode }) {
  return (
    <div role={kind === "error" ? "alert" : "status"}
      className={cx("fixed rm-fab-bottom bottom-[calc(5.75rem+env(safe-area-inset-bottom))] sm:bottom-6 left-1/2 -translate-x-1/2 z-[80] max-w-[90vw] px-4 py-3 rounded-2xl shadow-pop border bg-surface text-fg text-sm font-bold text-center flex items-center justify-center gap-2 rm-toast-in",
        kind === "error" ? "border-danger/60" : "border-line pointer-events-none")}>
      {icon}{children}
    </div>
  );
}

// ---- 設定のグループ化リスト（iOS 風。README §14.6） ----
// グループ＝角丸のカードに行を縦に並べ、行のあいだに細い線を引く。title はカードの上、footer は下の小さな説明
export function SettingsGroup({ title, footer, className, children }: { title?: ReactNode; footer?: ReactNode; className?: string; children: ReactNode }) {
  return (
    <section className={cx("mt-6 first:mt-0", className)}>
      {title && <h3 className="px-4 mb-1.5 text-xs font-bold text-muted">{title}</h3>}
      <div className="bg-surface rounded-card border border-line overflow-hidden divide-y divide-line">{children}</div>
      {footer && <p className="px-4 mt-1.5 text-xs text-faint leading-relaxed">{footer}</p>}
    </section>
  );
}

// 行の左の色付き丸角アイコン
const ROW_ICON_PATHS = {
  sort: "M7 4v16M7 20l-3-3M7 20l3-3M17 20V4M17 4l-3 3M17 4l3 3",
  theme: "M12 3v2M12 19v2M3 12h2M19 12h2M5.6 5.6l1.4 1.4M17 17l1.4 1.4M5.6 18.4L7 17M17 7l1.4-1.4M12 8a4 4 0 100 8 4 4 0 000-8z",
  text: "M4 19l5-14 5 14M6 14h6M16 19l3-8 2 8M17 17h4",
  enter: "M20 5v7a3 3 0 01-3 3H5M5 15l4-4M5 15l4 4",
  link: "M10 14a4 4 0 005.7 0l3-3a4 4 0 00-5.7-5.7l-1 1M14 10a4 4 0 00-5.7 0l-3 3A4 4 0 0011 18.7l1-1",
  bell: "M6 16V11a6 6 0 1112 0v5l2 2H4zM10 20a2 2 0 004 0",
  undo: "M9 14L4 9l5-5M4 9h10a6 6 0 010 12h-3",
  filter: "M4 5h16l-6 8v6l-4-2v-4z",
  tabs: "M4 6h16M4 12h16M4 18h10",
  user: "M12 12a4 4 0 100-8 4 4 0 000 8zM4 20a8 8 0 0116 0",
  mail: "M4 6h16v12H4zM4 7l8 6 8-6",
  image: "M4 5h16v14H4zM4 16l5-5 4 4 3-3 4 4M9 9h.01",
  pen: "M4 20l4-1 11-11-3-3L5 16zM14 6l3 3",
  globe: "M12 3a9 9 0 100 18 9 9 0 000-18zM3 12h18M12 3c3 3 3 15 0 18M12 3c-3 3-3 15 0 18",
  palette: "M12 3a9 9 0 100 18c1.5 0 2-1 1.5-2s0-2 1.5-2h2a3 3 0 003-3c0-6-4-11-8-11zM8 11h.01M12 8h.01M16 11h.01",
  reset: "M4 4v6h6M4 10a8 8 0 112 8",
  eye: "M2 12s4-7 10-7 10 7 10 7-4 7-10 7S2 12 2 12zM12 9a3 3 0 100 6 3 3 0 000-6z",
  check: "M4 12l5 5L20 6",
  signal: "M5 12a10 10 0 0114 0M8 15a6 6 0 018 0M12 19h.01",
  calendar: "M4 6h16v14H4zM4 10h16M8 3v4M16 3v4",
  plus: "M12 5v14M5 12h14",
  at: "M16 12a4 4 0 11-8 0 4 4 0 018 0zM16 12v1.5a2.5 2.5 0 005 0V12a9 9 0 10-3.5 7.1",
  logout: "M10 4H5v16h5M15 8l4 4-4 4M19 12H9",
  reauth: "M12 4l9 16H3zM12 10v4M12 17h.01",
  home: "M4 11l8-7 8 7M6 10v10h12V10M10 20v-5h4v5",
  chat: "M4 5h16v11H9l-5 4z",
  search: "M11 4a7 7 0 100 14 7 7 0 000-14zM16 16l4 4",
  sliders: "M4 7h10M18 7h2M4 17h2M10 17h10M16 5v4M8 15v4",
  swipe: "M3 12h18M3 12l4-4M3 12l4 4M21 12l-4-4M21 12l-4 4",
  arrowRight: "M5 12h14M13 6l6 6-6 6",
  arrowLeft: "M19 12H5M11 6l-6 6 6 6",
  tabBarTop: "M3 4h18v6H3zM3 15h12M3 19h8",
  tabBarBottom: "M3 14h18v6H3zM3 5h8M3 9h12",
  count: "M12 3a9 9 0 100 18 9 9 0 000-18zM10 10l2-1.5V16",
  bold: "M7 4h6a4 4 0 010 8H7zM7 12h7a4 4 0 010 8H7z",
  frame: "M4 4h16v16H4zM8 8h8v8H8z",
  pointer: "M6 3l13 7-6 2 3 6-3 1-3-6-4 4z",
  chevronsRight: "M6 6l6 6-6 6M13 6l6 6-6 6",
  chevronsLeft: "M18 6l-6 6 6 6M11 6l-6 6 6 6",
  bookmark: "M6 3h12v18l-6-4-6 4z",
  composer: "M4 7h16v10H4zM8 12h6",
  doc: "M6 3h9l4 4v14H6zM9 12h7M9 16h7",
  video: "M3 6h13v12H3zM16 10l5-3v10l-5-3",
  users: "M9 11a3 3 0 100-6 3 3 0 000 6zM3 19a6 6 0 0112 0M17 8a3 3 0 010 6M21 19a5 5 0 00-3-4.5",
  idcard: "M3 5h18v14H3zM8 11a2 2 0 100-4 2 2 0 000 4zM5 16a3 3 0 016 0M14 10h4M14 14h4",
  clock: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 7v5l3 2",
  send: "M21 3L3 11l7 3 3 7zM10 14l11-11",
  hash: "M5 9h14M5 15h14M10 4L8 20M16 4l-2 16",
  checks: "M2 12l5 5L17 7M10 16l1 1L22 7",
  translate: "M4 5h9M8 3v2M6 5c0 4 3 7 6 8M12 5c0 4-3 7-6 8M13 20l4-9 4 9M14.5 17h5",
  book: "M5 4h11a3 3 0 013 3v13H8a3 3 0 01-3-3zM5 17a3 3 0 013-3h11",
  heading: "M6 4v16M18 4v16M6 12h12",
  highlight: "M4 21h16M7 17l9-9 3 3-9 9H7z",
  sync: "M4 10a8 8 0 0114-3M18 3v4h-4M20 14a8 8 0 01-14 3M6 21v-4h4",
  updown: "M12 3v18M8 7l4-4 4 4M8 17l4 4 4-4",
  navbar: "M4 15h16v5H4zM8 17.5h.01M12 17.5h.01M16 17.5h.01",
  drop: "M12 3s6 6.5 6 11a6 6 0 01-12 0c0-4.5 6-11 6-11z",
  checkSquare: "M4 4h16v16H4zM8 12l3 3 5-6",
  badge: "M12 3a9 9 0 100 18 9 9 0 000-18zM12 9a3 3 0 100 6 3 3 0 000-6z",
  header: "M4 4h16v5H4zM4 14h12M4 18h8",
  navbarHide: "M4 16h16v4H4zM12 4v7M9 8l3 3 3-3",
  open: "M14 4h6v6M20 4l-9 9M18 14v6H4V6h6",
} as const;
// アクションバーと同じ意味の行は、アクションバーのアイコンをそのまま使う（複製しない。2027-01-01 本人指示）
const ACTION_BAR_ROW_ICONS = {
  trash: TrashIcon, archive: ArchiveIcon, pin: PinIcon, label: LabelIcon,
  star: (p: { className: string }) => <StarIcon className={p.className} filled={false} />,
  flag: (p: { className: string }) => <ImportantIcon className={p.className} filled={false} />,
} as const;
export type RowIconName = keyof typeof ROW_ICON_PATHS | keyof typeof ACTION_BAR_ROW_ICONS;
// 文言が同じ設定項目は同じアイコンにする（設定のホーム・チャット・検索・共通。2027-01-01 本人指示）
export const SHARED_ROW_ICONS = {
  gesture: "swipe", slideRight: "arrowRight", slideLeft: "arrowLeft", unreadCount: "count", language: "globe", unreadBold: "bold", unreadAccent: "frame",
} as const satisfies Record<string, RowIconName>;
export type RowIconColor = "purple" | "blue" | "green" | "orange" | "red" | "pink" | "gray" | "teal";
/** 設定の行の左のアイコン。背景は透明で白い線だけ（2026-12-19 本人指示）。`color` は呼び出し側との互換のためだけに受け取り、描画には使わない */
export function RowIcon({ name }: { name: RowIconName; color?: RowIconColor }) {
  return (
    <span aria-hidden="true" className="flex-shrink-0 w-8 h-8 rounded-lg flex items-center justify-center text-white">
      {name in ACTION_BAR_ROW_ICONS
        ? (() => { const Icon = ACTION_BAR_ROW_ICONS[name as keyof typeof ACTION_BAR_ROW_ICONS]; return <Icon className={ACTION_BAR_ICON} />; })()
        : <svg viewBox="0 0 24 24" className={ACTION_BAR_ICON} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={ROW_ICON_PATHS[name as keyof typeof ROW_ICON_PATHS]} /></svg>}
    </span>
  );
}

// 行の右端の印（2026-12-18 本人指示で統一）：同じモーダルの中で画面が進むときは ＞、新たにモーダルが表示されるときは ∨
const Chevron = () => <svg aria-hidden="true" viewBox="0 0 16 16" className="w-4 h-4 flex-shrink-0 text-faint" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3l5 5-5 5" /></svg>;
// 開閉できる見出し（フィルターの条件・アクション。設定画面の行のような、丸いアイコン・見出し・∨／∧。閉じても中身は保持する。
// 2026-12-17 に FilterTool で作り、2026-12-22 に kit へ移した）
export function CollapsibleSection({ title, icon, color, open, onToggle, disabled, className, children }: {
  title: string; icon: RowIconName; color: RowIconColor; open: boolean; onToggle: () => void; disabled?: boolean; className?: string; children: ReactNode;
}) {
  return (
    <div className={cx(ROW_CARD, "overflow-hidden", className)}>
      {/* 見出しの行は設定画面の行と同じ大きさ（アイコン・項目名・∨。高さ56px以上。2026-12-23 本人指示） */}
      <button type="button" aria-expanded={open} onClick={onToggle} disabled={disabled}
        className={cx(ROW_BODY, ROW_PRESS, "disabled:opacity-40 disabled:pointer-events-none")}>
        <RowIcon name={icon} color={color} />
        <RowText title={title} />
        <ChevronDown open={open} />
      </button>
      <div className={open ? "space-y-4 px-4 pb-4 pt-1 border-t border-line" : "hidden"}>{children}</div>
    </div>
  );
}
// 追加の＋ボタン（入力欄と同じ大きさの横長の丸、＋は中央。フィルターのキーワード・条件、タブの条件で共通。2027-01-02 本人指示で共通部品に）
export function AddPillButton({ label, onClick, disabled }: { label: string; onClick: () => void; disabled?: boolean }) {
  return (
    <button type="button" aria-label={label} title={label} disabled={disabled} onClick={onClick}
      className="w-full min-h-12 rounded-full bg-sunken text-fg-2 flex items-center justify-center transition hover:bg-hover disabled:opacity-40 disabled:pointer-events-none">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="w-6 h-6" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
    </button>
  );
}
// 条件の一覧（OR。フィルターとタブの条件で共通。2027-01-02 本人指示）。条件ごとに開閉し、同時に開くのは1つだけ（open）。
// 見出しは条件の要約（2つ目からは「または」）、右に削除（onDelete があるとき）。閉じても中身は保持する
export function ConditionList({ titles, open, onOpen, onDelete, render }: {
  titles: string[]; open: number | null; onOpen: (i: number | null) => void; onDelete?: (i: number) => void; render: (i: number) => ReactNode;
}) {
  return (
    <div className="space-y-2">
      {titles.map((title, i) => (
        <div key={i} className={cx(ROW_CARD, "overflow-hidden")}>
          <div className="flex items-center">
            <button type="button" aria-expanded={open === i} onClick={() => onOpen(open === i ? null : i)} className={cx(ROW_BODY, ROW_PRESS, "flex-1 min-w-0")}>
              <RowText title={title} desc={i > 0 ? "または" : undefined} />
              <ChevronDown open={open === i} />
            </button>
            {onDelete && (
              <IconButton label="この条件を削除" onClick={() => onDelete(i)} className="mr-2 flex-shrink-0">
                <TrashIcon className={ACTION_BAR_ICON} />
              </IconButton>
            )}
          </div>
          {open === i && <div className="space-y-4 px-4 pb-4 pt-1 border-t border-line">{render(i)}</div>}
        </div>
      ))}
    </div>
  );
}
export const ChevronDown = ({ open = false }: { open?: boolean }) => <svg aria-hidden="true" viewBox="0 0 16 16" className={cx("w-4 h-4 flex-shrink-0 text-faint transition-transform", open && "rotate-180")} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6l5 5 5-5" /></svg>;

type RowBase = { icon?: ReactNode; title: ReactNode; desc?: ReactNode; danger?: boolean; disabled?: boolean; className?: string };
const ROW_BODY = `w-full flex items-center gap-3 ${ROW_SIZE} py-2 text-left`;
// choice の行（設定の行の形で選ぶ行。リセットの分類）は、高さだけ選択の行（CHOICE_ROW_MIN）にそろえる
const ROW_BODY_CHOICE = `w-full flex items-center gap-3 ${CHOICE_ROW_MIN} ${CHOICE_ROW_GAP} px-4 py-2 text-left`;
function RowText({ title, desc, danger, dim }: Pick<RowBase, "title" | "desc" | "danger"> & { dim?: boolean }) {
  return (
    <span className="min-w-0 flex-1">
      {/* 長いアドレス等は折り返して全部読めるようにする（右のトグル・値に被らない。2026-12-18） */}
      <span className={cx("block break-all", ROW_TITLE_SIZE, danger ? "text-danger-fg" : dim ? "text-fg-3" : "text-fg")}>{title}</span>
      {desc && <span className="block text-xs text-faint leading-relaxed mt-0.5 break-all">{desc}</span>}
    </span>
  );
}
// 値と矢印の行（押すと onClick）。onClick が無いときは、押せない説明の行。
// indicator："next"（既定）＝同じモーダルの中で画面が進む ＞、"modal"＝新たにモーダルが表示される ∨、"none"＝印なし
export function SettingsRow({ icon, title, desc, value, onClick, chevron = true, indicator, danger, disabled, className, right, choice }: RowBase & { value?: ReactNode; onClick?: () => void; chevron?: boolean; indicator?: "next" | "modal" | "none"; right?: ReactNode; choice?: boolean }) {
  const mark = indicator ?? (chevron ? "next" : "none");
  const rowBody = choice ? ROW_BODY_CHOICE : ROW_BODY;
  const body = (
    <>
      {icon}
      <RowText title={title} desc={desc} danger={danger} />
      {value !== undefined && value !== "" && <span className={cx("truncate max-w-[45%] text-right", ROW_VALUE)}>{value}</span>}
      {right}
      {onClick && mark === "next" && <Chevron />}
      {onClick && mark === "modal" && <ChevronDown />}
    </>
  );
  if (!onClick) return <div className={cx(rowBody, className)}>{body}</div>;
  return <button type="button" onClick={onClick} disabled={disabled} className={cx(rowBody, ROW_PRESS, "disabled:opacity-40", className)}>{body}</button>;
}
// オン／オフの行（行全体が押せるスイッチ）
export function ToggleRow({ icon, title, desc, checked, onChange, disabled, className, dim }: RowBase & { dim?: boolean; checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} disabled={disabled} onClick={() => onChange(!checked)}
      className={cx(ROW_BODY, ROW_PRESS, "disabled:cursor-default", className)}>
      {icon}
      <RowText title={title} desc={desc} dim={dim} />
      <SwitchMark checked={checked} disabled={disabled} />
    </button>
  );
}
// カードに入れた1行のトグル（設定のグループの外に1つだけ置くトグル。フィルターの「Google Chatを除外する」。2026-12-23）
export function ToggleCard({ className, ...row }: RowBase & { checked: boolean; onChange: (next: boolean) => void }) {
  return <div className={cx(ROW_CARD, "overflow-hidden", className)}><ToggleRow {...row} /></div>;
}
// 選ぶ行（右に今の値。押すと選択肢のシート＝新たにモーダルが出るので右端は ∨。searchable なら検索できる）
export function SelectRow<T extends string>({ icon, title, desc, value, options, onChange, label, disabled, searchable, className }: Omit<RowBase, "title"> & { title: string; value: T; options: readonly ChoiceOption<T>[]; onChange: (v: T) => void; label?: string; searchable?: boolean }) {
  const [open, setOpen] = useState(false);
  const current = options.find(o => o.value === value);
  return (
    <>
      <SettingsRow icon={icon} title={title} desc={desc} value={current?.label ?? ""} disabled={disabled} className={className} indicator="modal" onClick={() => setOpen(true)} />
      {open && <OptionSheet label={label ?? title} options={options} value={value} onChange={onChange} onClose={() => setOpen(false)} searchable={searchable} />}
    </>
  );
}

// 複数選べる行（右に選んでいるものを並べ、押すと PickField と同じ「モーダルの上のモーダル」でチェックボックスを選ぶ。新たにモーダルが出るので右端は ∨）。
// 1つだけ選ぶものは SelectRow（ラジオ）。「両方」「なし」の選択肢は作らず、それぞれを選ぶ（2026-12-21 本人指示）。選ぶとすぐ反映し、× と「決定」はこのモーダルだけを閉じる
// lead は行の左に置く、∨とは別に押せる部品（リセットの画面の「全部選ぶ」チェックボックス。2026-12-22）。行のボタンの外に並べる（ボタンを入れ子にしない）。
// onAll は選択の行の印を出さない設定のとき、lead の代わりにモーダルの先頭に出す「すべて選ぶ」の行（リセットの画面。2026-12-23）
export function SettingsMultiRow<T extends string>({ icon, title, desc, options, picked, onToggle, label, emptyText, disabled, className, lead, onAll, choice }: RowBase & {
  options: readonly { value: T; label: string }[]; picked: readonly T[]; onToggle: (v: T) => void; label: string; emptyText: string; lead?: ReactNode; onAll?: (on: boolean) => void; choice?: boolean;
}) {
  const marks = useChoiceMarks();
  const [open, setOpen] = useState(false);
  const close = useCallback(() => setOpen(false), []);
  useBackCloses(open, close, !!useContext(SheetNavContext));
  const value = options.filter(o => picked.includes(o.value)).map(o => o.label).join("・") || emptyText;
  return (
    <>
      {lead ? (
        <div className="flex items-stretch">
          {lead}
          <div className="flex-1 min-w-0"><SettingsRow icon={icon} title={title} desc={desc} value={value} disabled={disabled} className={className} indicator="modal" choice={choice} onClick={() => setOpen(true)} /></div>
        </div>
      ) : <SettingsRow icon={icon} title={title} desc={desc} value={value} disabled={disabled} className={className} indicator="modal" choice={choice} onClick={() => setOpen(true)} />}
      {open && (
        <Sheet onClose={close} label={label} z="z-[95]" page portal>
          <SheetHeader title={label} onClose={close} />
          <div className="flex-1 min-h-0 overflow-y-auto overscroll-contain px-4 pt-2 pb-4">
            {onAll && !marks && (() => {
              const n = options.filter(o => picked.includes(o.value)).length;
              const all: CheckState = n > 0 && n === options.length ? "all" : n > 0 ? "some" : "none";
              return (
                <button type="button" role="checkbox" aria-checked={ariaChecked(all)} onClick={() => onAll(all !== "all")}
                  className={cx(choiceRowClass(false, all), "font-bold")}>
                  <span className={CHOICE_TEXT}>すべて選ぶ</span>
                </button>
              );
            })()}
            <CheckList label={label} options={options} picked={picked} onToggle={onToggle} allowEmpty />
          </div>
          <SheetFooter><Button variant="primary" onClick={close}>決定</Button></SheetFooter>
        </Sheet>
      )}
    </>
  );
}

// ---- 日付選択（<input type="date"> の代わり。月送り・今日・クリア・矢印キー操作。値は "YYYY-MM-DD"、空は未設定） ----
function Calendar({ value, min, max, onPick, onClear }: { value: string; min?: string; max?: string; onPick: (date: string) => void; onClear: () => void }) {
  const today = todayInput();
  const initial = parseDateInput(value) ?? parseDateInput(today)!;
  const [focus, setFocus] = useState<YMD>(initial);
  const [view, setView] = useState({ y: initial.y, m: initial.m });
  const gridRef = useRef<HTMLDivElement>(null);
  const moved = useRef(true); // 開いたとき、選んでいる日（なければ今日）にキーボードの印を置く
  const focusStr = formatDateInput(focus);
  const cells = monthGrid(view.y, view.m);
  const tabTarget = cells.some(c => c.date === focusStr) ? focusStr : cells.find(c => c.inMonth)?.date;
  useEffect(() => {
    if (!moved.current) return;
    moved.current = false;
    gridRef.current?.querySelector<HTMLButtonElement>(`[data-date="${focusStr}"]`)?.focus();
  }, [focusStr, view]);
  const go = (delta: number) => setView(v => shiftMonth(v.y, v.m, delta));
  const onKeyDown = (e: KeyboardEvent) => {
    if (!isCalendarKey(e.key)) return;
    e.preventDefault();
    const next = moveDate(parseDateInput(document.activeElement?.getAttribute("data-date") ?? "") ?? focus, e.key);
    if (!inRange(formatDateInput(next), min, max)) return;
    moved.current = true;
    setFocus(next);
    setView({ y: next.y, m: next.m });
  };
  const weeks = [0, 1, 2, 3, 4, 5].map(w => cells.slice(w * 7, w * 7 + 7));
  const nav = "w-10 h-10 pointer-coarse:w-tap pointer-coarse:h-tap inline-flex items-center justify-center rounded-full text-fg-3 hover:bg-hover transition";
  return (
    <div className="p-3">
      <div className="flex items-center justify-between mb-1">
        <button type="button" aria-label="前の月" onClick={() => go(-1)} className={nav}>
          <svg aria-hidden="true" viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M10 3L5 8l5 5" /></svg>
        </button>
        <div aria-live="polite" className="text-base font-bold text-fg">{view.y}年{view.m}月</div>
        <button type="button" aria-label="次の月" onClick={() => go(1)} className={nav}>
          <svg aria-hidden="true" viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M6 3l5 5-5 5" /></svg>
        </button>
      </div>
      <div role="grid" aria-label={`${view.y}年${view.m}月`} ref={gridRef} onKeyDown={onKeyDown}>
        <div role="row" className="grid grid-cols-7 text-center text-xs text-muted mb-1">
          {WEEKDAY_LABELS.map(d => <div key={d} role="columnheader" className="py-1">{d}</div>)}
        </div>
        {weeks.map((week, wi) => (
          <div key={wi} role="row" className="grid grid-cols-7">
            {week.map(c => {
              const on = c.date === value;
              const ok = inRange(c.date, min, max);
              return (
                <button key={c.date} type="button" role="gridcell" data-date={c.date} aria-selected={on} aria-current={c.date === today ? "date" : undefined}
                  aria-label={displayDate(c.date)} disabled={!ok} tabIndex={c.date === tabTarget ? 0 : -1}
                  onClick={() => onPick(c.date)}
                  className={cx("h-10 pointer-coarse:h-11 m-0.5 rounded-full text-sm tabular-nums transition disabled:opacity-30",
                    on ? "bg-primary text-white font-bold" : cx("hover:bg-hover", c.inMonth ? "text-fg-2" : "text-faint", c.date === today && "ring-1 ring-primary text-primary font-bold"))}>
                  {c.day}
                </button>
              );
            })}
          </div>
        ))}
      </div>
      <div className="flex items-center justify-between gap-2 mt-2">
        <Button variant="ghost" size="sm" onClick={onClear}>クリア</Button>
        <Button variant="secondary" size="sm" disabled={!inRange(today, min, max)} onClick={() => onPick(today)}>今日</Button>
      </div>
    </div>
  );
}
export function DatePicker({ value, onChange, label, min, max, placeholder = "未設定", disabled, className }: { value: string; onChange: (next: string) => void; label: string; min?: string; max?: string; placeholder?: string; disabled?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const close = () => { setOpen(false); buttonRef.current?.focus(); };
  useBackCloses(open, close, !!useContext(SheetNavContext));
  const text = displayDate(value);
  return (
    <>
      <button ref={buttonRef} type="button" disabled={disabled} aria-haspopup="dialog" aria-label={`${label}：${text || placeholder}`} onClick={() => setOpen(true)}
        className={cx(FIELD_PICK, className)}>
        {/* 項目名を左、日付を右に。押すと新たにモーダルが出るので ∨（2026-12-18 統一） */}
        <PickRowText label={label} value={text || placeholder} valueClassName={text ? undefined : "text-faint"}
          lead={<svg aria-hidden="true" viewBox="0 0 24 24" className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={ROW_ICON_PATHS.calendar} /></svg>} />
      </button>
      {open && (
        <Sheet onClose={close} label={label} z="z-[95]" portal>
          <SheetHeader title={label} onClose={close} />
          <Calendar value={value} min={min} max={max} onPick={d => { onChange(d); close(); }} onClear={() => { onChange(""); close(); }} />
        </Sheet>
      )}
    </>
  );
}

// 読み込みの知らせ（lib/loadRetry.ts。2026-12-27 本人指示）。読み込み中は「読み込み中」、取り直しても読めなかったときだけ「〇〇の読み込みに失敗しました」と「再試行」
export function LoadingNote({ className }: { className?: string }) {
  return <div className={cx("text-xs text-faint", className)}>{LOADING}</div>;
}
export function LoadFailed({ target, onRetry, className }: { target: string; onRetry: () => void; className?: string }) {
  return (
    <div className={cx("flex flex-wrap items-center gap-x-1 text-xs text-faint", className)}>
      <span>{loadFailed(target)}</span>
      <button type="button" onClick={onRetry} className="min-h-9 pointer-coarse:min-h-tap px-3 font-bold text-primary hover:text-fg">{RETRY}</button>
    </div>
  );
}
