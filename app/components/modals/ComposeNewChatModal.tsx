import { useState, useEffect } from "react";
import { formatFileSize, WarningIcon } from "../ui";
import { Button, PickField, RadioGroup, Select, SheetFooter, SheetHeader } from "../kit";
import { PlusAliasRow, SendAsLoadNotice, checkAliasTag } from "./shared";
import { initialSender, senderNotice, type SenderChoice, type SendAsLoadStatus } from "../../lib/ownAddresses";
import type { RoomKeyStr } from "../../lib/roomKey";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { ModalState } from "../../types/mail";
import { ROLE_LABELS, ROLE_HINTS, originalParticipants, uniqueContactsByAddress, type ComposeRecipient, type RecipientRole } from "../../lib/composeRecipients";

// 「作成」モーダル: 過去にやり取りした宛先の選択・検索・新規アドレス追加を行い、チャットを作成/オープンする。
// 入力欄の「＋ 送信先を追加」（select_recipients）でも同じ画面を使う。そのときは候補を送信元と同じアカウントの相手に絞り、
// 選んだ人ごとに To / Cc / Bcc を選べるようにし、返信元があれば「元のメールに入っていた人」を一番上に出す
// nav は検索結果から転送するとき（検索のシートの上に重ねる）：← は検索へ戻り、× は検索ごと閉じ、転送したら検索ごと閉じる（README §14.1）。
// 渡さないときは、見出しの × でこの画面を閉じる
export type ComposeNav = { onBack: () => void; onCloseAll?: () => void; onForwarded: () => void };
export function ComposeNewChatModal({ app, modal, nav }: { app: MailAppHook; modal: NonNullable<ModalState>; nav?: ComposeNav }) {
  const { contactDirectory } = app.computed;
  const { safeBack, createOrOpenChat, createGroupChat, forwardMessageTo, exitAfterAction } = app.actions;
  const isForward = modal?.composeMode === "forward";
  // 見出し（←・×）：検索から来たときは ← が検索へ戻る
  const headerNav = nav ? { onBack: nav.onBack, onClose: nav.onCloseAll } : { onClose: safeBack };
  const isRecipients = modal.type === "select_recipients";
  const sendAccount = isRecipients && app.state.selectedSender ? app.actions.roomAccountEmail(app.state.selectedSender) : "";
  // 転送では元のメールの添付も一緒に送る。純正 Gmail と同じ 25MB を超える場合は、送る前に止める
  const forwardAttachments = isForward ? (modal.forwardMessage?.attachments || []) : [];
  const forwardAttachmentBytes = forwardAttachments.reduce((sum, a) => sum + (a.size || 0), 0);
  const forwardTooLarge = forwardAttachmentBytes > 25 * 1024 * 1024;

  const mainEmail: string = app.auth?.session?.user?.email || "";
  const linkedAccounts: string[] = app.state.linkedAccounts || [];
  const accounts = [mainEmail, ...linkedAccounts].filter(Boolean);
  // 新しいチャット・グループの差出人。全アカウントの差出人に使えるアドレス（主アドレス・確認済みの sendAs・登録したプラスエイリアス）から選び、
  // 選んだアドレスでアカウントも決まる（README §7.7）。転送・送信先の追加では選ばない
  const isCreate = !isForward && !isRecipients;
  // 初期値は選んでいるタブのアドレス（「すべて」タブなら右隣＝先頭のアドレスのタブ。accountTabs.ts の actionTabOf）が差出人に使えるならそれ、
  // そうでなければそのタブのアカウントの既定の差出人（Gmail の isDefault。無ければ主アドレス）
  const tabAccount = isCreate ? (app.state.activeTabAccount || mainEmail) : "";
  const tabAddress = isCreate ? (app.state.activeActionTab?.address || "") : "";
  // この画面で指定したプラスエイリアス（チャットを開く・作るときに自分のアドレスとして登録する）
  const [customAlias, setCustomAlias] = useState<SenderChoice | null>(null);
  const baseChoices: SenderChoice[] = isCreate ? app.state.senderChoiceList : [];
  const choices = customAlias && !baseChoices.some(c => c.address === customAlias.address) ? [...baseChoices, customAlias] : baseChoices;
  const [fromChoice, setFromChoice] = useState<string | null>(null);
  // 差出人の一覧の「エイリアスを指定」の行：アカウントごとに打ったタグと、いま使っている（ラジオボタンを選んでいる）アカウント
  const [aliasTags, setAliasTags] = useState<Record<string, string>>({});
  const [aliasActive, setAliasActive] = useState<string | null>(null);
  const aliasCheck = aliasActive ? checkAliasTag(aliasActive, aliasTags[aliasActive] || "") : null;
  const aliasInvalid = !!aliasCheck && !aliasCheck.ok;
  const chosen = (fromChoice ? choices.find(c => c.address === fromChoice) : undefined)
    || initialSender(choices, tabAccount, tabAddress, (app.state.sendAsByAccount[tabAccount] || []).find(s => s.isDefault)?.sendAsEmail);
  // 転送は元のメールのアカウントから送る（useSend.ts の forwardMessageTo）ので、候補もそのアカウントの相手にする
  const forwardAccount = isForward ? (modal.forwardMessage?.accountId || mainEmail) : "";
  const account = isRecipients ? sendAccount : isForward ? forwardAccount : (chosen?.account || mainEmail);
  // チャットは自分のアドレスごとに分かれるので、選んだアドレスのチャットを開く・作る
  const fromAddress = (chosen?.address || account).toLowerCase();
  // エイリアス（sendAs）の読み込みの状態。タブのアカウントを読み込み中は差出人の初期値（タブのエイリアス・既定の差出人）が決まらないので、
  // 自分で差出人を選ぶまで作成に進ませない（主アドレスのまま作って、そのまま送らないように）
  const sendAsStatus: SendAsLoadStatus = app.state.sendAsStatus;
  const waitingSendAs = isCreate && fromChoice === null && sendAsStatus.loading.includes(tabAccount);
  // タグを打ち始めたのに、まだアドレスとして使えない間は作成に進ませない（別のアドレスで作ってしまわないように）
  const onAliasTag = (acc: string, tag: string) => {
    setAliasTags(prev => ({ ...prev, [acc]: tag }));
    if (!tag) { setAliasActive(null); setCustomAlias(null); setFromChoice(null); return; }
    setAliasActive(acc);
    const r = checkAliasTag(acc, tag);
    if (r?.ok) { setCustomAlias({ account: acc, address: r.address, isPrimary: false }); setFromChoice(r.address); }
  };
  // 開いたときに、まだ読めていないアカウントのエイリアス（sendAs）を読みにいく（読めるまでは主アドレスだけ）
  useEffect(() => {
    if (!isCreate) return;
    for (const a of accounts) app.actions.ensureSendAs(a);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき・アカウントの顔ぶれが変わったときだけ読みにいく（関数は描画ごとに作り直されるため入れない）
  }, [isCreate, accounts.join(",")]);
  // 送信先を選ぶとき：選んだ人ごとの立場（既定は To）
  const [roles, setRoles] = useState<Record<string, RecipientRole>>({});
  const currentRecipients: ComposeRecipient[] = isRecipients ? app.state.recipients : [];
  const currentKeys = new Set(currentRecipients.map(r => r.address.toLowerCase()));
  // 返信元のメールの差出人（Reply-To 優先）・To・Cc。自分のアドレスとエイリアスは除く
  const replySource = isRecipients ? app.state.replyToMessage : null;
  const participants: ComposeRecipient[] = replySource
    ? originalParticipants({ from: replySource.from, to: replySource.to, cc: replySource.cc, replyTo: replySource.replyTo }, app.actions.myAddressesFor(account)).filter(p => !currentKeys.has(p.address.toLowerCase()))
    : [];
  const participantOf = (id: string) => participants.find(p => p.address.toLowerCase() === id.toLowerCase());

  const [step, setStep] = useState<"select" | "group_setup">("select");
  const [search, setSearch] = useState("");
  // アクションバーでチャットを選択した状態から開いた場合、それらを選択済みの状態にしておく
  const [selected, setSelected] = useState<string[]>(() => (modal?.targets as string[]) || []);

  const [groupName, setGroupName] = useState("");

  const isValidEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

  const getLabel = (id: string) => {
    const contact = contactDirectory.find(c => c.room === id);
    if (contact) return contact.label;
    const p = participantOf(id);
    return p?.name ? `${p.name} <${p.address}>` : id;
  };

  // 候補は差出人のアカウントのものだけを表示する（差出人を切り替えると候補も切り替わる）。
  // 送信先を選ぶときは、もう送信先に入っている人は出さない
  // 作成では、選んだ差出人（自分のアドレス）のチャットだけを候補にする（別のアドレスのチャットを開いて差出人が変わらないように）
  const accountContacts = contactDirectory.filter(c => !selected.includes(c.room) && c.accountEmail === account && !(isRecipients && currentKeys.has(c.address.toLowerCase())) && (!isCreate || c.ownAddress === fromAddress));
  // 転送・送信先の追加は自分のアドレス（タブ）で絞らないので、同じ相手がタブの数だけ出ないようアドレスごとに1件にする（作成は自分のアドレスで絞っているのでそのまま）。
  // 選んだ相手と同じアドレスの別のタブのチャットも出さない
  const selectedAddresses = new Set(selected.map(id => contactDirectory.find(c => c.room === id)?.address.toLowerCase()).filter((a): a is string => !!a));
  const availableContacts = isCreate ? accountContacts : uniqueContactsByAddress(accountContacts.filter(c => !selectedAddresses.has(c.address.toLowerCase())));
  const trimmedSearch = search.trim();
  const query = trimmedSearch.toLowerCase();
  const filteredContacts = query
    ? availableContacts.filter(c => c.label.toLowerCase().includes(query) || c.address.toLowerCase().includes(query))
    : availableContacts;

  // 検索欄に英数字(メールアドレスを構成しうる文字)だけが入力されている場合、
  // それを候補の一番上に「新しい宛先」として表示する。メアド形式になるまではクリックできない
  const looksLikeAddressInput = /^[A-Za-z0-9._%+-]+@?[A-Za-z0-9.-]*$/.test(trimmedSearch);
  const newAddressCandidate = (trimmedSearch.length > 0 && looksLikeAddressInput && !selected.includes(trimmedSearch)
    && !availableContacts.some(c => c.address.toLowerCase() === query))
    ? trimmedSearch : null;

  const addSelected = (id: string, role?: RecipientRole) => {
    if (role) setRoles(prev => ({ ...prev, [id]: role }));
    setSelected(prev => (prev.includes(id) ? prev : [...prev, id]));
  };
  const removeSelected = (id: string) => setSelected(prev => prev.filter(x => x !== id));

  // 転送モード: 単数・複数を問わず、選択した宛先へその場で転送する（新規チャットは開かない）。
  // 通常モード: 単数選択は従来通りその場でチャットを開く/作成する。複数選択はグループ設定画面へ進む
  const handleNext = () => {
    if (selected.length === 0) return;
    if (isRecipients) {
      const list = selected.map((id): ComposeRecipient | null => {
        const role = roles[id] || "to";
        if (contactDirectory.some(c => c.room === id)) {
          const r = app.actions.recipientForRoom(id as RoomKeyStr);
          return r ? { ...r, role } : null;
        }
        const p = participantOf(id);
        return p?.name ? { address: p.address, name: p.name, role } : { address: id.trim(), role };
      }).filter((r): r is ComposeRecipient => !!r);
      if (list.length < selected.length) app.actions.showErrorToast("アドレスが分からない相手がいたため、その人は足せませんでした。");
      safeBack();
      app.actions.addComposeRecipients(list);
      return;
    }
    if (isForward && modal.forwardMessage) {
      // 履歴の戻し方はメッセージ選択モードの終了も兼ねる exitAfterAction に統一する
      if (nav) nav.onForwarded(); else exitAfterAction();
      forwardMessageTo(modal.forwardMessage, selected, { roles });
      return;
    }
    if (selected.length === 1) {
      const target = selected[0];
      // 履歴のpushStateはopenChat内（モバイル時）でも行われるため、
      // 先にモーダルを閉じてから作成/オープンする（順序が逆だと履歴操作が競合する）。
      // アクションバーの選択状態から開いた場合はその選択も一緒に終了させる必要があるため、
      // safeBack（モーダルの履歴だけ1つ戻す）ではなく exitAfterAction を使う
      // 指定したプラスエイリアスは自分のアドレスに足してから開く（返信がそのチャットに入るように。足せなければ開かない）
      if (!app.actions.registerPlusAlias(account, fromAddress)) return;
      exitAfterAction();
      createOrOpenChat(target, account, undefined, fromAddress);
      return;
    }
    setGroupName("");
    setStep("group_setup");
  };

  const resolveAddress = (id: string) => {
    const contact = contactDirectory.find(c => c.room === id);
    return (contact ? contact.address : id).toLowerCase();
  };

  const handleCreateGroup = () => {
    const name = groupName.trim();
    if (!name) return;
    // メンバーの実メールアドレスは今この画面で分かっている情報から確定させておく
    // （リロード直後などデータが揃っていないタイミングで送信済みメールとの照合に失敗しないようにするため）
    const memberAddresses = selected.map(resolveAddress);
    if (!app.actions.registerPlusAlias(account, fromAddress)) return;
    exitAfterAction();
    createGroupChat(name, selected, memberAddresses, account, fromAddress);
  };

  // 差出人の選択（作成だけ）。アカウントが複数あるときはアドレスにアカウントの名前を添える。
  // 転送は転送元メッセージ自身のアカウントから、送信先の追加は入力欄の送信元から送るため出さない
  const profiles = app.state.linkedAccountProfiles as Record<string, { name?: string }>;
  const nameOf = (a: string) => (a === mainEmail ? app.auth?.session?.user?.name : profiles?.[a]?.name) || a;
  const reauth = (app.state.reauthNeededAccounts as string[]) || [];
  const accountPicker = isCreate ? (
    <div className="px-3 pt-2 pb-2 border-b border-line flex-shrink-0">
      <PickField label="差出人" value={chosen?.address || fromAddress} footnote="選んだアドレスで、このアドレスのチャットを開く・作ります">
        {(close) => (
          <div role="group" aria-label="差出人" className="overflow-x-hidden">
            {[...new Set(accounts)].map((acc, i) => {
              // 使っているエイリアス（行で指定したもの）は、アカウントの行の中のエイリアスの行に出すので、一覧には出さない
              const group = choices.filter(c => c.account === acc && !(aliasActive && c.address === customAlias?.address));
              return (
                <div key={acc} className={i > 0 ? "border-t border-line mt-2 pt-2" : ""}>
                  <RadioGroup
                    label={`${acc} の差出人`}
                    value={aliasActive ? "" : fromAddress}
                    onChange={(address) => { setAliasActive(null); setFromChoice(address); close(); }}
                    options={group.map(c => ({
                      value: c.address,
                      disabled: reauth.includes(c.account),
                      label: <>{c.address}{!c.isPrimary && <span className="block text-[11px] text-faint break-all">{c.account} のエイリアス</span>}{reauth.includes(c.account) && <span className="block text-[11px] text-faint">再ログインが必要です</span>}</>,
                    }))}
                  />
                  {!reauth.includes(acc) && (
                    <PlusAliasRow
                      account={acc}
                      tag={aliasTags[acc] || ""}
                      onTag={(tag) => onAliasTag(acc, tag)}
                      active={aliasActive === acc}
                      disabled={sendAsStatus.loading.length > 0}
                      error={aliasActive === acc && aliasCheck && !aliasCheck.ok ? aliasCheck.reason : null}
                    />
                  )}
                </div>
              );
            })}
          </div>
        )}
      </PickField>
      <SendAsLoadNotice status={sendAsStatus} onRetry={app.actions.ensureSendAs} />
      {accounts.length > 1 && chosen && <div className="text-[11px] text-faint mt-1.5 truncate">{senderNotice(chosen, nameOf(chosen.account))}</div>}
    </div>
  ) : null;

  if (step === "group_setup") {
    return (
      <div className="flex flex-col flex-1 min-h-0">
        <SheetHeader title="グループチャットの設定" onBack={() => setStep("select")} onClose={headerNav.onClose} />
        {accountPicker}

        <div className="overflow-y-auto flex-1 p-4 space-y-5">
          <div>
            <label className="text-xs font-bold text-muted mb-1.5 block">チャット名</label>
            <input
              type="text"
              autoFocus
              value={groupName}
              onChange={(e) => setGroupName(e.target.value)}
              placeholder="グループ名を入力"
              className="w-full bg-sunken text-sm text-fg px-3 py-2 rounded focus:outline-none focus:ring-1 focus:ring-primary"
            />
          </div>

          <div className="text-xs text-faint">メンバー全員とのやり取り（参加者の組み合わせが同じメール）を集めます。送るときは To／Cc／Bcc を変えられます。</div>

        </div>

        <SheetFooter>
          <Button disabled={!groupName.trim()} onClick={handleCreateGroup}>チャットを作成する</Button>
        </SheetFooter>
      </div>
    );
  }

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <SheetHeader title={isRecipients ? "送信先を追加" : isForward ? "メールを転送" : "チャットを作成"} {...headerNav} />
      <div className="px-4 pb-3 border-b border-line flex-shrink-0">
        {isRecipients && <p className="text-xs text-muted mt-1 truncate">{sendAccount} でやり取りした相手から選べます</p>}
        {isForward && (
          <p className="text-xs text-muted mt-1 truncate">
            件名: {modal.forwardMessage?.subject || "(件名なし)"}
          </p>
        )}
        {forwardAttachments.length > 0 && (
          <p className={`text-xs mt-1 flex items-center gap-1 ${forwardTooLarge ? "text-danger-fg" : "text-muted"}`}>
            {forwardTooLarge && <WarningIcon className="w-3.5 h-3.5 flex-shrink-0" />}
            {forwardTooLarge
              ? `添付ファイルが合計25MBを超えるため転送できません（${formatFileSize(forwardAttachmentBytes)}）`
              : `添付ファイル ${forwardAttachments.length}件（${formatFileSize(forwardAttachmentBytes)}）も一緒に転送します`}
          </p>
        )}
      </div>

      {accountPicker}
      <div className="p-3 border-b border-line flex-shrink-0">
        <input
          type="text"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          placeholder="宛先を検索、またはメールアドレスを入力"
          className="w-full bg-sunken text-sm text-fg-2 px-3 min-h-9 pointer-coarse:min-h-tap rounded-xl focus:outline-none focus:ring-1 focus:ring-primary"
          autoFocus
        />
      </div>

      <div
        className="overflow-y-auto flex-1 p-2 space-y-4"
        onScroll={(e) => {
          const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
          if (scrollHeight - Math.abs(scrollTop) - clientHeight < 50 && !app.state.isLoadingMoreChats && !app.state.chatStatusMessage) {
            app.actions.handleLoadMoreChats();
          }
        }}
      >
        {selected.length > 0 && (
          <div>
            <div className="text-xs font-bold text-muted mb-1.5 px-2">選択中の宛先</div>
            <div className="flex flex-col gap-1">
              {selected.map((id) => (
                <div key={id} className="p-2 bg-primary/15 rounded">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-sm text-fg truncate">{getLabel(id)}</span>
                    <button type="button" aria-label="この宛先を外す" onClick={() => removeSelected(id)} className="text-fg-3 hover:text-fg font-bold min-w-9 min-h-9 pointer-coarse:min-w-tap pointer-coarse:min-h-tap flex-shrink-0">×</button>
                  </div>
                  {(isRecipients || isForward) && (
                    <div className="mt-1.5">
                      <Select label="宛先の種類（To／Cc／Bcc）" className="w-48 max-w-full" value={roles[id] || "to"} onChange={(v) => setRoles(prev => ({ ...prev, [id]: v }))}
                        options={(Object.keys(ROLE_LABELS) as RecipientRole[]).map(r => ({ value: r, label: ROLE_LABELS[r] }))} />
                      {ROLE_HINTS[roles[id] || "to"] && <div className="text-[11px] text-muted mt-1">{ROLE_HINTS[roles[id] || "to"]}</div>}
                    </div>
                  )}
                </div>
              ))}
            </div>
          </div>
        )}

        {participants.filter(p => !selected.includes(p.address)).length > 0 && (
          <div>
            <div className="text-xs font-bold text-muted mb-1.5 px-2">元のメールに入っていた人</div>
            <div className="flex flex-col gap-1">
              {participants.filter(p => !selected.includes(p.address)).map(p => (
                <button
                  key={p.address}
                  onClick={() => addSelected(p.address, p.role)}
                  className="flex flex-col items-start p-2 hover:bg-surface rounded text-left transition"
                >
                  <span className="text-sm text-fg-2 truncate w-full">{p.name || p.address}</span>
                  <span className="text-[11px] text-faint truncate w-full">{p.name ? `${p.address}・` : ""}元は {p.role === "cc" ? "Cc" : "To"}</span>
                </button>
              ))}
            </div>
          </div>
        )}

        <div>
          <div className="text-xs font-bold text-muted mb-1.5 px-2">候補</div>
          <div className="flex flex-col gap-1">
            {newAddressCandidate && (
              <button
                onClick={() => { if (isValidEmail(newAddressCandidate)) addSelected(newAddressCandidate); }}
                disabled={!isValidEmail(newAddressCandidate)}
                className={`flex flex-col items-start p-2 rounded text-left transition ${isValidEmail(newAddressCandidate) ? "hover:bg-surface" : "opacity-50 cursor-default"}`}
              >
                <span className="text-sm text-fg-2 truncate w-full">{newAddressCandidate}</span>
                <span className="text-[11px] text-faint truncate w-full">
                  {isValidEmail(newAddressCandidate) ? "クリックしてこの宛先を選択" : "メールアドレスの形式で入力してください"}
                </span>
              </button>
            )}
            {filteredContacts.map((c) => (
              <button
                key={c.room}
                onClick={() => addSelected(c.room)}
                className="flex flex-col items-start p-2 hover:bg-surface rounded text-left transition"
              >
                <span className="text-sm text-fg-2 truncate w-full">{c.label}</span>
                {c.address && c.address !== c.label.toLowerCase() && (
                  <span className="text-[11px] text-faint truncate w-full">{c.address}</span>
                )}
              </button>
            ))}
            {filteredContacts.length === 0 && !newAddressCandidate && (
              <div className="text-faint text-xs p-2 px-2">
                {query ? "一致する宛先が見つかりません" : "やり取りした宛先はありません"}
              </div>
            )}
            {app.state.isLoadingMoreChats && (
              <div className="flex justify-center py-2">
                <span className="text-xs text-primary animate-pulse">読み込み中...</span>
              </div>
            )}
            {!app.state.isLoadingMoreChats && app.state.chatStatusMessage && (
              <div className="flex justify-center py-2">
                <span className="text-xs text-faint">{app.state.chatStatusMessage}</span>
              </div>
            )}
          </div>
        </div>
      </div>

      <SheetFooter>
        <Button disabled={selected.length === 0 || forwardTooLarge || waitingSendAs || aliasInvalid} onClick={handleNext}>
          {isRecipients ? "追加" : isForward ? "転送" : (selected.length > 1 ? "次へ (グループ設定)" : "チャットを作成する")}
        </Button>
      </SheetFooter>
    </div>
  );
}
