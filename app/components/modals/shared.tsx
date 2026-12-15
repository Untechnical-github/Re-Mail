import { useState } from "react";
import { signIn } from "next-auth/react";
import type { Email } from "../../types/email";
import { checkPlusAlias, type SendAsLoadStatus } from "../../lib/ownAddresses";
import { getFindBarBoxKey } from "../../lib/filterMatch";
import type { GmailLabel, LabelState } from "../../lib/gmailLabels";
import { Checkbox, CheckMark, RadioGroup } from "../kit";
import { BLOCK_DESTINATIONS, BLOCK_DESTINATION_LABELS, type BlockDestination } from "../../lib/gmailSettings";

// 設定・フィルターの画面のタブ。見た目はチャット一覧のタブ（個人チャット／グループチャット／フィルター）と同じ
export function ModalTabs({ tabs, active, onChange }: { tabs: { key: string; label: string; title?: string }[]; active: string; onChange: (key: string) => void }) {
  return (
    <div className="flex gap-1 overflow-x-auto mb-4">
      {tabs.map(t => (
        <button
          key={t.key}
          title={t.title}
          onClick={() => onChange(t.key)}
          className={`flex-1 min-w-[5rem] px-3 min-h-9 pointer-coarse:min-h-tap rounded-full text-xs font-bold transition truncate ${active === t.key ? "bg-primary text-white" : "bg-surface text-muted hover:bg-hover hover:text-fg"}`}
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
  // 場所の判定は filterMatch.ts の getFindBarBoxKey と同じ（ゴミ箱・迷惑メールは送信済みより優先）
  const key: BoxKey = getFindBarBoxKey(e);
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
      <button type="button" disabled={disabled} onClick={() => setOpen(true)} className="text-xs font-bold px-2.5 py-1 rounded-full border border-dashed border-line-strong text-muted hover:text-fg-2 transition disabled:opacity-50 disabled:cursor-not-allowed disabled:hover:text-muted">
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
          className="flex-1 min-w-0 bg-sunken text-xs text-fg-2 px-2.5 py-1.5 rounded focus:outline-none focus:ring-1 focus:ring-primary"
        />
        <button type="button" onClick={submit} disabled={!input.trim()} className="text-xs font-bold px-3 py-1 rounded bg-primary text-white hover:bg-primary-strong disabled:bg-control disabled:text-muted">指定</button>
        <button type="button" onClick={() => { setOpen(false); setInput(""); setError(null); }} className="text-xs text-muted hover:underline px-1">やめる</button>
      </div>
      {error && <div className="text-[11px] text-danger-fg mt-1 break-all">{error}</div>}
    </div>
  );
}

// sendAs（エイリアス）の読み込みの状態（作成と送信元の切り替え）。読み込み中はそう出し、読めなかったアカウントがあれば
// もう一度読みにいくボタンを添える（押したときだけ読む。読めないまま送ると、送る前に「署名なし・既定のアドレスで送る」かを確かめる）
export function SendAsLoadNotice({ status, onRetry }: { status: SendAsLoadStatus; onRetry: (account: string) => void }) {
  if (status.loading.length > 0) {
    return <div className="text-[11px] text-primary font-bold animate-pulse mt-1.5">エイリアス（送信元のアドレス）を読み込み中...</div>;
  }
  if (status.failed.length === 0) return null;
  return (
    <div className="text-[11px] text-danger-fg mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-1">
      <span className="break-all">{status.failed.join("、")} のエイリアスを読み込めませんでした。登録済みのエイリアスは選択肢に出ていません。</span>
      <button type="button" onClick={() => status.failed.forEach(onRetry)} className="font-bold text-primary hover:underline">もう一度読み込む</button>
    </div>
  );
}

// Gmail のフィルターを読み書きできないアカウントの知らせ（README §13.11）。権限（gmail.settings.basic）に同意する前にログインしたアカウントは、
// 「再ログイン」で同意し直してもらう（ログインのセッションのアカウントはログインし直し、ほかのアカウントは連携をし直す）。ほかの機能はこのまま使える
export function FilterAccessNotice({ account, status, sessionEmail, onRetry }: { account: string; status: string | undefined; sessionEmail: string; onRetry: () => void }) {
  if (status === "ok") return null;
  if (status === undefined || status === "loading") return <div className="text-xs text-faint text-center py-4">Gmail のフィルターを読み込んでいます…</div>;
  const isSession = account.toLowerCase() === sessionEmail.toLowerCase();
  const relogin = () => {
    // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- API ルートが Google のログイン画面へ転送するので、ページごと移動する必要がある
    if (isSession) void signIn("google", { callbackUrl: "/" }, { login_hint: account }); else window.location.href = "/api/accounts/connect";
  };
  return (
    <div className="bg-surface rounded p-3 text-xs text-fg-3 space-y-2">
      {status === "scope" ? (
        <p>{account} は、Gmail のフィルターの権限（Gmail の設定の読み書き）にまだ同意していないため、フィルターの作成・変更・削除（チャットのアーカイブのフィルターも）ができません。下の「再ログイン」から同意し直してください。メールの読み書きなど、ほかの機能はこのまま使えます。</p>
      ) : status === "reauth" ? (
        <p>ログインが切れているため、{account} のフィルターを読めません。「再ログイン」からログインし直してください。</p>
      ) : (
        <p>{account} の Gmail のフィルターを読み込めませんでした。時間をおいて「再読み込み」を押してください。</p>
      )}
      <div className="flex gap-3">
        {status === "scope" || status === "reauth"
          ? <button onClick={relogin} className="font-bold text-pin hover:text-fg">再ログイン</button>
          : <button onClick={onRetry} className="font-bold text-primary hover:text-fg">再読み込み</button>}
      </div>
    </div>
  );
}

// 3つの状態のチェック（全部＝✓、一部だけ＝−、無し＝空）。複数のメールを選んでいるときの「一部だけ付いている」を見分けるため
export function TriCheck({ state }: { state: LabelState }) {
  return <CheckMark state={state} />;
}

// ラベルの色の小さな印（Gmail で色を付けたラベルだけ）
export function LabelDot({ label }: { label: GmailLabel }) {
  return <span className="inline-block w-2 h-2 rounded-full flex-shrink-0" style={{ background: label.color?.backgroundColor || "var(--rm-faint)" }} />;
}

// ユーザーのラベルの一覧（ラベルを選ぶ画面・フィルターの「ラベルを付ける」で共通）。stateOf で各ラベルのチェックの状態、onToggle で押したとき
export function LabelChoiceList({ labels, stateOf, onToggle, disabled }: { labels: GmailLabel[]; stateOf: (id: string) => LabelState; onToggle: (id: string) => void; disabled?: boolean }) {
  const [term, setTerm] = useState("");
  const t = term.trim().toLowerCase();
  const shown = t ? labels.filter(l => l.name.toLowerCase().includes(t)) : labels;
  return (
    <div className="space-y-1">
      {labels.length > 8 && (
        <input value={term} onChange={(e) => setTerm(e.target.value)} maxLength={100} placeholder="ラベルを検索"
          className="w-full bg-sunken text-fg text-sm px-2.5 py-1.5 rounded focus:outline-none focus:ring-1 focus:ring-primary" />
      )}
      {labels.length === 0 && <div className="text-xs text-faint py-1">ラベルはまだありません</div>}
      {labels.length > 0 && shown.length === 0 && <div className="text-xs text-faint py-1">見つかりませんでした</div>}
      <div className="max-h-56 overflow-y-auto space-y-0.5">
        {shown.map(l => (
          <button key={l.id} type="button" disabled={disabled} onClick={() => onToggle(l.id)}
            className="w-full flex items-center gap-2 px-2 py-1.5 rounded text-left text-sm text-fg-2 hover:bg-hover disabled:opacity-50">
            <TriCheck state={stateOf(l.id)} />
            <LabelDot label={l} />
            <span className="truncate">{l.name}</span>
          </button>
        ))}
      </div>
    </div>
  );
}

// 新しいラベルを作る入力欄（作ったら onCreated に渡す。作るのは Gmail の labels.create）
export function NewLabelInput({ onCreate, disabled }: { onCreate: (name: string) => Promise<{ ok: boolean; message?: string }>; disabled?: boolean }) {
  const [name, setName] = useState("");
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const submit = async () => {
    if (!name.trim() || busy) return;
    setBusy(true);
    setError(null);
    const r = await onCreate(name);
    setBusy(false);
    if (r.ok) setName(""); else setError(r.message || "ラベルを作れませんでした。");
  };
  return (
    <div>
      <div className="flex gap-2">
        <input value={name} onChange={(e) => setName(e.target.value)} maxLength={225} placeholder="新しいラベルの名前"
          onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); void submit(); } }}
          className="flex-1 min-w-0 bg-sunken text-fg text-sm px-2.5 py-1.5 rounded focus:outline-none focus:ring-1 focus:ring-primary" />
        <button type="button" onClick={() => { void submit(); }} disabled={disabled || busy || !name.trim()}
          className="px-3 py-1.5 bg-control text-fg rounded text-xs font-bold hover:bg-control-hover disabled:opacity-40 flex-shrink-0">
          {busy ? "作成中…" : "作成して付ける"}
        </button>
      </div>
      {error && <div className="text-[11px] text-danger-fg mt-1">{error}</div>}
    </div>
  );
}

