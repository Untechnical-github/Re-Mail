import { useEffect, useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { SenderChoice, SendAsLoadStatus } from "../../lib/ownAddresses";
import { Button, SheetFooter, SheetPage } from "../kit";
import { SendAsLoadNotice, SenderRadioList, checkAliasTag } from "./shared";

// 返信欄の「差出人」を押したときの差出人の選択。作成画面の「差出人」のモーダルと同じ見た目（2026-12-20 本人指示）：
// アカウントごとのラジオボタンと「エイリアスを指定」の行を並べ、選んでも閉じず、「決定」で選んだアドレスに切り替える
export function SelectSendAccountModal({ app }: { app: MailAppHook }) {
  const { selectedSender } = app.state;
  const { safeBack } = app.actions;
  // 全アカウントの差出人に使えるアドレスから選び、そのアドレスで同じ相手とのチャットを開く（README §7.7）
  const me = app.auth?.session?.user?.email || "";
  const accounts = [me, ...((app.state.linkedAccounts as string[]) || [])].filter(Boolean);
  // 共通設定で非表示にした差出人は出さない。ただし今のチャットの差出人だけは、選んでいる状態で出して見分けられるようにする
  const visibleChoices: SenderChoice[] = app.state.senderChoiceList;
  const sendAsStatus: SendAsLoadStatus = app.state.sendAsStatus;
  const currentAccount = selectedSender ? app.actions.roomAccountEmail(selectedSender) : "";
  // 今のチャットの差出人（送れないアドレスのチャットなら主アドレス。入力欄の「差出人」と同じ）
  const currentAddress = (app.computed.sendFrom?.address || currentAccount).toLowerCase();
  const currentChoice = (app.state.allSenderChoiceList as SenderChoice[]).find(c => c.account.toLowerCase() === currentAccount.toLowerCase() && c.address === currentAddress);
  const choices = currentChoice && !visibleChoices.some(c => c.account.toLowerCase() === currentChoice.account.toLowerCase() && c.address === currentChoice.address)
    ? [currentChoice, ...visibleChoices] : visibleChoices;
  const reauth = (app.state.reauthNeededAccounts as string[]) || [];
  // 開いたときに、まだ読めていないアカウントのエイリアス（sendAs）を読みにいく（読めるまでは主アドレスだけ）
  useEffect(() => {
    for (const a of accounts) app.actions.ensureSendAs(a);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき・アカウントの顔ぶれが変わったときだけ読みにいく（関数は描画ごとに作り直されるため入れない）
  }, [accounts.join(",")]);
  // ラジオボタンで選んでいるアドレス（初期値は今の差出人）
  const [picked, setPicked] = useState<SenderChoice | null>(currentChoice || null);
  // アカウントごとの「エイリアスを指定」の行：打ったタグと、使っている（ラジオボタンを選んでいる）アカウント
  const [aliasTags, setAliasTags] = useState<Record<string, string>>({});
  const [aliasActive, setAliasActive] = useState<string | null>(null);
  const aliasCheck = aliasActive ? checkAliasTag(aliasActive, aliasTags[aliasActive] || "") : null;
  const onAliasTag = (acc: string, tag: string) => {
    setAliasTags(prev => ({ ...prev, [acc]: tag }));
    setAliasActive(tag ? acc : null);
  };
  // 決定：エイリアスの行を使っていればそのアドレス、そうでなければラジオボタンのアドレスに切り替える（今の差出人のままなら閉じるだけ）
  const decide = () => {
    const target = aliasActive
      ? (aliasCheck?.ok ? { account: aliasActive, address: aliasCheck.address } : null)
      : picked;
    if (!target) return;
    // ログインが切れたアカウントは選べない。文は出さず、ログイン画面（「再ログインが必要です」）を出す
    if (reauth.includes(target.account)) { app.actions.requestRelogin(target.account, "expired"); return; }
    // 指定したプラスエイリアスは自分のアドレスに足してから開く（返信がそのチャットに入るように）
    if (!app.actions.registerPlusAlias(target.account, target.address)) return;
    void app.actions.switchSendAccount(target.account, target.address);
  };
  // 形が違う・自分のアドレスに足せない（自動で見分けるアドレスの上限）エイリアスは選べない（2026-12-28 本人指示）
  const aliasInvalid = !!aliasActive && (!aliasCheck?.ok || !app.actions.canRegisterPlusAlias(aliasActive, aliasCheck.address));
  return (
    <SheetPage title="差出人" onClose={safeBack} footer={<SheetFooter><Button variant="primary" disabled={aliasInvalid || (!aliasActive && !picked)} onClick={decide}>決定</Button></SheetFooter>}>
      <SenderRadioList
        accounts={accounts}
        choices={choices}
        value={picked?.address || ""}
        onPick={(address) => { setAliasActive(null); setPicked(choices.find(c => c.address === address) || null); }}
        aliasTags={aliasTags}
        onAliasTag={onAliasTag}
        aliasActive={aliasActive}
        aliasError={aliasCheck && !aliasCheck.ok ? aliasCheck.reason : null}
        reauth={reauth}
        loading={sendAsStatus.loading.length > 0}
      />
      <SendAsLoadNotice status={sendAsStatus} onRetry={app.actions.ensureSendAs} />
      <div className="text-[11px] text-faint mt-2">返信元は外れます</div>
    </SheetPage>
  );
}
