import { DEFAULT_CHAT_SWIPE, DEFAULT_INVITE_CARD, DEFAULT_LANGUAGE, DEFAULT_MEDIA, DEFAULT_MSG_SWIPE, DEFAULT_SCROLLBAR, type UiPrefs } from "./uiPrefs";

// リセットの画面の「設定」（2026-12-22 本人指示）：Re:Mail 独自の表示の設定（uiPrefs）のうち、既定から変えたものを1項目ずつ出し、選んだものを既定に戻す。
// 既定に戻す＝保存値を消す（読むときの既定値がそのまま使われる）。アカウントごとの設定・Gmail の設定・この端末だけの設定・通知は対象にしない（Gmail や送信の動きを変えない）
type Key = keyof UiPrefs;
type PrefResetItem = { id: string; label: string; keys: readonly Key[]; defaults: Partial<UiPrefs> };

// 見出しは「設定の画面：項目の名前」。同じ行で選ぶもの（未読の見せ方の太字・枠）は1項目にまとめる。リストの設定は空が既定
const ITEMS: readonly PrefResetItem[] = [
  { id: "chatSort", label: "ホーム：並び順", keys: ["chatSort"], defaults: { chatSort: "date" } },
  { id: "chatUnreadCount", label: "ホーム：未読の数", keys: ["chatUnreadCount"], defaults: { chatUnreadCount: true } },
  { id: "chatDraftCount", label: "ホーム：下書きの数", keys: ["chatDraftCount"], defaults: { chatDraftCount: false } },
  { id: "unreadStyle", label: "ホーム：未読のチャット", keys: ["unreadBold", "unreadAccent"], defaults: { unreadBold: true, unreadAccent: false } },
  { id: "accountTabOrder", label: "ホーム：上段のタブバーの並び", keys: ["accountTabOrder"], defaults: {} },
  { id: "hiddenAccountTabs", label: "ホーム：上段のタブバーの表示", keys: ["hiddenAccountTabs"], defaults: {} },
  { id: "hiddenFromMain", label: "ホーム：メインでも表示", keys: ["hiddenFromMain"], defaults: {} },
  { id: "kindTabOrder", label: "ホーム：下段のタブバーの並び", keys: ["kindTabOrder"], defaults: {} },
  { id: "swipeTabs", label: "ホーム：ジェスチャー", keys: ["swipeTabs"], defaults: { swipeTabs: "address" } },
  { id: "swipeChatRight", label: "ホーム：右へスライド", keys: ["swipeChatRight"], defaults: { swipeChatRight: DEFAULT_CHAT_SWIPE.right } },
  { id: "swipeChatLeft", label: "ホーム：左へスライド", keys: ["swipeChatLeft"], defaults: { swipeChatLeft: DEFAULT_CHAT_SWIPE.left } },
  { id: "talkSwipe", label: "チャット：ジェスチャー", keys: ["talkSwipe"], defaults: { talkSwipe: "chat" } },
  { id: "swipeMsgRight", label: "チャット：右へスライド", keys: ["swipeMsgRight"], defaults: { swipeMsgRight: DEFAULT_MSG_SWIPE.right } },
  { id: "swipeMsgLeft", label: "チャット：左へスライド", keys: ["swipeMsgLeft"], defaults: { swipeMsgLeft: DEFAULT_MSG_SWIPE.left } },
  { id: "talkUnreadStyle", label: "チャット：未読のメール", keys: ["talkUnreadBold", "talkUnreadAccent"], defaults: { talkUnreadBold: true, talkUnreadAccent: false } },
  { id: "starBand", label: "チャット：固定バーのスター", keys: ["starBand"], defaults: { starBand: true } },
  { id: "importantBand", label: "チャット：固定バーの重要", keys: ["importantBand"], defaults: { importantBand: false } },
  { id: "labelBand", label: "チャット：固定バーのラベル", keys: ["labelBand"], defaults: { labelBand: false } },
  { id: "hiddenBandLabels", label: "チャット：固定バーのラベルごとの表示", keys: ["hiddenBandLabels"], defaults: {} },
  { id: "hideComposerOnScroll", label: "チャット：スクロールで入力欄を隠す", keys: ["hideComposerOnScroll"], defaults: { hideComposerOnScroll: false } },
  { id: "hideBandsOnScroll", label: "チャット：スクロールで固定バーを隠す", keys: ["hideBandsOnScroll"], defaults: { hideBandsOnScroll: false } },
  { id: "linkPreview", label: "チャット：リンクプレビュー", keys: ["linkPreview"], defaults: { linkPreview: false } },
  { id: "translate", label: "チャット：翻訳", keys: ["translate"], defaults: {} },
  { id: "translateLang", label: "チャット：翻訳の言語", keys: ["translateLang"], defaults: {} },
  { id: "chipFields", label: "チャット：チップの項目", keys: ["chipFrom", "chipDate", "chipTo", "chipSubject"], defaults: { chipFrom: true, chipDate: true, chipTo: true, chipSubject: true } },
  { id: "inviteCard", label: "チャット：予定カード", keys: ["inviteCard"], defaults: { inviteCard: DEFAULT_INVITE_CARD } },
  { id: "media", label: "チャット：画像と動画", keys: ["media"], defaults: { media: DEFAULT_MEDIA } },
  { id: "enterToSend", label: "チャット：Enterキーで送信する", keys: ["enterToSend"], defaults: { enterToSend: false } },
  { id: "hiddenSenderAddresses", label: "チャット：差出人に表示するアドレス", keys: ["hiddenSenderAddresses"], defaults: {} },
  { id: "theme", label: "共通：テーマ", keys: ["theme"], defaults: { theme: "auto" } },
  { id: "fontSize", label: "共通：文字サイズ", keys: ["fontSize"], defaults: { fontSize: "normal" } },
  { id: "language", label: "共通：言語", keys: ["language"], defaults: { language: DEFAULT_LANGUAGE } },
  { id: "scrollbar", label: "共通：スクロールバー", keys: ["scrollbar"], defaults: { scrollbar: DEFAULT_SCROLLBAR } },
  { id: "navUnreadCount", label: "共通：ナビゲーションバーの未読の数", keys: ["navUnreadCount"], defaults: { navUnreadCount: false } },
  { id: "navGlass", label: "共通：ナビゲーションバーをLiquid Glassにする", keys: ["navGlass"], defaults: { navGlass: true } },
  { id: "showChoiceMarks", label: "共通：ラジオボタンとチェックボックスを表示する", keys: ["showChoiceMarks"], defaults: { showChoiceMarks: true } },
];

// 既定から変えているか（保存値が無い・既定と同じ・空のリストは変えていない）
const keyChanged = (prefs: UiPrefs, k: Key, defaults: Partial<UiPrefs>): boolean => {
  const v = prefs[k];
  if (v === undefined) return false;
  if (Array.isArray(v)) return v.length > 0;
  return v !== defaults[k];
};

// 既定から変えた設定の一覧（ITEMS の順）
export function changedPrefItems(prefs: UiPrefs): { id: string; label: string }[] {
  return ITEMS.filter(it => it.keys.some(k => keyChanged(prefs, k, it.defaults))).map(({ id, label }) => ({ id, label }));
}

// 選んだ項目を既定に戻す setUiPrefs の差分（保存値を消す）。知らない id は無視する
export function prefsResetPatch(ids: readonly string[]): Partial<UiPrefs> {
  const patch: Partial<Record<Key, undefined>> = {};
  for (const it of ITEMS) if (ids.includes(it.id)) for (const k of it.keys) patch[k] = undefined;
  return patch as Partial<UiPrefs>;
}
