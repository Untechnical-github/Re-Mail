"use client";

// 内製部品（README §14.1）。OS 標準の見た目の部品の代わりに、ここの部品を使う。
// 色・角丸・動きは globals.css のトークン（bg-app・text-fg・bg-primary・rounded-card など）だけで決め、ライト／ダークはトークンで切り替わる。
// タップ領域はタッチ端末で最低44px（min-h-tap）。キーボード操作・フォーカスの印・読み上げのラベルはここで持つ。
// 判定（矢印キーの移動・3つの状態・バッジの数）は app/lib/uiKit.ts
import { useEffect, useId, useRef, useState, type ButtonHTMLAttributes, type KeyboardEvent, type ReactNode } from "react";
import { ariaChecked, badgeLabel, isNavKey, moveIndex, type CheckState } from "../lib/uiKit";
import { avatarHue, avatarInitial } from "../lib/chatListUi";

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
// 大きさは className で決める（一覧の行は48px／タッチ端末52px、トークのヘッダー40px、吹き出しの横32px）
export function Avatar({ name, className = "w-12 h-12 text-lg" }: { name: string; className?: string }) {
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
export function Toggle({ checked, onChange, label, disabled, className }: { checked: boolean; onChange: (next: boolean) => void; label: string; disabled?: boolean; className?: string }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} disabled={disabled}
      onClick={() => onChange(!checked)}
      className={cx("relative inline-flex flex-shrink-0 items-center w-[52px] h-8 rounded-full transition-colors disabled:opacity-40", checked ? "bg-primary" : "bg-control", className)}>
      <span aria-hidden="true" className={cx("absolute left-1 w-6 h-6 rounded-full bg-white shadow-sm transition-transform", checked && "translate-x-5")} />
    </button>
  );
}

// ---- チェックボックス ----
// 見た目だけの印（押せる行の中に置く。全部＝✓、一部だけ＝−、無し＝空）
export function CheckMark({ state, className }: { state: CheckState | boolean; className?: string }) {
  const s: CheckState = state === true ? "all" : state === false ? "none" : state;
  return (
    <span aria-hidden="true" className={cx("inline-flex items-center justify-center w-5 h-5 rounded-md border-2 flex-shrink-0 transition-colors",
      s === "none" ? "border-line-strong bg-transparent" : "border-primary bg-primary text-white", className)}>
      {s === "all" && <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-7" /></svg>}
      {s === "some" && <svg viewBox="0 0 16 16" className="w-3.5 h-3.5" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round"><path d="M4 8h8" /></svg>}
    </span>
  );
}
export function Checkbox({ checked, onChange, label, disabled, className }: { checked: CheckState | boolean; onChange: (next: boolean) => void; label: ReactNode; disabled?: boolean; className?: string }) {
  const on = checked === true || checked === "all";
  return (
    <button type="button" role="checkbox" aria-checked={ariaChecked(checked)} disabled={disabled} onClick={() => onChange(!on)}
      className={cx("flex items-center gap-3 min-h-9 pointer-coarse:min-h-tap text-left text-sm text-fg-2 disabled:opacity-40", className)}>
      <CheckMark state={checked} />
      <span className="min-w-0">{label}</span>
    </button>
  );
}

// ---- ラジオ ----
export type ChoiceOption<T extends string> = { value: T; label: ReactNode; disabled?: boolean };
export function RadioGroup<T extends string>({ value, options, onChange, label, className }: { value: T; options: readonly ChoiceOption<T>[]; onChange: (v: T) => void; label: string; className?: string }) {
  const refs = useRef<(HTMLButtonElement | null)[]>([]);
  const current = options.findIndex(o => o.value === value);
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
            className="flex items-center gap-3 min-h-9 pointer-coarse:min-h-tap text-left text-sm text-fg-2 disabled:opacity-40">
            <span aria-hidden="true" className={cx("inline-flex items-center justify-center w-5 h-5 rounded-full border-2 flex-shrink-0 transition-colors", on ? "border-primary" : "border-line-strong")}>
              {on && <span className="w-2.5 h-2.5 rounded-full bg-primary" />}
            </span>
            <span className="min-w-0">{o.label}</span>
          </button>
        );
      })}
    </div>
  );
}

