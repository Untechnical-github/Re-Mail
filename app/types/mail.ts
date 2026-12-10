import type { FilterAction, FilterCriteria } from "../lib/filterMatch";
import type { LocalKey, RoomKeyStr } from "../lib/roomKey";
import type { Email } from "./email";

export type ChatConfig = {
  customName?: string;
  isPinned?: boolean;
  // チャット全体をピン留めしたときに、そのチャットの全メッセージを強制的に永続読み込みするかどうか
  forceFetch?: boolean;
  // ピン留めしたチャットのメールの Gmail メッセージ ID（新しい順、最大60件）。D1 には中身を置かず ID だけを保存し、
  // 中身は端末キャッシュ（app/lib/pinnedCache.ts）と Gmail から取る
  persistedIds?: string[] | null;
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
  // フィルターツールで作成したグループ用。存在する場合、このグループはアドレス集合ベースではなく
  // フィルター条件ベース（動的に再評価される）であることを示す
  filterCriteria?: FilterCriteria;
  // グループフィルター用。false の場合、作成時点（filterCreatedAt）より前の既存メールは
  // グループに含めず、それ以降に届いた新着メールだけを対象にする。未指定/true は既存メールも含める（デフォルト）
  filterIncludeExisting?: boolean;
  // フィルターツールの非グループ系アクション（アーカイブ/ピン留め/移動/削除）を「継続」で保存した場合のみ設定される。
  // isGroup とは排他的に使う（filterAction が設定されている行はグループではない）。
  // "hide" は廃止した Re:Mail 独自の非表示の継続フィルター（2026-12-10 まで）。読み込めるようにだけ残し、どのメールにも効かせない
  filterAction?: FilterAction | "hide";
  // true = 継続（新着メールにも自動適用され続ける）。継続のフィルターのみこの行自体が永続化される
  filterContinuous?: boolean;
  // チャットのアーカイブの継続ルール（filterAction "archive"・filterContinuous と一緒に使う）：対象のチャットのローカルキー
  // （同じアカウント。自分のアドレス入り）。そのチャットに新しく届いた受信箱のメールを自動でアーカイブする（app/lib/chatArchive.ts）
  filterArchiveRoom?: LocalKey;
  // move専用: 移動先のGmailラベル（INBOX/ARCHIVE/SPAM/TRASH）
  filterDestination?: string;
  // 継続フィルターの作成時刻（ISO）
  filterCreatedAt?: string;
  // 継続フィルターが新着メールを最後に自動適用した時刻（ISO）。この時刻より新しい日時のメールだけが次回の自動走査対象になる
  filterLastAppliedAt?: string;
};

// 個別メッセージ単位の設定（ピン留め）。chatConfigs（room単位）とは別のキー空間・別のマップで持つ
// （以前は同じ chatConfigs マップに roomId の有無で混在させていたが、roomKey導入にあたって
// 「roomではないメッセージID」が同じ名前空間に紛れ込むのを避けるため分離した）
export type MessageConfig = {
  isPinned?: boolean;
  // このメッセージ自身の永続コピーを保持するか（ピン留め等で、通常の取得ページングの外にあっても表示し続けるため）
  forceFetch?: boolean;
  // このメッセージがどのroomに属するか（room単位のchatConfigsのキーと同じ空間＝複合キー）
  roomId?: RoomKeyStr;
};

export type SelectionMode = "none" | "chat_select" | "msg_select" | "chat_archive" | "chat_delete" | "msg_archive" | "msg_delete" | "chat_pin" | "msg_pin" | "chat_reset" | "msg_reset" | "chat_move" | "msg_move";

export type ModalState = {
  type: "confirm_delete" | "confirm_archive" | "confirm_unarchive" | "rename" | "confirm_pin" | "confirm_unpin" | "reset_select" | "categorized_action_select" | "select_reply_target" | "select_send_account" | "select_recipients" | "compose_new_chat" | "confirm_delete_group" | "search" | "account_menu" | "filter_tool" | "settings";
  targetMode: "chat" | "msg" | "all_chats" | "current_chat" | "specific_chat";
  targets: string[];
  action?: "pin" | "archive" | "delete" | "move";
  refinedTargets?: string[];
  // compose_new_chat 用: "forward" のとき、宛先選択後のボタンは「転送」になり、
  // forwardMessage を選択した宛先へ転送する（新しいチャットを開いたりグループを作ったりはしない）
  composeMode?: "create" | "forward";
  forwardMessage?: Email;
  // reset_select 用: 対象がすべてのチャット/メッセージ（"all"）か、選択した特定のチャットだけ（"specific"）か
  resetScope?: "all" | "specific";
} | null;

// モーダルの対象の種類（チャット単位・メッセージ単位など）
export type ModalTargetMode = NonNullable<ModalState>["targetMode"];
