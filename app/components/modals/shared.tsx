import { useState } from "react";
import { signIn } from "next-auth/react";
import type { Email } from "../../types/email";
import { checkPlusAlias, plusAliasParts, sanitizePlusTag, type SenderChoice, type SendAsLoadStatus } from "../../lib/ownAddresses";
import { getFindBarBoxKey } from "../../lib/filterMatch";
import type { GmailLabel, LabelState } from "../../lib/gmailLabels";
import { CHOICE_NOTE, CHOICE_TEXT, FIELD_BOX, FIELD_BOX_INPUT, FIELD_ERROR, FIELD_INPUT, CheckMark, RadioGroup, RadioMark, choiceRowBoxClass, choiceRowClass, useChoiceMarks } from "../kit";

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

// 差出人の一覧（作成の「差出人」と、入力欄の「差出人」を押したときで同じ画面。2026-12-20 本人指示）。
// アカウントごとに境界線で分け、差出人に使えるアドレスのラジオボタンと「エイリアスを指定」の行を並べる。
// 選んでも閉じない（「決定」で閉じる。2026-12-20 本人指示）。value はラジオボタンで選んでいるアドレス（エイリアスの行を使っているときは無視する）
export function SenderRadioList({ accounts, choices, value, onPick, aliasTags, onAliasTag, aliasActive, aliasError, reauth, loading }: {
  accounts: readonly string[]; choices: readonly SenderChoice[]; value: string; onPick: (address: string) => void;
  aliasTags: Record<string, string>; onAliasTag: (account: string, tag: string) => void; aliasActive: string | null; aliasError: string | null;
  reauth: readonly string[]; loading: boolean;
}) {
  return (
    <div role="group" aria-label="差出人" className="overflow-x-hidden">
      {[...new Set(accounts)].map((acc, i) => (
        <div key={acc} className={i > 0 ? "border-t border-line mt-2 pt-2" : ""}>
          <RadioGroup
            label={`${acc} の差出人`}
            value={aliasActive ? "" : value}
            onChange={onPick}
            options={choices.filter(c => c.account === acc).map(c => ({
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
              disabled={loading}
              error={aliasActive === acc ? aliasError : null}
            />
          )}
        </div>
      ))}
    </div>
  );
}

// 差出人の一覧の、アカウントごとの「エイリアスを指定」の行（作成の差出人の選択と差出人の切り替え）。
// アカウントのメインアドレスの下に、ほかの行と同じ大きさのラジオボタンと入力欄を置く。入力欄は「ローカル部+」と「@ドメイン」が固定で、
// 打てるのはタグ（英数字と . _ -）だけ。打ち始めたらラジオボタンを選ぶ（active）。ログイン中のアカウントの主アドレスのプラスエイリアスだけ作れる
// disabled は sendAs（エイリアス）の読み込み中。登録済みのエイリアスが選択肢に出る前に手で指定させない
export function PlusAliasRow({ account, tag, onTag, active, disabled, error, onSubmit, submitLabel, noRadio }: {
  account: string; tag: string; onTag: (tag: string) => void; active: boolean; disabled?: boolean; error?: string | null; onSubmit?: () => void; submitLabel?: string; noRadio?: boolean;
}) {
  const marks = useChoiceMarks();
  const parts = plusAliasParts(account);
  if (!parts) return null;
  const inputId = `alias-tag-${account}`;
  return (
    <div className={disabled ? "opacity-40" : ""}>
      <div className={noRadio ? "flex items-center gap-3" : choiceRowBoxClass(marks, active)}>
        {!noRadio && marks && <RadioMark as="label" htmlFor={inputId} on={active} />}
        <div className={`${FIELD_BOX} flex-1 flex-wrap py-1`}>
          <span className="min-w-0 max-w-full break-all text-muted">{parts.prefix}</span>
          <input
            id={inputId}
            type="text"
            inputMode="email"
            autoCapitalize="none"
            autoCorrect="off"
            spellCheck={false}
            disabled={disabled}
            aria-label={`${account} のエイリアスのタグ`}
            value={tag}
            maxLength={parts.maxTag}
            placeholder="タグ"
            onChange={(e) => onTag(sanitizePlusTag(e.target.value, parts.maxTag))}
            onKeyDown={(e) => { if (onSubmit && e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); onSubmit(); } }}
            className={`${FIELD_BOX_INPUT} min-w-[3rem]`}
          />
          <span className="min-w-0 max-w-full break-all text-muted">{parts.suffix}</span>
        </div>
        {onSubmit && <button type="button" onClick={onSubmit} disabled={disabled || !tag} className="text-xs font-bold px-3 py-1 rounded bg-primary text-white hover:bg-primary-strong disabled:bg-control disabled:text-muted flex-shrink-0">{submitLabel || "指定"}</button>}
      </div>
      {error && <div className={`${FIELD_ERROR} ${noRadio ? "" : marks ? CHOICE_NOTE : "px-3"}`}>{error}</div>}
    </div>
  );
}

// エイリアスのタグから差出人のアドレスを確かめる（空なら null）。アカウントの主アドレスのプラスエイリアスだけ通る
export function checkAliasTag(account: string, tag: string): { ok: true; address: string } | { ok: false; reason: string } | null {
  const parts = plusAliasParts(account);
  if (!parts || !tag) return null;
  const r = checkPlusAlias(parts.prefix + tag + parts.suffix, [account]);
  return r.ok ? { ok: true, address: r.address } : { ok: false, reason: r.reason };
}

// sendAs（エイリアス）の読み込みの状態（作成と差出人の切り替え）。読み込み中はそう出し、読めなかったアカウントがあれば
// もう一度読みにいくボタンを添える（押したときだけ読む。読めないまま送ると、送る前に「署名なし・既定のアドレスで送る」かを確かめる）
export function SendAsLoadNotice({ status, onRetry }: { status: SendAsLoadStatus; onRetry: (account: string) => void }) {
  if (status.loading.length > 0) {
    return <div className="text-[11px] text-primary font-bold animate-pulse mt-1.5">エイリアス（差出人のアドレス）を読み込み中...</div>;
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
// 新しい権限に同意し直す再ログイン（ログインのセッションのアカウントはログインし直し、ほかのアカウントは連携をし直す）
export function reloginForScope(account: string, sessionEmail: string) {
  const isSession = account.toLowerCase() === sessionEmail.toLowerCase();
  // eslint-disable-next-line @next/next/no-location-assign-relative-destination -- API ルートが Google のログイン画面へ転送するので、ページごと移動する必要がある
  if (isSession) void signIn("google", { callbackUrl: "/" }, { login_hint: account }); else window.location.href = "/api/accounts/connect";
}

export function FilterAccessNotice({ account, status, sessionEmail, onRetry }: { account: string; status: string | undefined; sessionEmail: string; onRetry: () => void }) {
  if (status === "ok") return null;
  if (status === undefined || status === "loading") return <div className="text-xs text-faint text-center py-4">Gmail のフィルターを読み込んでいます…</div>;
  const relogin = () => reloginForScope(account, sessionEmail);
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

// Google コンタクトのラベルを読み書きできないアカウントの知らせ（README §13.19）。権限（contacts）に同意する前にログインしたアカウントは
// 「再ログイン」で同意し直してもらう（FilterAccessNotice と同じ導線）。ほかの機能はこのまま使える。compact は作成画面・宛先の画面の1行の形
export function ContactAccessNotice({ account, status, sessionEmail, onRetry, compact }: { account: string; status: string | undefined; sessionEmail: string; onRetry: () => void; compact?: boolean }) {
  if (status === undefined || status === "ok" || status === "loading") return null;
  if (compact) {
    // 作成画面では権限が無いときだけ知らせる（読めない・ログイン切れは設定の画面と一覧の知らせに任せ、作成の邪魔をしない）
    if (status !== "scope") return null;
    return (
      <div className="text-[11px] text-faint px-2 flex flex-wrap items-center gap-x-2">
        <span>コンタクトのラベルを使うには、Google コンタクトの権限への同意が要ります。</span>
        <button type="button" onClick={() => reloginForScope(account, sessionEmail)} className="font-bold text-pin hover:text-fg">再ログイン</button>
      </div>
    );
  }
  return (
    <div className="bg-surface rounded p-3 text-xs text-fg-3 space-y-2 mb-2">
      {status === "scope" ? (
        <p>{account} は、Google コンタクトの権限（連絡先の読み書き）にまだ同意していないため、コンタクトのラベルを使えません。下の「再ログイン」から同意し直してください。メールの読み書きなど、ほかの機能はこのまま使えます。</p>
      ) : status === "reauth" ? (
        <p>ログインが切れているため、{account} のコンタクトのラベルを読めません。「再ログイン」からログインし直してください。</p>
      ) : status === "apiDisabled" ? (
        <p>Google コンタクト（People API）が使えない設定のため、コンタクトのラベルを読めません。管理者に Google Cloud で People API を有効にしてもらってください。ほかの機能はこのまま使えます。</p>
      ) : (
        <p>{account} のコンタクトのラベルを読み込めませんでした。時間をおいて「再読み込み」を押してください。</p>
      )}
      <div className="flex gap-3">
        {status === "scope" || status === "reauth"
          ? <button type="button" onClick={() => reloginForScope(account, sessionEmail)} className="font-bold text-pin hover:text-fg">再ログイン</button>
          : <button type="button" onClick={onRetry} className="font-bold text-primary hover:text-fg">再読み込み</button>}
      </div>
    </div>
  );
}

// ラベルの色の小さな印（Gmail で色を付けたラベルだけ）
export function LabelDot({ label }: { label: GmailLabel }) {
  return <span className="inline-block w-2 h-2 rounded-full flex-shrink-0" style={{ background: label.color?.backgroundColor || "var(--rm-faint)" }} />;
}

// ユーザーのラベルの一覧（ラベルを選ぶ画面）。stateOf で各ラベルのチェックの状態、onToggle で押したとき。
// 行の形は作成画面の差出人の選択（RadioGroup の行）と同じにする（色の印は出さない。2026-12-20 本人指示）。
// 複数を選べるので、行は role="checkbox" で印は左のチェックボックス（CheckMark。2026-12-21 本人指示で複数選択はチェックボックスに統一）。
// 一部のメールにだけ付いているものは四角の中に横線（CheckMark の some）
export function LabelChoiceList({ labels, stateOf, onToggle, disabled }: { labels: GmailLabel[]; stateOf: (id: string) => LabelState; onToggle: (id: string) => void; disabled?: boolean }) {
  const [term, setTerm] = useState("");
  const t = term.trim().toLowerCase();
  const shown = t ? labels.filter(l => l.name.toLowerCase().includes(t)) : labels;
  const marks = useChoiceMarks();
  return (
    <div>
      {labels.length > 8 && (
        <input value={term} onChange={(e) => setTerm(e.target.value)} maxLength={100} placeholder="ラベルを検索"
          className={`${FIELD_INPUT} mb-1`} />
      )}
      {labels.length === 0 && <div className="text-[11px] text-faint py-1">ラベルはまだありません</div>}
      {labels.length > 0 && shown.length === 0 && <div className="text-[11px] text-faint py-1">見つかりませんでした</div>}
      <div className="flex flex-col">
        {shown.map(l => {
          const st = stateOf(l.id);
          return (
            <button key={l.id} type="button" role="checkbox" aria-checked={st === "all" ? true : st === "some" ? "mixed" : false} disabled={disabled} onClick={() => onToggle(l.id)}
              className={choiceRowClass(marks, st)}>
              {marks && <CheckMark state={st} />}
              <span className={CHOICE_TEXT}>{l.name}</span>
            </button>
          );
        })}
      </div>
    </div>
  );
}

// 新しいラベルの名前の入力欄。見た目は作成画面の「エイリアスを指定」の行（PlusAliasRow）と同じ（左の印・横いっぱいの灰色の入力。ボタンは無い）。
// ラベルは複数選べるので、左の印はほかのラベルの行と同じチェックボックス（2026-12-21）。名前を打つとチェックが付き、画面の「適用」でラベルを作って付ける（Gmail の labels.create。2026-12-20 本人指示で「作成して付ける」ボタンを廃止）。
// Enter は onSubmit（適用と同じ）
export function NewLabelInput({ id, value, onChange, onSubmit, error, disabled }: { id: string; value: string; onChange: (v: string) => void; onSubmit: () => void; error?: string | null; disabled?: boolean }) {
  const marks = useChoiceMarks();
  return (
    <div className={disabled ? "opacity-40" : ""}>
      <div className={choiceRowBoxClass(marks, !!value.trim())}>
        {marks && <label aria-hidden="true" htmlFor={id} className="inline-flex flex-shrink-0"><CheckMark state={!!value.trim()} /></label>}
        <div className={`${FIELD_BOX} flex-1`}>
          <input id={id} value={value} onChange={(e) => onChange(e.target.value)} maxLength={225} placeholder="新しいラベルの名前" disabled={disabled}
            aria-label="新しいラベルの名前（適用で作って付けます）"
            onKeyDown={(e) => { if (e.key === "Enter" && !e.nativeEvent.isComposing) { e.preventDefault(); onSubmit(); } }}
            className={FIELD_BOX_INPUT} />
        </div>
      </div>
      {error && <div className={`${FIELD_ERROR} ${marks ? CHOICE_NOTE : "px-3"}`}>{error}</div>}
    </div>
  );
}
