import { describe, it, expect } from "vitest";
import { isOtpEmail, isListedOtp, isListedPromotion, emailsForChatTab, latestOtpEmail } from "./otpDetect";

type Case = [string, { subject: string; body?: string; htmlLinks?: { text: string; href: string }[] }];

// OTP・確認リンクとして集めたいメール
const POSITIVE: Case[] = [
  ["日本語の確認コード", { subject: "確認コードのお知らせ", body: "あなたの確認コードは 482913 です。10分間有効です。" }],
  ["認証コード（コロン）", { subject: "ログインのご確認", body: "認証コード：735102\nこのコードは誰にも教えないでください。" }],
  ["ワンタイムパスワード", { subject: "【サービス】ワンタイムパスワード", body: "ワンタイムパスワード 9081 を入力してください" }],
  ["件名に強い語・本文の先頭にコード", { subject: "Your verification code", body: "552019\n\nIf you didn't request this, ignore this email." }],
  ["英語 verification code", { subject: "Sign in to Example", body: "Your verification code is 123456. It expires in 10 minutes." }],
  ["コードが先、語が後", { subject: "Example", body: "481920 is your Example security code. Don't share it." }],
  ["3桁-3桁の形", { subject: "Example sign-in", body: "Your login code: 482-913" }],
  ["3桁 3桁の形", { subject: "Example", body: "Enter this one-time code: 482 913" }],
  ["英数字のコード", { subject: "Example account", body: "Your verification code is K7Q2ZP" }],
  ["2段階認証", { subject: "2段階認証", body: "2段階認証の番号は 30481 です" }],
  ["OTP の語", { subject: "OTP for your transaction", body: "Your OTP is 772341. Valid for 5 minutes." }],
  ["passcode", { subject: "Example", body: "Use passcode 9921 to continue." }],
  ["パスコード", { subject: "パスコードの送付", body: "パスコード: 66721" }],
  ["セキュリティコード", { subject: "Microsoft アカウントのセキュリティ コード", body: "セキュリティ コード: 4821" }],
  ["中国語", { subject: "验证码", body: "您的验证码是 582913，5分钟内有效。" }],
  ["韓国語", { subject: "인증번호 안내", body: "인증번호 [482913] 를 입력하세요" }],
  ["確認番号＋有効期限（予約ではない）", { subject: "ログインの確認", body: "確認番号 5821 を入力してください。有効期限は10分です。" }],
  ["過去の確認の文と別にコードがある", { subject: "ログイン", body: "前回は確認済みです。\n今回の確認コードは 482913 です。" }],
];

