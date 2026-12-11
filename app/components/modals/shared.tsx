import { useState } from "react";
import type { Email } from "../../types/email";
import { checkPlusAlias, type SendAsLoadStatus } from "../../lib/ownAddresses";

// 設定・フィルターの画面のタブ。見た目はチャット一覧のタブ（個人チャット／グループチャット／フィルター）と同じ
export function ModalTabs({ tabs, active, onChange }: { tabs: { key: string; label: string; title?: string }[]; active: string; onChange: (key: string) => void }) {
  return (
    <div className="flex gap-1 overflow-x-auto mb-4">
      {tabs.map(t => (
        <button
          key={t.key}
          title={t.title}
          onClick={() => onChange(t.key)}
          className={`flex-1 min-w-[5rem] px-2 py-1.5 rounded text-xs font-bold transition truncate ${active === t.key ? "bg-[#5865F2] text-white" : "bg-[#2B2D31] text-gray-400 hover:bg-[#3f4147]"}`}
        >
          {t.label}
        </button>
      ))}
    </div>
  );
}

// タブに出すアカウントの短い名前（名前があれば名前、無ければアドレスの @ より前）
export function accountTabLabel(account: string, name?: string): string {
  return name || account.split("@")[0] || account;
}

export type BoxKey = "inbox" | "archive" | "sent" | "spam" | "trash";

export const SEARCH_BOX_LABELS: Record<BoxKey, string> = {
  inbox: "受信箱", archive: "アーカイブ", sent: "送信済み", spam: "迷惑メール", trash: "ゴミ箱",
};

export function getSearchBoxInfo(e: Email): { key: BoxKey; name: string } {
  const isTrash = e.labelIds?.includes("TRASH");
  const isSpam = e.labelIds?.includes("SPAM");
  const isInbox = e.labelIds?.includes("INBOX");
  const isSent = e.labelIds?.includes("SENT") || e.isMe;
  const key: BoxKey = isSent ? "sent" : isTrash ? "trash" : isSpam ? "spam" : isInbox ? "inbox" : "archive";
  return { key, name: SEARCH_BOX_LABELS[key] };
}

// 差出人に主アドレスのプラスエイリアス（name+tag@example.com）を指定する欄（作成と送信元の切り替え）。
// 初めは「＋ エイリアスを指定」だけを出し、押すと入力欄になる。ログイン中のアカウントの主アドレスのプラスエイリアスだけ受け付ける
// disabled は sendAs（エイリアス）の読み込み中。登録済みのエイリアスが選択肢に出る前に手で指定させない
export function PlusAliasInput({ accounts, onPick, disabled }: { accounts: string[]; onPick: (account: string, address: string) => void; disabled?: boolean }) {
  const [open, setOpen] = useState(false);
  const [input, setInput] = useState("");
  const [error, setError] = useState<string | null>(null);
  if (!open || disabled) {
    return (
      <button type="button" disabled={disabled} onClick={() => setOpen(true)} className="text-xs font-bold px-2.5 py-1 rounded-full border border-dashed border-gray-600 text-gray-400 hover:text-gray-200 transition disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:text-gray-400">
        ＋ エイリアスを指定
      </button>
    );
  }
  const submit = () => {
    const r = checkPlusAlias(input, accounts);
    if (!r.ok) { setError(r.reason); return; }
    setError(null);
    setInput("");
    setOpen(false);
    onPick(r.account, r.address);
  };
  return (
    <div className="w-full">
      <div className="flex gap-1.5">
        <input
          type="email"
          autoFocus
          value={input}
          maxLength={254}
          onChange={(e) => { setInput(e.target.value); setError(null); }}
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); submit(); } }}
          placeholder="主アドレスの @ の前に +タグ を付けたアドレス"
          className="flex-1 min-w-0 bg-[#1E1F22] text-xs text-gray-200 px-2.5 py-1.5 rounded focus:outline-none focus:ring-1 focus:ring-[#5865F2]"
        />
        <button type="button" onClick={submit} disabled={!input.trim()} className="text-xs font-bold px-3 py-1 rounded bg-[#5865F2] text-white hover:bg-[#4752C4] disabled:bg-gray-600 disabled:text-gray-400">指定</button>
        <button type="button" onClick={() => { setOpen(false); setInput(""); setError(null); }} className="text-xs text-gray-400 hover:underline px-1">やめる</button>
      </div>
      {error && <div className="text-[11px] text-red-400 mt-1 break-all">{error}</div>}
    </div>
  );
}

// sendAs（エイリアス）の読み込みの状態（作成と送信元の切り替え）。読み込み中はそう出し、読めなかったアカウントがあれば
// もう一度読みにいくボタンを添える（押したときだけ読む。読めないまま送ると、送る前に「署名なし・既定のアドレスで送る」かを確かめる）
export function SendAsLoadNotice({ status, onRetry }: { status: SendAsLoadStatus; onRetry: (account: string) => void }) {
  if (status.loading.length > 0) {
    return <div className="text-[11px] text-[#5865F2] font-bold animate-pulse mt-1.5">エイリアス（送信元のアドレス）を読み込み中...</div>;
  }
  if (status.failed.length === 0) return null;
  return (
    <div className="text-[11px] text-red-400 mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="break-all">{status.failed.join("、")} のエイリアスを読み込めませんでした。登録済みのエイリアスは選択肢に出ていません。</span>
      <button type="button" onClick={() => status.failed.forEach(onRetry)} className="font-bold text-[#5865F2] hover:underline">もう一度読み込む</button>
    </div>
  );
}
