import { useRef, useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { Email } from "../../types/email";
import type { ModalState } from "../../types/mail";
import { type RoomKeyStr, decodeRoomKey } from "../../lib/roomKey";
import { autoGroupAddressesFromKey, isAutoGroupKey } from "../../lib/groupEmails";
import { chunkIds } from "../../lib/mailboxOps";
import { logError, logWarn } from "../../lib/safeLog";
import {
  ARCHIVE_MAIL_PAGE, MAX_ARCHIVE_SEARCH_LENGTH, archiveSearchQuery, archivedChatRowsFor, filterArchivedChatRows, mergeArchivePage, removeDone,
  toggleSelected, allVisibleSelected, toggleAllVisible,
} from "../../lib/archiveList";
import { ModalTabs, FilterAccessNotice } from "./shared";

type MailLoad = "idle" | "loading" | "ready" | "error" | "reauth";

const dateText = (iso: string) => {
  const d = new Date(iso);
  return isNaN(d.getTime()) ? "" : d.toLocaleString("ja-JP", { year: "numeric", month: "numeric", day: "numeric", hour: "2-digit", minute: "2-digit" });
};
const fromParts = (from: string): { name: string; address: string } => {
  const m = /^(.*)<([^>]*)>\s*$/.exec(from || "");
  if (!m) return { name: "", address: (from || "").trim() };
  return { name: m[1].replace(/"/g, "").trim(), address: m[2].trim() };
};

function Notice({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div className="text-sm text-gray-400 text-center py-8">
      <div>{text}</div>
      {onRetry && <button onClick={onRetry} className="mt-2 text-xs font-bold px-3 py-1.5 rounded bg-[#2B2D31] text-gray-200 hover:bg-[#35373C]">再読み込み</button>}
    </div>
  );
}

const checkboxClass = "accent-[#5865F2] mt-1 flex-shrink-0";
const inputClass = "flex-1 min-w-0 bg-[#1E1F22] text-sm text-gray-200 px-3 py-2 rounded focus:outline-none focus:ring-1 focus:ring-[#5865F2]";

// 設定のアカウントのタブの「アーカイブリスト」（README §14.6 の archive_list）。そのアカウントのアーカイブだけを、
// 「チャット」（チャットのアーカイブの継続ルールがあるチャット）と「メール」（場所がアーカイブのメール全部。Gmail で検索・ページ単位）のタブで出す。
// タブを切り替えても各タブの検索語と選択は保つ（このコンポーネントの状態）。閉じたら設定画面に戻る
export function ArchiveListModal({ app, modal }: { app: MailAppHook; modal: NonNullable<ModalState> }) {
  const account = modal.archiveAccount || "";
  const { setModal, roomDisplayName, getRoomAddress, getGroupMembers, unarchiveRows, loadFilters, showErrorToast, showInfoToast } = app.actions;
  const filterStatus = app.state.filtersByAccount[account]?.status;
  const sessionEmail = app.auth?.session?.user?.email || "";
  const reauth = ((app.state.reauthNeededAccounts as string[]) || []).includes(account);
  const [tab, setTab] = useState<"chat" | "mail">("chat");
  const [confirm, setConfirm] = useState<null | "chat" | "mail">(null);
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

  // ---- メール ----
  const [mailInput, setMailInput] = useState("");
  const [mailTerm, setMailTerm] = useState("");
  const [mails, setMails] = useState<Email[]>([]);
  const [mailSelected, setMailSelected] = useState<string[]>([]);
  const [mailLoad, setMailLoad] = useState<MailLoad>("idle");
  const [nextToken, setNextToken] = useState<string | null>(null);
  const [loadingMore, setLoadingMore] = useState(false);
  const [unreadable, setUnreadable] = useState(0);
  // 古い検索の応答で一覧を上書きしない
  const seqRef = useRef(0);

  const accountParam = account && account !== sessionEmail ? `&accountEmail=${encodeURIComponent(account)}` : "";
  const fetchPage = async (term: string, pageToken: string | null, append: boolean) => {
    const seq = append ? seqRef.current : ++seqRef.current;
    if (append) setLoadingMore(true); else { setMailLoad("loading"); setUnreadable(0); }
    try {
      const res = await fetch(`/api/emails?maxResults=${ARCHIVE_MAIL_PAGE}&q=${encodeURIComponent(archiveSearchQuery(term))}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}${accountParam}`);
      if (seq !== seqRef.current) return;
      if (res.status === 401) { setMailLoad("reauth"); return; }
      if (!res.ok) {
        logWarn("archiveList.load", { status: res.status });
        if (append) showErrorToast("続きを読み込めませんでした。時間をおいて「もっと読み込む」をもう一度押してください。");
        else setMailLoad("error");
        return;
      }
      const data = await res.json() as { messages?: Email[]; nextPageToken?: string | null; failedIds?: string[] };
      if (seq !== seqRef.current) return;
      const page = (data.messages || []).map(m => ({ ...m, accountId: account }));
      if (append) setMails(prev => mergeArchivePage(prev, page));
      else {
        // 読み直し：選択は、読み直したあとも一覧に残っているものだけ残す
        const next = mergeArchivePage([], page);
        setMails(next);
        setMailSelected(prev => prev.filter(id => next.some(m => m.id === id)));
      }
      setNextToken(data.nextPageToken || null);
      setUnreadable(n => (append ? n : 0) + (data.failedIds?.length || 0));
      setMailLoad("ready");
    } catch (e) {
      if (seq !== seqRef.current) return;
      logError("archiveList.load", {}, e);
      if (append) showErrorToast("続きを読み込めませんでした。通信状況を確認して「もっと読み込む」をもう一度押してください。");
      else setMailLoad("error");
    } finally {
      if (append) setLoadingMore(false);
    }
  };
  // 読み直し：同じ検索語で最初のページから
  const reloadMails = () => { void fetchPage(mailTerm, null, false); };
  // タブの切り替え。「メール」タブは初めて開いたときだけ読む（開くたび・常時の取得はしない）
  const changeTab = (key: string) => {
    setConfirm(null);
    const next = key === "mail" ? "mail" : "chat";
    setTab(next);
    if (next === "mail" && mailLoad === "idle" && !reauth) reloadMails();
  };
  const searchMails = () => {
    const term = mailInput.trim();
    if (term !== mailTerm) setMailSelected([]);
    setMailTerm(term);
    void fetchPage(term, null, false);
  };
  const mailVisible = mails.map(m => m.id);

  // ---- 解除 ----
  const runChatUnarchive = async () => {
    setConfirm(null);
    setBusy(true);
    try {
      // チャットのアーカイブ解除（Gmail のフィルター〔以前の継続ルール〕を消し、そのチャットのアーカイブ済みメールをすべて受信箱へ。結果はそちらがトーストで出す）
      await unarchiveRows(chatRows.filter(r => chatTargets.includes(r.key)));
    } finally {
      setBusy(false);
    }
    // 戻したメールを「メール」タブから消す（戻せなかったものは残る）
    if (mailLoad !== "idle" && mailLoad !== "reauth") reloadMails();
  };

  const runMailUnarchive = async () => {
    setConfirm(null);
    setBusy(true);
    const ids = mailSelected.filter(id => mails.some(m => m.id === id));
    const done: string[] = [];
    let status: "ok" | "reauth" | "failed" | "unknown" = "ok";
    for (const chunk of chunkIds(ids)) {
      try {
        const res = await fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "move", accountEmail: account, ids: chunk, destination: "INBOX" }) });
        if (res.ok) { done.push(...chunk); continue; }
        logWarn("archiveList.unarchive", { status: res.status, count: chunk.length });
        status = res.status === 401 ? "reauth" : "failed";
      } catch (e) {
        logError("archiveList.unarchive", {}, e);
        status = "unknown";
      }
      break;
    }
    const r = removeDone(mails, mailSelected, done);
    setMails(r.list);
    setMailSelected(r.selected);
    setBusy(false);
    const left = ids.length - done.length;
    if (status === "ok") showInfoToast(`${done.length}通のメールを受信箱に戻しました`, 4000);
    else if (status === "reauth") showErrorToast(`${left}通のメールを受信箱に戻せませんでした（ログインが切れています）。プロフィールのボタンから ${account} に再ログインしてから、もう一度お試しください。`);
    else if (status === "unknown") showErrorToast(`${left}通のメールを受信箱に戻せたか確かめられませんでした。通信状況を確認し、「再読み込み」で一覧を読み直して確かめてください。`);
    else showErrorToast(`${left}通のメールを受信箱に戻せませんでした。選んだまま残しているので、時間をおいてもう一度お試しいただくか、純正 Gmail で操作してください。`);
  };

  const close = () => setModal({ type: "settings", targetMode: "all_chats", targets: [] });

  const selectBar = (visible: string[], selected: string[], setSelected: (v: string[]) => void, onUnarchive: () => void, count: number) => (
    <div className="flex items-center justify-between gap-2 mb-2">
      <label className="flex items-center gap-1.5 text-xs text-gray-300">
        <input type="checkbox" className="accent-[#5865F2]" disabled={visible.length === 0 || busy} checked={allVisibleSelected(selected, visible)} onChange={() => setSelected(toggleAllVisible(selected, visible))} />
        表示中をすべて選ぶ
      </label>
      <button onClick={onUnarchive} disabled={count === 0 || busy} className="text-xs font-bold px-3 py-1.5 rounded bg-[#5865F2] text-white hover:bg-[#4752C4] disabled:bg-gray-600 disabled:text-gray-400">
        アーカイブを解除{count > 0 ? `（${count}）` : ""}
      </button>
    </div>
  );

  return (
    <div className="p-5 overflow-y-auto" style={{ maxHeight: "85dvh" }}>
      <div className="flex items-center justify-between mb-1">
        <h2 className="text-lg font-bold text-white">アーカイブリスト</h2>
        <button onClick={close} className="text-gray-400 hover:text-white font-bold text-lg px-1 transition flex-shrink-0">×</button>
      </div>
      <div className="text-[11px] text-gray-500 mb-3 truncate">{account}</div>

      <ModalTabs tabs={[{ key: "chat", label: "チャット" }, { key: "mail", label: "メール" }]} active={tab} onChange={changeTab} />

      {confirm && (
        <div className="bg-[#2B2D31] rounded p-3 mb-3">
          <p className="text-sm text-gray-200 leading-relaxed mb-3">
            {confirm === "chat"
              ? `選んだ${chatTargets.length}件のチャットのアーカイブを解除します。自動でアーカイブする Gmail のフィルターを消し、そのチャットのアーカイブ済みのメールをすべて Gmail の受信箱に戻します。迷惑メール・ゴミ箱のメールは動かしません。`
              : `選んだ${mailSelected.length}通のメールだけを Gmail の受信箱に戻します。チャットのアーカイブ（Gmail のフィルター）は解除しないので、アーカイブしたチャットは一覧に出ないままで、これから届くメールも Gmail が自動でアーカイブします。`}
          </p>
          <div className="flex justify-end gap-3">
            <button onClick={() => setConfirm(null)} className="px-3 py-1.5 hover:underline text-gray-300 text-sm">キャンセル</button>
            <button onClick={() => void (confirm === "chat" ? runChatUnarchive() : runMailUnarchive())} className="px-3 py-1.5 bg-[#5865F2] text-white rounded text-sm font-bold hover:bg-[#4752C4]">解除する</button>
          </div>
        </div>
      )}

      {reauth ? <Notice text={"ログインが切れているため、このアカウントのアーカイブを読めません。プロフィールのボタンから再ログインしてください。"} /> : tab === "chat" ? (
        <>
          <input
            type="search"
            value={chatTerm}
            maxLength={MAX_ARCHIVE_SEARCH_LENGTH}
            onChange={(e) => setChatTerm(e.target.value)}
            placeholder="チャット名・アドレスで検索"
            className={`${inputClass} w-full mb-2`}
          />
          <FilterAccessNotice account={account} status={filterStatus} sessionEmail={sessionEmail} onRetry={() => { void loadFilters(account); }} />
          {selectBar(chatVisible.map(r => r.key), chatTargets, setChatSelected, () => setConfirm("chat"), chatTargets.length)}
          {chatRows.length === 0 ? <Notice text={"アーカイブしているチャットはありません"} />
            : chatVisible.length === 0 ? <Notice text={"見つかりませんでした"} />
            : (
              <div className="space-y-1">
                {chatVisible.map(r => (
                  <label key={r.key} className="flex items-start gap-2 bg-[#2B2D31] rounded px-2.5 py-2 cursor-pointer hover:bg-[#35373C]">
                    <input type="checkbox" className={checkboxClass} disabled={busy} checked={chatSelected.includes(r.key)} onChange={() => setChatSelected(prev => toggleSelected(prev, r.key))} />
                    <div className="min-w-0 flex-1">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <span className="text-sm font-bold text-gray-200 truncate">{r.name}</span>
                        <span className="text-[10px] px-1.5 rounded bg-[#1E1F22] text-gray-400 flex-shrink-0">{r.isGroup ? "グループ" : "個人"}</span>
                      </div>
                      <div className="text-[11px] text-gray-400 break-all">{r.addresses.join("、")}</div>
                      <div className="text-[11px] text-gray-500 break-all">自分: {r.ownAddress}</div>
                      {r.ref.kind === "legacy" && <div className="text-[11px] text-[#FEE75C]">以前の Re:Mail のアーカイブ（Gmail のフィルターへ移す前）</div>}
                    </div>
                  </label>
                ))}
              </div>
            )}
        </>
      ) : (
        <>
          <div className="flex gap-1.5 mb-2">
            <input
              type="search"
              value={mailInput}
              maxLength={MAX_ARCHIVE_SEARCH_LENGTH}
              onChange={(e) => setMailInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); searchMails(); } }}
              placeholder="差出人・件名・本文で検索"
              className={inputClass}
            />
            <button onClick={searchMails} disabled={mailLoad === "loading"} className="text-xs font-bold px-3 rounded bg-[#5865F2] text-white hover:bg-[#4752C4] disabled:bg-gray-600 disabled:text-gray-400">検索</button>
          </div>
          {mailLoad === "reauth" ? <Notice text={"ログインが切れているため、このアカウントのアーカイブを読めません。プロフィールのボタンから再ログインしてください。"} />
            : mailLoad === "error" ? <Notice text={"アーカイブを読み込めませんでした"} onRetry={reloadMails} />
            : mailLoad !== "ready" ? <Notice text={"読み込み中…"} />
            : (
              <>
                {selectBar(mailVisible, mailSelected, setMailSelected, () => setConfirm("mail"), mailSelected.length)}
                {unreadable > 0 && <Notice text={`${unreadable}通を読み込めませんでした`} onRetry={reloadMails} />}
                {mails.length === 0 ? <Notice text={mailTerm ? "見つかりませんでした" : "アーカイブしたメールはありません"} /> : (
                  <div className="space-y-1">
                    {mails.map(m => {
                      const unread = !!m.labelIds?.includes("UNREAD");
                      const f = fromParts(m.from);
                      return (
                        <label key={m.id} className="flex items-start gap-2 bg-[#2B2D31] rounded px-2.5 py-2 cursor-pointer hover:bg-[#35373C]">
                          <input type="checkbox" className={checkboxClass} disabled={busy} checked={mailSelected.includes(m.id)} onChange={() => setMailSelected(prev => toggleSelected(prev, m.id))} />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {unread && <span className="w-2 h-2 rounded-full bg-[#5865F2] flex-shrink-0" title="未読" />}
                              <span className={`text-sm truncate ${unread ? "font-bold text-white" : "text-gray-300"}`}>{f.name || f.address}</span>
                              <span className="text-[11px] text-gray-500 ml-auto flex-shrink-0">{dateText(m.date)}</span>
                            </div>
                            {f.name && <div className="text-[11px] text-gray-500 truncate">{f.address}</div>}
                            <div className={`text-xs truncate ${unread ? "font-bold text-gray-200" : "text-gray-400"}`}>{m.subject || "(件名なし)"}</div>
                          </div>
                        </label>
                      );
                    })}
                  </div>
                )}
                {nextToken && (
                  <button onClick={() => void fetchPage(mailTerm, nextToken, true)} disabled={loadingMore} className="w-full mt-2 py-2 rounded text-xs font-bold bg-[#2B2D31] text-gray-300 hover:bg-[#35373C] disabled:opacity-50">
                    {loadingMore ? "読み込み中…" : "もっと読み込む"}
                  </button>
                )}
              </>
            )}
        </>
      )}
    </div>
  );
}