// 似ているが OTP ではないメール（誤判定しやすい例）。確認リンク・ログインリンクだけのメールも入れない
const NEGATIVE: Case[] = [
  ["メールアドレスの確認リンク", { subject: "メールアドレスの確認", body: "以下のURLからメールアドレスの確認を完了してください。\nhttps://example.com/account/verify?token=abc123" }],
  ["verify your email（HTML のリンク）", { subject: "Welcome to Example", body: "Please verify your email address to get started.", htmlLinks: [{ text: "Verify", href: "https://example.com/email/confirm/abcdef" }] }],
  ["magic link", { subject: "Your sign-in link", body: "Click the magic link below to sign in.\nhttps://app.example.com/auth/magic-link?code=xyz" }],
  ["パスワード再設定", { subject: "パスワード再設定のご案内", body: "パスワードの再設定は次のリンクから行ってください https://example.com/password/reset?t=1" }],
  ["アカウント有効化", { subject: "Activate", body: "Activate your account: https://example.com/activate/9f8e7d" }],
  ["確認の文＋パスが確認の URL（HTML リンク・token 付き）", { subject: "Confirm", body: "Please confirm your email address.", htmlLinks: [{ text: "Confirm", href: "https://example.com/users/confirm?token=abc" }] }],
  ["本人確認を完了してください＋確認リンク", { subject: "ご案内", body: "本人確認を完了してください。https://example.com/identity/verify/abc" }],
  ["パスコードを変更してください（コードなしのログイン通知）", { subject: "パスコードを変更してください", body: "セキュリティのため、パスコードの変更をお願いします。\n2026年12月14日 10時30分にログインされました。" }],
  ["ログイン通知（パスコード変更の案内＋サポート番号）", { subject: "Security alert", body: "New sign-in detected. Please change your passcode. Support 1234567" }],
  ["ログイン通知（IP アドレス・パスコード変更）", { subject: "新しいログインがありました", body: "新しい端末からログインがありました。心当たりがない場合はパスコードを変更してください。IP 203.0.113.45" }],
  ["注文番号", { subject: "ご注文の確認", body: "ご注文番号：123456789\nご注文ありがとうございます。" }],
  ["注文番号（6桁）", { subject: "注文確認", body: "注文番号 482913 の商品を発送しました。" }],
  ["order number", { subject: "Your order", body: "Order #482913 has shipped. Track: https://example.com/track/1" }],
  ["金額", { subject: "ご請求", body: "今月のご請求金額は 12,800 円です。お支払い期限 2026/12/31" }],
  ["金額（円）", { subject: "領収書", body: "合計 4500円 を受け付けました" }],
  ["ドル", { subject: "Receipt", body: "You paid $1250 to Example." }],
  ["電話番号", { subject: "お問い合わせ", body: "お電話は 03-1234-5678 まで。受付 10:00〜18:00" }],
  ["電話番号（国際）", { subject: "Contact", body: "Call us at +81 90 1234 5678" }],
  ["郵便番号", { subject: "住所変更", body: "〒1500001 東京都渋谷区" }],
  ["年", { subject: "2026年のお知らせ", body: "2026 年もよろしくお願いします" }],
  ["日付・時刻", { subject: "打ち合わせ", body: "2026/12/14 13:30 から会議室で" }],
  ["予約の確認番号", { subject: "ご予約の確認", body: "ご予約確認番号: 582913\nチェックイン 15:00" }],
  ["航空券の confirmation code", { subject: "Your flight itinerary", body: "Confirmation code: K7Q2ZP. Flight NH123 departs 10:30." }],
  ["クーポンコード", { subject: "限定クーポン", body: "クーポンコード 1234 で10%オフ！有効期限は12/31まで" }],
  ["promo code", { subject: "Sale", body: "Use promo code 5521 at checkout. Expires in 3 days." }],
  ["普通のリンク", { subject: "ニュースレター", body: "最新記事はこちら https://example.com/blog/2026/12/post" }],
  ["確認という語だけ", { subject: "資料のご確認", body: "添付の資料をご確認ください。" }],
  ["数字だけ", { subject: "Re: 件", body: "部屋番号は 4021 です" }],
  ["code という語だけ", { subject: "Code review", body: "Please review the code in PR 4821 when you can." }],
  ["2段階認証の案内（コードなし）", { subject: "2段階認証を有効にしました", body: "アカウントの2段階認証が有効になりました。" }],
  ["追跡番号", { subject: "発送のお知らせ", body: "追跡番号 123456789012 でご確認いただけます" }],
  ["会員番号", { subject: "会員登録", body: "会員番号: 48291355" }],
  ["ポイント", { subject: "ポイント", body: "現在のポイント 12345" }],
  ["verify の語だけ（リンクなし）", { subject: "Verify", body: "Please verify your email address in the app." }],
  ["確認の文＋普通のリンク", { subject: "メールアドレスの確認", body: "ご不明点はこちら https://example.com/help" }],
  ["SBI 型：ログインパスワード無効設定のお知らせ（リンク・コードなし）", { subject: "【重要】ログインパスワード無効設定のお知らせ", body: "お客様のログインパスワードを無効に設定しました。ご本人確認のうえ、再度ログインをお願いいたします。2段階認証の設定もご確認ください。お問い合わせ 0120-104-214 受付 2026年12月14日" }],
  ["シャープ型：採用担当のマイページ・福利厚生リンク", { subject: "【採用】ご案内とマイページのログインURL", body: "マイページのログインURLはこちらです。https://recruit.example.com/mypage/login\n福利厚生 https://recruit.example.com/benefits\nご確認のうえ、2026年12月20日までにご応募ください。" }],
  ["Revolut 型：手数料改定のお知らせ", { subject: "手数料改定のお知らせ", body: "手数料が変わります。詳細は https://www.example.com/legal/fees をご確認ください。アカウントの本人確認は不要です。" }],
  ["X 型：新規ログイン通知（確認してください）", { subject: "新しい端末からのログイン", body: "新しい端末からログインがありました。確認してください。\n場所: 東京 / 端末: ブラウザ\n心当たりがない場合はパスワードを変更してください。 https://x.example.com/settings/password https://x.example.com/login" }],
  ["ログイン用 URL だけ（確認リンクではない）", { subject: "ログインのご案内", body: "ログイン URL: https://example.com/login\nサインインリンクはこちら https://example.com/sign-in", htmlLinks: [{ text: "ログイン", href: "https://example.com/auth/home" }] }],
  ["配信停止リンク", { subject: "News", body: "To unsubscribe click https://example.com/unsubscribe?u=1" }],
  ["eBay 型：配送できなかった（追跡・注文番号・商品ID・参照ID・状態を確認するリンク）", { subject: "配送できませんでした", body: "追跡番号 1234567890\n注文番号 12-34567-89012\n商品ID 335566778899\nメール参照ID 998877665544\nお荷物の状態を確認してください。", htmlLinks: [{ text: "状態を確認", href: "https://click.example.com/track/order?token=abc123&code=998877" }] }],
  ["Zoom 型：宣伝メール（機能紹介・配信停止）", { subject: "新機能のご紹介", body: "メールアドレスの確認は不要です。機能紹介はこちら。配信停止はこちら。", htmlLinks: [{ text: "配信停止", href: "https://example.com/unsubscribe?token=abcdef&code=1" }, { text: "詳細", href: "https://example.com/features?code=promo" }] }],
  ["Link 型：過去の確認に触れるログイン検出（コードなし）", { subject: "新しいログインを検出しました", body: "2026年12月14日 10:30 に新しいログインを検出しました。メールに送信された1回限りのパスコードで確認済みです。\n心当たりがなければ確認してください。https://example.com/security?token=abc" }],
  ["Link 型：英語の過去の確認", { subject: "New login", body: "This login was verified with a one-time passcode sent to your email on 2026-12-14 10:30:45. Device ID 20261214." }],
  ["DMM 型：解約のお知らせ（プラン案内リンク）", { subject: "解約のお知らせ", body: "有効期限を迎えたため解約しました。本人確認は不要です。ご確認ください。", htmlLinks: [{ text: "プランを見る", href: "https://example.com/plans?code=renew&token=xyz" }] }],
  ["追跡リンクに verify を含むパスだけ（配信停止）", { subject: "Please verify your email", body: "Verify your email preferences.", htmlLinks: [{ text: "x", href: "https://example.com/unsubscribe/confirm?token=1" }] }],
  ["確認の文と URL の意味が合わない（パスワード再設定の文＋メール確認の URL ではなく無関係）", { subject: "パスワード再設定のご案内", body: "再設定は不要です。パスワードの再設定について https://example.com/news?token=abc" }],
];

