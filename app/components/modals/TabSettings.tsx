// 設定の「タブ」（README §14.6）：起動時のタブ・横スライドの動作と、「アドレスのタブ」「種類のタブ」の行（アイコン付き。＞で遷移した画面に一覧を出す。2026-12-18 本人指示）。
// どれも共通設定（uiPrefs・hiddenTabs・customTabs。どの端末でも同じ）。
// アドレスのタブ・種類のタブは右端の「三」のつまみを上下にドラッグして入れ替えられる（2026-12-18 本人指示。タッチでも動く）。
// 追加したタブは種類のタブ一覧にほかのタブと同じように並び、右側の編集・削除ボタン（フィルターと同じアイコン）で扱う。
// 追加は種類のタブ画面の右下の＋ボタン（フィルターの＋ボタンと同じ位置・大きさ）、追加・編集は新たにモーダルを出して開く（TabEdit.tsx の TabEditModal）
import { useContext, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { AccountTab } from "../../lib/accountTabs";
import { customTabName, customTabValue, MAX_CUSTOM_TABS, type CustomTab, type HideableTab } from "../../lib/customTabs";
import { labelTabDisplayName } from "../../lib/labelTabs";
import { CHAT_SWIPE_ACTION_CHOICES, DEFAULT_CHAT_SWIPE, STARTUP_TAB_CHOICES, orderByKeys, reorderKeys, type ChatSwipeAction, type StartupTab, type SwipeTabs } from "../../lib/uiPrefs";
import { useUiVariant } from "../../hooks/useUiVariant";
import { clampDragOffset, dragRowShift, dragTargetIndex } from "../../lib/sortableDrag";
import { RowIcon, SelectRow, SettingsGroup, SettingsRow, SheetNavContext, SwitchMark, ToggleRow } from "../kit";
import { TabEditModal } from "./TabEdit";
import { DeleteConfirmModal } from "./ConfirmModals";

// 編集・削除のアイコン（フィルター一覧と同じ。FilterTool.tsx）
const EditIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M4 20l4-1 11-11-3-3L5 16zM14 6l3 3" /></svg>
);
const TrashIcon = () => (
  <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M5 7h14M10 7V4h4v3M7 7l1 13h8l1-13" /></svg>
);
function IconAction({ label, danger, onClick, children }: { label: string; danger?: boolean; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={`w-11 h-11 inline-flex items-center justify-center rounded-full flex-shrink-0 transition hover:bg-hover ${danger ? "text-danger-fg" : "text-primary hover:text-fg"}`}>
      {children}
    </button>
  );
}

// 「三」のつまみ（ドラッグで並び替え。指・マウスどちらでも。スクロールと競合しないよう touch-action は none）
function DragHandle({ label, onPointerDown, onMove }: { label: string; onPointerDown: (e: ReactPointerEvent<HTMLButtonElement>) => void; onMove: (dir: -1 | 1) => void }) {
  return (
    <button type="button" aria-label={label} title={label} onPointerDown={onPointerDown}
      onKeyDown={e => { if (e.key === "ArrowUp" || e.key === "ArrowDown") { e.preventDefault(); onMove(e.key === "ArrowUp" ? -1 : 1); } }}
      className="w-11 h-11 inline-flex items-center justify-center rounded-full flex-shrink-0 text-faint cursor-grab active:cursor-grabbing touch-none select-none">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
    </button>
  );
}

