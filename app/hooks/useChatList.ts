// チャット一覧：表示するチャットの並び（下書き・ピン留め・新しい順）・ピン留め／名前を変えたチャットとメッセージの一覧・
// 一覧から消えたチャットを閉じる。useMailApp.ts から分けた（動きは変えない）
import { useEffect, useMemo, useRef, type MutableRefObject } from "react";
import type { Session } from "next-auth";
import type { ChatConfig } from "../types/mail";
import type { Email } from "../types/email";
import { type RoomKeyStr, keysOf } from "../lib/roomKey";
import type { SetState } from "./mailAppTypes";
import { isRenamed } from "../lib/configName";
import { starredRooms, importantRooms, unreadRooms, markedRooms } from "../lib/starred";
import { unrepliedRooms } from "../lib/unreplied";
import { isListedCategory, isListedOtpCached, type CategoryTab } from "../lib/otpDetect";
import type { ArchiveRef } from "../lib/chatArchive";
import { isShownEmail, shouldListChat, type BoxesInput } from "../lib/visibleBoxes";
import { compareBySort, sortFactsOf, type ChatSort, type SortFacts } from "../lib/uiPrefs";

export function useChatList({
  session, groupedEmails, chatConfigs, isRoomVisible, roomVisibilityKey,
  visibleBoxes, revealedCrossPrompts, draftChats, archivedRooms, hasLoadedOnceRef, isLoading, selectedSender, setSelectedSender, chatSort,
}: {
  // ピン留めの次に比べる並び（共通設定 uiPrefs.chatSort。既定は日時。app/lib/uiPrefs.ts）
  chatSort: ChatSort;
  session: Session | null;
  groupedEmails: Record<RoomKeyStr, Email[]>;
  chatConfigs: Record<RoomKeyStr, ChatConfig>;
  // チャットを出すか（一覧の上の「アカウント＋自分のアドレス」のタブ）。roomVisibilityKey はその判定が変わったら変わる値
  isRoomVisible: (room: RoomKeyStr) => boolean;
  roomVisibilityKey: string;
  // 表示中の場所（受信箱＋送信済みで固定。app/lib/visibleBoxes.ts）
  visibleBoxes: BoxesInput;
  // アーカイブしているチャット → 継続ルールの行（app/lib/chatArchive.ts）。あとから送ったメールがあっても一覧に出さない
  archivedRooms: Map<RoomKeyStr, ArchiveRef>;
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
    const factsCache = new Map<RoomKeyStr, SortFacts>();
    const factsOf = (sender: RoomKeyStr): SortFacts => {
      let f = factsCache.get(sender);
      if (!f) { f = sortFactsOf(shownEmails(sender), draftChats.includes(sender)); factsCache.set(sender, f); }
      return f;
    };

    const allRoomKeys = Array.from(new Set([...keysOf(groupedEmails), ...draftChats])) as RoomKeyStr[];

    return allRoomKeys.filter((sender: RoomKeyStr) => {
      const config = chatConfigs[sender];
      return shouldListChat({
        emails: groupedEmails[sender] || [],
        boxes: visibleBoxes,
        revealed,
        isPinned: !!config?.isPinned,
        // グループ（手動で作ったもの・以前に保存した自動のグループ）。メールが1通も無いうちはグループタブに出し続ける
        isManualGroup: !!config?.isGroup,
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

      return compareBySort(chatSort, factsOf(a), factsOf(b));
    });
  }, [groupedEmails, chatConfigs, visibleBoxes, session, revealedCrossPrompts, draftChats, archivedRooms, chatSort]);

  // ほかのタブ（アカウント・自分のアドレス）のチャットは、下書きだけのチャット・ピン留めしたチャットも出さない
  const senderList = useMemo<RoomKeyStr[]>(
    () => allTabsSenderList.filter(isRoomVisible),
    // eslint-disable-next-line react-hooks/exhaustive-deps -- isRoomVisible は毎回作り直される関数なので、判定が変わったら変わる roomVisibilityKey で見る
    [allTabsSenderList, roomVisibilityKey],
  );

  // 「スター」タブのチャット（一覧の上のアカウント・自分のアドレスのタブで絞る前。スターが付いていてゴミ箱・迷惑メールでないメールを含む
  // チャット。アーカイブしたチャットは出さない。チャットのピン留めが先。lib/starred.ts の starredRooms）。
  // 表示中の場所（受信箱＋送信済み）の外にある（アーカイブした）スター付きメールだけのチャットも出す
  const starredSenderList = useMemo<RoomKeyStr[]>(
    () => starredRooms<RoomKeyStr>(groupedEmails, { archived: (r) => archivedRooms.has(r), pinned: (r) => !!chatConfigs[r]?.isPinned }),
    [groupedEmails, chatConfigs, archivedRooms],
  );
  // 「重要」タブのチャット（スタータブと同じ作り。重要マークの付いたメールを含むチャット。lib/starred.ts の importantRooms）
  const importantSenderList = useMemo<RoomKeyStr[]>(
    () => importantRooms<RoomKeyStr>(groupedEmails, { archived: (r) => archivedRooms.has(r), pinned: (r) => !!chatConfigs[r]?.isPinned }),
    [groupedEmails, chatConfigs, archivedRooms],
  );

  // Gmail カテゴリ（プロモーション・ソーシャル・フォーラム・新着）・「OTP」タブのチャット（スタータブと同じ作り）
  const categorySenderLists = useMemo<Record<CategoryTab, RoomKeyStr[]>>(() => ({
    promotions: markedRooms<RoomKeyStr>(groupedEmails, e => isListedCategory(e, "promotions"), { archived: (r) => archivedRooms.has(r), pinned: (r) => !!chatConfigs[r]?.isPinned }),
    social: markedRooms<RoomKeyStr>(groupedEmails, e => isListedCategory(e, "social"), { archived: (r) => archivedRooms.has(r), pinned: (r) => !!chatConfigs[r]?.isPinned }),
    forums: markedRooms<RoomKeyStr>(groupedEmails, e => isListedCategory(e, "forums"), { archived: (r) => archivedRooms.has(r), pinned: (r) => !!chatConfigs[r]?.isPinned }),
    updates: markedRooms<RoomKeyStr>(groupedEmails, e => isListedCategory(e, "updates"), { archived: (r) => archivedRooms.has(r), pinned: (r) => !!chatConfigs[r]?.isPinned }),
  }), [groupedEmails, chatConfigs, archivedRooms]);
  const promotionSenderList = categorySenderLists.promotions;
  const otpSenderList = useMemo<RoomKeyStr[]>(
    () => markedRooms<RoomKeyStr>(groupedEmails, isListedOtpCached, { archived: (r) => archivedRooms.has(r), pinned: (r) => !!chatConfigs[r]?.isPinned }),
    [groupedEmails, chatConfigs, archivedRooms],
  );
  // 「未読」タブのチャット（スタータブと同じ作り。lib/starred.ts の unreadRooms）
  const unreadSenderList = useMemo<RoomKeyStr[]>(
    () => unreadRooms<RoomKeyStr>(groupedEmails, { archived: (r) => archivedRooms.has(r), pinned: (r) => !!chatConfigs[r]?.isPinned }),
    [groupedEmails, chatConfigs, archivedRooms],
  );

  // 「未返信」タブのチャット（最後のメールが3日以上前の個人チャット。端末の中で判定。lib/unreplied.ts）
  const unrepliedSenderList = useMemo<RoomKeyStr[]>(
    () => unrepliedRooms<RoomKeyStr>(groupedEmails, { archived: (r) => archivedRooms.has(r), pinned: (r) => !!chatConfigs[r]?.isPinned, isGroup: (r) => !!chatConfigs[r]?.isGroup, now: Date.now() }),
    [groupedEmails, chatConfigs, archivedRooms],
  );

  // ピン留めしたチャット・名前を変えたチャットの一覧（リセットの画面で使う）
  const pinnedChats = keysOf(chatConfigs).filter(k => chatConfigs[k]?.isPinned);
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

  return { senderList, allTabsSenderList, starredSenderList, importantSenderList, promotionSenderList, categorySenderLists, otpSenderList, unreadSenderList, unrepliedSenderList, pinnedChats, nameChangedChats };
}