describe("OTP の判定：集めたいメール", () => {
  for (const [name, mail] of POSITIVE) it(name, () => expect(isOtpEmail(mail)).toBe(true));
});
describe("OTP の判定：集めないメール", () => {
  for (const [name, mail] of NEGATIVE) it(name, () => expect(isOtpEmail(mail)).toBe(false));
});

describe("精度", () => {
  it("用意した例をすべて正しく分ける", () => {
    const tp = POSITIVE.filter(([, m]) => isOtpEmail(m)).length;
    const fp = NEGATIVE.filter(([, m]) => isOtpEmail(m)).length;
    expect({ recall: tp / POSITIVE.length, falsePositives: fp }).toEqual({ recall: 1, falsePositives: 0 });
  });
  it("長い本文・壊れた値でも止まらない", () => {
    const t0 = Date.now();
    expect(isOtpEmail({ subject: "x", body: "1".repeat(200_000) })).toBe(false);
    expect(isOtpEmail({ subject: "認証コード", body: "a-".repeat(100_000) })).toBe(false);
    expect(isOtpEmail({ subject: "" })).toBe(false);
    expect(Date.now() - t0).toBeLessThan(1000);
  });
});

describe("タブに出すメール", () => {
  it("OTP：ゴミ箱・迷惑メール・送ったメール・送信直後の仮のメールは除く", () => {
    const m = { id: "a", subject: "確認コード", body: "確認コード 482913", labelIds: ["INBOX"] };
    expect(isListedOtp(m)).toBe(true);
    expect(isListedOtp({ ...m, labelIds: ["TRASH"] })).toBe(false);
    expect(isListedOtp({ ...m, labelIds: ["SENT"] })).toBe(false);
    expect(isListedOtp({ ...m, id: "fake-1" })).toBe(false);
  });
  it("プロモーション：Gmail のカテゴリ", () => {
    expect(isListedPromotion({ id: "a", labelIds: ["INBOX", "CATEGORY_PROMOTIONS"] })).toBe(true);
    expect(isListedPromotion({ id: "a", labelIds: ["CATEGORY_PROMOTIONS", "SPAM"] })).toBe(false);
    expect(isListedPromotion({ id: "a", labelIds: ["CATEGORY_SOCIAL"] })).toBe(false);
  });
});

