// 設定の「タブ」（README §14.6）：起動時のタブ・アドレスのタブの並びと非表示・種類のタブの表示と個人チャットに出すか・追加したタブ。
// どれも共通設定（uiPrefs・hiddenTabs・customTabs。どの端末でも同じ）。
// アドレスのタブ・種類のタブは右端の「三」のつまみを上下にドラッグして入れ替えられる（2026-12-18 本人指示。タッチでも動く）。
// 追加したタブは種類のタブ一覧にほかのタブと同じように並び、右側の編集・削除ボタン（フィルターと同じアイコン）で扱う。
// 追加・編集は新たにモーダルを出して開く（TabEdit.tsx の TabEditModal）ので、追加の行の右端は ∨
import { useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { AccountTab } from "../../lib/accountTabs";
import { customTabName, customTabValue, MAX_CUSTOM_TABS, type CustomTab, type HideableTab } from "../../lib/customTabs";
import { labelTabDisplayName } from "../../lib/labelTabs";
import { STARTUP_TAB_CHOICES, SWIPE_TABS_CHOICES, orderByKeys, reorderKeys, type StartupTab, type SwipeTabs } from "../../lib/uiPrefs";
import { Checkbox, RowIcon, SelectRow, SettingsGroup, SettingsRow } from "../kit";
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
      className="w-11 self-stretch min-h-11 inline-flex items-center justify-center rounded-full flex-shrink-0 text-faint cursor-grab active:cursor-grabbing touch-none select-none">
      <svg aria-hidden="true" viewBox="0 0 24 24" className="w-5 h-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M4 7h16M4 12h16M4 17h16" /></svg>
    </button>
  );
}

// 上下ドラッグで並び替える一覧。ドラッグ中は手元の並びだけを動かし、離したときに保存する（保存・同期は onReorder）。
// 行の高さがまちまちでも、掴んだ時点の各行の位置で行き先を決める
function SortableRows<T>({ items, keyOf, onReorder, render }: {
  items: readonly T[]; keyOf: (item: T) => string; onReorder: (keys: string[]) => void;
  render: (item: T, handle: ReactNode) => ReactNode;
}) {
  const [dragKeys, setDragKeys] = useState<string[] | null>(null);
  const [draggingKey, setDraggingKey] = useState<string | null>(null);
  const listRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<{ key: string; keys: string[]; mids: number[] } | null>(null);
  const byKey = new Map(items.map(item => [keyOf(item), item]));
  const shown = dragKeys ? dragKeys.map(k => byKey.get(k)).filter((x): x is T => x !== undefined) : items;

  const start = (key: string) => (e: ReactPointerEvent<HTMLButtonElement>) => {
    if (e.button !== undefined && e.button !== 0) return;
    const rows = listRef.current ? [...listRef.current.querySelectorAll<HTMLElement>("[data-sort-key]")] : [];
    const keys = rows.map(r => r.dataset.sortKey || "");
    const mids = rows.map(r => { const rect = r.getBoundingClientRect(); return rect.top + rect.height / 2; });
    if (!keys.includes(key)) return;
    e.preventDefault();
    e.currentTarget.setPointerCapture(e.pointerId);
    dragRef.current = { key, keys, mids };
    setDragKeys(keys);
    setDraggingKey(key);
  };
  const move = (e: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    if (!drag) return;
    const from = drag.keys.indexOf(drag.key);
    // 指の位置がどの行の真ん中を越えたかで行き先を決める
    let to = drag.mids.findIndex(mid => e.clientY < mid);
    if (to < 0) to = drag.keys.length - 1;
    if (to === from) return;
    drag.keys = reorderKeys(drag.keys, from, to);
    setDragKeys(drag.keys);
  };
  const end = () => {
    const drag = dragRef.current;
    dragRef.current = null;
    setDragKeys(null);
    setDraggingKey(null);
    if (drag) onReorder(drag.keys);
  };
  return (
    <div ref={listRef} className="divide-y divide-line" onPointerMove={move} onPointerUp={end} onPointerCancel={end}>
      {shown.map(item => {
        const key = keyOf(item);
        return (
          <div key={key} data-sort-key={key} className={draggingKey === key ? "relative z-10 bg-surface shadow-pop" : undefined}>
            {render(item, <DragHandle label="ドラッグして並び替え" onPointerDown={start(key)}
              onMove={dir => { const keys = shown.map(x => keyOf(x)); const i = keys.indexOf(key); onReorder(reorderKeys(keys, i, i + dir)); }} />)}
          </div>
        );
      })}
    </div>
  );
}

type KindRow = { key: string; label: string; hideable?: HideableTab; custom?: CustomTab };