// 上下ドラッグで並び替える一覧。ドラッグ中は並びを組み替えず、掴んだ行を指の移動量だけずらし、
// ほかの行を掴んだ行の高さ分だけ滑らせて空きを作る（sortableDrag.ts）。離したときに保存する。
// 組み替えながら測り直すと行の高さの違いでずれが蓄積し、下へ行くほど指から離れるため、
// 位置は掴んだ時点のものだけを使う。画面の端では一覧のスクロールを少しずつ送る
type DragState = {
  key: string; keys: string[]; from: number; to: number;
  // 掴んだ時点の各行の中心・掴んだ行の上端と下端・一覧の上端と下端（すべて一覧の上端からの距離）
  mids: number[]; heights: number[]; top: number; bottom: number; listTop: number; listBottom: number;
  // 掴んだ時点の指の一覧上端からの距離と、今の指の画面上の位置（端のスクロール用）
  startPointer: number; clientY: number;
  offset: number;
  // 離したあと、行き先の位置へ滑って収まる間
  settling?: boolean;
};
function SortableRows<T>({ items, keyOf, onReorder, render }: {
  items: readonly T[]; keyOf: (item: T) => string; onReorder: (keys: string[]) => void;
  render: (item: T, handle: ReactNode) => ReactNode;
}) {
  const [drag, setDrag] = useState<DragState | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<DragState | null>(null);
  const frameRef = useRef<number | null>(null);

  const applyDrag = (next: DragState | null) => { dragRef.current = next; setDrag(next); };

  // 指の今の位置から、掴んだ行のずれと行き先を決める
  const update = (clientY: number) => {
    const d = dragRef.current;
    const list = listRef.current;
    if (!d || !list || d.settling) return;
    const pointer = clientY - list.getBoundingClientRect().top;
    const offset = clampDragOffset(pointer - d.startPointer, d.top, d.bottom, d.listTop, d.listBottom);
    const center = (d.top + d.bottom) / 2 + offset;
    const to = dragTargetIndex(d.mids, d.from, center);
    if (offset === d.offset && to === d.to && clientY === d.clientY) return;
    applyDrag({ ...d, clientY, offset, to });
  };

  // 指が画面の上下の端に近い間、一覧のスクロールを少しずつ送る（指を止めたままでも遠くへ運べる）
  const autoScroll = () => {
    frameRef.current = null;
    const d = dragRef.current;
    const list = listRef.current;
    if (!d || !list) return;
    let scroller: HTMLElement | null = list.parentElement;
    while (scroller && scroller.scrollHeight <= scroller.clientHeight) scroller = scroller.parentElement;
    // 文書スクロール（スマホの新しいUI）ではスクロールするのは window。端は表示領域の端で判定する
    const documentScroll = !scroller || scroller === document.documentElement || scroller === document.body;
    const rect = documentScroll ? { top: 56, bottom: window.innerHeight } : scroller!.getBoundingClientRect();
    const edge = 56;
    const speed = d.clientY < rect.top + edge ? -Math.ceil((rect.top + edge - d.clientY) / 4)
      : d.clientY > rect.bottom - edge ? Math.ceil((d.clientY - (rect.bottom - edge)) / 4) : 0;
    if (speed !== 0) {
      const step = Math.max(-16, Math.min(16, speed));
      if (documentScroll) {
        const before = window.scrollY;
        window.scrollBy(0, step);
        if (window.scrollY !== before) update(d.clientY);
      } else if (scroller) {
        const before = scroller.scrollTop;
        scroller.scrollTop += step;
        if (scroller.scrollTop !== before) update(d.clientY);
      }
    }
    if (dragRef.current) frameRef.current = requestAnimationFrame(autoScroll);
  };
  useEffect(() => () => { if (frameRef.current !== null) cancelAnimationFrame(frameRef.current); }, []);

  const start = (key: string) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== undefined && e.button !== 0) return;
    const list = listRef.current;
    if (!list) return;
    const rows = [...list.querySelectorAll<HTMLElement>("[data-sort-key]")];
    const keys = rows.map(r => r.dataset.sortKey || "");
    const from = keys.indexOf(key);
    if (from < 0) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    const listRect = list.getBoundingClientRect();
    const rects = rows.map(r => r.getBoundingClientRect());
    applyDrag({
      key, keys, from, to: from,
      mids: rects.map(r => r.top - listRect.top + r.height / 2),
      heights: rects.map(r => r.height),
      top: rects[from].top - listRect.top,
      bottom: rects[from].bottom - listRect.top,
      listTop: 0,
      listBottom: listRect.height,
      startPointer: e.clientY - listRect.top,
      clientY: e.clientY,
      offset: 0,
    });
    if (frameRef.current === null) frameRef.current = requestAnimationFrame(autoScroll);
  };
  const end = () => {
    const d = dragRef.current;
    if (frameRef.current !== null) { cancelAnimationFrame(frameRef.current); frameRef.current = null; }
    if (!d || d.settling) return;
    // 行き先の位置へ滑って収まってから並びを確定する（離した瞬間に跳ねない）
    const heightOf = new Map(d.keys.map((k, i) => [k, d.heights[i]]));
    const targetTop = reorderKeys(d.keys, d.from, d.to)
      .slice(0, d.to)
      .reduce((sum, k) => sum + (heightOf.get(k) || 0), 0);
    applyDrag({ ...d, offset: targetTop - d.top, settling: true });
    setTimeout(() => {
      if (dragRef.current?.key !== d.key) return;
      applyDrag(null);
      if (d.to !== d.from) onReorder(reorderKeys(d.keys, d.from, d.to));
    }, 200);
  };
  return (
    <div ref={listRef} className="divide-y divide-line" onPointerMove={e => update(e.clientY)} onPointerUp={end} onPointerCancel={end}>
      {items.map((item, index) => {
        const key = keyOf(item);
        const dragging = drag?.key === key;
        const shift = drag ? dragRowShift(index, drag.from, drag.to, drag.offset, drag.bottom - drag.top) : 0;
        return (
          <div key={key} data-sort-key={key}
            className={dragging ? "relative z-10 bg-surface shadow-pop" : "relative"}
            style={drag ? {
              transform: `translateY(${shift}px)`,
              // 掴んだ行は指にそのまま追従し、ほかの行だけ滑らかにずれる
              transition: dragging && !drag.settling ? "none" : "transform 200ms ease",
              willChange: "transform",
            } : undefined}>
            {render(item, <DragHandle label="ドラッグして並び替え" onPointerDown={start(key)}
              onMove={dir => { const keys = items.map(x => keyOf(x)); const i = keys.indexOf(key); onReorder(reorderKeys(keys, i, i + dir)); }} />)}
          </div>
        );
      })}
    </div>
  );
}

