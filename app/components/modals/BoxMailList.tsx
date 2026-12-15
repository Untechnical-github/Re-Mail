import { useEffect, useRef, useState } from "react";
import type { MailAppHook } from "../../hooks/useMailApp";
import type { Email } from "../../types/email";
import { chunkIds, type MoveDestination } from "../../lib/mailboxOps";
import { logError, logWarn } from "../../lib/safeLog";
import {
  ARCHIVE_MAIL_PAGE, MAX_ARCHIVE_SEARCH_LENGTH, BOX_LIST, boxSearchQuery, mergeBoxPage, moveGroupsFor, removeDone,
  toggleSelected, allVisibleSelected, toggleAllVisible, type BoxListKey, type BoxMove,
} from "../../lib/archiveList";
import { Button, CheckMark, Checkbox, SheetPage } from "../kit";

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

export function Notice({ text, onRetry }: { text: string; onRetry?: () => void }) {
  return (
    <div className="text-sm text-muted text-center py-8">
      <div>{text}</div>
      {onRetry && <button onClick={onRetry} className="mt-2 text-xs font-bold px-3 py-1.5 rounded bg-surface text-fg-2 hover:bg-hover">再読み込み</button>}
    </div>
  );
}

export const LIST_INPUT_CLASS = "flex-1 min-w-0 min-h-tap bg-sunken text-sm text-fg-2 px-4 rounded-full focus:outline-none focus:ring-2 focus:ring-primary";

