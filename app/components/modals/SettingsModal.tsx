import { useState } from "react";
import type { FilterStep, SettingsPage } from "../../types/mail";
import { menuHistory } from "../../lib/menuHistory";
import { NOTIFY_STATUS_TEXT, type NotifyStatus } from "../../lib/notifyClient";
import { SEND_UNDO_CHOICES } from "../../lib/sendUndo";
import type { MailAppHook } from "../../hooks/useMailApp";
import { ROLE_HINTS } from "../../lib/composeRecipients";
import { checkReceiveOnlyAddress, MAX_RECEIVE_ONLY_ADDRESSES } from "../../lib/ownAddresses";
import { accountTabLabel } from "./shared";
import { BlockListPage, GmailAccountSettings, SendAsPage, VacationPage } from "./GmailAccountSettings";
import { Button, RowIcon, SelectRow, SettingsGroup, SettingsRow, Sheet, SheetNavContext, SheetPage, ToggleRow } from "../kit";
import { TabSettings } from "./TabSettings";
import { TabEdit } from "./TabEdit";
import { FilterTool } from "./FilterTool";
import { ArchiveList } from "./ArchiveList";
import { BoxListPage } from "./BoxMailList";
import { BOX_LABELS, BOX_DISPLAY_LABELS, BOX_DISPLAY_MODES, BOX_DISPLAY_SETTING_KEY, DISPLAY_BOX_KEYS, boxDisplayMode } from "../../lib/visibleBoxes";
import { ResetSelect } from "./ResetSelect";
import { CHAT_SORT_CHOICES, THEME_CHOICES, FONT_SIZE_CHOICES, ACCOUNT_COLORS, type ChatSort, type Theme, type FontSize } from "../../lib/uiPrefs";