describe("OTP タブのトークに出すメール", () => {
  const otp = { id: "a", subject: "確認コード", body: "確認コード 482913", labelIds: ["INBOX"] };
  const other = { id: "b", subject: "こんにちは", body: "明日の件です", labelIds: ["INBOX"] };
  const archived = { id: "c", subject: "雑談", body: "了解です", labelIds: [] };
  const all = [otp, other, archived];
  it("OTP タブでは OTP のメールだけ（アーカイブ等の別の場所のメールも出さない）", () => {
    expect(emailsForChatTab("otp", all)).toEqual([otp]);
    expect(emailsForChatTab("otp", [other, archived])).toEqual([]);
  });
  it("ほかのタブでは全メール", () => {
    for (const tab of ["individual", "group", "promotions", "starred", "important", "custom:abcd1234"]) expect(emailsForChatTab(tab, all)).toEqual(all);
  });
});

describe("OTP タブの一覧に出すメール", () => {
  const otpNew = { id: "n", subject: "確認コード（新）", body: "確認コード 482913", labelIds: ["INBOX"] };
  const otpOld = { id: "o", subject: "確認コード（旧）", body: "確認コード 111222", labelIds: ["INBOX"] };
  const chat = { id: "c", subject: "雑談", body: "了解です", labelIds: ["INBOX"] };
  const archivedOtp = { id: "a", subject: "確認コード（アーカイブ）", body: "確認コード 333444", labelIds: [] };
  it("最新のメールが OTP でなくても、最新の OTP メールを出す", () => {
    expect(latestOtpEmail([chat, otpNew, otpOld], [chat, otpNew, otpOld])).toBe(otpNew);
  });
  it("表示中の場所に OTP がなければ、別の場所の最新の OTP メール", () => {
    expect(latestOtpEmail([chat], [chat, archivedOtp])).toBe(archivedOtp);
    expect(latestOtpEmail([], [chat])).toBeUndefined();
  });
});
