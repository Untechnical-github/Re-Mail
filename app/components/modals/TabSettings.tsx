// 設定の「タブ」（README §14.6）：起動時のタブ・アドレスのタブの並びと非表示・種類のタブの表示と個人チャットに出すか・追加したタブ。
// どれも共通設定（uiPrefs・hiddenTabs・customTabs。どの端末でも同じ）
import type { MailAppHook } from "../../hooks/useMailApp";
import type { AccountTab } from "../../lib/accountTabs";
import { customTabName, customTabValue, type HideableTab } from "../../lib/customTabs";
import { labelTabDisplayName } from "../../lib/labelTabs";
import { STARTUP_TAB_CHOICES, SWIPE_TABS_CHOICES, moveTabKey, type StartupTab, type SwipeTabs } from "../../lib/uiPrefs";
import { Checkbox, IconButton, RowIcon, SelectRow, SettingsGroup, SettingsRow } from "../kit";

const arrow = (d: string) => <svg aria-hidden="true" viewBox="0 0 16 16" className="w-4 h-4" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d={d} /></svg>;

export function TabSettings({ app, onEditTabs }: { app: MailAppHook; onEditTabs: () => void }) {
  const prefs = app.state.uiPrefs;
  const tabs = app.state.accountTabs as AccountTab[];
  const hiddenAcc = prefs.hiddenAccountTabs || [];
  const hiddenKinds = app.state.hiddenTabs as HideableTab[];
  const hideFromPersonal = prefs.hideFromPersonal || [];
  const startup = prefs.startupTab || "last";
  const keys = tabs.map(t => t.key);
  const setPersonal = (kind: string, show: boolean) =>
    app.actions.setUiPrefs({ hideFromPersonal: show ? hideFromPersonal.filter(k => k !== kind) : [...hideFromPersonal, kind] });
  const kinds: { key: string; label: string; hideable?: HideableTab }[] = [
    { key: "group", label: "グループチャット" },
    { key: "archive", label: "アーカイブ", hideable: "archive" },
    { key: "spam", label: "迷惑メール", hideable: "spam" },
    { key: "trash", label: "ゴミ箱", hideable: "trash" },
    { key: "promotions", label: "プロモーション", hideable: "promotions" },
    { key: "social", label: "ソーシャル", hideable: "social" },
    { key: "forums", label: "フォーラム", hideable: "forums" },
    { key: "updates", label: "新着", hideable: "updates" },
    { key: "otp", label: "OTP", hideable: "otp" },
    { key: "starred", label: "スター付き", hideable: "starred" },
    { key: "important", label: "重要", hideable: "important" },
    { key: "unread", label: "未読", hideable: "unread" },
    { key: "attachment", label: "添付", hideable: "attachment" },
    ...app.state.labelTabs.map(t => ({ key: t.value, label: labelTabDisplayName(t, app.state.labelTabs), hideable: t.value as HideableTab })),
    ...app.state.customTabs.map(t => ({ key: customTabValue(t.id), label: customTabName(t) })),
  ];
  return (
    <>
      <SettingsGroup>
        <SelectRow icon={<RowIcon name="tabs" color="blue" />} title="起動時に開くタブ" value={startup} options={STARTUP_TAB_CHOICES} onChange={(v) => app.actions.setUiPrefs({ startupTab: v as StartupTab })} />
        <SelectRow icon={<RowIcon name="tabs" color="blue" />} title="横スライドで動かすタブ" value={prefs.swipeTabs || "address"} options={SWIPE_TABS_CHOICES} onChange={(v) => app.actions.setUiPrefs({ swipeTabs: v as SwipeTabs })} />
      </SettingsGroup>
      {tabs.length > 1 && (
        <SettingsGroup title="アドレスのタブ">
          {tabs.map((t, i) => (
            <div key={t.key} className="flex items-center gap-1 min-h-[56px] px-4 py-1">
              <span className="truncate flex-1 text-sm text-fg" title={t.address}>{t.address}</span>
              <IconButton label="上へ" disabled={i === 0} onClick={() => app.actions.setUiPrefs({ accountTabOrder: moveTabKey(keys, t.key, -1) })}>{arrow("M3 10l5-5 5 5")}</IconButton>
              <IconButton label="下へ" disabled={i === tabs.length - 1} onClick={() => app.actions.setUiPrefs({ accountTabOrder: moveTabKey(keys, t.key, 1) })}>{arrow("M3 6l5 5 5-5")}</IconButton>
              <Checkbox className="ml-2 flex-shrink-0" label="表示" checked={!hiddenAcc.includes(t.key)}
                onChange={on => app.actions.setUiPrefs({ hiddenAccountTabs: on ? hiddenAcc.filter(k => k !== t.key) : [...hiddenAcc, t.key] })} />
            </div>
          ))}
        </SettingsGroup>
      )}
      <SettingsGroup title="種類のタブ">
        <SettingsRow title="個人チャット" />
        {kinds.map(k => (
          <div key={k.key} className="px-4 py-2 min-h-[56px]">
            <div className="text-sm font-medium text-fg truncate" title={k.label}>{k.label}</div>
            <div className="flex flex-wrap gap-x-5">
              {k.hideable && (
                <Checkbox label="タブに表示" checked={!hiddenKinds.includes(k.hideable)} onChange={on => app.actions.setBuiltinTabHidden(k.hideable!, !on)} />
              )}
              <Checkbox label="個人チャットに表示" checked={!hideFromPersonal.includes(k.key)} onChange={on => setPersonal(k.key, on)} />
            </div>
          </div>
        ))}
      </SettingsGroup>
      <SettingsGroup>
        <SettingsRow icon={<RowIcon name="plus" color="purple" />} title="タブを追加・編集" onClick={onEditTabs} />
      </SettingsGroup>
    </>
  );
}