// 自分のアドレス（README §7.7）：Gmail の sendAs（自動で読み込む）と、手で足したアドレス（sendAs に無い、転送されてくるアドレスなど）を同じ一覧に出す。
// 受信専用・送信専用の区別は 2026-12-14 に画面から消した（手で足したアドレスもほかと同じ自分のアドレス。保存の名前は receiveOnlyAddresses のまま）。
// 手で足したアドレスは Gmail の送信元に無いので、そのチャットから送るときは作成画面が実際の差出人を伝える（Composer.tsx。絶対ルール2）
function OwnAddressesPage({ app, account, onBack }: { app: MailAppHook; account: string; onBack: () => void }) {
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
    <SheetPage title="自分のアドレス" onBack={onBack}>
    <div className="text-[11px] text-faint mb-1 truncate">{account}</div>
    <SettingsGroup>
      <div className="px-4 py-3">
      <div className="flex flex-col gap-1.5 mb-2">
        {[...new Set(fixed)].map(addr => (
          <div key={addr} className="flex items-center gap-2 bg-sunken rounded-xl px-3 min-h-9 pointer-coarse:min-h-tap text-xs text-fg-3">
            <span className="truncate flex-1" title={addr}>{addr}</span>
          </div>
        ))}
        {saved.map(addr => (
          <div key={addr} className="flex items-center gap-2 bg-sunken rounded-xl px-3 min-h-9 pointer-coarse:min-h-tap text-xs text-fg-3">
            <span className="truncate flex-1" title={addr}>{addr}</span>
            <button onClick={() => remove(addr)} className="text-muted hover:text-fg flex-shrink-0 min-h-9 px-2 font-bold">削除</button>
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
          className="flex-1 min-w-0 min-h-tap bg-sunken text-sm text-fg px-4 rounded-full focus:outline-none focus:ring-2 focus:ring-primary"
        />
        <Button onClick={add} disabled={!input.trim() || saved.length >= MAX_RECEIVE_ONLY_ADDRESSES}>追加</Button>
      </div>
      {error && <div className="text-xs text-danger-fg mt-1">{error}</div>}
      </div>
    </SettingsGroup>
    </SheetPage>
  );
}

// 設定（README §14.6）：iOS 風のグループ化リストを、1つのシートの中で画面が進む形で出す。最初の画面（root）から「表示と操作」「タブ」「アカウント」に入り、フィルターはアカウントごとの画面の中に入り、
// フィルター・タブの編集・アーカイブ・迷惑メール・ゴミ箱・ブロック・設定のリセットも、この中の画面（以前は別のモーダル。2026-12-15 に組み込んだ）。
// 開いている画面の積み重ねは modal.settingsStack（types/mail.ts の SettingsPage）。1画面進むごとにブラウザの履歴を1つ積み（{ action: "modal", settingsDepth }）、
// ← はブラウザの戻ると同じ（history.back()。popstate で useMailApp の modalAfterPop が積み重ねを戻った先の深さに揃える）。
// × は設定全体を閉じる（設定を開く前の履歴まで一度に戻る。開いている選択シートの履歴も含める。未保存の編集は捨てる）
const ROOT: SettingsPage = { page: "root" };
export function SettingsModal({ app }: { app: MailAppHook }) {
  const modal = app.state.modal;
  if (modal?.type !== "settings") return null;
  const stack: SettingsPage[] = modal.settingsStack && modal.settingsStack.length > 0 ? modal.settingsStack : [ROOT];
  const href = () => window.location.href;
  const setStack = (next: SettingsPage[]) => app.actions.setModal({ ...modal, settingsStack: next });
  const push = (page: SettingsPage) => {
    const next = [...stack, page];
    setStack(next);
    window.history.pushState({ action: "modal", settingsDepth: next.length - 1 }, "", href());
  };
  const replace = (page: SettingsPage) => {
    const next = [...stack.slice(0, -1), page];
    setStack(next);
    window.history.replaceState({ action: "modal", settingsDepth: next.length - 1 }, "", href());
  };
  const back = () => window.history.back();
  // 積み重ねの index の画面まで戻る（フィルターを保存したら一覧へ、など。一度に戻るので popstate は1回）
  const backTo = (index: number) => { const n = stack.length - 1 - index; if (n > 0) window.history.go(-n); };
  const closeAll = () => window.history.go(-(stack.length + menuHistory.discardAll()));
  return (
    <SheetNavContext.Provider value={{ closeAll }}>
      <Sheet page onClose={closeAll} label="設定" className="sm:max-w-lg">
        <SettingsPages app={app} stack={stack} push={push} replace={replace} back={back} backTo={backTo} />
      </Sheet>
    </SheetNavContext.Provider>
  );
}

function SettingsPages({ app, stack, push, replace, back, backTo }: {
  app: MailAppHook; stack: SettingsPage[]; push: (p: SettingsPage) => void; replace: (p: SettingsPage) => void; back: () => void; backTo: (index: number) => void;
}) {
  const me = app.auth?.session?.user?.email || "";
  const accounts = [me, ...((app.state.linkedAccounts as string[]) || [])].filter(Boolean);
  const profiles = app.state.linkedAccountProfiles as Record<string, { name?: string; picture?: string }>;
  const profileOf = (a: string) => a === me ? { name: app.auth?.session?.user?.name || undefined, picture: app.auth?.session?.user?.image || undefined } : profiles?.[a];
  const avatarSrc = (a: string) => profileOf(a)?.picture || `/api/avatar?name=${encodeURIComponent(profileOf(a)?.name || a)}`;
  const top = stack[stack.length - 1];
  const onBack = stack.length > 1 ? back : undefined;
  // ログアウトしたアカウントの画面を開いたままにしない（最初の画面を出す）
  const gone = "account" in top && !accounts.includes(top.account);

  if (!gone && top.page === "filter") {
    const steps = stack.filter((p): p is { page: "filter"; account: string; step: FilterStep } => p.page === "filter").map(p => p.step);
    const listIndex = stack.findIndex(p => p.page === "filter" && p.step === "list");
    return <FilterTool key={top.account} app={app} account={top.account} steps={steps} nav={{
      push: (step) => push({ page: "filter", account: top.account, step }), replace: (step) => replace({ page: "filter", account: top.account, step }), back,
      backToList: () => backTo(listIndex),
    }} />;
  }
  if (!gone && top.page === "tabEdit") return <TabEdit app={app} step={top.step} push={(step) => push({ page: "tabEdit", step })} back={back} />;
  if (!gone && top.page === "archive") return <ArchiveList key={top.account} app={app} account={top.account} onBack={back} />;
  if (!gone && (top.page === "spam" || top.page === "trash")) return <BoxListPage key={`${top.page}-${top.account}`} app={app} account={top.account} box={top.page} onBack={back} />;
  if (!gone && top.page === "block") return <BlockListPage app={app} account={top.account} onBack={back} />;
  if (!gone && top.page === "sendAs") return <SendAsPage key={top.account} app={app} account={top.account} onBack={back} />;
  if (!gone && top.page === "vacation") return <VacationPage key={top.account} app={app} account={top.account} onBack={back} />;
  if (!gone && top.page === "ownAddresses") return <OwnAddressesPage key={top.account} app={app} account={top.account} onBack={back} />;
  if (!gone && top.page === "reset") return <ResetSelect key={top.account} app={app} account={top.account} onBack={back} />;
  if (!gone && top.page === "common") return <SheetPage title="表示と操作" onBack={onBack}><CommonSettings app={app} /></SheetPage>;
  if (!gone && top.page === "tabs") return <SheetPage title="タブ" onBack={onBack}><TabSettings app={app} onEditTabs={() => push({ page: "tabEdit", step: "list" })} /></SheetPage>;
  if (!gone && top.page === "account") {
    const a = top.account;
    return (
      <SheetPage title={accountTabLabel(a, profileOf(a)?.name)} onBack={onBack}>
        <AccountSettings app={app} account={a} avatarSrc={avatarSrc(a)} name={profileOf(a)?.name}
          onArchive={() => push({ page: "archive", account: a })} onSpam={() => push({ page: "spam", account: a })} onTrash={() => push({ page: "trash", account: a })} onBlock={() => push({ page: "block", account: a })} onReset={() => push({ page: "reset", account: a })}
          onSendAs={() => push({ page: "sendAs", account: a })} onVacation={() => push({ page: "vacation", account: a })} onOwnAddresses={() => push({ page: "ownAddresses", account: a })} onFilter={() => push({ page: "filter", account: a, step: "list" })} />
      </SheetPage>
    );
  }
  return (
    <SheetPage title="設定" onBack={gone ? onBack : undefined}>
        <SettingsGroup title="共通" footer="どのアカウントでログインしても同じ設定になります。あとから追加したアカウントにも使われます">
          <SettingsRow icon={<RowIcon name="theme" color="purple" />} title="表示と操作" desc="並び順・テーマ・文字サイズ・送信・通知" onClick={() => push({ page: "common" })} />
          <SettingsRow icon={<RowIcon name="tabs" color="blue" />} title="タブ" desc="起動時のタブ・アドレスと種類のタブ" onClick={() => push({ page: "tabs" })} />
        </SettingsGroup>
        <SettingsGroup title="アカウント" footer="アカウントごとの設定です。そのアカウントのメールにだけ使われます">
          {accounts.map(a => (
            <SettingsRow key={a} title={profileOf(a)?.name || a} desc={profileOf(a)?.name ? a : undefined}
              icon={
                // eslint-disable-next-line @next/next/no-img-element -- アカウントの小さなプロフィール画像。next/image の最適化は Worker の中継が増えるので使わない（ほかのアカウント画像と同じ）
                <img src={avatarSrc(a)} alt="" referrerPolicy="no-referrer" className="w-9 h-9 rounded-full flex-shrink-0" />
              }
              onClick={() => push({ page: "account", account: a })} />
          ))}
        </SettingsGroup>
    </SheetPage>
  );
}

// 共通設定：どのアカウントでログインしても同じ（あとから追加したアカウントにも使われる）
function CommonSettings({ app }: { app: MailAppHook }) {
  return (
      <>
        {/* Re:Mail 独自の表示の設定（共通設定 uiPrefs。app/lib/uiPrefs.ts） */}
        <SettingsGroup title="表示" footer="どのアカウントでログインしても同じ設定になります。あとから追加したアカウントにも使われます">
          <SelectRow icon={<RowIcon name="sort" color="blue" />} title="並び順（個人チャット）" value={app.state.uiPrefs.chatSort || "date"} options={CHAT_SORT_CHOICES} onChange={(v) => app.actions.setUiPrefs({ chatSort: v as ChatSort })} />
          <SelectRow icon={<RowIcon name="theme" color="purple" />} title="テーマ" value={app.state.uiPrefs.theme || "dark"} options={THEME_CHOICES} onChange={(v) => app.actions.setUiPrefs({ theme: v as Theme })} />
          <SelectRow icon={<RowIcon name="text" color="teal" />} title="文字サイズ" value={app.state.uiPrefs.fontSize || "normal"} options={FONT_SIZE_CHOICES} onChange={(v) => app.actions.setUiPrefs({ fontSize: v as FontSize })} />
          <ToggleRow icon={<RowIcon name="link" color="green" />} title="リンクプレビュー" checked={!!app.state.uiPrefs.linkPreview} onChange={(on) => app.actions.setUiPrefs({ linkPreview: on })} />
        </SettingsGroup>
        <SettingsGroup title="送信">
          <ToggleRow icon={<RowIcon name="enter" color="gray" />} title="Enter キーで送信" checked={!!app.state.uiPrefs.enterToSend} onChange={(on) => app.actions.setUiPrefs({ enterToSend: on })} />
          {/* 送信取り消し（既定はオフ。lib/sendUndo.ts） */}
          <SelectRow icon={<RowIcon name="undo" color="orange" />} title="送信取り消し"
            desc="オンにすると、送信ボタンを押してから選んだ秒数だけ実際の送信を待ち、そのあいだに「取り消す」を押せば送らずに入力欄へ戻します（待っているあいだにタブを閉じたら、送られずに下書きとして残ります）"
            value={String(app.state.sendUndoSeconds)}
            options={[{ value: "0", label: "オフ" }, ...SEND_UNDO_CHOICES.map(sec => ({ value: String(sec), label: `${sec}秒` }))]}
            onChange={(v) => app.actions.setSendUndoSeconds(Number(v))} />
        </SettingsGroup>
        {/* 新着の通知（この端末）。アカウントごとのオン／オフは各アカウントのページ */}
        <SettingsGroup title="新着メールの通知（この端末）" footer="アカウントごとに、各アカウントのページでオンにします。通知には差出人と件名だけを出し、本文は出しません">
          <SettingsRow icon={<RowIcon name="bell" color="red" />} title={(app.state.notifyStatus as NotifyStatus) !== "ready"
            ? <span className="text-pin">{NOTIFY_STATUS_TEXT[app.state.notifyStatus as NotifyStatus]}</span>
            : (app.state.notifyAccounts as string[]).length > 0 ? `この端末で通知しているアカウント：${(app.state.notifyAccounts as string[]).length}件` : "この端末では、どのアカウントも通知していません"} />
          {(app.state.notifyAccounts as string[]).length > 0 && (
            <SettingsRow title="この端末の通知をすべて止める" danger onClick={() => { void app.actions.disableNotificationsOnDevice(); }} chevron={false} />
          )}
        </SettingsGroup>
        </>
  );
}

// アカウントごとの設定：そのアカウントのメールにだけ使われる。そのアカウントだけでログインしたときも同じ
function AccountSettings({ app, account: a, avatarSrc, name, onArchive, onSpam, onTrash, onBlock, onReset, onSendAs, onVacation, onOwnAddresses, onFilter }: {
  app: MailAppHook; account: string; avatarSrc: string; name?: string; onArchive: () => void; onSpam: () => void; onTrash: () => void; onBlock: () => void; onReset: () => void;
  onSendAs: () => void; onVacation: () => void; onOwnAddresses: () => void; onFilter: () => void;
}) {
      const always = app.actions.alwaysLoadImagesFor(a);
      const setting = (key: "gmailDraftSync" | "autoReadOnOpenChat" | "autoReadOnOpenMail" | "showSentRecipients" | "showReceivedRecipients", on: boolean) => app.actions.setAccountSetting(a, { [key]: on });
      return (
        <>
          <div className="flex items-center gap-3 mb-4 min-w-0">
            {/* eslint-disable-next-line @next/next/no-img-element -- アカウントの小さなプロフィール画像。next/image の最適化は Worker の中継が増えるので使わない（ほかのアカウント画像と同じ） */}
            <img src={avatarSrc} alt="" referrerPolicy="no-referrer" className="w-10 h-10 rounded-full flex-shrink-0" />
            <div className="min-w-0">
              {name && <div className="text-sm font-bold text-fg-2 truncate">{name}</div>}
              <div className="text-xs text-faint truncate">{a} の設定（このアカウントのメールにだけ使われます）</div>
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
              <SettingsGroup title="表示">
                <div className="px-4 py-3 flex items-center gap-3">
                  <RowIcon name="palette" color="pink" />
                  <div className="min-w-0 flex-1">
                    <div className="text-sm font-medium text-fg mb-2">アカウントの色</div>
                    <div className="flex flex-wrap gap-2.5 items-center">
                      <button onClick={() => setColor(null)} aria-pressed={!current} className={`w-9 h-9 pointer-coarse:w-tap pointer-coarse:h-tap rounded-full border-2 text-[10px] text-muted ${!current ? "border-fg" : "border-line"}`}>なし</button>
                      {ACCOUNT_COLORS.map(c => (
                        <button key={c} aria-label={c} aria-pressed={current === c} onClick={() => setColor(c)} className={`w-9 h-9 pointer-coarse:w-tap pointer-coarse:h-tap rounded-full border-2 ${current === c ? "border-fg" : "border-transparent"}`} style={{ background: c }} />
                      ))}
                    </div>
                  </div>
                </div>
              </SettingsGroup>
            );
          })()}
          <SettingsGroup title="メールの外部の画像"
            footer="「毎回読み込む」にすると、このアカウントのメールを開くたびに「画像を表示」を押さなくても画像が出ます。ただし画像を読み込んだ時点で、送り手に「メールを開いたこと・開いた日時・おおよその場所（IP アドレス）」が伝わることがあります">
            <SelectRow icon={<RowIcon name="image" color="orange" />} title="外部の画像" value={always ? "always" : "ask"}
              options={[{ value: "ask", label: "押したときだけ" }, { value: "always", label: "毎回読み込む" }]}
              onChange={(v) => app.actions.setAccountSetting(a, { alwaysLoadImages: v === "always" })} />
          </SettingsGroup>
          {/* 自分のアドレス・名前と署名・自動返信は、タップして別画面（設定の中の画面）で設定する */}
          <SettingsGroup title="自分のアドレス">
            <SettingsRow icon={<RowIcon name="user" color="teal" />} title="自分のアドレス"
              value={(() => { const n = 1 + (app.state.accountSettings[a]?.receiveOnlyAddresses?.length || 0) + app.actions.ownBookFor(a).sendAs.length; return `${n}件`; })()} onClick={onOwnAddresses} />
          </SettingsGroup>
          <GmailAccountSettings key={`gmail-${a}`} app={app} account={a} onSendAs={onSendAs} onVacation={onVacation} />
          {/* Gmail の下書きとの同期。既定はオン（保存していない＝オン）。オフにしても、どちらの下書きも消さない */}
          <SettingsGroup title="下書き・既読">
            <ToggleRow icon={<RowIcon name="pen" color="purple" />} title="Gmail の下書きと同期する"
              desc="Re:Mail の書きかけを Gmail の下書きに保存し、Gmail の下書きをチャットの入力欄に出します。オフにすると同期をやめるだけで、どちらの下書きも消しません"
              checked={app.state.accountSettings[a]?.gmailDraftSync !== false} onChange={(on) => setting("gmailDraftSync", on)} />
            {/* 既読：Gmail の既読と同じ（UNREAD ラベル）。既定はオフ（開いただけでは既読にしない） */}
            <ToggleRow icon={<RowIcon name="check" color="green" />} title="チャットを開いたら既読にする"
              desc="オンにすると、このアカウントのチャットを開いたとき、そのチャットに表示されているメールを Gmail でも既読にします。開いている間に届いたメールも既読にします（画面を見ていないときは既読にしません）"
              checked={!!app.state.accountSettings[a]?.autoReadOnOpenChat} onChange={(on) => setting("autoReadOnOpenChat", on)} />
            <ToggleRow icon={<RowIcon name="mail" color="green" />} title="メールを開いたら既読にする"
              desc="オンにすると、このアカウントのメールを開いて詳細を表示したとき、そのメールを Gmail でも既読にします"
              checked={!!app.state.accountSettings[a]?.autoReadOnOpenMail} onChange={(on) => setting("autoReadOnOpenMail", on)} />
          </SettingsGroup>
          {/* 新着の通知（この端末だけ。README §13.16）。状態が使えないときは理由を出す */}
          {(() => {
            const on = (app.state.notifyAccounts as string[]).includes(a.toLowerCase());
            const st = app.state.notifyStatus as NotifyStatus;
            return (
              <SettingsGroup title="通知"
                footer={<>{st !== "ready" && <span className="block text-pin mb-1">{NOTIFY_STATUS_TEXT[st]}</span>}{app.state.notifyError && <span className="block text-danger-fg mb-1">{app.state.notifyError}</span>}オンにすると、Re:Mail を開いていないときも、このアカウントの受信箱に届いた新着をこの端末に通知します（差出人と件名だけ。本文は出しません）。ほかの端末では、その端末でオンにします</>}>
                <ToggleRow icon={<RowIcon name="bell" color="red" />} title="新着メールの通知（この端末）" checked={on}
                  disabled={app.state.notifyBusy || (!on && st !== "ready")}
                  onChange={(next) => { void app.actions.setAccountNotify(a, next); }} />
              </SettingsGroup>
            );
          })()}
          {/* 宛先の表示（既定はオフ）。メールの詳細には、設定に関係なく To / Cc（送ったメールなら Bcc も）を出す */}
          <SettingsGroup title="宛先の表示" footer={`To：宛先 ／ Cc：ほかの人にも見せる（${ROLE_HINTS.cc}）／ Bcc：こっそり送る（${ROLE_HINTS.bcc}）`}>
            <ToggleRow icon={<RowIcon name="eye" color="blue" />} title="送ったメールに宛先の人数を表示する"
              desc="このアカウントで送ったメールの時間の横に「To 1・Cc 2・Bcc 1」のように出します"
              checked={!!app.state.accountSettings[a]?.showSentRecipients} onChange={(on) => setting("showSentRecipients", on)} />
            <ToggleRow icon={<RowIcon name="eye" color="blue" />} title="受け取ったメールに、自分がどの欄で受け取ったかを表示する"
              desc="このアカウントで受け取ったメールの時間の横に「To」か「Cc」を出します。どちらにも自分がいないときは「宛先に自分なし」と出します（Bcc・メーリングリスト・自動転送のどれかは分かりません）"
              checked={!!app.state.accountSettings[a]?.showReceivedRecipients} onChange={(on) => setting("showReceivedRecipients", on)} />
          </SettingsGroup>
          {/* アーカイブ・迷惑メール・ゴミ箱のメールの見せ方（このアカウント・場所ごと。app/lib/visibleBoxes.ts）。Gmail のメールは動かさない */}
          <SettingsGroup title="アーカイブ・迷惑メール・ゴミ箱の表示"
            footer="普通に表示：受信箱・送信済みと同じに、チャット一覧とトークに出します。ボタン読み込み：トークの「読み込みますか？」を押したメールだけ出します。完全に非表示：一覧にもトークにも出さず、読み込みボタンも出しません（検索で場所を指定したときと、下のアーカイブ・迷惑メール・ゴミ箱の画面では扱えます）。Gmail のメールは動かしません。">
            {DISPLAY_BOX_KEYS.map(box => (
              <SelectRow key={box} icon={<RowIcon name={box === "archive" ? "archive" : box === "spam" ? "reauth" : "trash"} color={box === "spam" ? "orange" : "gray"} />} title={BOX_LABELS[box]}
                value={boxDisplayMode(app.state.accountSettings[a], box)} options={BOX_DISPLAY_MODES.map(m => ({ value: m, label: BOX_DISPLAY_LABELS[m] }))}
                onChange={(v) => app.actions.setAccountSetting(a, { [BOX_DISPLAY_SETTING_KEY[box]]: v })} />
            ))}
          </SettingsGroup>
          {/* アーカイブ・ブロック・迷惑メール・ゴミ箱・フィルター：このアカウントのものだけを扱う設定の中の画面（フィルターはアカウントごとの画面へ移し、フィルター画面のアカウントタブは廃止。2026-12-16） */}
          <SettingsGroup title="アーカイブ・迷惑メール・ゴミ箱・ブロック・フィルター">
            <SettingsRow icon={<RowIcon name="archive" color="gray" />} title="アーカイブ" onClick={onArchive} />
            <SettingsRow icon={<RowIcon name="block" color="red" />} title="ブロック" onClick={onBlock} />
            <SettingsRow icon={<RowIcon name="reauth" color="orange" />} title="迷惑メール" onClick={onSpam} />
            <SettingsRow icon={<RowIcon name="trash" color="gray" />} title="ゴミ箱" onClick={onTrash} />
            <SettingsRow icon={<RowIcon name="filter" color="orange" />} title="フィルター" onClick={onFilter} />
          </SettingsGroup>
          {/* 設定のリセット（アクションバーから移した）。このアカウントのチャットのピン留め・名前変更を選んで元に戻す（メッセージのスターは対象外） */}
          <SettingsGroup title="設定のリセット" footer="このアカウントのチャットのピン留めと名前変更を、選んで元に戻します。メッセージのスター（Gmail のスター）は対象外で、Gmail のメールは変わりません">
            <SettingsRow icon={<RowIcon name="reset" color="red" />} title="リセットする項目を選ぶ" danger onClick={onReset} />
          </SettingsGroup>
        </>
      );
}
