// Google に求める権限（OAuth スコープ）。最初のログイン（auth.ts）と、別のアカウントでもログインするとき
// （app/api/accounts/connect/route.ts）で同じものを使う。どのアカウントも同じ扱いにするため、ここ以外で書かない。
// 権限を増やすときは、理由を添えてユーザーに確認する（CLAUDE.md 絶対ルール1）
// - openid / email：どのアカウントかを確かめる
// - profile：名前とプロフィール画像（画面に出すだけ。認証や照合には使わない）
// - gmail.modify：メールの読み取り・送信・ラベルの付け外し（完全削除はできない）
// - gmail.settings.basic：Gmail のフィルターの一覧・作成・削除（フィルターを Gmail に一本化したため。2026-12-13 本人承認。README §7・§13.11）。
//   この権限に同意する前にログインしたアカウントはフィルターの画面だけが使えず、再ログイン（同意し直す）を促す
// - contacts：Google コンタクトのラベル（連絡先グループ）の一覧・メンバーの読み取りと、ラベルの作成・名前の変更・削除・メンバーの付け外し
//   （作成画面・宛先の画面でラベルを選ぶとその全員が宛先に入る。2026-12-21 本人承認。README §7.1・§13.19）。
//   この権限に同意する前にログインしたアカウントはコンタクトのラベルだけが使えず、再ログインを促す（ほかの機能はそのまま）
// - calendar.events：Google カレンダーの予定の読み書き（招待メールの予定のカードで、自分の回答〔はい・いいえ・未定〕を読み・書き、
//   カレンダーに無い招待は予定を作る。2026-12-31 本人承認。README §7.1・§13.20）。予定の一覧は、カードの予定の日の予定表のためだけに読む。
//   この権限に同意する前にログインしたアカウントは予定のカードの回答だけが使えず、再ログインを促す（ほかの機能はそのまま）
// - calendar.readonly：Google カレンダーのカレンダーの一覧（どのカレンダーを表示しているか）を読む（予定のカードのその日の予定表に、
//   主カレンダーのほか表示しているカレンダーの予定も並べるため。calendarList.list はこの権限で読める。予定の読み書きは calendar.events のまま。
//   2026-12-31 本人承認〔Google Cloud に足したのがこの権限のため calendar.calendarlist.readonly から揃えた〕。README §7.1・§13.20）。
//   この権限に同意する前にログインしたアカウントは予定表が主カレンダーだけになり、再ログインを促す
// - drive.file：Google ドライブのうち、Picker（ファイルを選ぶ画面）で本人が選んだファイルだけの読み取りと、その共有の追加
//   （入力欄の「ドライブから添付」。小さいファイルは中身を取って添付し、大きいもの・Google 形式はリンクにし、宛先に共有するかを聞く。
//   2027-01-01 本人承認。README §14.4）。ドライブ全体を読む権限（drive.readonly など）は使わない。
//   この権限に同意する前にログインしたアカウントはドライブからの添付だけが使えず、再ログインを促す（ほかの機能はそのまま）
export const GMAIL_SETTINGS_SCOPE = "https://www.googleapis.com/auth/gmail.settings.basic";
export const CONTACTS_SCOPE = "https://www.googleapis.com/auth/contacts";
export const CALENDAR_EVENTS_SCOPE = "https://www.googleapis.com/auth/calendar.events";
export const CALENDAR_LIST_SCOPE = "https://www.googleapis.com/auth/calendar.readonly";
export const DRIVE_FILE_SCOPE = "https://www.googleapis.com/auth/drive.file";
export const GOOGLE_OAUTH_SCOPE = `openid email profile https://www.googleapis.com/auth/gmail.modify ${GMAIL_SETTINGS_SCOPE} ${CONTACTS_SCOPE} ${CALENDAR_EVENTS_SCOPE} ${CALENDAR_LIST_SCOPE} ${DRIVE_FILE_SCOPE}`;