// ブロックの選択（行き先：ゴミ箱か迷惑メール、これまでのメールも対象にするか）。チャットのブロックの確認・検索結果のブロック・設定のブロックの追加で共通
// （Gmail のフィルターとして作る。これまでのメールへは、フィルターの「一致するスレッドにも適用する」と同じ仕組みで一回だけ当てる）
export type BlockChoice = { destination: BlockDestination; applyExisting: boolean };
export const DEFAULT_BLOCK_CHOICE: BlockChoice = { destination: "trash", applyExisting: false };
export function BlockOptions({ value, onChange }: { value: BlockChoice; onChange: (next: BlockChoice) => void }) {
  return (
    <div className="flex flex-col gap-3">
      <div>
        <div className="text-xs font-bold text-muted mb-1">届いたメールの行き先</div>
        <RadioGroup label="ブロックしたメールの行き先" value={value.destination} onChange={destination => onChange({ ...value, destination })}
          options={BLOCK_DESTINATIONS.map(d => ({ value: d, label: BLOCK_DESTINATION_LABELS[d] }))} />
      </div>
      <Checkbox checked={value.applyExisting} onChange={applyExisting => onChange({ ...value, applyExisting })}
        label={`これまでのメールも${BLOCK_DESTINATION_LABELS[value.destination]}へ移す`} />
    </div>
  );
}
