import { useState, useEffect, useRef, type ReactNode } from "react";
import { formatFileSize, WarningIcon } from "../ui";
import { Button, Checkbox, ChevronDown, FIELD_ERROR, FIELD_INPUT, InputField, FIELD_PICK_SHAPE, CHOICE_NOTE, ROW_TITLE, OptionSheet, PickField, RadioGroup, SheetFooter, SheetHeader, ToggleCard, useChoiceMarks } from "../kit";
import { ContactAccessNotice, SendAsLoadNotice, SenderRadioList, checkAliasTag } from "./shared";
import { useNavProgress } from "../../hooks/useNavProgress";
import { initialSender, senderNotice, type SenderChoice, type SendAsLoadStatus } from "../../lib/ownAddresses";
import type { RoomKeyStr } from "../../lib/roomKey";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { ModalState } from "../../types/mail";
import { ROLE_LABELS, ROLE_HINTS, ROLE_SHORT, MAX_RECIPIENTS, originalParticipants, uniqueContactsByAddress, pickChatTarget, needsPresetRecipients, recipientsKey, type ComposeRecipient, type RecipientRole } from "../../lib/composeRecipients";
import { CONTACT_GROUP_NAME_MAX, CONTACT_NEW_ADDRESS_MAX, cleanContactGroupName, contactGroupCheckState, membersToAdd, splitByContact, type ContactPerson } from "../../lib/contactGroups";
import type { AccountContactGroups, ContactGroupResult, ContactMembersResult, ContactSearchResult } from "../../hooks/useContactGroups";

// 選択中の宛先の行の、立場（To / Cc / Bcc）のボタン。押すとモーダルで選ぶ（2026-12-20 本人指示）。高さ・色・形・文字はほかの∨の欄と同じで、幅だけ中身に合わせる（FIELD_PICK_SHAPE。2026-12-23）
function RoleButton({ role, onChange }: { role: RecipientRole; onChange: (r: RecipientRole) => void }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" aria-label={`宛先の種類: ${ROLE_LABELS[role]}`} onClick={() => setOpen(true)}
        className={`${FIELD_PICK_SHAPE} flex-shrink-0`}><span className={ROW_TITLE}>{ROLE_SHORT[role]}</span><ChevronDown /></button>
      {open && <OptionSheet label="宛先の種類（To／Cc／Bcc）" value={role} onChange={onChange} onClose={() => setOpen(false)}
        options={(Object.keys(ROLE_LABELS) as RecipientRole[]).map(r => ({ value: r, label: ROLE_LABELS[r] }))} />}
    </>
  );
}

