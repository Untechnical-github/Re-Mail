// 設定の「タブ」（README §14.6）：起動時のタブ・アドレスのタブの並びと非表示・種類のタブの表示と個人チャットに出すか・追加したタブ。
// どれも共通設定（uiPrefs・hiddenTabs・customTabs。どの端末でも同じ）
import type { MailAppHook } from "../../hooks/useMailApp";
import type { AccountTab } from "../../lib/accountTabs";
import { customTabName, customTabValue, HIDEABLE_TABS, type HideableTab } from "../../lib/customTabs";
import { STARTUP_TAB_CHOICES, moveTabKey, type StartupTab } from "../../lib/uiPrefs";

const box = "bg-[#2B2D31] rounded p-3 mt-3";
const row = "flex items-center gap-2 bg-[#1E1F22] rounded px-2 py-1.5 text-xs text-gray-300";
const small = "px-1.5 text-gray-400 hover:text-white disabled:opacity-30";

export function TabSettings({ app, toggleClass }: { app: MailAppHook; toggleClass: (on: boolean) => string }) {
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
    { key: "promotions", label: "プロモーション", hideable: "promotions" },
    { key: "otp", label: "OTP", hideable: "otp" },
    { key: "starred", label: "スター付き", hideable: "starred" },
    { key: "important", label: "重要", hideable: "important" },
    ...app.state.customTabs.map(t => ({ key: customTabValue(t.id), label: customTabName(t) })),
  ];
  return (
    <>
      <div className="bg-[#2B2D31] rounded p-3">
        <div className="text-sm font-bold text-gray-200 mb-2">起動時に開くタブ</div>
        <div className="flex flex-wrap gap-2">
          {STARTUP_TAB_CHOICES.map(c => <button key={c.value} onClick={() => app.actions.setUiPrefs({ startupTab: c.value as StartupTab })} className={toggleClass(startup === c.value)}>{c.label}</button>)}
        </div>
      </div>
      {tabs.length > 1 && (
        <div className={box}>
          <div className="text-sm font-bold text-gray-200 mb-2">アドレスのタブ</div>
          <div className="flex flex-col gap-1">
            {tabs.map((t, i) => (
              <div key={t.key} className={row}>
                <span className="truncate flex-1" title={t.address}>{t.address}</span>
                <button aria-label="上へ" disabled={i === 0} onClick={() => app.actions.setUiPrefs({ accountTabOrder: moveTabKey(keys, t.key, -1) })} className={small}>↑</button>
                <button aria-label="下へ" disabled={i === tabs.length - 1} onClick={() => app.actions.setUiPrefs({ accountTabOrder: moveTabKey(keys, t.key, 1) })} className={small}>↓</button>
                <label className="flex items-center gap-1 text-gray-400 flex-shrink-0">
                  表示
                  <input type="checkbox" className="accent-[#5865F2]" checked={!hiddenAcc.includes(t.key)}
                    onChange={e => app.actions.setUiPrefs({ hiddenAccountTabs: e.target.checked ? hiddenAcc.filter(k => k !== t.key) : [...hiddenAcc, t.key] })} />
                </label>
              </div>
            ))}
          </div>
        </div>
      )}
      <div className={box}>
        <div className="text-sm font-bold text-gray-200 mb-2">種類のタブ</div>
        <div className="flex flex-col gap-1">
          <div className={row}><span className="truncate flex-1">個人チャット</span></div>
          {kinds.map(k => (
            <div key={k.key} className={row}>
              <span className="truncate flex-1" title={k.label}>{k.label}</span>
              {k.hideable && HIDEABLE_TABS.includes(k.hideable) && (
                <label className="flex items-center gap-1 text-gray-400 flex-shrink-0">
                  表示
                  <input type="checkbox" className="accent-[#5865F2]" checked={!hiddenKinds.includes(k.hideable)} onChange={e => app.actions.setBuiltinTabHidden(k.hideable!, !e.target.checked)} />
                </label>
              )}
              <label className="flex items-center gap-1 text-gray-400 flex-shrink-0">
                個人チャットに表示
                <input type="checkbox" className="accent-[#5865F2]" checked={!hideFromPersonal.includes(k.key)} onChange={e => setPersonal(k.key, e.target.checked)} />
              </label>
            </div>
          ))}
        </div>
        <button
          onClick={() => app.actions.setModal({ type: "tab_edit", targetMode: "all_chats", targets: [] })}
          className="w-full mt-2 py-2 rounded text-sm font-bold bg-[#1E1F22] text-gray-200 hover:bg-[#35373C] transition"
        >
          タブを追加・編集
        </button>
      </div>
    </>
  );
}
