import { useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import { decodeRoomKey } from "../../lib/roomKey";
import { autoGroupAddressesFromKey, isAutoGroupKey } from "../../lib/groupEmails";
import { MAX_ARCHIVE_SEARCH_LENGTH, archivedChatRowsFor, filterArchivedChatRows, toggleSelected, allVisibleSelected, toggleAllVisible } from "../../lib/archiveList";
import { ModalTabs, FilterAccessNotice } from "./shared";
import { BoxMailList, Notice, LIST_INPUT_CLASS } from "./BoxMailList";
import { Button, CheckMark, Checkbox, SheetPage } from "../kit";

// 設定のアカウントの画面の「アーカイブ」（README §14.6。設定の中の1画面）。そのアカウントのアーカイブだけを、
// 「チャット」（チャットのアーカイブの継続ルールがあるチャット）と「メール」（場所がアーカイブのメール全部。Gmail で検索・ページ単位）のタブで出す。
// タブを切り替えても各タブの検索語と選択は保つ（このコンポーネントの状態）。← でアカウントの画面に戻る
export function ArchiveList({ app, account, onBack }: { app: MailAppHook; account: string; onBack: () => void }) {
  const { roomDisplayName, getRoomAddress, getGroupMembers, unarchiveRows, loadFilters } = app.actions;
  const filterStatus = app.state.filtersByAccount[account]?.status;
  const sessionEmail = app.auth?.session?.user?.email || "";
  const reauth = ((app.state.reauthNeededAccounts as string[]) || []).includes(account);
  const [tab, setTab] = useState<"chat" | "mail">("chat");
  const [confirm, setConfirm] = useState(false);
  const [busy, setBusy] = useState(false);

  // ---- チャット ----
  const [chatTerm, setChatTerm] = useState("");
  const [chatSelected, setChatSelected] = useState<string[]>([]);
  const chatRows = archivedChatRowsFor(account, app.state.archiveFilterInfos, app.state.archivedRooms, (room) => {
    const { partnerKey } = decodeRoomKey(room);
    const isGroup = !!app.state.chatConfigs[room]?.isGroup || isAutoGroupKey(partnerKey);
    const members = isGroup ? getGroupMembers(room).map(m => m.address) : [];
    const addresses = isGroup
      ? (members.length > 0 ? members : autoGroupAddressesFromKey(partnerKey))
      : [getRoomAddress(room) || (partnerKey.includes("@") ? partnerKey : "")].filter(Boolean);
    return { name: roomDisplayName(room), isGroup, addresses };
  });
  const chatVisible = filterArchivedChatRows(chatRows, chatTerm);
  // 解除できたチャット（Gmail のフィルター・以前の継続ルールが消えたもの）は選択からも外れる
  const chatTargets = chatSelected.filter(key => chatRows.some(r => r.key === key));

  // ---- メール（迷惑メール・ゴミ箱と同じ共通部品 BoxMailList。一覧と解除の確認はそちらが持つ） ----
  const [mailVisited, setMailVisited] = useState(false);
  // チャットのアーカイブを解除したら、読み込み済みの「メール」を読み直す合図
  const [reloadSignal, setReloadSignal] = useState(0);
  const changeTab = (key: string) => {
    setConfirm(false);
    const next = key === "mail" ? "mail" : "chat";
    setTab(next);
    if (next === "mail") setMailVisited(true);
  };

  const runChatUnarchive = async () => {
    setConfirm(false);
    setBusy(true);
    try {
      // チャットのアーカイブ解除（Gmail のフィルター〔以前の継続ルール〕を消し、そのチャットのアーカイブ済みメールをすべて受信箱へ。結果はそちらがトーストで出す）
      await unarchiveRows(chatRows.filter(r => chatTargets.includes(r.key)));
    } finally {
      setBusy(false);
    }
    // 戻したメールを「メール」タブから消す（戻せなかったものは残る）
    setReloadSignal(n => n + 1);
  };

  return (
    <SheetPage title="アーカイブ" onBack={onBack}>
      <div className="text-[11px] text-faint mb-3 truncate">{account}</div>

      <ModalTabs tabs={[{ key: "chat", label: "チャット" }, { key: "mail", label: "メール" }]} active={tab} onChange={changeTab} />

      {confirm && tab === "chat" && (
        <div className="bg-surface rounded-card p-4 mb-3">
          <p className="text-sm text-fg-2 leading-relaxed mb-3">
            {`選んだ${chatTargets.length}件のチャットのアーカイブを解除します。自動でアーカイブする Gmail のフィルターを消し、そのチャットのアーカイブ済みのメールをすべて Gmail の受信箱に戻します。迷惑メール・ゴミ箱のメールは動かしません。`}
          </p>
          <div className="flex justify-between gap-3">
            <Button variant="ghost" onClick={() => setConfirm(false)}>キャンセル</Button>
            <Button onClick={() => void runChatUnarchive()}>解除する</Button>
          </div>
        </div>
      )}

      {tab === "chat" && (reauth ? <Notice text={"ログインが切れているため、このアカウントのアーカイブを読めません。プロフィールのボタンから再ログインしてください。"} /> : (
        <>
          <input
            type="search"
            value={chatTerm}
            maxLength={MAX_ARCHIVE_SEARCH_LENGTH}
            onChange={(e) => setChatTerm(e.target.value)}
            placeholder="チャット名・アドレスで検索"
            className={`${LIST_INPUT_CLASS} w-full mb-2`}
          />
          <FilterAccessNotice account={account} status={filterStatus} sessionEmail={sessionEmail} onRetry={() => { void loadFilters(account); }} />
          <div className="flex items-center justify-between gap-2 mb-2">
            <Checkbox label="表示中をすべて選ぶ" disabled={chatVisible.length === 0 || busy} checked={allVisibleSelected(chatTargets, chatVisible.map(r => r.key))} onChange={() => setChatSelected(toggleAllVisible(chatTargets, chatVisible.map(r => r.key)))} />
            <Button size="sm" onClick={() => setConfirm(true)} disabled={chatTargets.length === 0 || busy}>
              アーカイブを解除{chatTargets.length > 0 ? `（${chatTargets.length}）` : ""}
            </Button>
          </div>
          {chatRows.length === 0 ? <Notice text={"アーカイブしているチャットはありません"} />
            : chatVisible.length === 0 ? <Notice text={"見つかりませんでした"} />
            : (
              <div className="space-y-1">
                {chatVisible.map(r => (
                  <button key={r.key} type="button" role="checkbox" aria-checked={chatSelected.includes(r.key)} disabled={busy} onClick={() => setChatSelected(prev => toggleSelected(prev, r.key))}
                    className="w-full text-left flex items-start gap-3 bg-surface rounded-card px-3 py-3 min-h-tap hover:bg-hover disabled:opacity-60">
                    <CheckMark state={chatSelected.includes(r.key)} className="mt-0.5" />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-sm font-bold text-fg-2 truncate">{r.name}</span>
                        <span className="text-[10px] px-1.5 rounded bg-sunken text-muted flex-shrink-0">{r.isGroup ? "グループ" : "個人"}</span>
                      </div>
                      <div className="text-[11px] text-muted break-all">{r.addresses.join("、")}</div>
                      <div className="text-[11px] text-faint break-all">自分: {r.ownAddress}</div>
                      {r.ref.kind === "legacy" && <div className="text-[11px] text-pin">以前の Re:Mail のアーカイブ（Gmail のフィルターへ移す前）</div>}
                    </div>
                  </button>
                ))}
              </div>
            )}
        </>
      ))}
      {mailVisited && <BoxMailList app={app} account={account} box="archive" active={tab === "mail"} reloadSignal={reloadSignal} />}
    </SheetPage>
  );
}
