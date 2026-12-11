// チャット一覧：表示するチャットの並び（下書き・ピン留め・新しい順）・ピン留め／名前を変えたチャットとメッセージの一覧・
// 一覧から消えたチャットを閉じる。useMailApp.ts から分けた（動きは変えない）
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import type { Session } from "next-auth";
import type { ChatConfig, MessageConfig } from "../types/mail";
import type { Email } from "../types/email";
import { type RoomKeyStr, decodeRoomKey, keysOf } from "../lib/roomKey";
import type { SetState } from "./mailAppTypes";
import { isRenamed } from "../lib/configName";
import { isShownEmail, shouldListChat, type VisibleBoxes } from "../lib/visibleBoxes";

export function useChatList({
  session, groupedEmails, allUniqueEmails, chatConfigs, messageConfigs, isRoomVisible, roomVisibilityKey,
  visibleBoxes, revealedCrossPrompts, draftChats, archivedRooms, hasLoadedOnceRef, isLoading, selectedSender, setSelectedSender,
}: {
  session: Session | null;
  groupedEmails: Record<RoomKeyStr, Email[]>;
  allUniqueEmails: Email[];
  chatConfigs: Record<RoomKeyStr, ChatConfig>;
  messageConfigs: Record<RoomKeyStr, MessageConfig>;
  // チャットを出すか（一覧の上の「アカウント＋自分のアドレス」のタブ）。roomVisibilityKey はその判定が変わったら変わる値
  isRoomVisible: (room: RoomKeyStr) => boolean;
  roomVisibilityKey: string;
  // 表示中の場所（受信箱＋送信済みで固定。app/lib/visibleBoxes.ts）
  visibleBoxes: VisibleBoxes;
  // アーカイブしているチャット → 継続ルールの行（app/lib/chatArchive.ts）。あとから送ったメールがあっても一覧に出さない
  archivedRooms: Map<RoomKeyStr, RoomKeyStr>;
  revealedCrossPrompts: string[];
  draftChats: string[];
  hasLoadedOnceRef: MutableRefObject<boolean>;
  isLoading: boolean;
  selectedSender: RoomKeyStr | null;
  setSelectedSender: SetState<RoomKeyStr | null>;
}) {
  // 一覧の上のタブで絞る前の一覧（チャットはどれも1つのアカウント・自分のアドレスのものなので、絞るのはチャット単位でよい）。
  // 横スワイプで隣のタブの一覧を出すときにも使う
  const allTabsSenderList = useMemo<RoomKeyStr[]>(() => {

    // 表示中の場所（受信箱＋送信済み）のメールと、読み込みボタンで読み込んだメールだけを見る（app/lib/visibleBoxes.ts）
    const revealed = new Set(revealedCrossPrompts);
    const shownEmails = (sender: RoomKeyStr) => (groupedEmails[sender] || []).filter(e => isShownEmail(e, visibleBoxes, revealed));
    const getLatestValidDate = (sender: RoomKeyStr): number => {
      const first = shownEmails(sender)[0];
      return first ? new Date(first.date).getTime() : 0;
    };

    const allRoomKeys = Array.from(new Set([...keysOf(groupedEmails), ...draftChats])) as RoomKeyStr[];

    return allRoomKeys.filter((sender: RoomKeyStr) => {
      const config = chatConfigs[sender];
      return shouldListChat({
        emails: groupedEmails[sender] || [],
        boxes: visibleBoxes,
        revealed,
        isPinned: !!config?.isPinned,
        // 手動で作ったグループ。メールが1通も無いうちはグループタブに出し続ける
        isManualGroup: !!config?.isGroup && !config.autoGroup,
        // 「作成」で作った未送信の下書きチャットは、送信するまで一覧に表示する
        isDraft: draftChats.includes(sender),
        isArchivedChat: archivedRooms.has(sender),
      });

    }).sort((a: RoomKeyStr, b: RoomKeyStr): number => {
      // 作成直後の下書きチャットは通常のチャットと同様、一番上（ピン留めより上）に表示する
      const isDraftA = draftChats.includes(a) && (!groupedEmails[a] || groupedEmails[a].length === 0) ? 1 : 0;
      const isDraftB = draftChats.includes(b) && (!groupedEmails[b] || groupedEmails[b].length === 0) ? 1 : 0;
      if (isDraftA !== isDraftB) return isDraftB - isDraftA;

      const pinA = chatConfigs[a]?.isPinned ? 1 : 0;
      const pinB = chatConfigs[b]?.isPinned ? 1 : 0;
      if (pinA !== pinB) return pinB - pinA;

      const timeA = getLatestValidDate(a);
      const timeB = getLatestValidDate(b);
      return (isNaN(timeB) ? 0 : timeB) - (isNaN(timeA) ? 0 : timeA);
    });
  }, [groupedEmails, chatConfigs, messageConfigs, visibleBoxes, session, revealedCrossPrompts, draftChats, archivedRooms]);

  // ほかのタブ（アカウント・自分のアドレス）のチャットは、下書きだけのチャット・ピン留めしたチャットも出さない
  const senderList = useMemo<RoomKeyStr[]>(
    () => allTabsSenderList.filter(isRoomVisible),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isRoomVisible は毎回作り直される関数なので、判定が変わったら変わる roomVisibilityKey で見る
    [allTabsSenderList, roomVisibilityKey],
  );

  // ピン留め一覧・リセット画面（すべてのチャット/メッセージから選ぶ）で使う
  const pinnedChats = keysOf(chatConfigs).filter(k => chatConfigs[k]?.isPinned);
  const pinnedMsgs = keysOf(messageConfigs).filter(k => messageConfigs[k]?.isPinned).map(stateKey => {
    const { localKey: id, accountEmail } = decodeRoomKey(stateKey);
    // そのピン留めのアカウントのメール（連携アカウントどうしで同じ ID のメールがあるため、ID だけで引かない）
    return allUniqueEmails.find(e => e.id === id && (e.accountId || session?.user?.email || "") === accountEmail) || { id, subject: "過去のメッセージ", date: new Date().toISOString() };
  });
  const nameChangedChats = keysOf(chatConfigs).filter(k => isRenamed(chatConfigs[k]));

  // senderList からチャットが消えたら（フィルター変更・アーカイブなど）メッセージ画面を自動クローズ
  // ただし初回のメール取得が終わるまでは senderList が「まだ空なだけ」なので判定しない。
  // また、「作成」で候補から直接開いたチャットのように、そもそも現在のフィルターで
  // 一覧に表示される対象ではないチャットまで閉じてしまわないよう、
  // 過去に一度でも一覧に表示されていた（＝本当に消えた）場合のみクローズする
  const prevSenderListRef = useRef<string[]>(senderList);
  useEffect(() => {
    if (hasLoadedOnceRef.current && !isLoading && selectedSender) {
      const wasVisible = prevSenderListRef.current.includes(selectedSender);
      const isVisible = senderList.includes(selectedSender);
      if (wasVisible && !isVisible) {
        setSelectedSender(null);
        if (typeof window !== "undefined") {
          localStorage.removeItem("remail_selected_sender");
          localStorage.removeItem("remail_scroll_main");
        }
      }
    }
    prevSenderListRef.current = senderList;
  }, [senderList, isLoading]);

  return { senderList, allTabsSenderList, pinnedChats, pinnedMsgs, nameChangedChats };
}
