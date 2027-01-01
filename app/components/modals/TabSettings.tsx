// 設定の「タブ」（README §14.6）：ジェスチャー（一覧の横スライドの動作）と、「上段のタブ」（アドレス）「下段のタブ」（種類）の行（アイコン付き。＞で遷移した画面に一覧を出す。2026-12-18 本人指示）。
// どれも共通設定（uiPrefs・hiddenTabs・customTabs。どの端末でも同じ）。起動時に開くタブの設定は 2026-12-22 本人指示で廃止（いつも前回のタブ）。
// 名前は 2026-12-22 本人指示で アドレスタブ→上段のタブ、種類タブ→下段のタブ、横スライドの動作→ジェスチャー。同日 16:24 の本人指示で 上段のタブバー・下段のタブバー、スター付き→スター。
// アドレスのタブ・種類のタブは右端の「三」のつまみを上下にドラッグして入れ替えられる（2026-12-18 本人指示。タッチでも動く）。
// 追加したタブは種類のタブ一覧にほかのタブと同じように並び、右側の編集・削除ボタン（フィルターと同じアイコン）で扱う。
// 追加は種類のタブ画面の右下の＋ボタン（フィルターの＋ボタンと同じ位置・大きさ）、追加・編集は新たにモーダルを出して開く（TabEdit.tsx の TabEditModal）
import { useContext, useEffect, useRef, useState, type PointerEvent as ReactPointerEvent, type ReactNode } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { AccountTab } from "../../lib/accountTabs";
import { customTabName, customTabValue, MAX_CUSTOM_TABS, type CustomTab, type HideableTab } from "../../lib/customTabs";
import { labelTabDisplayName } from "../../lib/labelTabs";
import { contactTabDisplayName } from "../../lib/contactTabs";
import { CHAT_SWIPE_ACTION_CHOICES, DEFAULT_CHAT_SWIPE, SWIPE_TABS_CHOICES, orderByKeys, reorderKeys, type ChatSwipeAction, type SwipeTabs } from "../../lib/uiPrefs";
import { useUiVariant } from "../../hooks/useUiVariant";
import { clampDragOffset, dragRowShift, dragTargetIndex } from "../../lib/sortableDrag";
import { RowIcon, SelectRow, SettingsGroup, SettingsRow, SheetNavContext, Toggle } from "../kit";
import { ACTION_BAR_ICON, EditIcon, TrashIcon } from "../ui";
import { TabEditModal } from "./TabEdit";
import { DeleteConfirmModal } from "./ConfirmModals";
import { overlayInsetTopOf, visibleBottomOf } from "../../hooks/useOverlayInset";

