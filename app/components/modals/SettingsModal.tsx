import { useState } from "react";
import { NOTIFY_STATUS_TEXT, type NotifyStatus } from "../../lib/notifyClient";
import { SEND_UNDO_CHOICES } from "../../lib/sendUndo";
import type { MailAppHook } from "../../hooks/useMailApp";
import { ROLE_HINTS } from "../../lib/composeRecipients";
import { checkReceiveOnlyAddress, MAX_RECEIVE_ONLY_ADDRESSES } from "../../lib/ownAddresses";
import { ModalTabs, accountTabLabel } from "./shared";
import { GmailAccountSettings } from "./GmailAccountSettings";
import { segmentClass } from "../kit";
import { TabSettings } from "./TabSettings";
import { CHAT_SORT_CHOICES, THEME_CHOICES, FONT_SIZE_CHOICES, ACCOUNT_COLORS, type ChatSort, type Theme, type FontSize } from "../../lib/uiPrefs";

// 自分のアドレス（README §7.7）：Gmail の sendAs（自動で読み込む）と、手で足したアドレス（sendAs に無い、転送されてくるアドレスなど）を同じ一覧に出す。
// 受信専用・送信専用の区別は 2026-12-14 に画面から消した（手で足したアドレスもほかと同じ自分のアドレス。保存の名前は receiveOnlyAddresses のまま）。
// 手で足したアドレスは Gmail の送信元に無いので、そのチャットから送るときは作成画面が実際の差出人を伝える（Composer.tsx。絶対ルール2）
function OwnAddressesSetting({ app, account }: { app: MailAppHook; account: string }) {
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  const book = app.actions.ownBookFor(account);
  const saved = app.state.accountSettings[account]?.receiveOnlyAddresses || [];
  const add = () => {
    const r = checkReceiveOnlyAddress(input, book);
    if (!r.ok) { setError(r.reason); return; }
    setError(null);
    setInput("");
    app.actions.setAccountSetting(account, { receiveOnlyAddresses: [...saved, r.address] });
  };
  const remove = (addr: string) => app.actions.setAccountSetting(account, { receiveOnlyAddresses: saved.filter(a => a !== addr) });
  const fixed = [account.toLowerCase(), ...book.sendAs.filter(a => !saved.includes(a))];
  return (
    <div className="bg-surface rounded p-3 mt-3">
      <div className="text-sm font-bold text-fg-2 mb-2">自分のアドレス</div>
      <div className="flex flex-col gap-1 mb-2">
        {[...new Set(fixed)].map(addr => (
          <div key={addr} className="flex items-center gap-2 bg-sunken rounded px-2 py-1 text-xs text-fg-3">
            <span className="truncate flex-1" title={addr}>{addr}</span>
          </div>
        ))}
        {saved.map(addr => (
          <div key={addr} className="flex items-center gap-2 bg-sunken rounded px-2 py-1 text-xs text-fg-3">
            <span className="truncate flex-1" title={addr}>{addr}</span>
            <button onClick={() => remove(addr)} className="text-muted hover:text-fg flex-shrink-0">削除</button>
          </div>
        ))}
      </div>
      <div className="flex gap-2">
        <input
          type="email"
          value={input}
          maxLength={254}
          onChange={(e) => { setInput(e.target.value); setError(null); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) add(); }}
          placeholder="user@example.com"
          className="flex-1 min-w-0 bg-sunken text-sm text-fg px-3 py-2 rounded focus:outline-none focus:ring-1 focus:ring-primary"
        />
        <button onClick={add} disabled={!input.trim() || saved.length >= MAX_RECEIVE_ONLY_ADDRESSES} className="px-3 py-2 rounded text-sm font-bold bg-primary text-white disabled:opacity-40">追加</button>
      </div>
      {error && <div className="text-[11px] text-danger-fg mt-1">{error}</div>}
    </div>
  );
}

