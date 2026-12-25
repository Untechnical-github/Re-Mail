import type { FilterAction, FilterCriteria } from "../lib/filterMatch";
import type { LocalKey } from "../lib/roomKey";
import type { Email } from "./email";
import type { ComposeRecipient } from "../lib/composeRecipients";

export type ChatConfig = {
  customName?: string;
  // 手動のグループを作ったときの名前（名前変更のリセットで戻す先。customName は名前変更で上書きされるため別に持つ）。個人チャット・自動のグループには付かない
  createdName?: string;
  isPinned?: boolean;
  // ピン留めは一覧の上に固定するだけ（読み込み済みのメールだけが対象）。以前の永続読み込み（forceFetch・ids）は
  // 2026-12-11 に廃止し、D1 に残っていても読まない（次に保存したときに消える）
  isGroup?: boolean;
  // メンバーはアカウント内のローカルキー（相手の表示名やアドレス）で保存する。groupEmailsByRoomが
  // アカウントごとのローカルroom空間で照合するため、複合キー（RoomKeyStr）を混ぜてはいけない
  groupMembers?: LocalKey[];
  // groupMembers と同じ並び順でのメンバーの実メールアドレス。作成時に一度だけ確定させて保存する
  // （メンバー数分だけの固定サイズなので、送信のたびに増え続けるデータにはならない）
  groupMemberAddresses?: string[];
  // 自動で作ったグループ（ローカルキーが auto: のもの。groupEmails.ts の autoGroupKey）。名前変更・ピン留めで保存したときに付く。
  // 以前の受信専用・送信専用のモード（groupMode）は廃止し、保存されていても読まない（すべて通常のグループとして扱う）
  autoGroup?: boolean;
  // 継続フィルターの条件（filterAction と一緒に使う）。以前の条件で集めるフィルターチャット（isGroup と一緒に持つ行）は
  // 2026-12-11 に廃止し、設定の読み込み時に消す（filterMatch.ts の isLegacyFilterChat）
  filterCriteria?: FilterCriteria;
  // フィルターツールの非グループ系アクション（アーカイブ/ピン留め/移動/削除）を「継続」で保存した場合のみ設定される。
  // isGroup とは排他的に使う（filterAction が設定されている行はグループではない）。
  // "hide" は廃止した Re:Mail 独自の非表示の継続フィルター（2026-12-10 まで）。読み込めるようにだけ残し、どのメールにも効かせない
  filterAction?: FilterAction | "hide";
  // true = 継続（新着メールにも自動適用され続ける）。継続のフィルターのみこの行自体が永続化される
  filterContinuous?: boolean;
  // チャットのアーカイブの継続ルール（filterAction "archive"・filterContinuous と一緒に使う）：対象のチャットのローカルキー
  // （同じアカウント。自分のアドレス入り）。そのチャットに新しく届いた受信箱のメールを自動でアーカイブする（app/lib/chatArchive.ts）
  filterArchiveRoom?: LocalKey;
  // フィルターの実行「move」専用: 移動先のGmailラベル（INBOX/ARCHIVE/TRASH）
  filterDestination?: string;
  // 継続フィルターの作成時刻（ISO）
  filterCreatedAt?: string;
  // 継続フィルターが新着メールを最後に自動適用した時刻（ISO）。この時刻より新しい日時のメールだけが次回の自動走査対象になる
  filterLastAppliedAt?: string;
};

export type SelectionMode = "none" | "chat_select" | "msg_select" | "chat_archive" | "chat_delete" | "msg_archive" | "msg_delete" | "chat_pin" | "chat_move" | "msg_move";

export type ModalState = {
  type: "confirm_delete" | "confirm_archive" | "confirm_unarchive" | "rename" | "categorized_action_select" | "select_reply_target" | "select_send_account" | "select_recipients" | "compose_new_chat" | "search" | "account_menu" | "settings" | "label_edit";
  targetMode: "chat" | "msg" | "all_chats" | "current_chat" | "specific_chat";
  targets: string[];
  action?: "archive" | "delete" | "move";
  refinedTargets?: string[];
  // categorized_action_select から確認へ進むとき（チャットの削除・アーカイブ）：選んだアカウント×場所（lib/boxSummary.ts の boxSelectionKey）と、
  // 選べる場所をすべて選んだか（チャットのアーカイブで「新着メールもアーカイブする」を出すのはそのときだけ。2026-12-25）
  boxes?: string[];
  allBoxes?: boolean;
  // compose_new_chat 用: "forward" のとき、宛先選択後のボタンは「転送」になり、
  // forwardMessage を選択した宛先へ転送する（新しいチャットを開いたりグループを作ったりはしない）
  composeMode?: "create" | "forward";
  forwardMessage?: Email;
  // select_recipients 用: 開いたときに選んでおく宛先（返信元を選んで開いたときの「返信」の宛先。無ければ今の宛先）
  initialRecipients?: ComposeRecipient[];
  // settings 用: 設定の中で開いている画面の積み重ね（先頭が最初の画面。無ければ最初の画面だけ）。1画面ごとにブラウザの履歴を1つ積む（README §14.6）
  settingsStack?: SettingsPage[];
  // settings を端末の保存から復元したとき、作り直した履歴の印。復元前の古い履歴へ戻っても設定が再び開かないようにする
  historySid?: string;
  // 新しいUIで検索・設定を普通の画面として開いたとき、ナビバーで画面を切り替えた回数（ホームへ戻るときに履歴を戻す分）
  navDepth?: number;
  // 新しいUIでナビバーから設定の深い画面を出し直すとき、まだ履歴を積んでいない残りの画面（settingsStack の続き）。
  // 1画面ずつ、前の画面を描き終えてから積む（Safari の戻るスワイプの途中に出す絵を、戻った先の画面と合わせるため。lib/navTabHistory.ts）
  settingsPending?: SettingsPage[];
  // 同じく検索の結果専用画面を出し直すとき、条件の画面を描き終えてから結果へ進む印
  searchResultsPending?: boolean;
} | null;

// 設定の中の画面（README §14.6）。フィルターの中の段階も1画面として積み、← とブラウザの戻るで1つずつ戻る
export type FilterStep = "list" | "conditions" | "orList" | "raw" | "action" | "confirm";
// タブの追加・編集は 2026-12-18 に設定の中の画面からモーダルへ移した。復元された古い積み重ねを読むためだけに形を残す
export type TabEditStep = "list" | "edit" | "set";
export type SettingsPage =
  | { page: "root" } | { page: "accounts" } | { page: "home" } | { page: "message" } | { page: "search" } | { page: "send" } | { page: "common" } | { page: "display" } | { page: "operation" } | { page: "tabs" } | { page: "addressTabs" } | { page: "kindTabs" } | { page: "notifications" } | { page: "senders" }
  | { page: "account"; account: string }
  | { page: "reset" }
  | { page: "sendAs"; account: string } | { page: "vacation"; account: string }
  | { page: "labels"; account: string } | { page: "aliases"; account: string } | { page: "contactGroups"; account: string }
  | { page: "filter"; account: string; step: FilterStep }
  | { page: "tabEdit"; step: TabEditStep };

// モーダルの対象の種類（チャット単位・メッセージ単位など）
export type ModalTargetMode = NonNullable<ModalState>["targetMode"];