type KindRow = { key: string; label: string; hideable?: HideableTab; custom?: CustomTab };

// 表示する／しないの切り替え（2026-12-18 本人指示でチェックボックスからトグルへ。保存値・意味は同じ）
function DisplayToggle({ label, checked, onChange }: { label: string; checked: boolean; onChange: (next: boolean) => void }) {
  return (
    <button type="button" role="switch" aria-checked={checked} aria-label={label} onClick={() => onChange(!checked)}
      className="flex items-center justify-between gap-3 min-h-tap py-1 text-left text-sm text-fg-2">
      <span>{label}</span>
      <SwitchMark checked={checked} />
    </button>
  );
}

// 「タブ」画面：起動時・横スライドの動作と、「アドレスのタブ」「種類のタブ」への行（＞で遷移。2026-12-18）
export function TabSettings({ app, onAddressTabs, onKindTabs }: { app: MailAppHook; onAddressTabs: () => void; onKindTabs: () => void }) {
  const prefs = app.state.uiPrefs;
  const tabs = app.state.accountTabs as AccountTab[];
  return (
    <>
      <SettingsGroup>
        <SelectRow icon={<RowIcon name="tabs" color="blue" />} title="起動時に開くタブ" value={prefs.startupTab || "last"} options={STARTUP_TAB_CHOICES} onChange={(v) => app.actions.setUiPrefs({ startupTab: v as StartupTab })} />
      </SettingsGroup>
      <SwipeSettings app={app} />
      <SettingsGroup>
        {tabs.length > 1 && (
          <SettingsRow icon={<RowIcon name="mail" color="teal" />} title="アドレスのタブ" onClick={onAddressTabs} />
        )}
        <SettingsRow icon={<RowIcon name="tabs" color="purple" />} title="種類のタブ" onClick={onKindTabs} />
      </SettingsGroup>
    </>
  );
}