// 設定のアカウントの画面の、場所ごとのメール一覧（アーカイブ・迷惑メール・ゴミ箱。README §14.6）。場所ごとに別実装を作らず、この1つで扱う。
// 新しい順・検索（Gmail。ページ単位）・複数選択・表示中をすべて選ぶ・まとめて移す（行き先は BOX_LIST の moves。迷惑メールへは移せない）。完全削除はしない。
// active が false の間も状態を保つ（アーカイブのタブの切り替えで検索語・選択を失わない）。初めて active になったときだけ読む
export function BoxMailList({ app, account, box, active = true, reloadSignal = 0 }: { app: MailAppHook; account: string; box: BoxListKey; active?: boolean; reloadSignal?: number }) {
  const { showErrorToast, showInfoToast } = app.actions;
  const info = BOX_LIST[box];
  const sessionEmail = app.auth?.session?.user?.email || "";
  const reauth = ((app.state.reauthNeededAccounts as string[]) || []).includes(account);
  const [confirm, setConfirm] = useState<BoxMove | null>(null);
  const [busy, setBusy] = useState(false);
  const [mailInput, setMailInput] = useState("");
  const [mailTerm, setMailTerm] = useState("");
  const [mails, setMails] = useState<Email[]>([]);
  const [selected, setSelected] = useState<string[]>([]);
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
      const res = await fetch(`/api/emails?maxResults=${ARCHIVE_MAIL_PAGE}&q=${encodeURIComponent(boxSearchQuery(box, term))}${info.includeTrash ? "&includeTrash=true" : ""}${pageToken ? `&pageToken=${encodeURIComponent(pageToken)}` : ""}${accountParam}`);
      if (seq !== seqRef.current) return;
      if (res.status === 401) { setMailLoad("reauth"); return; }
      if (!res.ok) {
        logWarn("boxList.load", { status: res.status });
        if (append) showErrorToast("続きを読み込めませんでした。時間をおいて「もっと読み込む」をもう一度押してください。");
        else setMailLoad("error");
        return;
      }
      const data = await res.json() as { messages?: Email[]; nextPageToken?: string | null; failedIds?: string[] };
      if (seq !== seqRef.current) return;
      const page = (data.messages || []).map(m => ({ ...m, accountId: account }));
      if (append) setMails(prev => mergeBoxPage(prev, page, box));
      else {
        // 読み直し：選択は、読み直したあとも一覧に残っているものだけ残す
        const next = mergeBoxPage([], page, box);
        setMails(next);
        setSelected(prev => prev.filter(id => next.some(m => m.id === id)));
      }
      setNextToken(data.nextPageToken || null);
      setUnreadable(n => (append ? n : 0) + (data.failedIds?.length || 0));
      setMailLoad("ready");
    } catch (e) {
      if (seq !== seqRef.current) return;
      logError("boxList.load", {}, e);
      if (append) showErrorToast("続きを読み込めませんでした。通信状況を確認して「もっと読み込む」をもう一度押してください。");
      else setMailLoad("error");
    } finally {
      if (append) setLoadingMore(false);
    }
  };
  const reload = () => { void fetchPage(mailTerm, null, false); };
  // 初めて表示したときだけ読む（開くたび・常時の取得はしない）
  useEffect(() => {
    if (active && mailLoad === "idle" && !reauth) void fetchPage(mailTerm, null, false);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 初めて active になったときだけ読む
  }, [active]);
  // 呼び出し側が戻したあとの読み直し（読み込み済みのときだけ）
  const lastSignal = useRef(reloadSignal);
  useEffect(() => {
    if (reloadSignal === lastSignal.current) return;
    lastSignal.current = reloadSignal;
    if (mailLoad !== "idle" && mailLoad !== "reauth") reload();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- 合図が変わったときだけ
  }, [reloadSignal]);

  const search = () => {
    const term = mailInput.trim();
    if (term !== mailTerm) setSelected([]);
    setMailTerm(term);
    void fetchPage(term, null, false);
  };
  const visible = mails.map(m => m.id);

  const runMove = async (move: BoxMove) => {
    setConfirm(null);
    setBusy(true);
    const ids = selected.filter(id => mails.some(m => m.id === id));
    const done: string[] = [];
    let status: "ok" | "reauth" | "failed" | "unknown" = "ok";
    // 移す操作は Gmail のラベルの付け外し（再実行しても同じ結果になる）。完全削除はしない。
    // 受信箱・送信済みへ戻すときは、受け取ったメールと送ったメールで移動先が違う（moveGroupsFor）
    groups: for (const g of moveGroupsFor(move.key, mails.filter(m => ids.includes(m.id)))) {
      for (const chunk of chunkIds(g.ids)) {
        try {
          const res = await fetch("/api/emails", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ action: "move", accountEmail: account, ids: chunk, destination: g.destination satisfies MoveDestination }) });
          if (res.ok) { done.push(...chunk); continue; }
          logWarn("boxList.move", { status: res.status, count: chunk.length });
          status = res.status === 401 ? "reauth" : "failed";
        } catch (e) {
          logError("boxList.move", {}, e);
          status = "unknown";
        }
        break groups;
      }
    }
    const r = removeDone(mails, selected, done);
    setMails(r.list);
    setSelected(r.selected);
    setBusy(false);
    const left = ids.length - done.length;
    if (status === "ok") showInfoToast(`${done.length}通のメールを${move.restoredText}`, 4000);
    else if (status === "reauth") showErrorToast(`${left}通のメールを戻せませんでした（ログインが切れています）。プロフィールのボタンから ${account} に再ログインしてから、もう一度お試しください。`);
    else if (status === "unknown") showErrorToast(`${left}通のメールを戻せたか確かめられませんでした。通信状況を確認し、「再読み込み」で一覧を読み直して確かめてください。`);
    else showErrorToast(`${left}通のメールを戻せませんでした。選んだまま残しているので、時間をおいてもう一度お試しいただくか、純正 Gmail で操作してください。`);
  };

  return (
    <div className={active ? undefined : "hidden"}>
      {confirm && (
        <div className="bg-surface rounded-card p-4 mb-3">
          <p className="text-sm text-fg-2 leading-relaxed mb-3">選んだ{selected.length}通のメールを「{confirm.label}」移します。{confirm.confirm}</p>
          <div className="flex justify-between gap-3">
            <Button variant="ghost" onClick={() => setConfirm(null)}>キャンセル</Button>
            <Button onClick={() => void runMove(confirm)}>{confirm.label}</Button>
          </div>
        </div>
      )}
      {reauth ? <Notice text={`ログインが切れているため、このアカウントの${info.title}を読めません。プロフィールのボタンから再ログインしてください。`} /> : (
        <>
          <div className="flex gap-1.5 mb-2">
            <input
              type="search"
              value={mailInput}
              maxLength={MAX_ARCHIVE_SEARCH_LENGTH}
              onChange={(e) => setMailInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); search(); } }}
              placeholder="差出人・件名・本文で検索"
              className={LIST_INPUT_CLASS}
            />
            <Button onClick={search} disabled={mailLoad === "loading"}>検索</Button>
          </div>
          {mailLoad === "error" ? <Notice text={`${info.title}を読み込めませんでした`} onRetry={reload} />
            : mailLoad !== "ready" ? <Notice text="読み込み中…" />
            : (
              <>
                <div className="flex items-center justify-between gap-2 mb-2">
                  <Checkbox label="表示中をすべて選ぶ" disabled={visible.length === 0 || busy} checked={allVisibleSelected(selected, visible)} onChange={() => setSelected(toggleAllVisible(selected, visible))} />
                </div>
                {/* 行き先（選んだメールを移す。確認を出す） */}
                <div className="flex flex-wrap gap-1.5 mb-2">
                  {info.moves.map(mv => (
                    <Button key={mv.key} size="sm" onClick={() => setConfirm(mv)} disabled={selected.length === 0 || busy}>
                      {mv.label}{selected.length > 0 ? `（${selected.length}）` : ""}
                    </Button>
                  ))}
                </div>
                {unreadable > 0 && <Notice text={`${unreadable}通を読み込めませんでした`} onRetry={reload} />}
                {mails.length === 0 ? <Notice text={mailTerm ? "見つかりませんでした" : info.empty} /> : (
                  <div className="space-y-1">
                    {mails.map(m => {
                      const unread = !!m.labelIds?.includes("UNREAD");
                      const f = fromParts(m.from);
                      return (
                        <button key={m.id} type="button" role="checkbox" aria-checked={selected.includes(m.id)} disabled={busy} onClick={() => setSelected(prev => toggleSelected(prev, m.id))}
                          className="w-full text-left flex items-start gap-3 bg-surface rounded-card px-3 py-3 min-h-tap hover:bg-hover disabled:opacity-60">
                          <CheckMark state={selected.includes(m.id)} className="mt-0.5" />
                          <div className="min-w-0 flex-1">
                            <div className="flex items-center gap-1.5 min-w-0">
                              {unread && <span className="w-2 h-2 rounded-full bg-primary flex-shrink-0" title="未読" />}
                              <span className={`text-sm truncate ${unread ? "font-bold text-fg" : "text-fg-3"}`}>{f.name || f.address}</span>
                              <span className="text-[11px] text-faint ml-auto flex-shrink-0">{dateText(m.date)}</span>
                            </div>
                            {f.name && <div className="text-[11px] text-faint truncate">{f.address}</div>}
                            <div className={`text-xs truncate ${unread ? "font-bold text-fg-2" : "text-muted"}`}>{m.subject || "(件名なし)"}</div>
                          </div>
                        </button>
                      );
                    })}
                  </div>
                )}
                {nextToken && (
                  <Button variant="secondary" className="w-full mt-2" onClick={() => void fetchPage(mailTerm, nextToken, true)} disabled={loadingMore}>
                    {loadingMore ? "読み込み中…" : "もっと読み込む"}
                  </Button>
                )}
              </>
            )}
        </>
      )}
    </div>
  );
}

// 迷惑メール・ゴミ箱の画面（設定の中の1画面。← でアカウントの画面に戻る）
export function BoxListPage({ app, account, box, onBack }: { app: MailAppHook; account: string; box: BoxListKey; onBack: () => void }) {
  return (
    <SheetPage title={BOX_LIST[box].title} onBack={onBack}>
      <div className="text-[11px] text-faint mb-3 truncate">{account}</div>
      <BoxMailList app={app} account={account} box={box} />
    </SheetPage>
  );
}
