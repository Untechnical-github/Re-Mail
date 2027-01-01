import type { CalendarInvite } from "../lib/calendarInvite";

// 添付ファイルのメタデータ。送信直後にローカルで作ったメールには attachmentId が無い
// （中身はアタッチメントキャッシュに先回りで書き込んである）
export type EmailAttachment = {
  filename: string;
  mimeType: string;
  size: number;
  attachmentId?: string;
};

// Gmail APIのメッセージ（生データ）と、送信直後にローカルで作る表示用オブジェクトの両方が
// 流れ込む、アプリ全体で扱う「メール」の形（/api/emails の parseMessageDetail の戻り値に合わせる）
export type Email = {
  id: string;
  threadId: string;
  subject: string;
  from: string;
  to: string;
  // 返信の宛先（全員に返信・Reply-To）を純正 Gmail と同じに決めるために持つ。送信直後の仮オブジェクトには無いことがある
  cc?: string;
  // 自分が送ったメールにだけ入る（Gmail は受信者側のメールから Bcc を取り除く）
  bcc?: string;
  replyTo?: string;
  // Delivered-To ヘッダー（カンマ区切り）。どの自分のアドレスに届いたかの判定（ownAddresses.ts）にだけ使う。古いキャッシュには無い
  deliveredTo?: string;
  date: string;
  // Gmail が受け取った時刻（ミリ秒）。引用・転送の見出しの時刻にだけ使う。
  // 並び順・差分同期・一覧の時刻には使わない。端末のキャッシュにある古いメールには無い
  internalDate?: number;
  // 一番上の Received ヘッダーの日付（ミリ秒）。引用・転送の見出しの時刻にだけ使う（純正 Gmail と同じ）。同じく古いキャッシュには無い
  receivedAt?: number;
  body: string;
  snippet: string;
  labelIds: string[];
  // 送信直後にローカルで作った表示用オブジェクトにのみ付与される（生データには無い）。
  // isMineEmail() は From ヘッダーによるフォールバックも併用する
  isMe?: boolean;
  // グループチャット等で、このメッセージがどのルームに属するか明示的に指定する場合に使う
  senderRoom?: string;
  // 受け取ったメールとして画面に出すため、Gmail が付けた「送信済み」を外したもの（groupEmails.ts の asReceived。生データには無い）。
  // sendAs を読む前は、自分の別名から送ったメールか連携アカウントから届いたメールかを見分けられないので、吹き出しを出さずに待つのに使う（bubbleSideOf）
  sentHidden?: boolean;
  attachments?: EmailAttachment[];
  // 添付ファイルがあるか。本文を取ったときと、添付タブの追加取得（has:attachment で取ったメール）で分かる。
  // 一覧の軽い取得では分からない（undefined）。添付の一覧（attachments）が無くても添付タブの判定に使う
  hasAttachment?: boolean;
  // HTML本文から抜き出したリンク（テキスト版本文ではリンク先が失われるため）
  htmlLinks?: { text: string; href: string }[];
  hasHtml?: boolean;
  // 返信元メッセージのローカルID（表示用のチップ紐付けに使う）
  replyToId?: string;
  // 送信メールに引用として付与する、返信元メッセージの Message-ID ヘッダー値
  inReplyTo?: string;
  // このメッセージ自体の Message-ID ヘッダー値（他メッセージから返信元として参照される）
  messageIdHeader?: string;
  // このメッセージの References ヘッダー値（返信するときに、純正 Gmail と同じくこれを引き継ぐ）
  references?: string;
  isForward?: boolean;
  // フェーズ3以降、どの連携アカウントで受信/送信したメールかを表す。フェーズ2までは未設定
  accountId?: string;
  // 本文をまだ取っていない（一覧の軽い取得・端末のキャッシュ。README §11.1）。body は Gmail の冒頭（snippet）を整えたもので、
  // isForward・hasHtml・htmlLinks・attachments は仮の値。本文で判断する処理は先に本文を取る（useBodyLoader.ts）
  partial?: boolean;
  // List-Id ヘッダー（メーリングリスト経由か）。無いときは ""（無いと分かっている）。古いキャッシュのメールには無い（undefined＝分からない）
  listId?: string;
  // List-Unsubscribe の値（配信停止の入口。無いメールには付けない）と、List-Unsubscribe-Post がワンクリックか（README §13.23）
  listUnsubscribe?: string;
  oneClick?: boolean;
  // カレンダーの招待（text/calendar のパート・.ics の添付）があるか。本文を取ったときだけ分かる（partial・古いキャッシュでは undefined）
  hasCalendar?: boolean;
  // 本文の上に出す予定のカード（README §13.20）。CalendarInvite は本文にある招待を読んだもの、"file" は招待が添付にしか無い
  // （カードを出すときに /api/calendar が読む）、null は招待のパートはあるがカードを出さない（PUBLISH など）。本文を取ったときだけ入る
  invite?: CalendarInvite | "file" | null;
  // 本文にリンク（http / https の <a>、または本文の URL）があるか。本文を取ったときだけ分かる
  hasLink?: boolean;
};