// 設定: 共通の設定とアカウントごとの設定をタブで切り替える
export function SettingsModal({ app, settingsTab, setSettingsTab }: { app: MailAppHook; settingsTab: string; setSettingsTab: (key: string) => void }) {
  const { safeBack } = app.actions;
  const me = app.auth?.session?.user?.email || "";
  const accounts = [me, ...((app.state.linkedAccounts as string[]) || [])].filter(Boolean);
  const profiles = app.state.linkedAccountProfiles as Record<string, { name?: string; picture?: string }>;
  const profileOf = (a: string) => a === me ? { name: app.auth?.session?.user?.name || undefined, picture: app.auth?.session?.user?.image || undefined } : profiles?.[a];
  const toggleClass = segmentClass;
  // ログアウトしたアカウントのタブを開いたままにしない
  const tab = settingsTab === "common" || settingsTab === "tabs" || accounts.includes(settingsTab) ? settingsTab : "common";
  const tabs = [
    { key: "common", label: "共通", title: "どのアカウントでも同じ設定" },
    { key: "tabs", label: "タブ", title: "チャット一覧のタブ（どのアカウントでも同じ設定）" },
    ...accounts.map(a => ({ key: a, label: accountTabLabel(a, profileOf(a)?.name), title: a })),
  ];
  return (
  <div className="p-5 overflow-y-auto" style={{ maxHeight: "85dvh" }}>
    <div className="flex items-center justify-between mb-4">
      <h2 className="text-lg font-bold text-fg">設定</h2>
      <button onClick={() => safeBack()} className="text-muted hover:text-fg font-bold text-lg px-1 transition flex-shrink-0">×</button>
    </div>

    <ModalTabs tabs={tabs} active={tab} onChange={setSettingsTab} />

    {/* 共通設定：どのアカウントでログインしても同じ（あとから追加したアカウントにも使われる） */}
    {tab === "common" && (
      <>
        <div className="text-[11px] text-faint mb-3">どのアカウントでログインしても同じ設定になります。あとから追加したアカウントにも使われます</div>
        {/* フィルター（Gmail のフィルター。アカウントごと）の入口。検索の画面からも開ける（実体は1つ。README §14.8）。設定の履歴の上で入れ替えるので、閉じると一覧に戻る */}
        <div className="bg-surface rounded p-3 mb-3">
          <div className="text-sm font-bold text-fg-2 mb-1">フィルター</div>
          <div className="text-xs text-faint mb-3">Gmail のフィルター（届いたメールの自動の振り分け）を作る・直す・消す</div>
          <button
            onClick={() => app.actions.setModal({ type: "filter_tool", targetMode: "all_chats", targets: [] })}
            className="w-full py-2 rounded text-sm font-bold bg-sunken text-fg-2 hover:bg-hover transition"
          >
            フィルターを開く
          </button>
        </div>
        {/* Re:Mail 独自の表示の設定（共通設定 uiPrefs。app/lib/uiPrefs.ts） */}
        {([
          ["並び順（個人チャット）", CHAT_SORT_CHOICES, app.state.uiPrefs.chatSort || "date", (v: string) => app.actions.setUiPrefs({ chatSort: v as ChatSort })],
          ["テーマ", THEME_CHOICES, app.state.uiPrefs.theme || "dark", (v: string) => app.actions.setUiPrefs({ theme: v as Theme })],
          ["文字サイズ", FONT_SIZE_CHOICES, app.state.uiPrefs.fontSize || "normal", (v: string) => app.actions.setUiPrefs({ fontSize: v as FontSize })],
          ["Enter キーで送信", [{ value: "off", label: "オフ" }, { value: "on", label: "オン" }], app.state.uiPrefs.enterToSend ? "on" : "off", (v: string) => app.actions.setUiPrefs({ enterToSend: v === "on" })],
          ["リンクプレビュー", [{ value: "off", label: "オフ" }, { value: "on", label: "オン" }], app.state.uiPrefs.linkPreview ? "on" : "off", (v: string) => app.actions.setUiPrefs({ linkPreview: v === "on" })],
        ] as const).map(([label, choices, current, set], i) => (
          <div key={label} className={`bg-surface rounded p-3${i > 0 ? " mt-3" : ""}`}>
            <div className="text-sm font-bold text-fg-2 mb-2">{label}</div>
            <div className="flex flex-wrap gap-2">
              {choices.map(c => <button key={c.value} onClick={() => set(c.value)} className={toggleClass(current === c.value)}>{c.label}</button>)}
            </div>
          </div>
        ))}
        {/* 新着の通知（この端末）。アカウントごとのオン／オフは各アカウントのタブ */}
        <div className="bg-surface rounded p-3 mt-3">
          <div className="text-sm font-bold text-fg-2 mb-1">新着メールの通知（この端末）</div>
          <div className="text-xs text-faint mb-2">アカウントごとに、各アカウントのタブでオンにします。通知には差出人と件名だけを出し、本文は出しません</div>
          {(app.state.notifyStatus as NotifyStatus) !== "ready"
            ? <div className="text-xs text-pin">{NOTIFY_STATUS_TEXT[app.state.notifyStatus as NotifyStatus]}</div>
            : <div className="text-xs text-muted">{(app.state.notifyAccounts as string[]).length > 0 ? `この端末で通知しているアカウント：${(app.state.notifyAccounts as string[]).length}件` : "この端末では、どのアカウントも通知していません"}</div>}
          {(app.state.notifyAccounts as string[]).length > 0 && (
            <button onClick={() => { void app.actions.disableNotificationsOnDevice(); }} className="mt-2 px-3 py-1.5 rounded bg-control hover:bg-control-hover text-fg text-xs font-bold">この端末の通知をすべて止める</button>
          )}
        </div>
        {/* 送信取り消し（既定はオフ。lib/sendUndo.ts） */}
        <div className="bg-surface rounded p-3 mt-3">
          <div className="text-sm font-bold text-fg-2 mb-1">送信取り消し</div>
          <div className="text-xs text-faint mb-3">オンにすると、送信ボタンを押してから選んだ秒数だけ実際の送信を待ち、そのあいだに「取り消す」を押せば送らずに入力欄へ戻します（待っているあいだにタブを閉じたら、送られずに下書きとして残ります）</div>
          <div className="flex flex-wrap gap-2">
            <button onClick={() => app.actions.setSendUndoSeconds(0)} className={toggleClass(app.state.sendUndoSeconds === 0)}>オフ</button>
            {SEND_UNDO_CHOICES.map(sec => (
              <button key={sec} onClick={() => app.actions.setSendUndoSeconds(sec)} className={toggleClass(app.state.sendUndoSeconds === sec)}>{sec}秒</button>
            ))}
          </div>
        </div>
      </>
    )}

    {tab === "tabs" && <TabSettings app={app} toggleClass={toggleClass} />}

    {/* アカウントごとの設定：そのアカウントのメールにだけ使われる。そのアカウントだけでログインしたときも同じ */}
    {tab !== "common" && tab !== "tabs" && (() => {
      const a = tab;
      const profile = profileOf(a);
      const always = app.actions.alwaysLoadImagesFor(a);
      return (
        <>
          <div className="flex items-center gap-2 mb-3 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element -- アカウントの小さなプロフィール画像。next/image の最適化は Worker の中継が増えるので使わない（ほかのアカウント画像と同じ） */}
            <img
              src={profile?.picture || `/api/avatar?name=${encodeURIComponent(profile?.name || a)}`}
              alt=""
              referrerPolicy="no-referrer"
              className="w-6 h-6 rounded-full flex-shrink-0"
            />
            <div className="min-w-0">
              {profile?.name && <div className="text-xs font-bold text-fg-3 truncate">{profile.name}</div>}
              <div className="text-[11px] text-faint truncate">{a} の設定（このアカウントのメールにだけ使われます）</div>
            </div>
          </div>
          {/* アカウントの色（共通設定 uiPrefs.accountColors。チャット一覧のアドレスのタブの印） */}
          {(() => {
            const colors = app.state.uiPrefs.accountColors || {};
            const current = colors[a.toLowerCase()];
            const setColor = (c: string | null) => {
              const next = { ...colors };
              if (c) next[a.toLowerCase()] = c; else delete next[a.toLowerCase()];
              app.actions.setUiPrefs({ accountColors: next });
            };
            return (
              <div className="bg-surface rounded p-3 mb-3">
                <div className="text-sm font-bold text-fg-2 mb-2">アカウントの色</div>
                <div className="flex flex-wrap gap-2 items-center">
                  <button onClick={() => setColor(null)} aria-pressed={!current} className={`w-7 h-7 rounded-full border-2 text-[10px] text-muted ${!current ? "border-fg" : "border-line"}`}>なし</button>
                  {ACCOUNT_COLORS.map(c => (
                    <button key={c} aria-label={c} aria-pressed={current === c} onClick={() => setColor(c)} className={`w-7 h-7 rounded-full border-2 ${current === c ? "border-fg" : "border-transparent"}`} style={{ background: c }} />
                  ))}
                </div>
              </div>
            );
          })()}
          <div className="bg-surface rounded p-3">
            <div className="text-sm font-bold text-fg-2 mb-1">メールの外部の画像</div>
            <div className="text-xs text-faint mb-3">「毎回読み込む」にすると、このアカウントのメールを開くたびに「画像を表示」を押さなくても画像が出ます。ただし画像を読み込んだ時点で、送り手に「メールを開いたこと・開いた日時・おおよその場所（IP アドレス）」が伝わることがあります</div>
            <div className="flex gap-2">
              <button onClick={() => app.actions.setAccountSetting(a, { alwaysLoadImages: false })} className={toggleClass(!always)}>押したときだけ</button>
              <button onClick={() => app.actions.setAccountSetting(a, { alwaysLoadImages: true })} className={toggleClass(always)}>毎回読み込む</button>
            </div>
          </div>
          <OwnAddressesSetting key={a} app={app} account={a} />
          <GmailAccountSettings key={`gmail-${a}`} app={app} account={a} />
          {/* Gmail の下書きとの同期。既定はオン（保存していない＝オン）。オフにしても、どちらの下書きも消さない */}
          {(() => {
            const on = app.state.accountSettings[a]?.gmailDraftSync !== false;
            return (
              <div className="bg-surface rounded p-3 mt-3">
                <div className="text-sm font-bold text-fg-2 mb-1">Gmail の下書きと同期する</div>
                <div className="text-xs text-faint mb-3">Re:Mail の書きかけを Gmail の下書きに保存し、Gmail の下書きをチャットの入力欄に出します。オフにすると同期をやめるだけで、どちらの下書きも消しません</div>
                <div className="flex gap-2">
                  <button onClick={() => app.actions.setAccountSetting(a, { gmailDraftSync: false })} className={toggleClass(!on)}>オフ</button>
                  <button onClick={() => app.actions.setAccountSetting(a, { gmailDraftSync: true })} className={toggleClass(on)}>オン</button>
                </div>
              </div>
            );
          })()}
          {/* 新着の通知（この端末だけ。README §13.16）。状態が使えないときは理由を出す */}
          {(() => {
            const on = (app.state.notifyAccounts as string[]).includes(a.toLowerCase());
            const st = app.state.notifyStatus as NotifyStatus;
            return (
              <div className="bg-surface rounded p-3 mt-3">
                <div className="text-sm font-bold text-fg-2 mb-1">新着メールの通知（この端末）</div>
                <div className="text-xs text-faint mb-3">オンにすると、Re:Mail を開いていないときも、このアカウントの受信箱に届いた新着をこの端末に通知します（差出人と件名だけ。本文は出しません）。ほかの端末では、その端末でオンにします</div>
                {st !== "ready" && <div className="text-xs text-pin mb-2">{NOTIFY_STATUS_TEXT[st]}</div>}
                <div className="flex gap-2">
                  <button disabled={app.state.notifyBusy} onClick={() => { void app.actions.setAccountNotify(a, false); }} className={toggleClass(!on)}>オフ</button>
                  <button disabled={app.state.notifyBusy || st !== "ready"} onClick={() => { void app.actions.setAccountNotify(a, true); }} className={`${toggleClass(on)} disabled:opacity-40`}>オン</button>
                </div>
                {app.state.notifyError && <div className="text-xs text-danger-fg mt-2">{app.state.notifyError}</div>}
              </div>
            );
          })()}
          {/* 既読：Gmail の既読と同じ（UNREAD ラベル）。既定はオフ（開いただけでは既読にしない） */}
          {([
            ["autoReadOnOpenChat", "チャットを開いたら既読にする", "オンにすると、このアカウントのチャットを開いたとき、そのチャットに表示されているメールを Gmail でも既読にします。開いている間に届いたメールも既読にします（画面を見ていないときは既読にしません）"],
            ["autoReadOnOpenMail", "メールを開いたら既読にする", "オンにすると、このアカウントのメールを開いて詳細を表示したとき、そのメールを Gmail でも既読にします"],
          ] as const).map(([key, title, desc]) => {
            const on = !!app.state.accountSettings[a]?.[key];
            return (
              <div key={key} className="bg-surface rounded p-3 mt-3">
                <div className="text-sm font-bold text-fg-2 mb-1">{title}</div>
                <div className="text-xs text-faint mb-3">{desc}</div>
                <div className="flex gap-2">
                  <button onClick={() => app.actions.setAccountSetting(a, { [key]: false })} className={toggleClass(!on)}>オフ</button>
                  <button onClick={() => app.actions.setAccountSetting(a, { [key]: true })} className={toggleClass(on)}>オン</button>
                </div>
              </div>
            );
          })}
          {/* 宛先の表示（既定はオフ）。メールの詳細には、設定に関係なく To / Cc（送ったメールなら Bcc も）を出す */}
          {([
            ["showSentRecipients", "送ったメールに宛先の人数を表示する", "このアカウントで送ったメールの時間の横に「To 1・Cc 2・Bcc 1」のように出します"],
            ["showReceivedRecipients", "受け取ったメールに、自分がどの欄で受け取ったかを表示する", "このアカウントで受け取ったメールの時間の横に「To」か「Cc」を出します。どちらにも自分がいないときは「宛先に自分なし」と出します（Bcc・メーリングリスト・自動転送のどれかは分かりません）"],
          ] as const).map(([key, title, desc]) => {
            const on = !!app.state.accountSettings[a]?.[key];
            return (
              <div key={key} className="bg-surface rounded p-3 mt-3">
                <div className="text-sm font-bold text-fg-2 mb-1">{title}</div>
                <div className="text-xs text-faint mb-1">{desc}</div>
                <div className="text-[11px] text-faint mb-3">To：宛先 ／ Cc：ほかの人にも見せる（{ROLE_HINTS.cc}）／ Bcc：こっそり送る（{ROLE_HINTS.bcc}）</div>
                <div className="flex gap-2">
                  <button onClick={() => app.actions.setAccountSetting(a, { [key]: false })} className={toggleClass(!on)}>オフ</button>
                  <button onClick={() => app.actions.setAccountSetting(a, { [key]: true })} className={toggleClass(on)}>オン</button>
                </div>
              </div>
            );
          })}
          {/* アーカイブリスト：このアカウントのアーカイブ（チャット・メール）を探して解除する。閉じると設定に戻る */}
          <div className="bg-surface rounded p-3 mt-3">
            <div className="text-sm font-bold text-fg-2 mb-3">アーカイブ</div>
            <button
              onClick={() => app.actions.setModal({ type: "archive_list", targetMode: "all_chats", targets: [], archiveAccount: a })}
              className="w-full py-2 rounded text-sm font-bold bg-sunken text-fg-2 hover:bg-hover transition"
            >
              アーカイブリスト
            </button>
          </div>
          {/* 設定のリセット（アクションバーから移した）。このアカウントのチャットのピン留め・名前変更を選んで元に戻す（メッセージのスターは対象外） */}
          <div className="bg-surface rounded p-3 mt-3">
            <div className="text-sm font-bold text-fg-2 mb-1">設定のリセット</div>
            <div className="text-xs text-faint mb-3">このアカウントのチャットのピン留めと名前変更を、選んで元に戻します。メッセージのスター（Gmail のスター）は対象外で、Gmail のメールは変わりません</div>
            <button
              onClick={() => {
                app.actions.setSelectedIds([]);
                // 設定の画面の履歴をそのまま使う（閉じると1つ戻るだけで済むように、履歴は積まない）
                app.actions.setModal({ type: "reset_select", targetMode: "chat", targets: [], resetAccount: a });
              }}
              className="w-full py-2 rounded text-sm font-bold bg-sunken text-fg-2 border border-danger/60 hover:bg-danger hover:text-white transition"
            >
              リセットする項目を選ぶ
            </button>
          </div>
        </>
      );
    })()}
  </div>
  );
}