export function TabSettings({ app }: { app: MailAppHook }) {
  const prefs = app.state.uiPrefs;
  const tabs = app.state.accountTabs as AccountTab[];
  const hiddenAcc = prefs.hiddenAccountTabs || [];
  const hiddenKinds = app.state.hiddenTabs as HideableTab[];
  const hideFromPersonal = prefs.hideFromPersonal || [];
  const startup = prefs.startupTab || "last";
  // 追加・編集モーダル（null＝閉じている、"new"＝追加、タブ＝編集）と削除の確認
  const [editing, setEditing] = useState<CustomTab | "new" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CustomTab | null>(null);
  const setPersonal = (kind: string, show: boolean) =>
    app.actions.setUiPrefs({ hideFromPersonal: show ? hideFromPersonal.filter(k => k !== kind) : [...hideFromPersonal, kind] });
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
  return (
    <>
      <SettingsGroup>
        <SelectRow icon={<RowIcon name="tabs" color="blue" />} title="起動時に開くタブ" value={startup} options={STARTUP_TAB_CHOICES} onChange={(v) => app.actions.setUiPrefs({ startupTab: v as StartupTab })} />
        <SelectRow icon={<RowIcon name="tabs" color="blue" />} title="横スライドで動かすタブ" value={prefs.swipeTabs || "address"} options={SWIPE_TABS_CHOICES} onChange={(v) => app.actions.setUiPrefs({ swipeTabs: v as SwipeTabs })} />
      </SettingsGroup>
      {tabs.length > 1 && (
        <SettingsGroup title="アドレスのタブ">
          <SortableRows items={tabs} keyOf={t => t.key}
            onReorder={keys => app.actions.setUiPrefs({ accountTabOrder: keys })}
            render={(t, handle) => (
              <div className="flex items-stretch gap-1 min-h-[56px] pl-4 pr-1 py-2">
                <div className="flex-1 min-w-0">
                  <div className="text-sm font-medium text-fg break-all" title={t.address}>{t.address}</div>
                  {/* チェックボックスは種類のタブと同じく名前の下（2026-12-18） */}
                  <Checkbox label="タブに表示" checked={!hiddenAcc.includes(t.key)}
                    onChange={on => app.actions.setUiPrefs({ hiddenAccountTabs: on ? hiddenAcc.filter(k => k !== t.key) : [...hiddenAcc, t.key] })} />
                </div>
                {handle}
              </div>
            )} />
        </SettingsGroup>
      )}
      <SettingsGroup title="種類のタブ">
        <SortableRows items={kinds} keyOf={k => k.key}
          onReorder={keys => app.actions.setUiPrefs({ kindTabOrder: keys })}
          render={(k, handle) => (
            <div className="flex items-stretch gap-1 min-h-[56px] pl-4 pr-1 py-2">
              <div className="flex-1 min-w-0">
                <div className="text-sm font-medium text-fg break-all" title={k.label}>{k.label}</div>
                <div className="flex flex-wrap gap-x-5">
                  {k.hideable && (
                    <Checkbox label="タブに表示" checked={!hiddenKinds.includes(k.hideable)} onChange={on => app.actions.setBuiltinTabHidden(k.hideable!, !on)} />
                  )}
                  {k.key !== "individual" && (
                    <Checkbox label="個人チャットに表示" checked={!hideFromPersonal.includes(k.key)} onChange={on => setPersonal(k.key, on)} />
                  )}
                </div>
              </div>
              {/* 追加したタブはフィルターと同じく右側に編集・削除ボタン（2026-12-18） */}
              {k.custom && <IconAction label="編集" onClick={() => setEditing(k.custom!)}><EditIcon /></IconAction>}
              {k.custom && <IconAction label="削除" danger onClick={() => setDeleteTarget(k.custom!)}><TrashIcon /></IconAction>}
              {handle}
            </div>
          )} />
        <SettingsRow icon={<RowIcon name="plus" color="purple" />} title="タブを追加" indicator="modal"
          desc={app.state.customTabs.length >= MAX_CUSTOM_TABS ? `${MAX_CUSTOM_TABS}個までです` : undefined}
          disabled={app.state.customTabs.length >= MAX_CUSTOM_TABS}
          onClick={() => setEditing("new")} />
      </SettingsGroup>
      {editing !== null && (
        <TabEditModal app={app} tab={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
      <DeleteConfirmModal closeSelfOnly open={!!deleteTarget} onClose={() => setDeleteTarget(null)}
        message={deleteTarget ? `「${customTabName(deleteTarget)}」のタブを削除しますか？（メールは変わりません）` : ""}
        onDelete={() => { if (deleteTarget) app.actions.deleteTab(deleteTarget.id); }} />
    </>
  );
}
