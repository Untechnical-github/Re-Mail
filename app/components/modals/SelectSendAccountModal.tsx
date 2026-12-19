import { useEffect, useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { SenderChoice, SendAsLoadStatus } from "../../lib/ownAddresses";
import { SheetPage } from "../kit";
import { PlusAliasRow, SendAsLoadNotice, checkAliasTag } from "./shared";

export function SelectSendAccountModal({ app }: { app: MailAppHook }) {
  const { selectedSender } = app.state;
  const { safeBack } = app.actions;
  // 返信欄の「送信元」の切り替え。全アカウントの差出人に使えるアドレスから選び、そのアドレスで同じ相手とのチャットを開く（README §7.7）
  const me = app.auth?.session?.user?.email || "";
  const accounts = [me, ...((app.state.linkedAccounts as string[]) || [])].filter(Boolean);
  // 共通設定で非表示にした送信元は出さない。ただし今のチャットの送信元だけは、使用中として出して見分けられるようにする
  const visibleChoices: SenderChoice[] = app.state.senderChoiceList;
  const sendAsStatus: SendAsLoadStatus = app.state.sendAsStatus;
  const currentAccount = selectedSender ? app.actions.roomAccountEmail(selectedSender) : "";
  // 今のチャットの差出人（送れないアドレスのチャットなら主アドレス。入力欄の「送信元」と同じ）
  const currentAddress = (app.computed.sendFrom?.address || currentAccount).toLowerCase();
  const currentChoice = (app.state.allSenderChoiceList as SenderChoice[]).find(c => c.account.toLowerCase() === currentAccount.toLowerCase() && c.address === currentAddress);
  const choices = currentChoice && !visibleChoices.some(c => c.account.toLowerCase() === currentChoice.account.toLowerCase() && c.address === currentChoice.address)
    ? [currentChoice, ...visibleChoices] : visibleChoices;
  const profiles = app.state.linkedAccountProfiles as Record<string, { name?: string; picture?: string }>;
  const reauth = (app.state.reauthNeededAccounts as string[]) || [];
  // 開いたときに、まだ読めていないアカウントのエイリアス（sendAs）を読みにいく（読めるまでは主アドレスだけ）
  useEffect(() => {
    for (const a of accounts) app.actions.ensureSendAs(a);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき・アカウントの顔ぶれが変わったときだけ読みにいく（関数は描画ごとに作り直されるため入れない）
  }, [accounts.join(",")]);
  // アカウントごとの「エイリアスを指定」の行：打ったタグと、使おうとしているアカウント・確かめの結果
  const [aliasTags, setAliasTags] = useState<Record<string, string>>({});
  const [aliasActive, setAliasActive] = useState<string | null>(null);
  const [aliasError, setAliasError] = useState<string | null>(null);
  const submitAlias = (account: string) => {
    const r = checkAliasTag(account, aliasTags[account] || "");
    if (!r) return;
    if (!r.ok) { setAliasError(r.reason); return; }
    setAliasError(null);
    pick(account, r.address);
  };
  const pick = (account: string, address: string) => {
    if (reauth.includes(account)) { app.actions.showErrorToast(`${account} は再ログインが必要なため、このアドレスからは送れません。設定のアカウントから再ログインしてください。`); return; }
    // 指定したプラスエイリアスは自分のアドレスに足してから開く（返信がそのチャットに入るように）
    if (!app.actions.registerPlusAlias(account, address)) return;
    void app.actions.switchSendAccount(account, address);
  };
  return (
    <SheetPage title="送信元のアドレス" onClose={safeBack}>
      <div className="text-xs text-faint mb-4">選んだアドレスで、この相手とのチャットを開きます（やり取りが無ければ新しいチャットになります）。入力中の本文・添付・送信先は引き継ぎ、返信元は外します（スレッドはアドレスごとのチャットにあるため）</div>
      <div className="mb-4 max-h-[60dvh] overflow-y-auto overflow-x-hidden">
        {[...new Set(accounts)].map((acc, gi) => (
          <div key={acc} className={`flex flex-col gap-1 ${gi > 0 ? "border-t border-line mt-2 pt-2" : ""}`}>
        {choices.filter(c => c.account === acc).map((c) => {
          const isCurrent = c.account.toLowerCase() === currentAccount.toLowerCase() && c.address === currentAddress;
          const needsReauth = reauth.includes(c.account);
          const profile = c.account === me ? { name: app.auth?.session?.user?.name || undefined, picture: app.auth?.session?.user?.image || undefined } : profiles?.[c.account];
          return (
            <button
              key={c.address}
              disabled={isCurrent || needsReauth}
              onClick={() => pick(c.account, c.address)}
              className={`w-full flex items-center gap-2 px-3 py-2 rounded text-left transition ${isCurrent ? "bg-primary/20 border border-primary" : needsReauth ? "bg-sunken opacity-50 cursor-not-allowed" : "bg-surface hover:bg-hover"}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- アカウントの小さなプロフィール画像。next/image の最適化は Worker の中継が増えるので使わない（ほかのアカウント画像と同じ） */}
              <img src={profile?.picture || `/api/avatar?name=${encodeURIComponent(profile?.name || c.account)}`} alt="" referrerPolicy="no-referrer" className="w-7 h-7 rounded-full flex-shrink-0" />
              <div className="min-w-0 flex-1">
                {profile?.name && <div className="text-sm font-bold text-fg-2 truncate">{profile.name}</div>}
                <div className={`break-all ${profile?.name ? "text-[11px] text-muted" : "text-sm text-fg-2"}`} title={c.address}>{c.address}</div>
                {!c.isPrimary && <div className="text-[11px] text-faint break-all">{c.account} のエイリアス</div>}
              </div>
              <span className="text-[11px] font-bold flex-shrink-0 text-muted">{isCurrent ? "使用中" : needsReauth ? "再ログインが必要" : ""}</span>
            </button>
          );
        })}
            {!reauth.includes(acc) && (
              <PlusAliasRow
                account={acc}
                tag={aliasTags[acc] || ""}
                onTag={(tag) => { setAliasTags(prev => ({ ...prev, [acc]: tag })); setAliasActive(tag ? acc : null); setAliasError(null); }}
                active={aliasActive === acc}
                disabled={sendAsStatus.loading.length > 0}
                error={aliasActive === acc ? aliasError : null}
                onSubmit={() => submitAlias(acc)}
                submitLabel="開く"
              />
            )}
          </div>
        ))}
      </div>
      <div className="mb-4">
        <SendAsLoadNotice status={sendAsStatus} onRetry={app.actions.ensureSendAs} />
      </div>
    </SheetPage>
  );
}
