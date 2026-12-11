// チャット・メッセージの設定を、D1 の custom_name 列に保存する形にする（useConfigs.ts から使う）。
// 保存するのは下に並べた値だけ。以前の永続読み込み（forceFetch・ids）やフィルターチャットの filterIncludeExisting は
// 2026-12-11 に廃止したので書かない（D1 に残っていても、次に保存したときに消える）。メールの中身は書かない（絶対ルール1）
import type { ChatConfig, MessageConfig } from "../types/mail";

// チャットの設定。グループと継続フィルターは JSON、それ以外（名前を変えた個人チャット・ピン留めだけのチャット）は名前だけ
export function chatConfigSaveName(cfg: ChatConfig, now: number): string {
  if (!cfg.isGroup && !cfg.filterAction) return cfg.customName || "";
  return JSON.stringify({
    // 最後に保存した時刻（アカウントごとの写しのうち、どれが新しいかを決めるのに使う）
    updatedAt: now,
    name: cfg.customName,
    createdName: cfg.createdName,
    isGroup: cfg.isGroup, groupMembers: cfg.groupMembers, groupMemberAddresses: cfg.groupMemberAddresses, autoGroup: cfg.autoGroup,
    filterCriteria: cfg.filterCriteria,
    filterAction: cfg.filterAction, filterContinuous: cfg.filterContinuous, filterDestination: cfg.filterDestination,
    filterCreatedAt: cfg.filterCreatedAt, filterLastAppliedAt: cfg.filterLastAppliedAt,
    filterArchiveRoom: cfg.filterArchiveRoom,
  });
}

// メッセージ単位の設定（ピン留め）。chat_id がメッセージ ID そのものなので、属するチャット（roomId）だけを保存する
export function messageConfigSaveName(cfg: MessageConfig): string {
  return cfg.roomId ? JSON.stringify({ roomId: cfg.roomId }) : "";
}

// 手動のグループ（作成時に名前を付けたもの。自動のグループは含まない）
const isManualGroup = (cfg: ChatConfig | undefined): boolean => !!cfg?.isGroup && !cfg.autoGroup;

// 名前変更のリセットで戻せる名前変更か。手動のグループは作成時の名前（createdName）と違うときだけ（作成時の名前は名前変更ではない。
// createdName を持たない以前のグループは戻す先が分からないので対象にしない）。個人チャット・自動のグループは名前を付けていれば対象
export function isRenamed(cfg: ChatConfig | undefined): boolean {
  if (!cfg?.customName) return false;
  if (isManualGroup(cfg)) return !!cfg.createdName && cfg.customName !== cfg.createdName;
  return true;
}

// 名前変更のリセット後の名前。手動のグループは作成時の名前、それ以外は名前なし（表示は相手の名前・参加者からの自動名に戻る）
export function nameAfterReset(cfg: ChatConfig | undefined): string | undefined {
  return isManualGroup(cfg) ? cfg?.createdName : undefined;
}
