// ルームの計算：メールを相手ごと・グループごとのチャットに分ける・メッセージからルームとアカウントを引く・相手の名前とアドレス・
// 宛先の候補・グループの返信元の候補。useMailApp.ts から分けた（動きは変えない。分け方そのものは app/lib/groupEmails.ts）
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { Session } from "next-auth";
import type { ChatConfig } from "../types/mail";
import type { Email } from "../types/email";
import { groupEmailsByOwnAddress, localRoomOfEmail, mergeAccountGroups, groupMemberAddresses, roomPartner, isOwnMail, isAutoGroupKey, autoGroupParticipants, autoGroupAddressesFromKey, autoGroupName, type Participant } from "../lib/groupEmails";
import { type OwnAddressBook, assignOwnAddresses, ownAddressList, buildOwnAddressBook, receivingAddresses, participantSelfAddresses } from "../lib/ownAddresses";
import { type LocalKey, type RoomKeyStr, decodeRoomKey, encodeRoomKey, keysOf } from "../lib/roomKey";
import { mailIdentity } from "../lib/historySync";

export function useRooms({
  session, chatConfigs, allUniqueEmails, linkedAccounts, ownBooks,
}: {
  session: Session | null;
  chatConfigs: Record<RoomKeyStr, ChatConfig>;
  allUniqueEmails: Email[];
  linkedAccounts: string[];
  // アカウントごとの自分のアドレス（useSendAs.ts）。チャットを自分のアドレスごとに分けるのに使う
  ownBooks: Record<string, OwnAddressBook>;
}) {
  const bookOf = (account: string): OwnAddressBook => ownBooks[account] || buildOwnAddressBook(account, null, []);
  // メール（アカウント＋ID）→ そのメールの自分のアドレス（小文字）。フィルターの「受け取ったアドレス」の条件と、
  // 新しいチャット・グループの自分のアドレスを決めるのに使う（チャットへの分け方 groupEmailsByOwnAddress と同じ決め方）
  const ownAddressByIdentity = useMemo(() => {
    const myEmail = session?.user?.email || "";
    const map = new Map<string, string>();
    [myEmail, ...linkedAccounts].forEach(account => {
      const book = ownBooks[account] || buildOwnAddressBook(account, null, []);
      const mine = [account, ...ownAddressList(book).filter(a => a !== book.primary)];
      const accountEmails = allUniqueEmails.filter(e => (e.accountId || myEmail) === account && !e.senderRoom);
      const receiving = receivingAddresses(book);
      assignOwnAddresses(accountEmails, book, e => isOwnMail(e, mine, receiving)).forEach((own, id) => map.set(`${account.toLowerCase()}\u0000${id}`, own));
    });
    return map;
  }, [allUniqueEmails, session, linkedAccounts, ownBooks]);
  const ownAddressOfEmail = useCallback((e: Email): string => {
    const account = e.accountId || session?.user?.email || "";
    return ownAddressByIdentity.get(`${account.toLowerCase()}\u0000${e.id}`) || account.toLowerCase();
  }, [ownAddressByIdentity, session]);
  // フィルターの判定に渡す「自分」の情報（そのメールの自分のアドレスと、そのアカウントの自分のアドレスすべて）
  const ownContextOf = useCallback((e: Email) => {
    const account = e.accountId || session?.user?.email || "";
    const book = ownBooks[account] || buildOwnAddressBook(account, null, []);
    const mine = ownAddressList(book);
    // 受信／送信の判定はチャットへの分け方（groupEmailsByOwnAddress）と同じ isOwnMail（sendAs の別アカウントから届いたメールは受信）
    const isOwn = isOwnMail(e, [account, ...mine.filter(a => a !== book.primary)], receivingAddresses(book));
    return { mine, ownAddress: ownAddressOfEmail(e), isOwn };
  }, [ownBooks, ownAddressOfEmail, session]);

  // 実際のグルーピングロジックは app/lib/groupEmails.ts の純粋関数に切り出してある
  // （副作用のない形でユニットテストできるようにするため）。groupedEmails・chatConfigs・
  // selectedSender は常に encodeRoomKey 済みの複合roomKey（RoomKeyStr）をキーとする。
  // chatConfigsは既に複合キーなので、groupEmailsByRoom（1アカウント分・ローカルキー前提の
  // 純粋関数）に渡す前に対象アカウント分だけローカルキーへ戻し、結果をmergeAccountGroupsで
  // 複合キーへ戻す。allUniqueEmailsも同様に、そのアカウント自身のメール（e.accountId一致）だけに
  // 絞り込んでから渡す（絞り込まないと、他アカウント宛のメールまでこのアカウントの相手名で
  // 誤ってグルーピングされてしまう）。accountId未設定（導入前のデータ・送信直後のローカルfake等）は
  // メインアカウント名義として扱う
  // 1アカウント分のチャットの設定（ローカルキー）と、そのアカウントのメール。アカウントはメールの accountId と大文字小文字を問わず合わせる（mailIdentity と同じ）
  const localConfigsOf = (accountEmail: string): Record<LocalKey, ChatConfig> => {
    const localChatConfigs: Record<LocalKey, ChatConfig> = {} as Record<LocalKey, ChatConfig>;
    keysOf(chatConfigs).forEach(key => {
      try {
        const decoded = decodeRoomKey(key);
        if (decoded.accountEmail === accountEmail) localChatConfigs[decoded.localKey] = chatConfigs[key];
      } catch { /* 複合roomKeyでない古いデータ（移行前の残り等）は無視する */ }
    });
    return localChatConfigs;
  };
  const isAccountOf = (e: Email, accountEmail: string): boolean =>
    (e.accountId || session?.user?.email || "").trim().toLowerCase() === accountEmail.trim().toLowerCase();
  const groupedEmails = useMemo(() => {
    const myEmail = session?.user?.email || "";
    const accounts = [myEmail, ...linkedAccounts];
    const perAccountGroups = accounts.map(accountEmail => {
      const accountEmails = allUniqueEmails.filter(e => isAccountOf(e, accountEmail));
      // 自分のアドレスごとに分ける（主アドレスのチャットのキーは今までと同じ）
      return { accountEmail, groups: groupEmailsByOwnAddress(accountEmails, accountEmail, bookOf(accountEmail), localConfigsOf(accountEmail)) };
    });
    return mergeAccountGroups(perAccountGroups);
    // eslint-disable-next-line react-hooks/exhaustive-deps -- bookOf・localConfigsOf・isAccountOf は ownBooks・chatConfigs・session から引くだけ（描画ごとに作り直されるため入れない）
  }, [allUniqueEmails, session, chatConfigs, linkedAccounts, ownBooks]);

  // 自動で作ったグループ（ローカルキーが auto:）の参加者。そのグループのメール（どれも同じ組み合わせ）から求める。
  // メールから求められない（ハッシュのキーで、まだメールが無い）ときは、キーに並んでいるアドレス
  const autoGroupInfo = useMemo(() => {
    const map = new Map<RoomKeyStr, Participant[]>();
    keysOf(groupedEmails).forEach(room => {
      let d: ReturnType<typeof decodeRoomKey>;
      try { d = decodeRoomKey(room); } catch { return; }
      if (!isAutoGroupKey(d.partnerKey)) return;
      const book = bookOf(d.accountEmail);
      const mine = ownAddressList(book);
      // 参加者から除く自分は、チャットへの分け方（groupEmailsByOwnAddress）と同じ participantSelfAddresses
      const fromMail = autoGroupParticipants(groupedEmails[room] || [], mine, receivingAddresses(book), participantSelfAddresses(book, d.ownAddress));
      map.set(room, fromMail.length > 0 ? fromMail : autoGroupAddressesFromKey(d.partnerKey).map(address => ({ address, name: "" })));
    });
    return map;
    // eslint-disable-next-line react-hooks/exhaustive-deps -- bookOf は ownBooks から引くだけ（描画ごとに作り直されるため入れない）
  }, [groupedEmails, ownBooks]);

  // 画面で使うチャットの設定：保存した設定に、自動のグループの分（グループとして扱うための値）を重ねたもの。
  // 自動のグループは D1 に何も書かずに毎回メールから作る。名前変更・ピン留めをしたときだけ、この値ごと保存される（autoGroup の印つき）
  const roomConfigs = useMemo(() => {
    const out: Record<RoomKeyStr, ChatConfig> = { ...chatConfigs };
    autoGroupInfo.forEach((participants, room) => {
      const saved = chatConfigs[room];
      if (saved?.isGroup) return;
      const addresses = participants.map(p => p.address);
      out[room] = { ...saved, isGroup: true, autoGroup: true, groupMembers: addresses as LocalKey[], groupMemberAddresses: addresses };
    });
    return out;
  }, [chatConfigs, autoGroupInfo]);

  // グループのメンバー（宛先の初期値。アドレスと名前）
  const getGroupMembers = (room: RoomKeyStr): { address: string; name: string }[] => {
    const cfg = roomConfigs[room];
    if (!cfg?.isGroup) return [];
    const auto = autoGroupInfo.get(room);
    if (auto && auto.length > 0) return auto;
    // 手動のグループ：作成時に確定したアドレス（壊れたグループは空。入力欄に「宛先がありません」と出て送信ボタンを押せない）
    if (groupMemberAddresses(cfg).size === 0) return [];
    const names = cfg.groupMembers || [];
    return (cfg.groupMemberAddresses || []).map((address, i) => {
      const name = String(names[i] || "");
      return { address: address.trim().toLowerCase(), name: name.includes("@") ? "" : name };
    });
  };

  // チャットの表示名：名前変更した名前、自動のグループは参加者の名前を並べたもの、ほかはローカルキーの相手の部分
  const roomDisplayName = (room: string): string => {
    const cfg = roomConfigs[room as RoomKeyStr];
    if (cfg?.customName) return cfg.customName;
    let partnerKey = "";
    try { partnerKey = decodeRoomKey(room).partnerKey; } catch { return room; }
    if (isAutoGroupKey(partnerKey)) {
      const auto = autoGroupInfo.get(room as RoomKeyStr);
      return autoGroupName(auto && auto.length > 0 ? auto : autoGroupAddressesFromKey(partnerKey).map(address => ({ address, name: "" })));
    }
    // 手動のグループは名前が無くても（名前変更のリセットで失った場合など）内部のキー（group:...）を出さず、メンバーの名前を並べる
    if (cfg?.isGroup || partnerKey.startsWith("group:")) return autoGroupName(getGroupMembers(room as RoomKeyStr));
    return partnerKey;
  };

  // メール（アカウント＋ID）→ ルーム。連携アカウントどうしのメールは同じ ID で両方のアカウントに入ることがあるため、
  // 画面に出ているメールそのもののルームを引くときはこちらを使う
  const roomByIdentity = useMemo(() => {
    const myEmail = session?.user?.email || "";
    const map = new Map<string, RoomKeyStr>();
    keysOf(groupedEmails).forEach(room => (groupedEmails[room] || []).forEach((e) => map.set(mailIdentity(e, myEmail), room)));
    return map;
  }, [groupedEmails, session]);
  const sessionEmail = session?.user?.email || "";
  const roomOfEmail = useCallback((e: Email): RoomKeyStr | undefined => roomByIdentity.get(mailIdentity(e, sessionEmail)), [roomByIdentity, sessionEmail]);
  // 読み込み済みのチャットに無いメール（検索で見つけた古いメールなど）も含めて、そのメールのチャットを決める。
  // 無ければチャットへの分け方と同じ判定（groupEmails.ts の localRoomOfEmail）で相手を決める。どのアカウントのメールでもなければ undefined
  const resolveRoomOfEmail = (e: Email): RoomKeyStr | undefined => {
    const known = roomOfEmail(e);
    if (known) return known;
    const accountEmail = [sessionEmail, ...linkedAccounts].find(a => a && isAccountOf(e, a));
    if (!accountEmail) return undefined;
    const local = localRoomOfEmail(e, allUniqueEmails.filter(m => isAccountOf(m, accountEmail)), accountEmail, bookOf(accountEmail), localConfigsOf(accountEmail));
    return local ? encodeRoomKey(accountEmail, local) : undefined;
  };

  const groupedEmailsRef = useRef(groupedEmails);
  useEffect(() => { groupedEmailsRef.current = groupedEmails; }, [groupedEmails]);

  // メッセージID → 所属ルームキーの逆引き。フィルターツールで複数ルームにまたがる
  // メッセージを一括ピン留めする際、各メッセージ自身の本来のルームを正しく特定するために使う。
  // 自分が送ったメールは宛先の人のチャットすべてに出る（1通が複数のルームに入る）ので、ここには最後に見つけたルームが入る。
  // どのルームでも同じアカウントなので、アカウントの判定には使える。ルームそのものが要るときは roomOfMessage を使う
  const emailRoomMap = useMemo(() => {
    const map = new Map<string, RoomKeyStr>();
    keysOf(groupedEmails).forEach(room => (groupedEmails[room] || []).forEach((e) => map.set(e.id, room)));
    return map;
  }, [groupedEmails]);

  // メッセージが実際にどのアカウントに属するかを解決する。
  // 1) 既にそのメッセージの設定行が存在すればそのアカウントを最優先で再利用する
  //    （ピン留めした後にメールデータがローカルから消えても、解除時に同じキーへ確実に書き戻すため）
  // 2) groupedEmailsのroomキー（既に正しいアカウントで複合化済み）
  // 3) メール自身のaccountId
  // 4) どれも無ければメインアカウントにフォールバック
  // accountHint（そのメールの accountId）を渡したときはそれを使う（連携アカウントどうしのメールは同じ ID で
  // 両方のアカウントに入ることがあり、ID だけで引くとほかのアカウントの設定を見てしまうため）
  const resolveMessageAccountEmail = (messageId: string, accountHint?: string): string => {
    if (accountHint) return accountHint;
    const room = emailRoomMap.get(messageId);
    if (room) {
      try { return decodeRoomKey(room).accountEmail; } catch { /* 複合キーでない古いデータは無視 */ }
    }
    const found = allUniqueEmails.find((e) => e.id === messageId);
    return found?.accountId || session?.user?.email || "";
  };

  // ルーム内の相手メールアドレスを推定する（「作成」機能での重複チャット判定・検索に使用）。
  // 連携アカウントのルームでは「自分」がメインアカウントとは限らないため、そのルーム自身が
  // 属するアカウントで判定する（メインアカウント固定だと、連携アカウント宛にメインアカウントから
  // 送ったメールを「相手からの受信」と誤認識してしまう）
  // 宛先に書く「表示名 <アドレス>」。相手から届いたメールの From に表示名があればそれを使い、無ければアドレスだけ
  // 受け取ったメールに Reply-To（自分以外）があれば、そのアドレスを相手とする（groupEmails.ts の roomPartner）
  const getRoomPartner = (room: RoomKeyStr): { name: string; address: string } => {
    const { accountEmail, partnerKey } = decodeRoomKey(room);
    const book = bookOf(accountEmail);
    return roomPartner(groupedEmails[room] || [], partnerKey, accountEmail, ownAddressList(book).filter(a => a !== book.primary));
  };
  const getRoomRecipient = (room: RoomKeyStr): string => {
    const { name, address } = getRoomPartner(room);
    // 表示名にカンマなどが入っていても宛先の区切りにならないよう、引用符で囲む（ヘッダーに書くときは mime.ts が整える）
    const cleanName = name.replace(/["\\<>\r\n]+/g, " ").trim();
    if (cleanName && address) return `"${cleanName}" <${address}>`;
    return address;
  };
  const getRoomAddress = (room: RoomKeyStr): string => getRoomPartner(room).address;

  // 「作成」モーダルの「候補」一覧（下書き中の空チャット・グループ自体は除く）。
  // ボックスのチェックボックス状態には影響されず（groupedEmails自体が非フィルター済みのため）、
  // 現在のフィルターに関わらず常に最新のやり取り順（時系列順）で並べる
  const contactDirectory = useMemo(() => {
    return keysOf(groupedEmails)
      .filter(room => (groupedEmails[room] || []).length > 0 && !roomConfigs[room]?.isGroup)
      .map(room => {
        const decoded = decodeRoomKey(room);
        return {
          room,
          label: chatConfigs[room]?.customName || decoded.partnerKey,
          // 名前変更後もリネーム前の元の表示名（相手のFromヘッダー由来の名前）で検索できるように、
          // labelとは別に保持しておく（customNameが無ければlabelと同じ値になる）
          originalName: decoded.partnerKey,
          address: getRoomAddress(room),
          accountEmail: decoded.accountEmail,
          ownAddress: decoded.ownAddress,
          latestDate: groupedEmails[room][0]?.date ? new Date(groupedEmails[room][0].date).getTime() : 0,
        };
      })
      .sort((a, b) => b.latestDate - a.latestDate);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [groupedEmails, chatConfigs, roomConfigs, session]);

  // グループチャットの「返信元」用プール：そのグループのメール（参加者の組み合わせがメンバーと同じもの）。
  // 自動のグループも含む。ほかのチャットのメールは返信元の画面の検索から選べる
  const groupReplyPools = useMemo(() => {
    const pools: Record<string, Email[]> = {};
    keysOf(roomConfigs).forEach(room => {
      if (roomConfigs[room]?.isGroup) pools[room] = groupedEmails[room] || [];
    });
    return pools;
  }, [roomConfigs, groupedEmails]);

  return { roomConfigs, getGroupMembers, roomDisplayName, ownAddressOfEmail, ownContextOf, groupedEmails, groupedEmailsRef, emailRoomMap, roomOfEmail, resolveRoomOfEmail, resolveMessageAccountEmail, getRoomPartner, getRoomRecipient, getRoomAddress, contactDirectory, groupReplyPools };
}