// 編集・削除のボタン（フィルター一覧と同じ。FilterTool.tsx。アイコンはアクションバーの名前変更・削除と同じ）
function IconAction({ label, onClick, children }: { label: string; onClick: () => void; children: ReactNode }) {
  return (
    <button type="button" aria-label={label} title={label} onClick={onClick}
      className={`w-12 h-12 inline-flex items-center justify-center rounded-full flex-shrink-0 transition hover:bg-hover text-fg-2 hover:text-fg`}>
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
    // 枠が無ければ（中身が画面に収まっている）window。端は表示領域の端で判定する。
    // 枠は浮かせた見出しの裏まで広がっているので、上の端は見出しの下、下の端は下のバーの上で判定する（hooks/useOverlayInset.ts）
    const windowScroll = !scroller || scroller === document.documentElement || scroller === document.body;
    const box = windowScroll ? null : scroller!.getBoundingClientRect();
    const rect = box ? { top: box.top + overlayInsetTopOf(scroller!), bottom: visibleBottomOf(scroller!) } : { top: 56, bottom: window.innerHeight };
    const edge = 56;
    const speed = d.clientY < rect.top + edge ? -Math.ceil((rect.top + edge - d.clientY) / 4)
      : d.clientY > rect.bottom - edge ? Math.ceil((d.clientY - (rect.bottom - edge)) / 4) : 0;
    if (speed !== 0) {
      const step = Math.max(-16, Math.min(16, speed));
      if (windowScroll) {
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

// 「タブ」画面：ジェスチャーと、「上段のタブ」「下段のタブ」への行（＞で遷移。2026-12-18）
export function TabSettings({ app, onAddressTabs, onKindTabs }: { app: MailAppHook; onAddressTabs: () => void; onKindTabs: () => void }) {
  const tabs = app.state.accountTabs as AccountTab[];
  return (
    <>
      <SwipeSettings app={app} />
      {/* 上段・下段のタブバーの行の上に見出し「タブバー」（ジェスチャーと同じ SettingsGroup の見出し。2026-12-22 本人指示）。
          上段のタブバーはアドレスのタブが2つ以上のときだけ一覧に出るので、1つのときは非表示ではなくグレーアウト（2026-12-22 17:50 本人指示） */}
      <SettingsGroup title="タブバー">
        <SettingsRow icon={<RowIcon name="mail" color="teal" />} title="上段のタブバー" disabled={tabs.length <= 1} onClick={onAddressTabs} />
        <SettingsRow icon={<RowIcon name="tabs" color="purple" />} title="下段のタブバー" onClick={onKindTabs} />
      </SettingsGroup>
    </>
  );
}

// ジェスチャー＝一覧の横スライドの動作（2026-12-19 本人指示で「横スライドで動かすタブ」を作り変え、同日トグルから「∨」の選択シートに変更。2026-12-22 名前を「ジェスチャー」に）。
// 一覧の横スライドは1つの動作にしか使えないので、選ぶのは1つ（「何もしない」を含む）。ナビゲーションバーはもともとのUIに無いので
// 選べず、もともとのUIの端末でナビゲーションバーを選んであるときは、その端末では何もしない（uiPrefs.ts の effectiveSwipeMode）。
// 右・左へスライドしたときの操作（既読・ピン留め・アーカイブ・削除）は、チャットの操作を選んだときだけ選べる（ほかのときはグレーアウト）
function SwipeSettings({ app }: { app: MailAppHook }) {
  const prefs = app.state.uiPrefs;
  const [uiVariant] = useUiVariant();
  const legacy = uiVariant === "original";
  const mode: SwipeTabs = prefs.swipeTabs || "address";
  // 上段のタブバーの行と同じ条件（アドレスのタブが1つ）で「上段のタブバーを切り替える」もグレーアウト（2026-12-22 18:04 本人指示）
  const singleAddress = (app.state.accountTabs as AccountTab[]).length <= 1;
  const options = SWIPE_TABS_CHOICES.map(o => (o.value === "nav" && legacy ? { ...o, disabled: true }
    : o.value === "address" && singleAddress ? { ...o, disabled: true } : o));
  return (
    <SettingsGroup title="ジェスチャー">
      <SelectRow icon={<RowIcon name="tabs" color="purple" />} title="ジェスチャー" value={mode} options={options}
        onChange={(v) => app.actions.setUiPrefs({ swipeTabs: v as SwipeTabs })} />
      {/* ジェスチャーがチャットの操作でないときは、非表示ではなくグレーアウト（2026-12-22 本人指示） */}
      <SelectRow icon={<RowIcon name="check" color="blue" />} title="右へスライド" value={prefs.swipeChatRight || DEFAULT_CHAT_SWIPE.right} options={CHAT_SWIPE_ACTION_CHOICES}
        disabled={mode !== "chat"} onChange={(v) => app.actions.setUiPrefs({ swipeChatRight: v as ChatSwipeAction })} />
      <SelectRow icon={<RowIcon name="check" color="blue" />} title="左へスライド" value={prefs.swipeChatLeft || DEFAULT_CHAT_SWIPE.left} options={CHAT_SWIPE_ACTION_CHOICES}
        disabled={mode !== "chat"} onChange={(v) => app.actions.setUiPrefs({ swipeChatLeft: v as ChatSwipeAction })} />
    </SettingsGroup>
  );
}

// 上段（アドレス）のタブ一覧（並び替え・タブに表示）。
// タブに表示のトグルは「タブに表示」の文字を出さず、アドレス／名前の右に置く（2026-12-22 本人指示。長いアドレスはトグルに被らないよう折り返す）
export function AddressTabSettings({ app }: { app: MailAppHook }) {
  const prefs = app.state.uiPrefs;
  const tabs = app.state.accountTabs as AccountTab[];
  const hiddenAcc = prefs.hiddenAccountTabs || [];
  return (
    <SettingsGroup>
      <SortableRows items={tabs} keyOf={t => t.key}
        onReorder={keys => app.actions.setUiPrefs({ accountTabOrder: keys })}
        render={(t, handle) => (
          <div className="flex pl-4 pr-1 min-h-[56px]">
            <div className="flex-1 min-w-0 pr-3 py-1.5 flex items-center gap-3">
              <div className="flex-1 min-w-0 text-sm font-medium text-fg break-all" title={t.address}>{t.address}</div>
              <Toggle label={`${t.address}をタブに表示`} checked={!hiddenAcc.includes(t.key)}
                onChange={on => app.actions.setUiPrefs({ hiddenAccountTabs: on ? hiddenAcc.filter(k => k !== t.key) : [...hiddenAcc, t.key] })} />
            </div>
            {/* 縦の境界線の右側、欄の上下中央に「三」を置く（2026-12-18） */}
            <div className="border-l border-line flex items-center pl-1">{handle}</div>
          </div>
        )} />
    </SettingsGroup>
  );
}

// 下段（種類）のタブ一覧（並び替え・タブに表示・追加したタブの編集と削除）。トグルは上段と同じく名前の右（2026-12-22）。
// 追加は右下の＋ボタン（フィルターの＋ボタンと同じ位置・大きさ。2026-12-18）
export function KindTabSettings({ app }: { app: MailAppHook }) {
  const prefs = app.state.uiPrefs;
  const hiddenKinds = app.state.hiddenTabs as HideableTab[];
  const hiddenFromMain = prefs.hiddenFromMain || [];
  // 追加・編集モーダル（null＝閉じている、"new"＝追加、タブ＝編集）と削除の確認
  const [editing, setEditing] = useState<CustomTab | "new" | null>(null);
  const [deleteTarget, setDeleteTarget] = useState<CustomTab | null>(null);
  const kinds: KindRow[] = orderByKeys([
    { key: "individual", label: "メイン" },
    { key: "archive", label: "アーカイブ", hideable: "archive" as HideableTab },
    { key: "spam", label: "迷惑メール", hideable: "spam" as HideableTab },
    { key: "trash", label: "ゴミ箱", hideable: "trash" as HideableTab },
    { key: "promotions", label: "プロモーション", hideable: "promotions" as HideableTab },
    { key: "social", label: "ソーシャル", hideable: "social" as HideableTab },
    { key: "forums", label: "フォーラム", hideable: "forums" as HideableTab },
    { key: "updates", label: "新着", hideable: "updates" as HideableTab },
    { key: "otp", label: "OTP", hideable: "otp" as HideableTab },
    { key: "starred", label: "スター", hideable: "starred" as HideableTab },
    { key: "important", label: "重要", hideable: "important" as HideableTab },
    { key: "unread", label: "未読", hideable: "unread" as HideableTab },
    { key: "unreplied", label: "未返信", hideable: "unreplied" as HideableTab },
    { key: "draft", label: "下書き", hideable: "draft" as HideableTab },
    ...app.state.labelTabs.map(t => ({ key: t.value, label: labelTabDisplayName(t, app.state.labelTabs), hideable: t.value as HideableTab })),
    // Google コンタクトのラベルごとのタブ（2026-12-21）
    ...app.state.contactTabs.map(t => ({ key: t.value, label: contactTabDisplayName(t, app.state.contactTabs, app.state.labelTabs.map(l => l.name)), hideable: t.value as HideableTab })),
    ...app.state.customTabs.map(t => ({ key: customTabValue(t.id), label: customTabName(t), custom: t })),
  ], k => k.key, prefs.kindTabOrder);
  const full = app.state.customTabs.length >= MAX_CUSTOM_TABS;
  const floatBars = useContext(SheetNavContext)?.floatBars;
  return (
    <>
      <SettingsGroup>
        <SortableRows items={kinds} keyOf={k => k.key}
          onReorder={keys => app.actions.setUiPrefs({ kindTabOrder: keys })}
          render={(k, handle) => (
            <div className="flex pl-4 pr-1 min-h-[56px]">
              <div className="flex-1 min-w-0 pr-3 py-1.5 flex flex-col justify-center">
              {/* タブ名の文字・編集・削除ボタン・トグルは同じ高さで揃える（2026-12-18）。行の高さは設定画面の行と同じ56px（2026-12-23） */}
              <div className="flex items-center gap-1">
                <div className="flex-1 min-w-0 text-sm font-medium text-fg break-all" title={k.label}>{k.label}</div>
                {/* 追加したタブはフィルターと同じく右側に編集・削除ボタン（2026-12-18） */}
                {k.custom && <IconAction label="編集" onClick={() => setEditing(k.custom!)}><EditIcon className={ACTION_BAR_ICON} /></IconAction>}
                {k.custom && <IconAction label="削除" onClick={() => setDeleteTarget(k.custom!)}><TrashIcon className={ACTION_BAR_ICON} /></IconAction>}
              </div>
              {/* 「タブバーに表示」は「メインで表示」の上に、同じ見た目・文字の大きさで置く（2027-01-01 本人指示） */}
              {k.hideable && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-xs text-fg-3">タブバーに表示</span>
                  <Toggle label={`${k.label}をタブに表示`} checked={!hiddenKinds.includes(k.hideable)} onChange={on => app.actions.setBuiltinTabHidden(k.hideable!, !on)} />
                </div>
              )}
              {/* 「メインで表示」：オフにすると、そのタブに出るメールのチャットをメインに出さない（メインの行にはない。2027-01-01） */}
              {k.key !== "individual" && (
                <div className="flex items-center justify-between gap-2 pt-1">
                  <span className="text-xs text-fg-3">メインで表示</span>
                  <Toggle label={`${k.label}をメインで表示`} checked={!hiddenFromMain.includes(k.key)}
                    onChange={on => app.actions.setUiPrefs({ hiddenFromMain: on ? hiddenFromMain.filter(x => x !== k.key) : [...hiddenFromMain, k.key] })} />
                </div>
              )}
              </div>
              {/* 縦の境界線の右側、欄の上下中央に「三」を置く（2026-12-18） */}
              <div className="border-l border-line flex items-center pl-1">{handle}</div>
            </div>
          )} />
      </SettingsGroup>
      {/* タブを追加：フィルターの＋ボタンと同じ位置（右下）・同じ大きさ（直径60pxの紫の丸） */}
      <button type="button" onClick={() => setEditing("new")} disabled={full} title="タブを追加" aria-label="タブを追加"
        className={floatBars
          ? "fixed right-4 rm-fab-bottom rm-fab-btn z-40 w-[60px] h-[60px] rounded-full bg-primary hover:bg-primary-strong text-white shadow-pop flex items-center justify-center active:scale-95 disabled:opacity-40 disabled:active:scale-100"
          : "absolute right-4 bottom-[calc(1rem+env(safe-area-inset-bottom))] z-10 w-[60px] h-[60px] rounded-full bg-primary hover:bg-primary-strong text-white shadow-pop flex items-center justify-center transition active:scale-95 disabled:opacity-40 disabled:active:scale-100"}>
        <svg aria-hidden="true" viewBox="0 0 24 24" className="w-7 h-7" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
      </button>
      {editing !== null && (
        <TabEditModal app={app} tab={editing === "new" ? null : editing} onClose={() => setEditing(null)} />
      )}
      <DeleteConfirmModal title="タブを削除" closeSelfOnly open={!!deleteTarget} onClose={() => setDeleteTarget(null)}
        message={deleteTarget ? "このタブを削除します。" : ""}
        onDelete={() => { if (deleteTarget) app.actions.deleteTab(deleteTarget.id); }} />
    </>
  );
}