// 横スライドの動作（2026-12-19 本人指示で「横スライドで動かすタブ」を作り変え）。一覧の横スライドは1つの動作にしか使えないので、
// トグルは1つだけオンになる（オンにするとほかはオフ。全部オフは「何もしない」）。ナビゲーションバーはもともとのUIに無いのでグレーアウトし、
// もともとのUIの端末でナビゲーションバーを選んであるときは、その端末では何もしない（uiPrefs.ts の effectiveSwipeMode）。
// チャットの操作をオンにしたときだけ、右・左へスライドしたときの操作（既読・ピン留め・アーカイブ・削除）を選ぶ行を出す
function SwipeSettings({ app }: { app: MailAppHook }) {
  const prefs = app.state.uiPrefs;
  const [uiVariant] = useUiVariant();
  const legacy = uiVariant === "original";
  const mode: SwipeTabs = prefs.swipeTabs || "address";
  const set = (value: SwipeTabs, on: boolean) => app.actions.setUiPrefs({ swipeTabs: on ? value : "none" });
  return (
    <SettingsGroup title="横スライドの動作" footer="チャット一覧を横にスライドしたときの動作です。選べるのは1つだけです">
      <ToggleRow icon={<RowIcon name="mail" color="teal" />} title="アドレスタブを切り替える" checked={mode === "address"} onChange={(on) => set("address", on)} />
      <ToggleRow icon={<RowIcon name="tabs" color="purple" />} title="種類タブを切り替える" checked={mode === "kind"} onChange={(on) => set("kind", on)} />
      <ToggleRow icon={<RowIcon name="tabs" color="green" />} title="ナビゲーションバーを切り替える" desc={legacy ? "新しいUIだけで使えます" : "ホーム・検索・設定を行き来します"}
        checked={mode === "nav"} disabled={legacy} className={legacy ? "opacity-50" : undefined} onChange={(on) => set("nav", on)} />
      <ToggleRow icon={<RowIcon name="archive" color="orange" />} title="チャットの操作" checked={mode === "chat"} onChange={(on) => set("chat", on)} />
      {mode === "chat" && (
        <>
          <SelectRow icon={<RowIcon name="check" color="blue" />} title="右へスライド" value={prefs.swipeChatRight || DEFAULT_CHAT_SWIPE.right} options={CHAT_SWIPE_ACTION_CHOICES}
            onChange={(v) => app.actions.setUiPrefs({ swipeChatRight: v as ChatSwipeAction })} />
          <SelectRow icon={<RowIcon name="check" color="blue" />} title="左へスライド" value={prefs.swipeChatLeft || DEFAULT_CHAT_SWIPE.left} options={CHAT_SWIPE_ACTION_CHOICES}
            onChange={(v) => app.actions.setUiPrefs({ swipeChatLeft: v as ChatSwipeAction })} />
        </>
      )}
    </SettingsGroup>
  );
}

// アドレスのタブ一覧（並び替え・タブに表示）
export function AddressTabSettings({ app }: { app: MailAppHook }) {
  const prefs = app.state.uiPrefs;
  const tabs = app.state.accountTabs as AccountTab[];
  const hiddenAcc = prefs.hiddenAccountTabs || [];
  return (
    <SettingsGroup>
      <SortableRows items={tabs} keyOf={t => t.key}
        onReorder={keys => app.actions.setUiPrefs({ accountTabOrder: keys })}
        render={(t, handle) => (
          <div className="flex pl-4 pr-1 py-2">
            <div className="flex-1 min-w-0 pr-3">
              <div className="flex items-center min-h-11">
                <div className="flex-1 min-w-0 text-sm font-medium text-fg break-all" title={t.address}>{t.address}</div>
              </div>
              {/* トグルは種類のタブのトグルと同じ位置（名前の下、同じ列の幅。2026-12-18） */}
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5">
                <DisplayToggle label="タブに表示" checked={!hiddenAcc.includes(t.key)}
                  onChange={on => app.actions.setUiPrefs({ hiddenAccountTabs: on ? hiddenAcc.filter(k => k !== t.key) : [...hiddenAcc, t.key] })} />
              </div>
            </div>
            {/* 縦の境界線の右側、欄の上下中央に「三」を置く（2026-12-18） */}
            <div className="border-l border-line flex items-center pl-1">{handle}</div>
          </div>
        )} />
    </SettingsGroup>
  );
}