// 「作成」モーダル: 過去にやり取りした宛先の選択・検索・新規アドレス追加を行い、チャットを作成/オープンする。
// 入力欄の「＋ 宛先を追加」（select_recipients）でも同じ画面を使う。そのときは候補を差出人と同じアカウントの相手に絞り、
// 返信元があれば「元のメールに入っていた人」を一番上に出す。
// 宛先はどの画面もチェックボックスで複数選び、選択中の宛先の行で To / Cc / Bcc を選ぶ（2026-12-20 本人指示）
// nav は検索結果から転送するとき（検索のシートの上に重ねる）：← は検索へ戻り、× は検索ごと閉じ、転送したら検索ごと閉じる（README §14.1）。
// 渡さないときは、見出しの × でこの画面を閉じる
export type ComposeNav = { onBack: () => void; onCloseAll?: () => void; onForwarded: () => void };
export function ComposeNewChatModal({ app, modal, nav }: { app: MailAppHook; modal: NonNullable<ModalState>; nav?: ComposeNav }) {
  const { contactDirectory } = app.computed;
  const marks = useChoiceMarks();
  const { safeBack, createOrOpenChat, forwardMessageTo, exitAfterAction } = app.actions;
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
  // 選んだアドレスでアカウントも決まる（README §7.7）。転送・宛先の追加では選ばない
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
  const currentRecipients: ComposeRecipient[] = isRecipients ? app.state.recipients : [];
  // 返信元を選んで開いたときは「返信」の宛先を選んでおく（自分で変えていた宛先は、決定するまで置き換えない）
  const initialRecipients: ComposeRecipient[] = isRecipients ? (modal.initialRecipients || currentRecipients) : [];
  // 宛先を選ぶとき：今の宛先をチェック済みで出し、立場も引き継ぐ（外す・変えるのもこの画面。2026-12-20 本人指示）
  const currentIdOf = (r: ComposeRecipient) => contactDirectory.find(c => c.accountEmail === account && c.address.toLowerCase() === r.address.toLowerCase())?.room || r.address;
  const [roles, setRoles] = useState<Record<string, RecipientRole>>(() => Object.fromEntries(initialRecipients.map(r => [currentIdOf(r), r.role])));
  // 返信元のメールの差出人（Reply-To 優先）・To・Cc。自分のアドレスとエイリアスは除く
  const replySource = isRecipients ? app.state.replyToMessage : null;
  const participants: ComposeRecipient[] = replySource
    ? originalParticipants({ from: replySource.from, to: replySource.to, cc: replySource.cc, replyTo: replySource.replyTo }, app.actions.myAddressesFor(account))
    : [];
  const participantOf = (id: string) => participants.find(p => p.address.toLowerCase() === id.toLowerCase());

  const [search, setSearch] = useState("");
  // 作成で下へスクロールしたら差出人〜宛先の入力欄を、タブバー・ナビゲーションバーと同じ仕組み（useNavProgress）で滑らかに隠す・出す
  const headRef = useRef<HTMLDivElement>(null);
  const headScrollTopRef = useRef(0);
  const headNav = useNavProgress((progress) => {
    const el = headRef.current;
    if (!el) return;
    el.style.setProperty("--rm-head-progress", String(progress));
    // 半分以上引っ込んだら押せなくする（タブバーと同じ）
    el.style.pointerEvents = progress >= 0.5 ? "none" : "";
  });
  // アクションバーでチャットを選択した状態から開いた場合、それらを選択済みの状態にしておく
  const [selected, setSelected] = useState<string[]>(() => isRecipients ? initialRecipients.map(currentIdOf) : ((modal?.targets as string[]) || []));


  const isValidEmail = (v: string) => /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(v.trim());

  // コンタクトのラベルから入れた人の名前（アドレスの小文字 → 名前）。チャットの無い相手の表示と宛先の名前に使う
  const [contactNames, setContactNames] = useState<Record<string, string>>({});
  const getLabel = (id: string) => {
    const contact = contactDirectory.find(c => c.room === id);
    if (contact) return contact.label;
    const p = participantOf(id);
    const name = p?.name || contactNames[id.trim().toLowerCase()];
    return name ? `${name} <${p?.address || id}>` : id;
  };

  // 候補は差出人のアカウントのものだけを表示する（差出人を切り替えると候補も切り替わる）。
  // 宛先を選ぶときは、今の宛先もチェック済みで出す
  // 作成では、選んだ差出人（自分のアドレス）のチャットだけを候補にする（別のアドレスのチャットを開いて差出人が変わらないように）
  const accountContacts = contactDirectory.filter(c => c.accountEmail === account && (!isCreate || c.ownAddress === fromAddress));
  // 転送・宛先の追加は自分のアドレス（タブ）で絞らないので、同じ相手がタブの数だけ出ないようアドレスごとに1件にする（作成は自分のアドレスで絞っているのでそのまま）。
  // 選んだ相手と同じアドレスの別のタブのチャットも出さない
  const availableContacts = isCreate ? accountContacts : uniqueContactsByAddress(accountContacts);
  const trimmedSearch = search.trim();
  const query = trimmedSearch.toLowerCase();
  const filteredContacts = query
    ? availableContacts.filter(c => c.label.toLowerCase().includes(query) || c.address.toLowerCase().includes(query))
    : availableContacts;

  // 検索欄に英数字(メールアドレスを構成しうる文字)だけが入力されている場合、
  // それを候補の一番上に「新しい宛先」として表示する。メアド形式になるまではクリックできない
  const looksLikeAddressInput = /^[A-Za-z0-9._%+-]+@?[A-Za-z0-9.-]*$/.test(trimmedSearch);
  const newAddressCandidate = (trimmedSearch.length > 0 && looksLikeAddressInput     && !availableContacts.some(c => c.address.toLowerCase() === query))
    ? trimmedSearch : null;

  const addSelected = (id: string, role?: RecipientRole) => {
    if (role) setRoles(prev => ({ ...prev, [id]: role }));
    setSelected(prev => (prev.includes(id) ? prev : [...prev, id]));
  };
  const removeSelected = (id: string) => setSelected(prev => prev.filter(x => x !== id));
  // 候補のチェック状態はアドレスで見る（今の宛先はアドレスのまま、候補はチャットのキーで選ばれていることがある）
  const addressOfId = (id: string) => (contactDirectory.find(c => c.room === id)?.address || id).toLowerCase();
  const isCheckedAddress = (address: string) => selected.some(id => addressOfId(id) === address.toLowerCase());
  const uncheckAddress = (address: string) => setSelected(prev => prev.filter(id => addressOfId(id) !== address.toLowerCase()));
  const setRole = (id: string, role: RecipientRole) => setRoles(prev => ({ ...prev, [id]: role }));
  // 候補（元のメールに入っていた人・候補）でチェックした行にも、宛先の種類（To／Cc／Bcc）のボタンを出す（2026-12-21 本人指示）。
  // 選択中の宛先の行と同じ宛先のキーの立場を変えるので、どちらで変えても揃う
  const selectedIdOfAddress = (address: string) => selected.find(id => addressOfId(id) === address.toLowerCase());
  const candidateRow = (key: string, id: string | undefined, checkbox: ReactNode) => (
    <div key={key} className="flex items-center gap-2">
      {checkbox}
      {id && <RoleButton role={roles[id] || "to"} onChange={(v) => setRole(id, v)} />}
    </div>
  );

  // Google コンタクトのラベル（README §13.19。2026-12-21 本人指示）：作成画面・宛先の画面で、そのアカウントのラベルを選ぶとメンバー全員が宛先に入る。
  // 外すとメンバー全員を外す。メンバーはチェックボックスの宛先と同じ扱い（チャットのある相手はそのチャット、無ければアドレス。立場は To から変えられる）
  const contactGroupsOn = (isCreate || isRecipients) && !!account;
  useEffect(() => {
    if (contactGroupsOn) void app.actions.loadContactGroups(account);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 開いたとき・アカウント（差出人）が変わったときだけ読む
  }, [contactGroupsOn, account]);
  const contactGroupState = contactGroupsOn ? (app.state.contactGroupsByAccount as Record<string, AccountContactGroups>)[account] : undefined;
  const contactMembers = app.state.contactMembers as Record<string, ContactPerson[]>;
  const contactGroupsShown = (contactGroupState?.groups || []).filter(g => !query || g.name.toLowerCase().includes(query));
  const [contactGroupBusy, setContactGroupBusy] = useState<string | null>(null);
  const myAddresses = contactGroupsOn ? app.actions.myAddressesFor(account) : [];
  const toggleContactGroup = async (groupId: string, on: boolean) => {
    if (contactGroupBusy) return;
    setContactGroupBusy(groupId);
    const r: ContactMembersResult = await app.actions.loadContactMembers(account, groupId);
    setContactGroupBusy(null);
    if (!r.ok) { app.actions.showErrorToast(r.message); return; }
    if (!on) {
      const drop = new Set(r.members.map(m => m.address.toLowerCase()));
      setSelected(prev => prev.filter(id => !drop.has(addressOfId(id))));
      return;
    }
    const add = membersToAdd(r.members, isCheckedAddress, myAddresses);
    if (selected.length + add.length > MAX_RECIPIENTS) {
      app.actions.showErrorToast(`宛先が${MAX_RECIPIENTS}件を超えるため、このラベルの人を入れられませんでした。選んでいる宛先を減らしてからもう一度お試しください。`);
      return;
    }
    // チャットのある相手はそのチャットのキーで選ぶ（チェックボックスで選んだときと同じ。作成ではそのチャットを開く）
    const ids = add.map(m => availableContacts.find(c => c.address.toLowerCase() === m.address.toLowerCase())?.room || m.address);
    setContactNames(prev => ({ ...prev, ...Object.fromEntries(add.filter(m => m.name).map(m => [m.address.toLowerCase(), m.name as string])) }));
    setSelected(prev => [...prev, ...ids.filter(id => !prev.includes(id))]);
    if (r.members.length === 0 || r.noAddress > 0) {
      app.actions.showErrorToast(r.members.length === 0
        ? "このラベルにはメールアドレスのある人がいません。純正の Google コンタクトでメンバーを確かめてください。"
        : `${r.noAddress}人はメールアドレスが無いため、宛先に入れていません。`);
    }
  };

  // 転送モード: 単数・複数を問わず、選択した宛先へその場で転送する（新規チャットは開かない）。
  // 通常モード: 選んだ宛先のうち、すでにチャットがある一番上の人（無ければ一番上の人）のチャットを開き/作成し、
  // 宛先を選んだ宛先（立場も）にする（グループチャットは 2026-12-20 に廃止。2026-12-20 本人指示）
  const isChatRoom = (id: string) => contactDirectory.some(c => c.room === id);
  // 選んだ宛先を宛先の並びにする（チャットのキーは相手のアドレスに直す）
  const recipientsOfSelected = (): ComposeRecipient[] => {
    const list = selected.map((id): ComposeRecipient | null => {
      const role = roles[id] || "to";
      if (isChatRoom(id)) {
        const r = app.actions.recipientForRoom(id as RoomKeyStr);
        return r ? { ...r, role } : null;
      }
      const p = participantOf(id);
      const cur = [...initialRecipients, ...currentRecipients].find(r => r.address.toLowerCase() === id.trim().toLowerCase());
      const contactName = contactNames[id.trim().toLowerCase()];
      return p?.name ? { address: p.address, name: p.name, role } : cur ? { ...cur, role } : contactName ? { address: id.trim(), name: contactName, role } : { address: id.trim(), role };
    }).filter((r): r is ComposeRecipient => !!r);
    if (list.length < selected.length) app.actions.showErrorToast("アドレスが分からない相手がいたため、その人は足せませんでした。");
    return list;
  };
  const handleNext = () => {
    if (selected.length === 0 && !isRecipients) return;
    if (isRecipients) {
      // 「連絡先のラベルに追加」がオンならラベルを作ってから宛先を置き換える（作成と同じ。2026-12-21 本人指示）
      if (labelStepShown && labelOn) { void createWithContactGroup(applyRecipients); return; }
      applyRecipients(recipientsOfSelected());
      return;
    }
    if (isForward && modal.forwardMessage) {
      // 履歴の戻し方はメッセージ選択モードの終了も兼ねる exitAfterAction に統一する
      if (nav) nav.onForwarded(); else exitAfterAction();
      forwardMessageTo(modal.forwardMessage, selected, { roles });
      return;
    }
    {
      const target = pickChatTarget(selected, isChatRoom);
      if (!target) return;
      // 「連絡先のラベルに追加」がオンならラベルを作ってから開く（オフ・出ていないときはそのまま開く）
      if (labelStepShown && labelOn) { void createWithContactGroup((list) => openChat(target, list)); return; }
      const list = recipientsOfSelected();
      // 履歴のpushStateはopenChat内（モバイル時）でも行われるため、
      // 先にモーダルを閉じてから作成/オープンする（順序が逆だと履歴操作が競合する）。
      // アクションバーの選択状態から開いた場合はその選択も一緒に終了させる必要があるため、
      // safeBack（モーダルの履歴だけ1つ戻す）ではなく exitAfterAction を使う
      // 指定したプラスエイリアスは自分のアドレスに足してから開く（返信がそのチャットに入るように。足せなければ開かない）
      if (!app.actions.registerPlusAlias(account, fromAddress)) return;
      openChat(target, list);
    }
  };
  const openChat = (target: string, list: ComposeRecipient[]) => {
    exitAfterAction();
    createOrOpenChat(target, account, needsPresetRecipients(list) ? { recipients: list } : undefined, fromAddress);
  };
  const applyRecipients = (list: ComposeRecipient[]) => {
    safeBack();
    app.actions.setComposeRecipients(list);
  };

  // 「連絡先のラベルに追加」（README §13.19。2026-12-21 本人指示）：作成・宛先の追加で複数の宛先を選ぶとトグル（既定オフ）を出し、
  // オンにするとラベルの名前を打てる。オンで「作成」（宛先の追加では「決定」）を押すと、選んだ宛先（自分は除く）を入れた
  // 新しいラベルを作ってからチャットを開く（宛先を置き換える）。転送には出さない。
  // 押してからトグルを出すと、その1回目の押下でチャットが開かない（2026-12-21 本人報告）ので、選んだ時点で出す。
  // コンタクトの権限が無い・使えないアカウントでは出さず、今までどおりそのまま開く
  const [labelOn, setLabelOn] = useState(false);
  const [labelName, setLabelName] = useState("");
  const [labelBusy, setLabelBusy] = useState(false);
  const [labelError, setLabelError] = useState<string | null>(null);
  const contactStatus = contactGroupState?.status;
  // 返信元を選んでいるときの宛先画面には出さない（2026-12-24 本人指示）
  const labelStepShown = (isCreate || (isRecipients && !replySource)) && selected.length >= 2 && contactStatus !== "scope" && contactStatus !== "reauth" && contactStatus !== "apiDisabled";
  const labelNameInvalid = labelOn && !cleanContactGroupName(labelName);
  const createWithContactGroup = async (done: (list: ComposeRecipient[]) => void) => {
    if (labelBusy) return;
    const name = cleanContactGroupName(labelName);
    if (!name) { setLabelError("ラベルの名前を入れてください（改行・長すぎる名前は使えません）。"); return; }
    const list = recipientsOfSelected();
    // 連絡先のある人は、読み終えたラベルのメンバーから探す。無い人だけ Google コンタクトを検索し、見つからなければ連絡先を作って足す
    const prefix = `${account.toLowerCase()} `;
    const known = Object.entries(contactMembers).filter(([k]) => k.startsWith(prefix)).flatMap(([, v]) => v);
    const first = splitByContact(list.map(r => r.address), known, myAddresses);
    if (first.add.length + first.addAddresses.length === 0) { setLabelError("ラベルに入れられる宛先がありません（自分のアドレスは入れません）。"); return; }
    if (first.addAddresses.length > CONTACT_NEW_ADDRESS_MAX) {
      setLabelError(`コンタクトのラベルから選んでいない宛先が${CONTACT_NEW_ADDRESS_MAX}人を超えるため、ここではラベルを作れません。トグルをオフにして${isRecipients ? "決定" : "作成"}し、設定の「連絡先のラベル」から足してください。`);
      return;
    }
    // 指定したプラスエイリアスは先に自分のアドレスに足す（足せずにチャットを開けないのにラベルだけ作らないように）。宛先の追加では差出人を選ばない
    if (isCreate && !app.actions.registerPlusAlias(account, fromAddress)) return;
    setLabelBusy(true);
    setLabelError(null);
    const found: ContactPerson[] = [];
    if (first.addAddresses.length > 0) {
      // 検索の前に一度だけ準備（People API の warmup）を送る
      await app.actions.searchContacts(account, "");
      for (const address of first.addAddresses) {
        const r: ContactSearchResult = await app.actions.searchContacts(account, address);
        if (!r.ok) { setLabelBusy(false); setLabelError(r.message); return; }
        found.push(...r.people.filter(p => p.address.toLowerCase() === address));
      }
    }
    const { add, addAddresses } = splitByContact(list.map(r => r.address), [...known, ...found], myAddresses);
    // 作るのは送り直さない（作れたか分からなければ一覧を読み直す。useContactGroups.ts）
    const created: ContactGroupResult = await app.actions.createContactGroup(account, name);
    if (!created.ok || !created.group) { setLabelBusy(false); setLabelError(created.ok ? "ラベルを作れませんでした。もう一度お試しください。" : created.message); return; }
    const m = await app.actions.modifyContactMembers(account, created.group.id, add, [], addAddresses);
    setLabelBusy(false);
    // ラベルはできているので、メンバーを足せなくてもチャットは開く・宛先は置き換える（もう一度押して同じラベルを二重に作らないように）
    if (!m.ok) app.actions.showErrorToast(`ラベル「${name}」は作りましたが、メンバーを足せませんでした。設定の「連絡先のラベル」から足してください。（${m.message}）`);
    else if (m.skipped) app.actions.showErrorToast(`ラベル「${name}」を作りましたが、${m.skipped}人は足せませんでした。設定の「連絡先のラベル」から確かめてください。`);
    done(list);
  };

  // 差出人の選択（作成だけ）。アカウントが複数あるときはアドレスにアカウントの名前を添える。
  // 転送は転送元メッセージ自身のアカウントから、宛先の追加は入力欄の差出人から送るため出さない
  const profiles = app.state.linkedAccountProfiles as Record<string, { name?: string }>;
  const nameOf = (a: string) => (a === mainEmail ? app.auth?.session?.user?.name : profiles?.[a]?.name) || a;
  const reauth = (app.state.reauthNeededAccounts as string[]) || [];
  const accountPicker = isCreate ? (
    <div className="px-3 pt-3 pb-2 border-b border-line flex-shrink-0">
      {/* 「差出人」の文字は∨の行の左に置く（2026-12-23 本人指示。それまでは行の上）。差出人と宛先の間には境界線を引く */}
      <div>
        <PickField label="差出人" value={chosen?.address || fromAddress} footnote="選んだアドレスで、このアドレスのチャットを開く・作ります">
          <SenderRadioList
            accounts={accounts}
            choices={choices.filter(c => !(aliasActive && c.address === customAlias?.address))}
            value={fromAddress}
            onPick={(address) => { setAliasActive(null); setFromChoice(address); }}
            aliasTags={aliasTags}
            onAliasTag={onAliasTag}
            aliasActive={aliasActive}
            aliasError={aliasActive && aliasCheck && !aliasCheck.ok ? aliasCheck.reason : null}
            reauth={reauth}
            loading={sendAsStatus.loading.length > 0}
          />
        </PickField>
      </div>
      <SendAsLoadNotice status={sendAsStatus} onRetry={app.actions.ensureSendAs} />
      {accounts.length > 1 && chosen && <div className="text-[11px] text-faint mt-1.5 truncate">{senderNotice(chosen, nameOf(chosen.account))}</div>}
    </div>
  ) : null;

  // 返信元に自分と相手以外の人がいるときの「返信」「全員に返信」（入力欄の上。2026-12-24 本人指示）。選ぶとその宛先に入れ替え、そのあとも自由に変えられる。
  // 返信元が無い・選ぶ必要の無い返信元では出さない。初めの印は、選んでいる宛先がどちらかと同じならそれ
  const replyOptions = isRecipients ? app.state.replyOptions : null;
  type ReplyMode = "reply" | "replyAll";
  const [replyMode, setReplyMode] = useState<ReplyMode | "">(() => {
    if (!replyOptions) return "";
    const key = recipientsKey(initialRecipients);
    return key === recipientsKey(replyOptions.reply) ? "reply" : key === recipientsKey(replyOptions.replyAll) ? "replyAll" : "";
  });
  const pickReplyMode = (mode: ReplyMode) => {
    if (!replyOptions) return;
    const list = mode === "reply" ? replyOptions.reply : replyOptions.replyAll;
    setReplyMode(mode);
    setSelected(list.map(currentIdOf));
    setRoles(Object.fromEntries(list.map(r => [currentIdOf(r), r.role])));
    setContactNames(prev => ({ ...prev, ...Object.fromEntries(list.filter(r => r.name).map(r => [r.address.toLowerCase(), r.name as string])) }));
  };
  const replyModePicker = replyOptions ? (
    <div className="px-3 pt-2 flex-shrink-0">
      <RadioGroup<ReplyMode | ""> label="返信のしかた" value={replyMode} onChange={(v) => { if (v) pickReplyMode(v); }}
        options={[{ value: "reply", label: "返信" }, { value: "replyAll", label: "全員に返信" }]} />
    </div>
  ) : null;

  const searchField = (
    <div className="p-3 pb-1 flex-shrink-0">
      {/* 「宛先」の文字も入力欄の左上に置く（2026-12-20 本人指示） */}
      <InputField id="compose-recipient-search" label="宛先" value={search} onChange={setSearch} placeholder="宛先を検索、またはメールアドレスを入力" autoFocus />
    </div>
  );

  return (
    <div className="flex flex-col flex-1 min-h-0">
      <SheetHeader title={isRecipients ? "宛先" : isForward ? "メールを転送" : "チャットを作成"} {...headerNav} />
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

      {replyModePicker}
      {!isCreate && searchField}

      <div
        className="overflow-y-auto flex-1"
        onScroll={(e) => {
          const { scrollTop, clientHeight, scrollHeight } = e.currentTarget;
          if (isCreate) {
            headNav.onScroll(headScrollTopRef.current, scrollTop);
            headScrollTopRef.current = scrollTop;
          }
          if (scrollHeight - Math.abs(scrollTop) - clientHeight < 50 && !app.state.isLoadingMoreChats && !app.state.chatStatusMessage) {
            app.actions.handleLoadMoreChats();
          }
        }}
      >
        {/* 作成では差出人〜宛先の入力欄も一覧の先頭に上へ貼り付けて置き、進み具合の分だけ上へずらして隠す（2026-12-21 本人指示。
            タブバーと同じく場所は残し transform だけ動かすので、スクロール位置は飛ばない。globals.css の .rm-compose-head） */}
        {isCreate && (
          <div ref={headRef} className="rm-compose-head sticky top-0 z-10 bg-app">
            {accountPicker}
            {searchField}
          </div>
        )}
        <div className="p-2 space-y-4">
          {selected.length > 0 && (
            <div>
              <div className="text-xs font-bold text-muted mb-1.5 px-3">選択中の宛先</div>
              <div className="flex flex-col">
                {/* チェックボックス（外すと選択解除）・宛先の種類（To／Cc／Bcc）を同じ行に並べ、長いアドレスはボタンの手前で折り返す（2026-12-20 本人指示） */}
                {selected.map((id) => (
                  <div key={id}>
                    <div className="flex items-center gap-2">
                      <Checkbox checked onChange={(on) => { if (!on) removeSelected(id); }} className="flex-1 min-w-0"
                        label={getLabel(id)} />
                      <RoleButton role={roles[id] || "to"} onChange={(v) => setRole(id, v)} />
                    </div>
                    {ROLE_HINTS[roles[id] || "to"] && <div className={`text-[11px] text-muted pb-1 ${marks ? CHOICE_NOTE : "px-3"}`}>{ROLE_HINTS[roles[id] || "to"]}</div>}
                  </div>
                ))}
              </div>
            </div>
          )}

          {contactGroupsOn && contactGroupState?.status === "scope" && (
            <ContactAccessNotice compact account={account} status="scope" sessionEmail={mainEmail} onRetry={() => { void app.actions.loadContactGroups(account); }} />
          )}
          {contactGroupsShown.length > 0 && (
            <div>
              <div className="text-xs font-bold text-muted mb-1.5 px-3">連絡先のラベル</div>
              {/* 選ぶとラベルの全員が宛先に入る（一部だけ選んでいれば横線） */}
              <div className="flex flex-col">
                {contactGroupsShown.map(g => (
                  <Checkbox key={g.id} disabled={!!contactGroupBusy}
                    checked={contactGroupCheckState(contactMembers[app.actions.contactMemberKey(account, g.id)], isCheckedAddress, myAddresses)}
                    onChange={(on) => { void toggleContactGroup(g.id, on); }}
                    label={<>{g.name}<span className="block text-[11px] text-faint">{contactGroupBusy === g.id ? "メンバーを読み込み中…" : `${g.memberCount}人`}</span></>} />
                ))}
              </div>
            </div>
          )}

          <div>
            <div className="text-xs font-bold text-muted mb-1.5 px-3">候補</div>
            {/* どの画面もチェックボックス（複数。作成も 2026-12-20 本人指示でラジオボタンから変更） */}
            <div className="flex flex-col">
              {newAddressCandidate && candidateRow("new", selected.includes(newAddressCandidate) ? newAddressCandidate : undefined,
                <Checkbox checked={selected.includes(newAddressCandidate)} disabled={!isValidEmail(newAddressCandidate)} className="flex-1 min-w-0"
                  onChange={(on) => on ? addSelected(newAddressCandidate) : removeSelected(newAddressCandidate)}
                  label={<span>{newAddressCandidate}<span className="block text-[11px] text-faint">{isValidEmail(newAddressCandidate) ? "新しい宛先" : "メールアドレスの形式で入力してください"}</span></span>} />
              )}
              {filteredContacts.map(c => candidateRow(c.room, selectedIdOfAddress(c.address),
                <Checkbox checked={isCheckedAddress(c.address)} className="flex-1 min-w-0"
                  onChange={(on) => on ? addSelected(c.room) : uncheckAddress(c.address)}
                  label={<span>{c.label}{c.address && c.address !== c.label.toLowerCase() && <span className="block text-[11px] text-faint">{c.address}</span>}</span>} />
              ))}
            </div>
            {filteredContacts.length === 0 && !newAddressCandidate && (
              <div className="text-faint text-xs py-2 px-3">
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

      {labelStepShown && (
        <div className="border-t border-line flex-shrink-0 pt-2 pb-1">
          <ToggleCard className="mx-4 mb-2" title="連絡先のラベルに追加" desc={`選んだ宛先で新しい連絡先のラベルを作ります（${account}）`} checked={labelOn} disabled={labelBusy}
            onChange={(on) => { setLabelOn(on); setLabelError(null); }} />
          <div className="px-4">
            {/* トグルがオフの間は灰色で打てない */}
            <input value={labelName} onChange={(e) => { setLabelName(e.target.value); setLabelError(null); }} maxLength={CONTACT_GROUP_NAME_MAX}
              placeholder="ラベルの名前" aria-label="ラベルの名前" disabled={!labelOn || labelBusy}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); handleNext(); } }}
              className={FIELD_INPUT} />
            {labelError && <div className={FIELD_ERROR}>{labelError}</div>}
          </div>
        </div>
      )}
      <SheetFooter>
        <Button disabled={(selected.length === 0 && !isRecipients) || forwardTooLarge || waitingSendAs || aliasInvalid || (labelStepShown && (labelBusy || labelNameInvalid))} onClick={handleNext}>
          {labelBusy ? "ラベルを作成中…" : isRecipients ? "決定" : isForward ? "転送" : "作成"}
        </Button>
      </SheetFooter>
    </div>
  );
}