// ---- シート（スマホは下から、PC は中央のダイアログ） ----
// onClose を渡したときだけ、外側を押す・Esc で閉じる（渡さないときは中の「閉じる」だけで閉じる）
export function Sheet({ open = true, onClose, label, className, children, z = "z-50" }: { open?: boolean; onClose?: () => void; label?: string; className?: string; children: ReactNode; z?: string }) {
  const panelRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (!open) return;
    // 中の入力欄が autoFocus で先に取っていれば、そのままにする
    const panel = panelRef.current;
    if (panel && !panel.contains(document.activeElement)) panel.focus({ preventScroll: true });
  }, [open]);
  useEffect(() => {
    if (!open || !onClose) return;
    const onKey = (e: globalThis.KeyboardEvent) => { if (e.key === "Escape") { e.stopPropagation(); onClose(); } };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, onClose]);
  if (!open) return null;
  return (
    <div className={cx("fixed inset-0 bg-scrim flex items-end justify-center sm:items-center sm:p-4 rm-fade-in", z)}
      onClick={(e) => { e.stopPropagation(); if (e.target === e.currentTarget) onClose?.(); }}>
      <div ref={panelRef} role="dialog" aria-modal="true" aria-label={label} tabIndex={-1}
        className={cx("relative w-full sm:max-w-sm max-h-[92dvh] overflow-y-auto overscroll-contain bg-app text-fg-2 border border-line shadow-sheet sm:shadow-pop outline-none",
          "rounded-t-[20px] sm:rounded-card pb-[env(safe-area-inset-bottom)] sm:pb-0 rm-sheet-in", className)}
        onClick={(e) => e.stopPropagation()}>
        <div aria-hidden="true" className="sm:hidden mx-auto mt-2 mb-1 w-9 h-1 rounded-full bg-line-strong" />
        {children}
      </div>
    </div>
  );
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
            className={cx("w-full flex items-center gap-3 min-h-tap px-3 rounded-xl text-left text-sm font-medium transition hover:bg-hover focus-visible:bg-hover disabled:opacity-40",
              it.danger ? "text-danger-fg" : "text-fg")}>
            {it.icon && <span className="flex-shrink-0 w-5 h-5 flex items-center justify-center">{it.icon}</span>}
            <span className="min-w-0 truncate">{it.label}</span>
          </button>
        ))}
      </div>
    </Sheet>
  );
}

// ---- 選択（ドロップダウンの代わり。押すとスマホは下からのシート、PC はボタンの下に一覧を出す） ----
export function Select<T extends string>({ value, options, onChange, label, disabled, className }: { value: T; options: readonly ChoiceOption<T>[]; onChange: (v: T) => void; label: string; disabled?: boolean; className?: string }) {
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const listId = useId();
  const wrapRef = useRef<HTMLDivElement>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const current = options.find(o => o.value === value);
  const close = () => { setOpen(false); buttonRef.current?.focus(); };
  const openList = () => { setActive(options.findIndex(o => o.value === value)); setOpen(true); };
  useEffect(() => {
    if (!open) return;
    const onDown = (e: PointerEvent) => { if (!wrapRef.current?.contains(e.target as Node)) setOpen(false); };
    document.addEventListener("pointerdown", onDown);
    return () => document.removeEventListener("pointerdown", onDown);
  }, [open]);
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
            className={cx("flex items-center justify-between gap-3 min-h-10 pointer-coarse:min-h-tap px-3 rounded-lg text-sm cursor-pointer",
              o.disabled ? "opacity-40 cursor-default" : i === active ? "bg-hover" : "", on ? "text-primary font-bold" : "text-fg-2")}>
            <span className="min-w-0 truncate">{o.label}</span>
            {on && <svg aria-hidden="true" viewBox="0 0 16 16" className="w-4 h-4 flex-shrink-0" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinecap="round" strokeLinejoin="round"><path d="M3.5 8.5l3 3 6-7" /></svg>}
          </li>
        );
      })}
    </ul>
  );
  return (
    <div ref={wrapRef} className={cx("relative", className)}>
      <button ref={buttonRef} type="button" disabled={disabled} aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? listId : undefined} aria-label={label}
        onClick={() => (open ? close() : openList())} onKeyDown={onKeyDown}
        className="w-full flex items-center justify-between gap-2 min-h-9 pointer-coarse:min-h-tap px-3 rounded-xl bg-sunken text-sm text-fg-2 text-left transition hover:bg-hover disabled:opacity-40">
        <span className="min-w-0 truncate">{current?.label ?? ""}</span>
        <svg aria-hidden="true" viewBox="0 0 16 16" className={cx("w-4 h-4 flex-shrink-0 text-muted transition-transform", open && "rotate-180")} fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 6l4 4 4-4" /></svg>
      </button>
      {open && (
        <>
          {/* PC：ボタンの下に重ねる */}
          <div className="hidden sm:block absolute left-0 right-0 top-full mt-1 z-[70] max-h-72 overflow-y-auto bg-app border border-line rounded-xl shadow-pop rm-pop-in">{list}</div>
          {/* スマホ：下からのシート */}
          <div className="sm:hidden"><Sheet onClose={close} label={label} z="z-[95]">{list}</Sheet></div>
        </>
      )}
    </div>
  );
}

// ---- トースト（画面の下の中央に出る短い知らせ。error は押せる〔次の行動のボタンを入れられる〕） ----
export function Toast({ kind = "info", icon, children }: { kind?: "info" | "error"; icon?: ReactNode; children: ReactNode }) {
  return (
    <div role={kind === "error" ? "alert" : "status"}
      className={cx("fixed bottom-[calc(1.5rem+env(safe-area-inset-bottom))] left-1/2 -translate-x-1/2 z-[80] max-w-[90vw] px-4 py-3 rounded-2xl shadow-pop border bg-surface text-fg text-sm font-bold text-center flex items-center justify-center gap-2 rm-toast-in",
        kind === "error" ? "border-danger/60" : "border-line pointer-events-none")}>
      {icon}{children}
    </div>
  );
}