// 種類のタブ一覧（並び替え・タブに表示・追加したタブの編集と削除）。
// 追加は右下の＋ボタン（フィルターの＋ボタンと同じ位置・大きさ。2026-12-18）
export function KindTabSettings({ app }: { app: MailAppHook }) {
  const prefs = app.state.uiPrefs;
  const hiddenKinds = app.state.hiddenTabs as HideableTab[];
  // 追加・編集モーダル（null＝閉じている、"new"＝追加、タブ＝編集）と削除の確認
  const [editing, setEditing] = useState<CustomTab | "new" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CustomTab | null>(null);
  const kinds: KindRow[] = orderByKeys([
    { key: "individual", label: "個人チャット" },
    { key: "group", label: "グループチャット" },
    { key: "archive", label: "アーカイブ", hideable: "archive" as HideableTab },
    { key: "spam", label: "迷惑メール", hideable: "spam" as HideableTab },
    { key: "trash", label: "ゴミ箱", hideable: "trash" as HideableTab },
    { key: "promotions", label: "プロモーション", hideable: "promotions" as HideableTab },
    { key: "social", label: "ソーシャル", hideable: "social" as HideableTab },
    { key: "forums", label: "フォーラム", hideable: "forums" as HideableTab },
    { key: "updates", label: "新着", hideable: "updates" as HideableTab },
    { key: "otp", label: "OTP", hideable: "otp" as HideableTab },
    { key: "starred", label: "スター付き", hideable: "starred" as HideableTab },
    { key: "important", label: "重要", hideable: "important" as HideableTab },
    { key: "unread", label: "未読", hideable: "unread" as HideableTab },
    { key: "attachment", label: "添付", hideable: "attachment" as HideableTab },
    ...app.state.labelTabs.map(t => ({ key: t.value, label: labelTabDisplayName(t, app.state.labelTabs), hideable: t.value as HideableTab })),
    ...app.state.customTabs.map(t => ({ key: customTabValue(t.id), label: customTabName(t), custom: t })),
  ], k => k.key, prefs.kindTabOrder);
  const full = app.state.customTabs.length >= MAX_CUSTOM_TABS;
  const documentScroll = useContext(SheetNavContext)?.documentScroll;
  return (
    <>
      <SettingsGroup footer={full ? `追加したタブは${MAX_CUSTOM_TABS}個までです` : undefined}>
        <SortableRows items={kinds} keyOf={k => k.key}
          onReorder={keys => app.actions.setUiPrefs({ kindTabOrder: keys })}
          render={(k, handle) => (
            <div className="flex pl-4 pr-1 py-2">
              <div className="flex-1 min-w-0 pr-3">
                {/* タブ名の文字・編集・削除ボタンは同じ高さで揃える（2026-12-18） */}
                <div className="flex items-center gap-1 min-h-11">
                  <div className="flex-1 min-w-0 text-sm font-medium text-fg break-all" title={k.label}>{k.label}</div>
                  {/* 追加したタブはフィルターと同じく右側に編集・削除ボタン（2026-12-18） */}
                  {k.custom && <IconAction label="編集" onClick={() => setEditing(k.custom!)}><EditIcon /></IconAction>}
                  {k.custom && <IconAction label="削除" danger onClick={() => setDeleteTarget(k.custom!)}><TrashIcon /></IconAction>}
                </div>
                {/* トグルは境界線の分だけ左に寄せる（2026-12-18） */}
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-x-5">
                  {k.hideable && (
                    <DisplayToggle label="タブに表示" checked={!hiddenKinds.includes(k.hideable)} onChange={on => app.actions.setBuiltinTabHidden(k.hideable!, !on)} />
                  )}
                </div>
              </div>
              {/* 縦の境界線の右側、欄の上下中央に「三」を置く（2026-12-18） */}
              <div className="border-l border-line flex items-center pl-1">{handle}</div>
            </div>
          )} />
      </SettingsGroup>
      {/* タブを追加：フィルターの＋ボタンと同じ位置（右下）・同じ大きさ（直径60pxの紫の丸） */}
      <button type="button" onClick={() => setEditing("new")} disabled={full} title="タブを追加" aria-label="タブを追加"
        className={documentScroll
          ? "fixed right-4 rm-fab-bottom rm-fab-btn z-40 w-[60px] h-[60px] rounded-full bg-primary hover:bg-primary-strong text-white shadow-pop flex items-center justify-center active:scale-95 disabled:opacity-40 disabled:active:scale-100"
          : "absolute right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-10 w-[60px] h-[60px] rounded-full bg-primary hover:bg-primary-strong text-white shadow-pop flex items-center justify-center transition active:scale-95 disabled:opacity-40 disabled:active:scale-100"}>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
      </button>
      {editing !== null && (
        <TabEditModal app={app} tab={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
      <DeleteConfirmModal closeSelfOnly open={!!deleteTarget} onClose={() => setDeleteTarget(null)}
        message={deleteTarget ? `「${customTabName(deleteTarget)}」のタブを削除しますか？（メールは変わりません）` : ""}
        onDelete={() => { if (deleteTarget) app.actions.deleteTab(deleteTarget.id); }} />
    </>
  );
}
