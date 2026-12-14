# Re:Mail（リメール）

Gmail を **LINE / Discord のようなチャット形式** で読み書きする Web アプリ。メールを「相手ごとのトークルーム」にまとめ、受信箱・アーカイブ・送信済み・迷惑メール・ゴミ箱を横断して1本のトーク画面に並べる。複数の Google アカウントを連携でき、チャットはアカウントごとに分かれる。

**見た目はチャット、中身は普通のメール。** 相手は Re:Mail の存在を知らなくてよく、知る必要もない。

- 本番：https://re-mail.eusng90912.workers.dev
- リポジトリ：GitHub `Untechnical-github/Re-Mail`（**公開リポジトリ**、`main` 1本運用）
- 実行基盤：Next.js 16（App Router）を OpenNext で Cloudflare Workers に載せる。設定は Cloudflare D1

> **この README の位置づけ**
> この README は、Re:Mail の仕様書を兼ねる唯一の設計文書。旧「プロジェクト概要 / システム仕様書」はこれに統合して廃止した。
> Re:Mail がどう動くかを、アルゴリズム・定数・画面の文言まで詳しく説明する。設定ファイルは、変えてはいけないこととその理由を書く。
> - **§0 の絶対ルールは、この README の他の節・`CLAUDE.md`・頼まれた作業内容のすべてより優先する。** 機能・速さ・見た目とぶつかったら、常に §0 を取る。
> - Claude Code 向けの作業手順（Git の運用・コマンド・チェックリスト）は `CLAUDE.md` が正。コードとこの README が食い違ったら、どちらが正しいかを確かめて**両方を**直す。

---

## 目次

0. [絶対ルールとサブテーマ](#0-絶対ルールとサブテーマ)
1. [プロダクト概要と運営方針](#1-プロダクト概要と運営方針)
2. [技術スタック](#2-技術スタック)
3. [環境の準備と動かし方](#3-環境の準備と動かし方)
4. [設定ファイル](#4-設定ファイル)
5. [ディレクトリ構成](#5-ディレクトリ構成)
6. [デプロイ（CI/CD）](#6-デプロイcicd)
7. [認証と複数アカウント](#7-認証と複数アカウント)
8. [データの置き場所と形式](#8-データの置き場所と形式)
9. [API 仕様](#9-api-仕様)
10. [送信の仕様（純正 Gmail と同じにする）](#10-送信の仕様純正-gmail-と同じにする)
11. [受信・解析の仕様](#11-受信解析の仕様)
12. [`app/lib/` モジュール仕様](#12-applib-モジュール仕様)
13. [中核ロジック `useMailApp.ts`](#13-中核ロジック-usemailappts)
14. [画面仕様](#14-画面仕様)
15. [セキュリティ](#15-セキュリティ)
16. [テスト](#16-テスト)
17. [変更時のチェックリスト](#17-変更時のチェックリスト)
18. [既知の問題・残り課題](#18-既知の問題残り課題)
19. [設計判断の記録](#19-設計判断の記録)
20. [今後の構想](#20-今後の構想)
21. [Claude Code（PC）・Muse の役割分担](#21-claude-codepcmuse-の役割分担)

---

## 0. 絶対ルールとサブテーマ

### 0.1 なぜこのルールなのか
メールは雑談だけでなく**ビジネスにも使われる**。Re:Mail から送ったメールが、純正 Gmail から送った場合と比べて**相手側で違って見える・届かない・スレッドが崩れる・二重に届く**と、使う人の信用を直接傷つける。
また Re:Mail は **Google アカウントとメール**という最も重い個人情報を扱う。**データを自分たちのところに貯めない・外へ出さない**ことが、プロダクトが存在してよい条件になる。

### 0.2 絶対ルール（優先順）
ルールの文言は理想を表す。外部サービス（Gmail / Google / Cloudflare）が落ちる以上「エラーがゼロ」は文字どおりには実現できない。だから**守るべき状態を、検証できる形で定義する**。

#### ルール1：個人情報を漏らさない・貯めない
1. **サーバー（D1 / R2 / KV / ログ）にメールの中身を置かない。** 本文・件名・添付・HTML は Worker を「通過」するだけで、保存しない。
2. **サーバーに平文の個人情報を置かない。** メールアドレス・相手の名前・フィルターのキーワードなど、D1 に残す必要があるものは暗号化するか HMAC にして保存する（§8）。
3. **ログに個人情報を出さない。** ログは必ず `safeLog.ts` を通す。出してよいのは「処理名・HTTP ステータス・Gmail のエラー理由コード・メッセージ ID／スレッド ID・件数・所要時間・送信の印（ランダムな16進と試行回数）」だけ。
4. **第三者に何も送らない。** 解析ツール・広告・外部 CDN・外部フォントを使わない。HTML メールのリモート画像やトラッキングピクセルは、本人の操作（または、開封が送り手に伝わると説明したうえで本人が選んだ設定）がない限り読み込まない（§15.3）。
5. **端末内の保存は「消せる・分かれている・最小限」。** IndexedDB / localStorage のキャッシュは Google アカウントごとに分け、ログアウトで必ず消す（アカウントを1つだけログアウトしたときは、そのアカウントの分を消す）。利用者が選ぶ設定は、端末ではなく D1 に暗号化して持つ。
6. **権限は最小限。** OAuth スコープは必要なものだけにする。足すときはこの README に理由を書く。ブラウザに渡すセッションにも Gmail のアクセストークンを入れない。

#### ルール2：純正 Gmail と同じに送受信する（送信の忠実性）
1. **相手から見て、純正 Gmail で送ったものと区別がつかない。** 宛先（To / Cc）、差出人（送信元エイリアス）、件名、スレッド、署名、引用、添付、文字コード、Message-ID の形を純正と揃える。
2. **送信は「ちょうど1回」。** 二重送信も、送ったつもりで届いていない状態も起こさない。結果が分からないときは「不明」として扱い、確かめる（§10.6）。
3. **受信したメールの情報を黙って落とさない。** 引用や署名の折りたたみなど表示上の整形はしてよいが、元の内容・添付・宛先には必ず辿れるようにする。
4. **純正と違う挙動になるときは、送る前に画面で分かるようにする。** 例：署名や送信元の設定が読めないときは「署名なしで送りますか」と確かめる。

#### ルール3：止まらない（壊れない・失わない・黙らない）
1. **データを失わない。** 入力中の本文・添付は、送信失敗・通信断・タブの再読み込みで消えない。
2. **黙って失敗しない。** 失敗は必ず画面で伝え、次にどうすればよいか（再試行・再ログイン・純正 Gmail で開く）を添える。`alert()` は使わず、トーストで伝える。
3. **一部が落ちても全体は動く。** アカウント1つ・メール1通・添付1つ・壊れた設定1つの失敗で、一覧やほかのアカウントを止めない。
4. **フリーズしない。** 巨大なメールや異常なメールでも、入力の長さと数に上限を置いて打ち切る（§11.2）。
5. **デプロイで壊さない。** テスト・lint・型チェック・ヘルスチェック・自動ロールバックのどれかを通らない変更は、本番に出ない（§6）。

### 0.3 サブテーマ（絶対ルールの範囲内で、常に追う）
- **コストは最低限**：固定費はドメイン代と Workers の有料プランだけにする。依存パッケージを増やさない。R2 は使わない。Gmail API の利用上限も「コスト」とみなし、呼び出しは必要な分だけにする（差分同期・`knownIds`・`fields` で取るデータを絞る）。
- **シンプルなデザインで多機能**：機能は増やしても、画面の要素は増やさない。常に見えるボタンは「送信・添付・返信」程度に絞り、上級の機能は選択モードのアクションバー・モーダル・設定の奥に置く。新しい機能は既定でオフにするか、必要なときだけ出す形にする。
- **読み込みは最速**：サーバー側のキャッシュではなく、**端末内のキャッシュと差分取得**で速くする（ルール1と両立させるため）。

サブテーマどうしがぶつかったときは、どちらを取ったかと理由を作業報告に書く。

### 0.4 ルールの確かめ方
- 新しい機能や変更を入れるたびに、§17 のチェックリストを通す。
- ルール1・2 に関わる処理（MIME の組み立て、宛先の計算、暗号化、ログの伏せ字、送信結果の判定）には、必ず Vitest のテストを書く。
- 純正 Gmail との差は、**同じ内容を純正と Re:Mail の両方から送り、受信側の「メッセージのソースを表示」で比べる**実機テストで確かめる（§17.2）。

---

## 1. プロダクト概要と運営方針

### 1.1 核となる体験
- メールを「件名・本文・宛先」の単位ではなく**「相手ごとのチャットルーム」**に自動でまとめる。
- 受信箱・アーカイブ・送信済み・迷惑メール・ゴミ箱を**横断（クロスボックス）**して、同じ相手とのメールを1つのチャットに集める。どの箱を表示するかはチェックボックスで切り替える。
- 複数の Google アカウントに同時にログインでき、どれも対等に扱う（画面に「連携」「メイン」の区別を出さない）。**チャット・設定・フィルターはアカウントごとに完全に分ける**（§7.1・§7.5）。
- UI は紫のアクセント（`#7C5CFF` 系）とロゴ「Re:」。色・角丸・影・動きは `globals.css` のデザイントークンで決め、ライト／ダークはトークンの値だけを切り替える（§14.1。2026-12-15 から UI を段階的に刷新中。Discord 風の色は廃止）。PC は「チャット一覧（左）＋トーク画面（右）」の2ペイン、モバイルは1画面ずつ切り替える。
- 入力欄は**純正 Gmail の作成画面と同じ書式**（フォント・大きさ・太字など・色・配置・リスト・インデント・引用・リンク・本文中の画像）を使える。署名と引用も入力欄の中に純正と同じ形で入り、送るメールは純正の作成画面から送ったものと同じ HTML とテキスト版になる（§10.3・§14.4・§15.6）。
- 書きかけは **Gmail の下書きにも保存する**（アカウント設定でオフにできる。既定はオン）。保存した下書きは、純正からそのまま送っても Re:Mail から送ったのと同じメールになる完成形。下書きがある入力は `drafts.send` で送る（§10.6・§13.7）。純正 Gmail の下書きも、宛先の相手とのチャットの入力欄に「書きかけ」として出す（§13.7）。

### 1.2 運営方針
- **自前のサーバーを持たない。** 費用は**ドメイン代**と **Cloudflare Workers の有料プラン**だけ。
- **メールを預からない。** Re:Mail は Gmail の「別の見え方」であって、メールの保管場所ではない。メールの正本は常に Gmail にある。
- インフラは Cloudflare に寄せる。
  - **Workers**：OpenNext 経由で Next.js を動かす。
  - **D1**：チャット設定・共通設定・アカウント設定と、ログインしているアカウントの暗号化したトークンを保存する（キーは HMAC、中身は暗号化）。
  - **Cron Triggers**：使わない。
  - **R2**：**使わない。** 添付は Gmail から端末へ直接流す（一時保管も個人情報の保存にあたるため）。
  - **Workers AI**：有料プランの AI 機能に使う想定で、まだ使っていない。使うときは**オプトイン・保存なし・ログなし**（§20）。
- 今の対応は Gmail のみ。将来は Outlook・iCloud にも対応したい。Web 版が仕上がったら Android / iOS アプリを作る予定。
- 収益化は月額の有料プランを検討中。候補は AI 返信・要約・件名の自動生成で、どれも §0 を満たす形でだけ提供する。

---

## 2. 技術スタック

| 領域 | 採用技術 |
| --- | --- |
| フレームワーク | **Next.js 16**（App Router）/ React 19。細かい版は `package.json` が正 |
| 言語 | TypeScript 5（`strict`） |
| 認証 | NextAuth v5（beta）＋ Google Provider。JWT セッションを400日保持する。トークンは暗号化された Cookie に入る。ブラウザに返すセッションからはアクセストークンを除く |
| スタイリング | Tailwind CSS v4（`@tailwindcss/postcss`）。色は `globals.css` のデザイントークンのクラスで書く（例：`bg-app`・`text-fg`・`bg-primary`。§14.1）。色の値をクラスに直接書かない |
| 実行・デプロイ | **`@opennextjs/cloudflare`** で Cloudflare Workers に載せる（版は `package.json`）。入り口は自作の `worker.ts`（OpenNext の Worker に、ページごとの CSP nonce を足したもの）。互換フラグは `nodejs_compat` / `global_fetch_strictly_public` |
| DB | Cloudflare D1（バインディング `DB`、DB 名 `re-mail`、`migrations/` で管理）。**メールの中身は置かない** |
| CI/CD | GitHub Actions（`.github/workflows/deploy-worker.yml`）、Node 24 |
| テスト | Vitest 4（`app/**/*.test.ts`、Node 環境。jsdom は使わない） |
| Lint | ESLint 9（`eslint-config-next`）。`no-console` をエラーにする |
| 端末内の保存 | localforage（IndexedDB）：下書き・添付・動画サムネイル。localStorage：画面の状態。どれもアカウント別に分け、ログアウトで消す |
| メール API | Gmail REST API v1 を `fetch` で直接呼ぶ（SDK は使わない）。送信は upload エンドポイント、更新は history API |
| 実行時の依存 | `next` / `react` / `react-dom` / `next-auth` / `localforage` の5つだけ。**解析・広告・外部 CDN・外部フォントは読み込まない** |

API ルートに `export const runtime = 'edge'` を書いてはいけない（OpenNext が対応していない）。D1 などのバインディングは `getCloudflareContext().env` から取る。

---

## 3. 環境の準備と動かし方

### 3.1 用意するもの
- Node.js 24（CI と同じ版）、npm
- Cloudflare アカウント（**Workers の有料プラン**。CPU 時間に必要）
- Google Cloud のプロジェクト（OAuth クライアントと Gmail API）
- GitHub リポジトリ（Actions を使う）

### 3.2 プロジェクトの成り立ち
- `create-next-app`（TypeScript・ESLint・Tailwind・App Router、`src/` なし）で始めたプロジェクト。設定ファイルの要点は §4、依存の版は `package.json`（概要は §2）。
- `app/globals.css` はデザイントークン（色・角丸・影・動き・タップ領域。§14.1）と、タッチ端末で入力欄の文字を16pxにする指定（§14.4）を置く。画面の色はトークンのクラスで指定する。`public/` の SVG は画面では使っていない。

### 3.3 Google Cloud の設定
1. **Gmail API を有効にする。**
2. **OAuth 同意画面**：
   - ユーザーの種類は「外部」。公開ステータスは「本番」（審査は受けていない＝未確認のアプリ）。テストユーザーの登録は要らない（§7.6）。
   - スコープは `openid` `email` `profile` `https://www.googleapis.com/auth/gmail.modify` `https://www.googleapis.com/auth/gmail.settings.basic`（§7.1）。
   - ブランディング：ホームページは `https://<本番ドメイン>/`、プライバシーポリシーは `https://<本番ドメイン>/privacy`、承認済みドメインは `eusng90912.workers.dev`。ロゴは入れない（入れると審査が必要になる）。
3. **OAuth クライアント ID**（ウェブアプリケーション）：
   - 承認済みのリダイレクト URI に、次の**2つ**を登録する（本番とローカルの両方）。
     - `https://<本番ドメイン>/api/auth/callback/google`（NextAuth 用）
     - `https://<本番ドメイン>/api/accounts/connect`（別のアカウントでもログインするとき用）
     - ローカル：`http://localhost:3000/api/auth/callback/google` と `http://localhost:3000/api/accounts/connect`
4. 審査を受けていないので、ログインのときに「Google はこのアプリを確認していません」の警告が出て、使える人は合計100人まで（§7.6）。

### 3.4 Cloudflare の設定
1. D1 を作る：`npx wrangler d1 create re-mail`。出てきた `database_id` を `wrangler.json` に書く。今の本番は `f3e2ba87-ef1e-4a51-9054-b1add1cad95e` で、**この値は変えない**。
2. マイグレーションを当てる：`npx wrangler d1 migrations apply re-mail --remote`（ふだんは CI が自動で当てる）。
3. Worker のシークレットを登録する（値はどこにも書かない・コミットしない）：
   ```bash
   npx wrangler secret put AUTH_SECRET            # NextAuth の署名用。例: openssl rand -base64 32
   npx wrangler secret put GOOGLE_CLIENT_ID
   npx wrangler secret put GOOGLE_CLIENT_SECRET
   npx wrangler secret put TOKEN_ENCRYPTION_KEY   # base64 にした32バイト。例: openssl rand -base64 32
   ```
   - **`TOKEN_ENCRYPTION_KEY` を変える・消す・失くすと、D1 のトークンと設定がすべて読めなくなる**（§8.4）。Cloudflare に登録したシークレットは後から値を読み出せないので、控えはリポジトリ・Cloudflare・GitHub の**外**（パスワードマネージャーなど）に保管する。今の本番の鍵の控えは、開発者が保管済み。
   - Muse の環境では wrangler に保管庫のトークンを渡せないので、Cloudflare REST API 経由で登録する（`cf_api.py secret-put`。値は標準入力でのみ渡す。手順は Muse の環境の `~/workspace/custom-connectors/custom.cloudflare/CONNECTOR.md`）。新しいシークレットが要る変更では **push の前に**登録する（後だとデプロイ後のヘルスチェックに失敗して前の版に戻る）。
4. GitHub の Actions シークレットを登録する：`CLOUDFLARE_API_TOKEN`（権限は Workers の編集と D1 の編集）、`CLOUDFLARE_ACCOUNT_ID`。

### 3.5 ローカルで動かす
- `.dev.vars` に4つのシークレットを書く（`.gitignore` 済み。**コミットしない**）。**ローカルでも `TOKEN_ENCRYPTION_KEY` が要る**（無いと設定・アカウントの API が 500 を返し、D1 には何も書かない。平文で保存する逃げ道は無い）。開発用の鍵は本番と別のものを `openssl rand -base64 32` で作って入れる。
- `npm run dev`：`next.config.ts` の `initOpenNextCloudflareForDev()` により、`getCloudflareContext()` からローカルの D1（`.wrangler/` 配下、Git の追跡外）が使える。ローカルの D1 には `npx wrangler d1 migrations apply re-mail --local` でスキーマを当てる。
- 開発サーバーにはセキュリティヘッダーを付けない（本番のビルドだけに付ける）。
- Workers に近い形で確かめるなら `npm run preview`。

### 3.6 デプロイ
- `main` に push すると、GitHub Actions が自動でデプロイする（§6）。手で `wrangler deploy` を実行するのは、Actions が使えないときだけにする。手動で動かすときは `gh workflow run deploy-worker.yml`、結果は `gh run watch` で見る。

### 3.7 動作の確認
1. `npm test` / `npm run lint` / `npx tsc --noEmit` がすべて通る。
2. ヘルスチェック（`bash script/ci/health-check.sh`、`HEALTH_CHECK_URL` で URL を変えられる）が通る。
3. 実機で、ログイン → 一覧 → チャットを開く → 返信 → 添付 → 別のアカウントでもログイン → 送信元の切り替え → アカウントを1つだけログアウト → すべてログアウトで端末のデータが消える、まで通す。
4. 送信まわりは §17.2 の比較テストを行う。

---
## 4. 設定ファイル

中身はリポジトリのファイルが正。ここには、それぞれの設定で**変えてはいけないこと・そうしている理由**だけを書く（ファイルのコメントにも理由が書いてある）。

| ファイル | 要点 |
| --- | --- |
| `package.json` | 実行時の依存は `next` / `react` / `react-dom` / `next-auth` / `localforage` の5つだけ。版とスクリプトはファイルが正（概要は §2） |
| `tsconfig.json` | `strict`。`worker.ts` はビルドで生成される `.open-next/worker.js` を読むので、型チェックから外す |
| `eslint.config.mjs` | `eslint-config-next` の core-web-vitals と typescript。`no-console` はエラー（例外は `app/lib/safeLog.ts` だけ。ログにアドレスや本文を出さないため）。React Compiler 向けの4ルール（`react-hooks/set-state-in-effect` / `refs` / `purity` / `immutability`）は誤検知が多いので警告。未使用の引数は `_` で始めれば許す。`.open-next/` `.wrangler/` と Next.js が生成する型ファイルは対象外 |
| `vitest.config.ts` | 対象は `app/**/*.test.ts`。環境は Node のまま（jsdom や Workers の再現は使わない） |
| `open-next.config.ts` / `postcss.config.mjs` | 既定のまま（`defineCloudflareConfig()`、`@tailwindcss/postcss`） |
| `wrangler.json` | 名前 `re-mail`、入り口 `worker.ts`、バインディングは `DB`（D1）・`ASSETS`・`WORKER_SELF_REFERENCE`。**`database_id` は本番の D1 の ID なので変えない**（§3.4）。定期実行は使わない。`triggers.crons` を空の配列にしてあるのは、登録済みの定期実行をデプロイのときに確実に外すため（`triggers` を書かないと、wrangler は登録済みの定期実行をそのまま残す） |
| `next.config.ts` | 型チェックは CI で別に行うので `typescript.ignoreBuildErrors: true`。セキュリティヘッダー（`SECURITY_HEADERS`）は本番のビルドだけに付ける。**CSP はここに入れない**（nonce が消える。§15.1）。`initOpenNextCloudflareForDev()` で `next dev` でも D1 などのバインディングを使えるようにする |
| `worker.ts` | OpenNext の Worker をそのまま使い、ページごとの CSP nonce の処理だけを足す（中身は `securityHeaders.ts`。§15.1）。OpenNext が使う Durable Object のクラス（`DOQueueHandler` / `DOShardedTagCache` / `BucketCachePurge`）もそのまま export する（しないとデプロイが失敗する） |
| `env.d.ts` | `CloudflareEnv` は `DB: D1Database` だけ。`TOKEN_ENCRYPTION_KEY` などのシークレットは `process.env` から読む（OpenNext がリクエストのたびに入れる） |
| `types/next-auth.d.ts` | `Session` に `accessToken?` と `error?`（リフレッシュトークンが失効したとき `"RefreshAccessTokenError"`）を足す |
| `migrations/` | 連番で足す（適用済みは書き換えない。§6.2）。中身は `chat_configs`（§8.3）と `linked_accounts`（§8.4）の作成・変更と、`0003` の古い形式のデータの削除（§6.1。先頭の比較は `LIKE` でなく `substr` で行う。`LIKE` は大文字小文字を区別しないため。新しく作る D1 では何も消さない） |
| `.github/workflows/deploy-worker.yml` | 流れは §6。`main` への push で、Worker に関係するファイル（`app/**` `public/**` `migrations/**` `auth.ts` `worker.ts` `env.d.ts` `next.config.ts` `open-next.config.ts` `postcss.config.mjs` `tsconfig.json` `eslint.config.mjs` `wrangler.json` `package.json` `package-lock.json` `script/ci/**` とこのファイル）が変わったときだけ動く。手動実行（`workflow_dispatch`）もできる。権限は `contents: read`。`concurrency: deploy-worker`（取り消さずに順番待ち）、20分で打ち切り。ロールバックは、デプロイが成功したあとにヘルスチェックが失敗したときだけ |
| `script/ci/` | `retry.sh`（引数のコマンドを最大3回。失敗したら20秒・40秒待つ。`npm ci`・マイグレーション・デプロイ・ロールバックに使う）と `health-check.sh`（デプロイ後の動作確認。中身は §6。CSP の確かめは `check-csp.mjs <URL>`〔ローカルでも使える〕。URL は `HEALTH_CHECK_URL` で変えられる。最大3回、10秒・20秒の間を空けて試す） |
| `script/build-static-root.mjs` | トップページを静的アセット（`.open-next/assets/index.html`）にし、ハッシュの CSP とセキュリティヘッダーを `_headers` に書く（§15.1。`npm run cf-build` の中で実行） |
| `app/globals.css` | デザイントークン（§14.1）と、`@media (any-pointer: coarse)` で `input` / `textarea` / `select` の文字を16pxにする指定（iOS Safari が16px未満の入力欄で画面を拡大するのを防ぐ。`@layer` の外に置くので Tailwind の `text-sm` などより強い。PC〔マウス〕の見た目は変えない） |
| `app/layout.tsx` | `lang="ja"`。描き方はページごとに決める（`force-dynamic` は置かない）。トップページ（`app/page.tsx`）は `force-static` でビルド時に描いて静的アセットとして配り、CSP はハッシュ。`/privacy` などは各ページの `force-dynamic` で毎回サーバーで描き、CSP は nonce（§15.1） |
| `app/api/auth/[...nextauth]/route.ts` / `app/lib/publicSession.ts` | `/api/auth/session` の応答から `accessToken` / `refreshToken` / `expiresAt` を取り除く（§7.2）。Set-Cookie はそのまま通し、中身を作り直すので `content-length` は消す |

---

## 5. ディレクトリ構成

```
Re-Mail/
├── app/
│   ├── api/            # NextAuth・accounts・avatar・config・emails のルート（§9）
│   ├── components/     # ChatList・Composer・ComposeEditor・Modals・TalkView・ui・kit（内製部品。§14.1）と modals/（§14）
│   ├── hooks/          # useMailApp と役割ごとのフック（§13）
│   ├── lib/            # React に依存しない純粋関数（ほぼすべてにテストあり。§12）
│   ├── types/          # mail.ts（設定の型。§8.6）・email.ts（§12.5）
│   ├── privacy/        # プライバシーポリシー（/privacy。お問い合わせ先は contact.ts の定数）
│   └── page.tsx ほか   # トップページ（page.tsx はビルド時に描く静的な入口、中身は HomePage.tsx）・layout・globals.css・エラー画面
├── migrations/         # D1 のスキーマ（連番。適用済みのファイルは書き換えない）
├── script/ci/          # retry.sh / health-check.sh（§4・§6）
├── docs/claude/        # 作業の種類ごとの決まり（d1・code・editor-security・secrets-deploy・browser）
├── .github/workflows/deploy-worker.yml
├── .claude/settings.json  # Claude Code に読ませないファイル（生成物・鍵など）
├── auth.ts / worker.ts / env.d.ts
├── types/              # next-auth.d.ts（§4）
├── next.config.ts / open-next.config.ts / wrangler.json などの設定ファイル（§4）
├── public/             # create-next-app 既定の SVG（使っていない）
├── CLAUDE.md           # Claude Code 向けの作業ルール（短い版。詳しくは docs/claude/）
└── README.md / package.json / package-lock.json
```

右クリックの専用メニューは**無い**（PC は段階5で検討）。チャット一覧の行は、長押しで下からのメニュー（`ChatList.tsx`。選択モードのアクションバーと同じ操作を1件に。「選択」で選択モードにも入れる）、横スワイプで行の操作（§14.3）。トークの吹き出しも、長押しで下からのメニュー、右スワイプで返信（§14.4）。複数をまとめて操作するときは**選択モード**（PC は行・メッセージのチェック、スマホは長押しのメニューの「選択」）に入り、アクションバー（`ui.tsx` の `ActionBar`）から操作する。

---

## 6. デプロイ（CI/CD）

`main` に push すると、GitHub Actions が次の順で実行する。Worker に関係するファイル（§4 の `paths`）が変わったときだけ動く。README など文書だけの変更では動かない。

1. `npm ci`（`retry.sh` で最大3回）→ `npm test` → `npm run lint` → `npx tsc --noEmit`
2. `npm run cf-build`（`opennextjs-cloudflare build` のあと、トップページを静的アセットにして `_headers` を作る `script/build-static-root.mjs`。§15.1）
3. シークレットの登録確認（`CLOUDFLARE_API_TOKEN` / `CLOUDFLARE_ACCOUNT_ID`）
4. **D1 マイグレーションを先に当てる**（`wrangler d1 migrations apply re-mail --remote`）。新しいコードが新しい列を使っても動くようにするため
5. `npx opennextjs-cloudflare deploy`
6. **ヘルスチェック**（`script/ci/health-check.sh`）：トップページが 200 を返すか、`/api/auth/providers` に `"google"` が出るか（シークレットがそろっているか）、CSP とスクリプトが合っているか（`script/ci/check-csp.mjs`：トップページは CSP のハッシュにページ内のインラインスクリプトすべてのハッシュがあり nonce・`'unsafe-inline'` が無いこと、`/privacy` は CSP に nonce があり、インラインスクリプトがすべて同じ nonce を持つこと）。合わないと画面は動かないのにページは 200 を返すので、ここで見つける
7. ヘルスチェックに失敗したら、**1つ前の版へ自動でロールバック**する（`wrangler rollback --yes`）。D1 のスキーマとデータは戻らない

デプロイは `concurrency: deploy-worker` で1つずつ順に動き、20分で打ち切られる。

### 6.1 データ移行は2段階で行う
ロールバックでコードだけが戻っても壊れないようにするため（ルール3-5）。
- **段階1**：新しい形式も古い形式も**読める**コードを出す。保存はまだ古い形式のまま。
- **段階2**：保存を新しい形式に切り替える。段階1のコードは新しい形式も読めるので、段階2から1つ戻しても壊れない。
- **終わったら**：古い形式のデータを migrations で消し、古い形式を読むコードを消す。段階2のコードは新しい形式だけの D1 でも動くので、「データの削除」と「コードの削除」は1回の push でよい（マイグレーションはデプロイより先に当たる）。
- **今の状態**：今のコードは今の形式だけを読み、鍵が無ければ平文で書かずに例外にする。古い形式のデータは `migrations/0003_drop_legacy_rows.sql` で削除済み（`chat_configs` はすべて、`linked_accounts` は今の形式でない行だけ。§4）。
- 今後また保存の形を変えるときは、この段階1・段階2で入れ、終わったら古い形式のデータと読むコードを消す。

### 6.2 スキーマ変更の決まり
- 新しいファイル（`0004_xxx.sql` …）を足す。適用済みのファイルは書き換えない。
- 非破壊にする：`DROP TABLE` は書かない。列は `ALTER TABLE ... ADD COLUMN` で足す。列やデータを消すときは、まず使わなくなるコードを出し、次の段階で消す。
- 本番の D1 の直接操作もできるが、スキーマ変更はふだん migrations を足して push し、Actions に当てさせる。

---

## 7. 認証と複数アカウント

### 7.1 考え方：ログインしているアカウントはすべて対等
- 複数の Google アカウントに**同時にログインでき、どれも対等な別々のアカウント**として扱う（ログインできた＝同じ人）。**画面に「連携」「メインアカウント」のような区別を出さない。**
- メールの表示はまとめて出すが、チャット・設定・フィルターはアカウントごとに分ける（§7.5・§8.3）。設定はそのアカウント自身の置き場所（D1 の `user_email` がそのアカウント）に保存するので、どのアカウントで直接ログインしても同じ設定で使える。
- 内部では、**ログインのセッション（NextAuth の JWT Cookie）を持つアカウントが1つ**あり、ほかのアカウントは D1 の `linked_accounts` にそのアカウントの付属として付いている。コードの中では今も前者を「メイン」、後者を「連携アカウント」と呼ぶことがあるが、画面には出さない。
- Google に求める権限は `app/lib/googleScopes.ts` の `GOOGLE_OAUTH_SCOPE`（`openid email profile https://www.googleapis.com/auth/gmail.modify https://www.googleapis.com/auth/gmail.settings.basic`）の1か所だけに書き、最初のログインにも別のアカウントの追加にも同じものを使う。
  - `openid` / `email`：どのアカウントかを確かめる
  - `profile`：名前とプロフィール画像（画面に出すだけ。認証や照合には使わない）
  - `gmail.modify`：メールの読み取り・送信・ラベルの付け外し（**完全削除はできない**）・下書きの作成／更新／送信／削除／読み取り（`drafts.create` / `update` / `send` / `delete` / `get` / `list` はどれも `gmail.modify` で使える〔公式リファレンスの各メソッドの Authorization scopes で確認〕。下書きのために範囲を増やさない）
  - `gmail.settings.basic`：Gmail のフィルター（`users.settings.filters` の list / create / delete。§13.11。2026-12-13 に本人の承認を得て追加）と、設定画面の Gmail の設定（自動返信 `vacation`・言語 `language`・送信元の名前と署名 `sendAs` の patch・ブロック〔フィルター〕。2026-12-14。§9.9・§13.17）に使う。転送・POP・IMAP・委任は触らない（転送先の追加・委任は `gmail.settings.sharing` が要り、スコープを増やさないため）。
  - **追加より前に同意したアカウント**はこの権限を持たない。**一覧の取得（`filters.list`）は以前の `gmail.modify` でも通る**ので、同意していないことは作成・削除（編集の削除も、チャットのアーカイブ・解除も）が `SCOPE_MISSING` で断られたときに分かる（Google の権限を前もって確かめる仕組みはサーバーに無く、確かめるために Google への呼び出しを増やさない）。断られたアカウントは、ページを読み直すまで**フィルターの画面・アーカイブリストの「チャット」タブの上**に「フィルターの権限に同意していません」と「再ログイン」を出し（一覧はそのまま見せる。`FilterAccessNotice`。ログインのセッションのアカウントは `signIn("google")`〔`login_hint` 付き〕、ほかのアカウントは `/api/accounts/connect`）、メールの読み書き・送信などほかの機能は今までどおり動く（Gmail は権限不足を 403 で返すので、サーバーは `403 SCOPE_MISSING` にして、ログアウトの判定には使わない）。

### 7.2 最初のログイン（`auth.ts`）
- Google でログインする。`prompt=consent` と `access_type=offline` でリフレッシュトークンを取る。
- セッションは JWT で、400日保持し、1日ごとに延長する。アクセストークン・期限・リフレッシュトークンは NextAuth の**暗号化された JWT Cookie** に入り、サーバー側には保存しない。
- `jwt` コールバックでは、期限まで60秒より余裕があればそのまま返し、そうでなければ `getValidAccessToken` でリフレッシュする。`invalid_grant` / `invalid_client`（恒久的な失効）のときだけ `error: "RefreshAccessTokenError"` を付けて再ログインさせ、それ以外の失敗（一時的なもの）は元のトークンのまま返す。
- **ブラウザに返すセッション（`/api/auth/session`）からは `accessToken` / `refreshToken` / `expiresAt` を取り除く**（`publicSession.ts`）。ページ上で万一スクリプトが動いても、Gmail の鍵を持ち出せないようにするため。API ルートは `auth()` で中身ごと使える。
- **メールの取得が 401 / 403 になっても、すぐにはログアウトしない。** まずセッションを取り直し、`RefreshAccessTokenError` が付いている・ユーザーがいないなど、ログインが本当に無効なときだけログアウトする。トークン更新の一時的な失敗で勝手にログアウトされ、下書きまで消える事故が実機で起きたため。
- ログイン画面の文言は「Googleでログインして始める」。`signIn("google")` を呼ぶ。

### 7.3 別のアカウントでもログインする（`/api/accounts/connect`）
- NextAuth とは別系統の OAuth。1つのエンドポイントが「Google へのリダイレクト」と「コールバックでのトークン交換」を兼ねる。ログインしていなければ `/` に戻す。
  1. `code` が無いリクエスト：ランダムな `state` を作り、Cookie `remail_link_state`（httpOnly・secure・SameSite=Lax・有効600秒・path はこのエンドポイント）に入れて、`https://accounts.google.com/o/oauth2/v2/auth` へリダイレクトする。パラメータは `scope=GOOGLE_OAUTH_SCOPE`、`access_type=offline`、`prompt=consent select_account`（リフレッシュトークンを毎回確実に受け取るため）、`redirect_uri=<origin>/api/accounts/connect`。
  2. コールバック：`state` を Cookie と照らし合わせる（合わなければ `/?accountLinkError=state_mismatch`）。`code` をトークンに替え、`https://www.googleapis.com/oauth2/v2/userinfo` でアドレス・名前・画像を取る。リフレッシュトークンが無ければ `/?accountLinkError=no_refresh_token`、そのほかの失敗は `/?accountLinkError=1`。成功したら `saveLinkedAccount` で保存して `/?accountLinked=<アドレス>` へ戻す。
  3. 画面は `accountLinked` / `accountLinkError` を読み取ってトーストを出し、URL からパラメータを消す。
- トークンは D1 の `linked_accounts` に**暗号化して**（`encv1:`）保存する。暗号化 Cookie に移す案は**見送った**（理由は §19）。
- 行のキーにしている自分のアドレス（`user_email`・`account_email`）は `a1:`＋HMAC に置き換える。そのアカウントの元のアドレス（`account_enc`）・表示名（`name`）・プロフィール画像の URL（`picture`）は暗号化して持つ。名前が取れなかったときは、アドレスを名前の代わりにしない（画面にアドレスが2回出るため。名前なしとして扱う）。
- リフレッシュトークンが失効したら（`invalid_grant` / `invalid_client`）`needs_reauth=1` を立てる。画面にはトーストで「ログインが切れた」ことと再ログインの方法を伝え、アカウントの一覧に「再ログインが必要」と出す。ほかのアカウントは動き続ける（ルール3-3）。リフレッシュに成功したら `needs_reauth=0` に戻す。
- Google がリフレッシュトークンを新しくした（ローテーションした）場合は、新しいものを必ず書き戻す。暗号化の鍵が無いときは 401（再ログイン）ではなく 500 を返す（再ログインでは直らないため）。

### 7.4 アカウントを1つだけログアウトする（`logoutAccount`）
アカウントの一覧（`account_menu`）で、アカウントごとに「ログアウト」できる。確認の文言は「このアカウントだけログアウトします。ほかのアカウントはそのまま使えます。このアカウントの設定は残り、もう一度ログインすれば元どおりに使えます」。「すべてのアカウントからログアウト」もある。
- **セッションを持たないアカウント**：`DELETE /api/accounts?account_email=` で `linked_accounts` の行を消し、画面からそのアカウントのメール・チャットを取り除き、`clearAccountDeviceData` で端末のそのアカウントの分を消す。トースト「〇〇 からログアウトしました」。
- **セッションを持つアカウント**：ほかのアカウント（再ログインが要らないもの）の1つにセッションを引き継ぐ。
  1. 画面が `useSession().update({ switchTo: <引き継ぐアカウント> })` を呼ぶ。
  2. `auth.ts` の `jwt` コールバック（`trigger === "update"`）が `promoteLinkedAccount(db, 今のアカウント, 引き継ぐアカウント)` を呼ぶ。引き継げるのは**今のアカウントの `linked_accounts` に付いているアカウントだけ**（ほかの人のアカウントにはなれない）。再ログインが必要なら何も変えない。
  3. `promoteLinkedAccount` は、引き継ぐアカウントのトークン・名前・画像を復号して返し、今のアカウントに付いていたほかのアカウントの行を引き継ぐアカウントに付け替え（暗号化した値はそのまま写す）、**今のアカウントの行をすべて消す**（ログアウトしたアカウントのトークンを残さない）。写すのと消すのは同じ `db.batch` で行う。
  4. JWT を引き継いだアカウントのものに置き換える（`sub` / `email` / `name` / `picture` / トークン。保存されたアクセストークンが無ければ `expiresAt: 0` にして次の通信ですぐ取り直させる）。
  5. 画面は、セッションのアドレスが引き継ぐアカウントになったことを確かめてから、ログアウトしたアカウントの端末のデータを `clearAccountDeviceData` で消し、`remail_device_owner` を引き継いだアカウントにし、開いていたチャットとスクロール位置を消して再読み込みする。失敗したら「ログアウトできませんでした。通信状況を確認して、もう一度お試しください。」と伝え、何も変えない。
- ほかに使えるアカウントが無ければ、すべてログアウトする（`clearDeviceData` → `signOut`）。
- ログアウトしても、そのアカウントの `chat_configs`（設定）は残す。もう一度ログインすれば元どおりに使える。

### 7.5 チャットの分け方（設計判断）
- **チャットはアカウントごとに完全に分ける。** 同じ相手でも、アカウントが違えば別のチャットにする。仕事用と個人用の文脈が混ざったり、送信元を取り違えたり（＝ビジネス上の事故）するのを避けるため。
- 画面で使うキー（roomKey）は「アカウントのアドレス ＋ `\u0000` ＋ ローカルキー」の複合キー。ローカルキーは、相手の表示名（無ければアドレス）、`group:xxxx`、`filter:xxxx`、メッセージ単位の設定なら Gmail のメッセージ ID。**主アドレス以外の自分のアドレスのチャットは、ローカルキーの前に「自分のアドレス（小文字）＋ `\u0001`」を付ける**（§7.7。roomKey は「アカウント＋自分のアドレス＋相手」になる）。組み立てと分解は必ず `roomKey.ts` を通す。型でも `LocalKey` と `RoomKeyStr` を分けている。**D1 の `chat_id` はローカルキー、画面の state は複合キー**、と使い分ける。
- チャット一覧は上の**タブ**（いちばん左の「すべて」と、アカウント＋自分のアドレス。§14.3）で分ける。「すべて」は全アカウント・全アドレスのチャットを出す。アカウント別・自分のアドレス別の表示チェックボックスは廃止した。
- **グループ・フィルターもアカウントごと。** フィルターは必ずどれか1つのアカウントのもの（`filterCriteria.accountEmail`）で、そのアカウントのメールにだけ効く。
- 返信は、開いているチャットのアカウント・自分のアドレスから送る。返信欄の上に「送信元」（アカウントのアイコン・名前と、`表示名 <アドレス>`。エイリアスなら「（アカウント） のエイリアス」。表示名がアカウントの名前と同じ〔主アドレス・プラスエイリアスなど〕なら名前は1回だけ）を出し、**差出人に使えるアドレスが全アカウントで2つ以上あるとき**（連携アカウントがある・エイリアスがある）は押せる（グループでは送信元は出すが切り替えはできない）。押すと `select_send_account` モーダルで全アカウントの差出人のアドレスから選べ、そのアカウント・アドレスで同じ相手とのチャット（無ければ新しいチャット）に切り替わる（§7.7・§13.8）。
- 新規作成とグループ作成ではアカウントではなく**差出人のアドレス**を選ぶ（アカウントはアドレスで決まる。§7.7）。転送は、元のメールを受け取ったアカウントから送る。

### 7.6 OAuth の「未確認のアプリ」の制約
公開ステータスは「本番」（審査は受けていない）。
- テストのときの「リフレッシュトークンが7日で失効する」制約は無い。トークンが切れても、§7.2・§7.3 の導線（再ログインのトースト）があるので、黙って壊れることはない。
- ログインのたびに「Google はこのアプリを確認していません」の警告が出る（「詳細」から進める）。
- 使える人は、警告が出たあとの新規ユーザーで**合計100人まで**。この上限はプロジェクトがある限り続き、リセットできない。開発用のアカウントも数に入る。
- 根本的な解決は OAuth 審査の通過（§18.4）。

### 7.7 自分のアドレスごとのチャット（sendAs・エイリアス・受信専用アドレス）
**単位**：設定とフィルターは**アカウント単位**、チャットと一覧の上のタブは**自分のアドレス単位**。フィルターには「受け取ったアドレス」の条件がある（指定なし＝そのアカウントの全アドレス）。IMAP・POP は扱わない。
- **自分のアドレスの一覧（`ownAddresses.ts` の `OwnAddressBook`）**：アカウントごとに `users.settings.sendAs.list`（`GET /api/emails?sendAs=1`。今の OAuth スコープ `gmail.modify` で呼べる。スコープは増やさない）で取る。主アドレスも含まれる。
  - 受信の判定には sendAs の**すべて**（確認待ちも含む。応答の `receiveAddresses`）を使う。差出人に使えるのは `verificationStatus === "accepted"` のものと主アドレスだけ（応答の `sendAs`。`book.sendable`）。
  - **受信専用・送信専用の区別は 2026-12-14 に無くした**（本人の指示）。画面には「受信専用」「受信のみ」を出さず、設定の「自分のアドレス」に主アドレス・sendAs・手で足したアドレスを同じ形で並べる（手で足したものだけ「削除」がある。説明書きは出さない）。手で足したアドレスもほかと同じ自分のアドレスで、そのチャットからも送れる。ただし Gmail の送信元（sendAs）に無いアドレスは From にできない（送信元の追加は `gmail.settings.sharing` が要り、スコープを増やさない）ので、送るときは今までどおり主アドレス（主アドレスのプラスエイリアスならそのアドレス）から送り、作成画面に実際の差出人を出す（絶対ルール2。`cannotSendFrom`）。以前に登録した受信専用アドレスは、そのまま手で足したアドレスとして読む（保存の名前 `receiveOnlyAddresses` は変えない。D1 の移行は要らない）。
  - 加えて**手で足すアドレス**（sendAs に無い、Email Routing などで転送されてくるアドレス。以前の受信専用アドレス）をアカウント設定 `receiveOnlyAddresses` に手で登録できる（設定 →アカウントのタブ →「自分のアドレス」。形式チェック `isValidOwnAddress`〔`ローカル部@ドメイン.トップレベル`、254文字まで、空白・`<>(),;:"` は不可〕、sendAs・主アドレス・登録済みと重複は不可、最大 `MAX_RECEIVE_ONLY_ADDRESSES = 20` 件。`checkReceiveOnlyAddress` が理由を返す）。保存は暗号化した D1 のアカウント設定（§8）。あとで sendAs に入ったアドレスは受信専用としては使わない（一覧から除く）。
  - 比較はすべて小文字にそろえた完全一致。sendAs の取得結果は**メモリにだけ持ち**、どこにも保存しない（`useSendAs.ts` の `ownBooks`）。取得に失敗したら主アドレス＋受信専用アドレスだけで動かす（画面を止めない・エラーにしない）。
  - エイリアスの扱い：プラスアドレス（`name+xxx@gmail.com`）や Workspace の別名は、sendAs に登録されていれば自動で自分のアドレスになり、チャットも分かれる（独自ドメインの別名など、Email Routing で主アドレスの受信箱に転送されて届くアドレスを sendAs にも登録してあれば、その別名あてのメールもその別名のチャットに入る。ただし sendAs のうちログインしているほかのアカウントの主アドレスは別の受信箱なので、そのアドレスあてのメールは主アドレスのチャットに入る。下の「メールがどの自分のアドレスのものか」の 1。2026-12-12）。sendAs に無いエイリアスは、受信専用アドレスとして登録したときだけ分かれる。どちらにも無いプラスアドレス宛てのメールは主アドレスのメールとして扱う（主アドレスのチャットに入る。プラスアドレスごとに自動でチャットを作らない）。
  - **主アドレスのプラスエイリアス**（主アドレスの @ の前に「+タグ」を付けたもの。タグは英数字と `. _ -`、ローカル部は64文字まで。`isPlusAliasOf`）は、受信専用アドレスとして登録してあれば**差出人に使える**（`book.sendable` に入る。sendAs に無くても From に書いて送る）。作成モーダルと送信元の切り替えの「＋ エイリアスを指定」で入力でき（`checkPlusAlias`：ログイン中のアカウント〔メイン＋連携〕の主アドレスのプラスエイリアスだけ受け付け、アカウントはアドレスから決まる。形が違えば理由を出す）、そのアドレスでチャットを開く・作るときに受信専用アドレスとして登録する（`registerPlusAlias`。もう自分のアドレスなら登録しない。上限で足せなければ伝えて開かない）。タブにも出て、返信もそのチャットに入る。そのアドレスから送ったメールも、From が受信専用アドレス（自分のアドレス）なのでそのチャットに入る（一覧の検索式には `in:sent` も入れている。`from:me` はこのアドレスから送ったメールに一致しないため。§13.2）。送信先の追加・転送では指定できない。
- **自分のメールか（`isMineEmail`）**：主アドレスだけでなく、そのアカウントの自分のアドレスすべて（`ownAddressesFor(account)` = 主アドレス・sendAs・受信専用アドレス）で判定する（チャットの見出し・返信元の候補・フィルター・グルーピング）。ただし**返信の宛先から除く「自分」**（全員に返信・Reply-To・受け取った欄の表示）は純正 Gmail と同じく sendAs だけ（`myAddressesFor`。受信専用アドレスは Gmail が知らないため）。
- **メールがどの自分のアドレスのものか（`resolveOwnAddress` / `assignOwnAddresses`）**：
  1. 受け取ったメール：To → Cc → Delivered-To（`Email.deliveredTo`。`messageParse.ts` が Delivered-To ヘッダーを上から5つまでカンマでつなぐ）の順に見て、最初に出てくる**このアカウントに届くアドレス**（`receivingAddresses`：主アドレス・受信専用アドレス・**sendAs のうちログインしているほかのアカウントの主アドレスでないもの**〔独自ドメインの別名・プラスエイリアスなど。`book.linked` に連携アカウントの主アドレスを持つ〕。グループの参加者から除く自分〔`participantSelfAddresses`〕・自分のメール判定〔`isOwnMail`〕・チャットのアーカイブ判定・フィルターの受け取ったアドレスも同じ決まり）。無ければ主アドレス。自分の複数のアドレスに同時に届いたメールも、この順で最初の1つにだけ入れる（二重に出さない）。ログインしているほかのアカウントの主アドレス（sendAs に入れてあっても別の受信箱）は選ばない。sendAs 全体から選んでいたため、sendAs にほかのアカウントを入れたアカウントで、To「ほかのアカウント, 主アドレス」で届いたメールがほかのアカウントのタブに入っていた（2026-12-11）。そのあと、プラスエイリアスでない sendAs をすべて除いたため、独自ドメインの別名あて（Email Routing で転送）のメールまで主アドレスのタブに入っていたので、除くのは連携アカウントの主アドレスだけにした（2026-12-12）。**連携アカウントの一覧を読み終えるまで**（起動直後・`/api/accounts` が読めなかったとき。`book.linked` が `null`）は、判断できないので主アドレスのプラスエイリアス以外の sendAs を入れない（誤って相手のタブに入れない。読み終えると別名のタブに振り分け直される）。
  2. 送ったメール・下書き：From。From が一覧に無ければ主アドレス。
  3. 例外：送ったメールの From が主アドレスで、同じスレッド（`threadId`）の受け取ったメールが受信専用アドレスに振り分けられているときは、その受信専用アドレスに入れる（受信専用アドレスのチャットから主アドレスで返信した分がチャットから消えないように）。
- **チャット（roomKey）**：ローカルキーは `localKeyFor(相手, 自分のアドレス, アカウント)`。主アドレスのチャットは相手だけ（今までと同じキー。ピン留め・名前変更などの設定がそのまま残る）、ほかのアドレスは `自分のアドレス + "\u0001" + 相手`。`decodeRoomKey` は `{ accountEmail, localKey, ownAddress, partnerKey }` を返す。**D1 の `chat_id`・`senderRoom`・ピン留めの `roomId` は `localKey`（自分のアドレス入り）、相手の名前で Gmail を検索する・画面に出すときは `partnerKey`**（`fetchChatCrossbox` は中で `splitLocalKey` して相手の部分で検索する）。`encodeRoomKey(account, localKey, ownAddress?)` は、自分のアドレスが主アドレス・空ならそのまま、localKey に既に自分のアドレスが入っていればそのまま。以前の形のキーに結びついたデータ（主アドレス以外のアドレス宛てで、今まで主アドレスのチャットにあったもの）は移さない。
  - グルーピングは `groupEmailsByOwnAddress(emails, account, book, chatConfigs)`：メールごとに自分のアドレスを決めて分け、自分のアドレスごとに `groupEmailsByRoom`（§12.1 の規則そのまま）をかけ、ローカルキーに自分のアドレスを入れて返す。設定（グループなど）はそのアドレスの中だけで使う。`senderRoom` 付きのメールは `senderRoom` のアドレスに入れる。同じ相手でも自分のアドレスが違えば別のチャット。
  - 通常のグループもどれか1つの自分のアドレスに属する（作成時に差出人で選ぶ。未指定なら、選んだ既存チャットがみな同じアドレスならそれ、違えば主アドレス）。`groupMembers` は同じアドレスの中の相手（partnerKey）。自動で作るグループ（§12.1 の 5）も自分のアドレスごと（ローカルキーは `自分のアドレス + "\u0001" + auto:…`）。
  - アカウントに自分のアドレスが2つ以上あるときだけ、チャット一覧とチャットの見出しに自分のアドレスを小さく出す。
  - **差出人はチャットのアドレスで固定**（`replyCompose.ts` の `chatSendAs`）：チャットの自分のアドレスが `sendAs`（確認済み）にあればそれ、主アドレスのプラスエイリアスならそのアドレス（sendAs が読めていなくても。署名は入れず、主アドレスの署名も流用しない。表示名はアカウントの名前、無ければ主アドレスの sendAs の表示名）、どちらでもなければ（受信専用・確認待ち）主アドレス。From には sendAs の `displayName` を付ける（`fromHeaderOf`）。主アドレスのチャットは Gmail の既定（`isDefault`）ではなく主アドレスから送る。受信専用アドレスのチャットでは、入力欄に「このアドレス（〇〇）からは送信できないため、（主アドレス）から送信されます」と出す（`getSendFrom().cannotSendFrom`。送信元の設定を読めるまでは出さない）。
  - **差出人の選択肢**（`senderChoices`）：全アカウント（メイン→連携アカウントの順）の差出人に使えるアドレス（主アドレス → 確認済みの sendAs → 登録したプラスエイリアス）を1列に並べる。同じアドレスは1つだけで、ほかの連携アカウントの主アドレスが sendAs にあるときは、エイリアスとしては出さず、そのアカウントの主アドレスとして出す（連携していない sendAs の別名は今までどおりエイリアス。先に出たエイリアス側が残り、あとのアカウントの主アドレス側が落ちていた。2026-12-11。アドレスタブは変えず、エイリアスのタブとアカウント本体のタブが並ぶ。そのエイリアスのタブから作成を開いたときの差出人の初期値は、そのアカウントの主アドレス）。sendAs をまだ読めていないアカウントは、作成モーダル・送信元の切り替えを開いたときに読みにいき（`ensureSendAs`）、読めるまでは主アドレス（と登録したプラスエイリアス）だけを出す。読み込みの状態（`sendAsLoadStatus`：読めたアカウント以外は、読めなかったもの〔読めるまで残す。取り直しの間も「読み込み中」に戻さない〕と再ログインが必要なもの〔読みにいく前から〕が「読めなかった」、ほかは「読み込み中」）を両方の画面に出し、読み込み中は「エイリアス（送信元のアドレス）を読み込み中...」と出して「＋ エイリアスを指定」を押せなくする。作成では、タブのアカウントを読み込み中のあいだは差出人の初期値が決まらないので、自分で差出人を選ぶまで「チャットを作成する」に進めない。読めなかった（`getSendAs` が `null`）ときは「…のエイリアスを読み込めませんでした」と「もう一度読み込む」（押したときだけ読む）を出し、主アドレスと手での指定で進める（そのまま送ると、今までどおり送る前に「署名なし・既定のアドレスで送る」かを確かめる）。読み込みの API は増やさず、`getSendAs` の結果を見るだけ（送信のときに読めた分も選択肢に足す）。再読み込み直後に開くと、登録済みのエイリアスが選択肢に無いのに手で指定でき、読み込みに失敗していた間に送ると確認が出ていた（2026-12-11）。ログインが切れた連携アカウントを「読み込み中」に数え、取り直すたびに「読み込み中」へ戻していたため、ほかのアカウントのエイリアスが揃っても「読み込み中」が消えず「＋ エイリアスを指定」を押せなかった（2026-12-11）。
  - 新しいチャット・グループの作成（「作成」モーダル）では、アカウントの選択は無く、「差出人」を1つ選ぶ（アカウントは選んだアドレスで決まる）。初期値は、選んでいるタブのアドレス（「すべて」タブなら右隣＝先頭のアドレスのタブ）が差出人に使えるならそれ、そうでなければそのタブのアカウントの既定の差出人（sendAs の `isDefault`。無ければ主アドレス。`initialSender`）。候補は選んだアドレスのアカウント・自分のアドレスのチャットだけに絞り、新しい宛先・グループもそのアカウント・アドレスで作る。返信欄の送信元の切り替え（`switchSendAccount(アカウント, アドレス)`）では、選んだアドレスのチャットを開く（同じアカウントのエイリアスへも切り替えられる）。入力欄を持ってほかの相手に移るとき（`moveComposeTo`）は同じアドレスのチャットへ移る。
  - **下書き同期**：Gmail の下書きは From でチャットに振り分ける（`drafts.get?meta=1` の応答に `from` を足した。`draftOwnAddress`：From が主アドレス以外の自分のアドレスならそれ、そうでなく同じスレッドの受け取ったメールが受信専用アドレスのものならその受信専用アドレス、どちらでもなければ主アドレス）。Re:Mail の書きかけは、送信と同じ `prepareOutgoing` で組み立てるので、チャットのアドレスを From にして保存する。
  - **署名は今回変えていない**：今までどおり「差出人の sendAs の署名」を入力欄に入れ、差出人が変わったら署名の部分だけ入れ替える（書き換えていたら確かめる。Gmail から読み込んだ下書きの署名はそのまま）。差出人の決め方が上のとおりチャットのアドレスになったので、署名もそのアドレスの sendAs の署名になる（受信専用アドレスのチャットは主アドレスの署名）。
- **一覧の上のタブ**（§14.3。`accountTabs.ts`）：チェックボックスは廃止し、いちばん左の「すべて」（全アカウント・全アドレス。アドレスのタブが2つ以上のときだけ）と、アカウントと自分のアドレスを1列のタブに並べる。アドレスのタブの並びはアカウント（ログインした順）ごとに、主アドレス → そのアカウントのほかの自分のアドレス（`ownAddressList` の順。sendAs の別名・受信専用アドレス）。タブは「アカウント＋自分のアドレス」の組（`accountTabKey`。同じアドレスがほかのアカウントの sendAs にあっても混ざらない）。個人・グループのチャットは、そのチャットの「アカウント＋自分のアドレス」のタブだけに出す（そのアカウントにそのアドレスのタブが無い〔読めていない・無くなった〕チャットは、主アドレスのタブに出す。`roomTabKey`）。以前の共通設定 `accounts` / `ownAddresses` と端末の `remail_account_settings` / `remail_own_address_settings` は使わない（§8.7・§12）。
- **フィルター**：アカウント単位のまま。条件に「受け取ったアドレス」（`FilterCriteria.ownAddresses`。そのアカウントの自分のアドレスから複数選ぶ）を足した。指定なし（空・未指定）＝全アドレスで、既存のフィルターは今まで通り動く。メールの自分のアドレス（上の決め方）がどれかに一致したときだけ一致する（`matchesOwnAddressCondition`。プラスエイリアスでない sendAs の別名を選んだときは、受け取ったメールの自分のアドレスにならないので、その別名から送ったメールにだけ一致する）。指定したアドレスが Gmail 側で消えた・受信専用から外れたときは、エラーにせず編集画面に「（アドレス）（見つからないアドレス）」と出し（`missingOwnAddresses`。押すと条件から外す）、そのアドレスには効かないままにする（指定がすべて見つからないアドレスなら、どのメールにも一致しない）。自分のアドレスが2つ以上あるアカウント（か、もう指定してあるフィルター）だけ、この条件の欄を出す。選択肢はそのアカウントの自分のアドレス（主アドレス・sendAs の別名・受信専用アドレス）。sendAs をまだ読めていないアカウントでは、フィルターツールを開いたとき・対象のアカウントを切り替えたときに読みにいき（`ensureSendAs`。取得のキャッシュがあれば API は呼ばない）、読めたら別名を選択肢に足す。

---

## 8. データの置き場所と形式

### 8.1 置き場所の一覧

| 置き場所 | 置くもの | 置かないもの |
| --- | --- | --- |
| Gmail | メールの正本（すべて） | — |
| NextAuth の JWT Cookie（暗号化） | セッションを持つアカウントのアクセストークン・期限・リフレッシュトークン | — |
| D1 `chat_configs` | 利用者が Re:Mail で行った設定（チャットのピン留め・名前変更・グループ・フィルター）・共通設定（追加したタブを含む）・アカウント設定。どれもそのアカウント自身の置き場所に置く（§8.3.1） | メールの本文・件名・添付・HTML。平文のアドレス・名前・キーワード |
| D1 `linked_accounts` | セッションを持たないアカウントの暗号化したトークン、暗号化したアドレス・表示名・画像 URL | 平文のトークン・アドレス |
| ログ | 処理名・ステータス・理由コード・メッセージ ID／スレッド ID・件数・所要時間 | 上記以外のすべて |
| 端末（IndexedDB / localStorage） | 画面の状態・下書き・キャッシュ（アカウント別） | 設定（D1 に置く） |
| R2 / KV | **使わない** | — |

### 8.2 D1 の値の形

| 値 | D1 での形 |
| --- | --- |
| 自分のアドレス（`user_email`・`account_email`） | `a1:` ＋ HMAC（元に戻せない）。`trim().toLowerCase()` してから `"addr:" + アドレス` を HMAC する |
| 相手の名前・アドレス・メッセージ ID（`chat_id`） | `h1:` ＋ HMAC(`chat_id`) |
| 元の chat_id・設定の中身・元の account_email | 封筒 JSON `{"c": 元のchat_id, "n": 元のcustom_name, "a": 元のaccount_email}` を AES-256-GCM で暗号化して `custom_name` 列に入れる |
| 共通設定・アカウント設定（`__GLOBAL_SETTINGS__` / `__ACCOUNT_SETTINGS__` 行） | 設定の JSON をまるごと AES-256-GCM で暗号化（中身は §12.3 の `syncedSettings.ts`。廃止した場所のチェックボックスと表示チェックボックス `accounts` / `ownAddresses` の値は、残っていても読まずに捨て、次に保存したときに消える） |
| `linked_accounts` のアカウントの元のアドレス・表示名・画像 URL | AES-256-GCM（`encv1:`） |
| OAuth トークン | AES-256-GCM（`encv1:`） |
| フラグ（`is_pinned`・`is_hidden`・`hidden_at_date`・`unhide_on_new`・`needs_reauth`・`expires_at`・`created_at`） | 平文（個人情報を含まない）。`is_hidden`・`hidden_at_date`・`unhide_on_new` は非表示の廃止（2026-12-10）で使っていない（§8.3） |

- **暗号文の形**：`encv1:` ＋ base64(IV 12バイト) ＋ `:` ＋ base64(暗号文＋タグ)。鍵は `TOKEN_ENCRYPTION_KEY`（base64 の32バイト）を AES-GCM の raw 鍵として読み込む。
- **HMAC**：`TOKEN_ENCRYPTION_KEY` を HKDF（SHA-256、salt は空、info は `remail-chat-id-hmac-v1`）にかけて HMAC-SHA256 の鍵を派生させる。出力は base64url（`+`→`-`、`/`→`_`、末尾の `=` を除く。43文字）。
- **鍵が設定されていなければ、暗号化・復号・HMAC のどれも例外にする**（`EncryptionKeyMissingError`）。API は 500 を返し、D1 には何も書かない。平文で保存する逃げ道は無い（ローカル開発でも `.dev.vars` に鍵を入れる。§3.5）。
- 復号できるのは `encv1:` で始まる値だけ。それ以外（以前の平文の値）は例外にする。
- **この節の形（接頭辞・IV の長さ・base64 の種類・HKDF の info・`addr:` の付け方・封筒の名前）は、1文字でも変えると既存の D1 のデータが読めなくなる**（HMAC の値が変わり、設定が見つからなくなる）。変えるときは新旧どちらの形も読めるようにし、既存の行を読めることをテストで確かめる。

### 8.3 `chat_configs`（主キー `user_email, account_email, chat_id`）
列：`user_email` / `account_email` / `chat_id` / `custom_name` / `is_pinned` / `is_hidden` / `hidden_at_date` / `unhide_on_new`（`migrations/0001_initial.sql`）。
- **非表示は廃止した（2026-12-10）**。`is_hidden`・`hidden_at_date`・`unhide_on_new` の列は消さずに残す（適用済みの migration を変えない・`DROP` しない）が、画面は読まず、保存（`saveConfig`）は必ず `0` / `NULL` / `0` を書く。前に非表示にしていたチャット・メールは、変換せずにすべて表示に戻る（Gmail は変えない）。`custom_name` の JSON に残っている `groupHiddenMembers`・`filterHideOriginal` も読まない。

- `account_email = ""` の行は予約行。`chat_id` が `__GLOBAL_SETTINGS__`（共通設定）・`__ACCOUNT_SETTINGS__`（アカウント設定）。予約行は `chat_id` を HMAC にせず、中身をまるごと暗号化する。
- **`custom_name` の中身（復号したあと）**：
  - ただの文字列なら、チャットの表示名（名前変更）。手動のグループは JSON で、作成時の名前を `createdName` に別に持つ（名前変更は `name` だけを上書きするので、リセットで作成時の名前に戻せる）。
  - `{` で始まれば JSON。チャット単位なら `ChatConfig`（§8.6）の一部。グループのメンバー・継続フィルターの条件などがここに入る（保存する形は `configName.ts`）。
  - 以前のメッセージ単位の設定（メッセージのピン留め。`chat_id` を Gmail のメッセージ ID にした行で、JSON に `roomId`〔複合キー〕を持つ）は、**2026-12-13 に廃止し、Gmail のスターに一本化した**（§13.10）。読み込み時にその行（`roomId` を持つ行）を画面には入れず、ピン留めが付いていた分は Gmail にスターを付け（`markStar`）、**付けられた分だけ**行を D1 から消す（失敗した分・通信できなかった分は行を残して次の読み込みで試す。Gmail に無いメール〔404・400〕は付けようがないので行だけ消す）。ピン留めが付いていない行は消すだけ。移したあと、メッセージのピン留めは D1 に保存しない（`updateMessageConfig` は無い）。
  - ピン留めは `is_pinned` の列だけで、メールの ID も中身も持たない（以前の永続読み込みの `forceFetch`・`ids` は 2026-12-11 に廃止。残っていても読まず、次に保存したときに消える）。保存の前に必ず `stripMailBodies`（`configStore.ts`）を通し、メール本体（`data`）が送られてきても書かない。
- **読み込み（`openConfigs(db, アカウント)`）**：`user_email` が `a1:`（そのアカウント）の行を読み、封筒を開けて元の形に戻す。`h1:` でない行・復号できない行・封筒にアカウント（`a`）が無い行は、ログ（`config.openRow`）を出して返さない（ほかの行の表示は止めない）。
- **保存（`saveConfig`）**：`a1:` のキー・`h1:` の chat_id・暗号化した封筒で UPSERT する。
- **削除（`deleteConfig`）**：`a1:` のキーと `h1:` の chat_id で消す。
- **予約行の読み書き（`readReservedRow` / `writeReservedRow`）**：中身はまるごと暗号化して書く。読むときは `encv1:` の値だけを復号し、読めなければ空の設定として扱う。
- 壊れた設定（例：壊れたフィルター定義）が1つあっても、その条件は「一致しない」扱いにして画面全体を落とさない（ルール3-3）。

#### 8.3.1 アカウントごとの置き場所（`openSessionConfigs` / `saveSessionConfig`）
設定は**そのアカウント自身の置き場所**（`user_email` = そのアカウント）に保存する。こうすると、ほかのアカウントの付属として使っていたアカウントで直接ログインしても、同じ設定がそのまま使える。

| 設定 | 置き場所 |
| --- | --- |
| チャットの設定（ピン留め・名前変更）・グループ・フィルター | そのチャットのアカウントの置き場所（`account_email` も同じアカウント） |
| アカウント設定（`__ACCOUNT_SETTINGS__`） | そのアカウントの置き場所 |
| 共通設定（`__GLOBAL_SETTINGS__`） | ログインしている**全アカウント**の置き場所に同じものを書く。読むときは `updatedAt` が一番新しいものを使う（同じならセッションを持つアカウントの分）。あとから足したアカウントにも写す |

- 「ログインしているアカウント」は、セッションのアカウントと、その `linked_accounts` に付いているアカウント（`sessionAccountList`）。API はリクエストのたびに `listLinkedAccountEmails` でこれを求める（アドレスの列だけを読んで復号する。表示名・画像は復号せず、行の書き直しもしない）。
- **読み込み（`openSessionConfigs(db, セッションのアカウント, 付いているアカウント)`）**：全アカウントの置き場所を `openConfigs` で読み、次のようにまとめる。
  - チャットの設定は、**その置き場所のアカウントのものだけ**を返す（ある置き場所に別のアカウントの行があっても返さない。アカウントを取り違えない）。
  - 共通設定の写しのうち `updatedAt` が一番新しいものを使い、違う写し・無い写しを書き直す（あとから足したアカウントにも写す）。書き直しは失敗しても読み込みを止めない（次に読んだときにまた試す）。
  - アカウント設定は、そのアカウントの置き場所のもの（無ければ空）。
  - 応答は、共通設定の行（1行にまとめて復号した JSON。共通設定が無ければ出さない）とチャットの設定の一覧、それにアカウントごとのアカウント設定。
- **保存（`saveSessionConfig`）**：そのチャット（フィルター）のアカウントの置き場所に書く。フィルターもアカウントごとなので、全アカウントに書く設定は無い。**ログインしていないアカウントのものは書かない**（`UnknownAccountError`。API は 400）。
- **削除（`deleteSessionConfig`）**：そのアカウントの置き場所から消す。ログインしていないアカウントのものは 400。
- **共通設定の保存（`saveCommonSettings`）**：全アカウントの写しのうち一番新しいものに、変えた値を重ね、`updatedAt` を今の時刻にして、全アカウントの置き場所に書く。
- **アカウント設定の保存（`saveAccountSettings`）**：そのアカウントの置き場所の `__ACCOUNT_SETTINGS__` に、`sanitizeAccountSettings` を通した値を重ねて書く。

### 8.4 `linked_accounts`（主キー `user_email, account_email`）
列：`user_email` / `account_email` / `account_enc`（0002 で追加）/ `refresh_token` / `access_token` / `expires_at`（ミリ秒）/ `created_at`（ISO）/ `needs_reauth` / `name` / `picture`。

- 読み書きは必ず `linkedAccountsStore.ts` を通す。今の形式（`user_email`・`account_email` が `a1:`、`account_enc`・`refresh_token` が `encv1:`、`access_token`・`name`・`picture` は NULL か `encv1:`）だけを読む。
  - `findLinkedAccount`：`a1:` のキーで1行を探す。返した行のキーのまま更新する。
  - `listLinkedAccounts`：画面用にアドレス・名前・画像を復号して返す。開けない行はログを出して飛ばす（ほかのアカウントは使える）。
  - `saveLinkedAccount`：INSERT（衝突時は UPDATE）する。トークン・アドレス・名前・画像はすべて暗号化する。
  - `deleteLinkedAccount`：`a1:` のキーで消す。
  - `promoteLinkedAccount(db, from, to)`：セッションを持つアカウント（from）だけをログアウトし、to に引き継ぐ（§7.4）。to が from に付いていない・再ログインが必要なら `null`（何も変えない）。
  - `listLinkedAccountEmails`：設定の読み書きのたびに使う、アドレスだけの一覧（`account_enc` だけを復号する）。

### 8.4.1 新着通知の表（`migrations/0004_push_notifications.sql`。§13.16）
アドレス・プッシュの受け口・トークンは平文で置かない（キーは `hmacId`、中身は `encryptSecret`）。メールの中身・差出人・件名は置かない。
| 表 | 列 | 中身 |
| --- | --- | --- |
| `push_subscriptions` | `sub_key`（受け口の HMAC）・`owner_key`（登録したログインのアカウントの HMAC）・`endpoint_enc`（受け口を暗号化）・`updated_at` | 端末（ブラウザ）ごとのプッシュの登録 |
| `push_targets` | `sub_key`・`account_key`（アカウントのアドレスの HMAC）・`account_enc`（アドレスを暗号化） | その端末で通知するアカウント |
| `gmail_watches` | `account_key`・`account_enc`・`refresh_enc`（そのアカウントのリフレッシュトークンを暗号化。watch の更新だけに使う）・`expiration`・`last_push`・`updated_at` | 通知する端末があるアカウントの Gmail watch |

### 8.5 鍵の扱い
- 鍵は **`TOKEN_ENCRYPTION_KEY` の1本だけ**。HMAC の鍵はそこから HKDF で用途別に派生させる（シークレットを増やさないため）。
- **この鍵を変える・消す・失くすと、トークンだけでなく D1 の設定もすべて読めなくなる**（HMAC のキーも作り直せない）。鍵を更新するときは、新旧どちらでも読める期間を作る。値に鍵の版を埋め込んであるので（`encv1:` → `encv2:`、`a1:` / `h1:` の数字）、それを使う。
- 鍵の控えは、開発者がリポジトリ・Cloudflare・GitHub の外に保管している。**Claude は鍵の値を見ない・書かない・保管場所を聞き出さない。**

### 8.6 設定の型（`app/types/mail.ts`）
`ChatConfig`（チャット単位）・`SelectionMode`・`ModalState`。`custom_name` の JSON はこの名前で保存するので、名前を変えると既存の設定が読めなくなる。要点：
- `ChatConfig`：`customName` / `createdName`（手動のグループの作成時の名前。名前変更のリセットで戻す先）/ `isPinned` / `isGroup` / `groupMembers`（ローカルキー）/ `groupMemberAddresses`（作成時に確定した実アドレス）/ `autoGroup`（自動で作ったグループを名前変更・ピン留めで保存したときの印。以前の `groupMode` は読まない）/ `filterCriteria`（以前の Re:Mail のフィルターの条件。**今は新しく書かない**。§13.11 の移行で Gmail のフィルターへ移せたら行を消す。Re:Mail では実行しない）/ `filterAction`（`archive` / `star` / `move` / `delete` / `read` / `unread`。以前の `pin` は読み込み時に `star`〔スターを付ける〕として読む〔`normalizeFilterAction`〕。保存値は書き換えず、そのフィルターを次に保存したときに `star` になる。廃止した `hide` の行は読めるが、どのメールにも効かせない）/ `filterContinuous` / `filterDestination` / `filterCreatedAt` / `filterLastAppliedAt`。
- メッセージ単位の設定（`MessageConfig`）は廃止した（メッセージのピン留め → Gmail のスター。§13.10）。
- 以前の永続読み込み（`forceFetch`・`persistedIds`）と、条件で集めるフィルターチャット（`isGroup` かつ `filterCriteria` の行。`filterIncludeExisting`）は 2026-12-11 に廃止した。フィルターチャットの行は設定の読み込み時に D1 から消す（`isLegacyFilterChat`。§13.12）。

### 8.7 端末内の保存

**localStorage**（画面の状態。ログアウトで消す。ただし ⭐ はログアウトでも残す）

| キー | 中身 |
| --- | --- |
| `remail_selected_sender` | 開いているチャットの複合キー |
| `remail_draft_chats` | 下書きチャット（まだ送っていない新しい宛先のチャット）の一覧 |
| `remail_draft_pending_creates` | タブを閉じるときの保存（keepalive）で Gmail に新しい下書きを作ろうとしたチャットの複合キー（結果を受け取れないので、次の起動で同じ中身の下書きを探してから作る。閉じる瞬間でも書けるよう localStorage に置く。最大50件） |
| `remail_active_chat_tab` | 一覧の種類のタブ（`individual` / `group` / `starred` / `custom:<タブID>`。廃止した `filter` や壊れた値は `individual` として読む〔`parseChatListTab`〕。追加したタブが消えていたら、タブを読み終えたあとに個人として扱う〔`resolveChatTab`〕） |
| `remail_active_account_tab` | 一覧の上のタブ（`all`〔すべて〕か「アカウント␣自分のアドレス」。§14.3）。`all` はアドレスのタブが2つ以上なら「すべて」（1つだけならそのタブ）。以前のアカウントだけの形・無くなった自分のアドレスはそのアカウントの主アドレスのタブ、空・壊れた値・ログインしていないアカウントはいちばん左のタブ（「すべて」。タブバーを出さないときはメインアカウントの主アドレス）として読む（`resolveAccountTab`。アカウント・自分のアドレスの一覧を読み終えるまでは保存値を書き換えない）。そのアカウントのログアウトで消す（新旧どちらの形も。`all` はアカウントのログアウトでは消さない） |
| `remail_scroll_aside_<タブ>` / `remail_scroll_main` | スクロール位置 |
| `remail_ui_state` | 開いていた画面の状態（復元用） |
| `remail_account_settings` / `remail_own_address_settings` | 廃止（以前のアカウント・自分のアドレスの表示チェックボックス）。`remail_box_settings` と同じく起動時に消す |
| `remail_theme`・`remail_font_size` | テーマ・文字サイズの写し（D1 から読み終えるまでの仮の値。§14.1）。以前の `remail_use_icon_labels`（文字／アイコン表示）は 2026-12-14 に廃止し、ログアウトで消える |

以前の場所のチェックボックスの値（`remail_box_settings`）は、場所のチェックボックスの廃止（2026-12-10）で使わなくなった。起動したときに消す。
| ⭐ `remail_chat_cache_limit` | チャットごとのメール一覧を何チャット分メモリに残すか（既定10、LRU） |
| `remail_device_owner` | この端末で最後に使った人（別の人がログインしたら前の人のデータを消すため） |

**IndexedDB（localforage）**

| ストア | キー | 中身 |
| --- | --- | --- |
| `drafts` | チャットの複合キー（`<アカウント>\u0000<ローカルキー>`） | 入力中の返信（本文・件名・返信元・添付・送信先 `recipients`〔`{ address, name?, role: "to"\|"cc"\|"bcc" }[]`。`null` は既定＝相手を To に1人。`role` の無いもの〔立場を持つ前の下書き〕は To として読む〔`normalizeRecipients`〕〕・`recipientsBase`〔返信元を選んで置き換えたときの送信先〕）。読み戻すときに `normalizeRecipients` で壊れた値と上限を超えた分を捨てる。Gmail の下書きとの同期の状態 `gmail`（`gmailDrafts.ts` の `GmailDraftLink`：`draftId`・`messageId`〔最後に同期したときの下書きのメッセージ ID〕・`messageIdHeader`〔下書きに付ける Message-ID〕・`syncedFingerprint`〔最後に Gmail に保存した中身の指紋。今の中身の指紋と違えば dirty〕・`createAttempted`・`threadRef`〔返信元が見つからない Gmail の下書きで残すスレッドの情報〕・`fromGmail`〔Gmail から読み込んだばかり。入力欄が整えたあとの中身を保存済みとみなす〕・`keepSignature`〔署名を入れ替えない〕）も同じ値に入れる（中身は持たない。`updatedAt` が最後に入力を変えた時刻）。Gmail の下書きが残っている間は、本文が空でも消さない |
| `attachments_v2` | `<アカウント(小文字)>\|<メッセージID>:<添付の番号>:<ファイル名>:<サイズ>`（attachmentId は取り直すたびに変わることがあるのでキーにしない）。画面のキーが無いときは `<アカウント>\|<メッセージID>:<attachmentId>` | 添付の base64 |
| `video_thumbs_v2` | 同上 | 動画のサムネイル（data URL と縦横比） |
| `mail_list_v1` | アカウント（小文字） | 一覧の端末キャッシュ（`mailListCache.ts`。§13.1）：`{ v: 1, owner〔保存したときのログインのアカウント〕, account, savedAt, historyId〔この一覧が反映している Gmail の変化の位置〕, emails }`。`emails` は表示中の場所（受信箱＋送信済み）のメールを新しい順に最大300件で、**本文と HTML のリンクは置かない**（`toCachedEmail`：ヘッダー・冒頭〔snippet〕・ラベル・添付の一覧〔名前・種類・大きさ・ID〕・大きさ・List-Id だけ。本文の欄は冒頭を整えたもので `partial: true`）。送った直後の仮のメール・下書きは置かない。一覧が変わって2秒止まったとき・タブを離れる／閉じるときに保存する（差分を当てている途中・最初の読み込みの途中・ログアウトの途中・端末の持ち主が今の人でないときは保存しない）。読み戻すときは `readCacheEntry` で、版・持ち主・アカウントが違う、7日より古い、`historyId` が数字でない、壊れた値を捨てる |

- どれも localforage の `name: "remail"`。添付とサムネイルは、メモリのキャッシュ（`Map`）と IndexedDB の2段。
- localStorage の値が読めない（壊れている・複合キーでない）ときは無視して、既定の状態で動く（止めない）。
- 一覧のキャッシュに本文を置かないのは、端末に残る個人情報を少なくするため（本文はチャットを開いたときに、下の本文のキャッシュか Gmail から取る。§11.1）。ログインしていないアカウントの分は起動時に消す（`pruneMailListCaches`）。

**本文の端末キャッシュ（`mail_body_v1`。`mailBodyCache.ts`）**：本文を取ったメール（`partial` でないもの）を1通ずつ置く。キーは `<アカウント(小文字)>|<メッセージID>`、値は `{ v: 2, owner〔保存したときのログイン〕, account, savedAt, usedAt, email }`（`email` は本文・本文から取ったリンク・添付の一覧〔名前・種類・大きさ・ID〕・ヘッダーの項目・招待とリンクの有無・大きさ・List-Id。版 1 の本文は使わず、次に要るとき取り直す。**添付ファイルの中身は置かない**）。ほかに使った時刻と大きさの索引（`__index__`）を持つ。サーバー（D1 など）には置かない。
  - 使うのは、本文を取る前（`useBodyLoader` の `loadBodies`）。置いてあれば Gmail に取りにいかず、本文・リンク・添付はキャッシュのもの、**ラベルはいまの一覧のもの**にして（`applyCachedBody`。古いラベルで上書きしない）、一覧の同じメールと入れ替える。本文は変わらない前提。
  - 置くのは、本文を取れたとき（`ids=`・`thread=` の応答）。Gmail に無かったメール（`missing`）と、差分で削除を知ったメール（`deleted`）は消す（復活しない）。一覧に無い（読み込んでいない）メールの本文は使わない。
  - 一覧のキャッシュと同じ決まり：アカウント別。持ち主（`remail_device_owner`）が今のログインのときだけ使う・置く。版・持ち主・アカウント・ID が合わない、30日使っていない、壊れた値は使わず捨てる（止めない）。ログアウト・アカウントのログアウト・別の人のログインで消す（`deviceData.ts`）。ログインしていないアカウントの分・索引に無い残りは起動時に消す（`pruneBodyCaches`）。
  - **容量の上限**：件数 `BODY_CACHE_MAX_ENTRIES = 400`・総量 `BODY_CACHE_MAX_BYTES = 16MB`（JSON の文字数の合計）の**両方**。超えたら、最後に使った時刻の古いものから捨てる（`planBodyPrune`）。1通が `BODY_CACHE_MAX_ENTRY_BYTES = 512KB` を超えるものは置かない。使った時刻は1日に1回まで書き直す。
- 以前のピン留めの中身のストア（`pinned`。永続読み込みの廃止で使わない）は、起動時とログアウト・連携解除のときに丸ごと消す（`clearLegacyPinnedCache`）。
- **消す仕組み（`deviceData.ts`）**：すべてのアカウントからのログアウト（自分で押した・認証切れ）で、上のすべて（⭐ を除く）を消す。別の人がログインしたら、前の人のデータを消す。1つのアカウントだけをログアウトしたら、そのアカウントの分だけを消す。設定は D1 にあるので、ログアウトしても変わらない。
- 端末に新しく何かを置くときは、アカウント別のキーにし、`deviceData.ts` の消す対象に必ず足す。

---

## 9. API 仕様

すべての API はログインが必要で、ログインしていなければ（または `RefreshAccessTokenError` なら）`401 {"error":"Unauthorized"}` を返す。ユーザーの識別には `session.user.email` を使う。

### 9.1 `GET /api/accounts`
- 応答：`{ accounts: [{ account_email, needs_reauth, name, picture }] }`（`listLinkedAccounts` の結果。セッションを持つアカウントは含まない。セッションのアカウントはセッションから分かる）。

### 9.2 `DELETE /api/accounts?account_email=<アドレス>`
- セッションを持たないアカウントをログアウトする。`linked_accounts` の行を消す（`chat_configs` は残す）。応答：`{ success: true }`。セッションを持つアカウントのログアウトは、§7.4 の `update({ switchTo })` で行う。

### 9.3 `GET /api/accounts/connect`
- §7.3 のとおり。

### 9.4 `GET /api/avatar?name=<名前>`
- 40×40 の SVG を返す。名前の最初の1文字（大文字、太字16px、白、中央 `x=20 y=25`）を、名前のハッシュ（`hash = charCode + ((hash << 5) - hash)` を全文字で回し、`abs(hash) % 360` を色相にする）から決めた色（HSL、彩度55%・明度45%）の正方形の上に描く（丸く見せるのは表示側の `rounded-full`）。名前が無ければ `U`。`Cache-Control: public, max-age=2592000, s-maxage=2592000, immutable`（30日）。外部の画像サービスを使わないため自前で作る。

### 9.5 `/api/config`
すべて「ログインしているアカウント」（§8.3.1）を対象にする。
- `GET [?account_email=]`：`{ configs: [...], accountSettings: { <アカウント>: { alwaysLoadImages?, autoReadOnOpenChat?, autoReadOnOpenMail? } } }`。`openSessionConfigs` の結果を返す。共通設定の行は `custom_name` を復号した JSON 文字列にして返す。`account_email` を付けると、そのアカウントの行と予約行だけに絞る。
- `POST`：
  - `{ global_settings: {...} }` → `saveCommonSettings`（全アカウントに書く）。`{ success: true, settings }`。
  - `{ account_settings: {...}, account_email }` → `saveAccountSettings`。`account_email` がログインしているアカウントでなければ `400 { error: "Unknown account" }`。`{ success: true, settings }`。
  - `{ account_email, chat_id, custom_name, is_pinned }` → `saveSessionConfig`（そのアカウントの置き場所に書く。非表示の値は受け取らず、列には「表示」を書く。§8.3）。`account_email` と `chat_id` が無ければ 400。`account_email` がログインしているアカウントでなければ `400 { error: "Unknown account" }`。
- `DELETE ?chat_id=&account_email=`（クエリ。どちらも必須）→ `deleteSessionConfig`。ログインしているアカウントでなければ 400。
- D1 の失敗・暗号化の鍵が無いときは `500 { error: "Database Error", details }` を返し、画面は `configSaveQueue` で送り直す（§12.6）。`/api/accounts` も同じ形で失敗を返す。

### 9.6 `GET /api/emails`（読み取り。パラメータで動きを切り替える。上から順に判定）
共通パラメータ `accountEmail`：どのアカウントのトークンを使うか。省略、またはセッションのアカウントならセッションのトークンを、それ以外は `linked_accounts` のトークンを使う（§7.3）。トークンが取れなければ 401。

Gmail の読み取りはすべて `fetchWithRetry` を通す（§10.1）。詳細取得の `fields` は `id,threadId,snippet,labelIds,internalDate,payload(headers,parts,body)` に絞る。一覧・ID 指定・差分同期の詳細は1件ずつではなく**バッチ**（`POST /batch/gmail/v1`、`gmailBatch.ts`。1回に20件まで・順に）でまとめて取る（`batchGetMessages`）。バッチの中で利用上限・5xx・読めない応答だったものは、約1秒待って**1回だけ**取り直し、それでも取れないものは `failedIds` で返す。**バッチそのものが断られた（利用上限以外）とき・バッチの中で個別に失敗した（404・400・利用上限以外）ときは、1通ずつの `messages.get` に切り替えて試す**（1回の呼び出しで最大20通。バッチ特有の失敗なら、ここで取れる。失敗の理由コードはログに残す）（2→4→8秒と待って一覧の表示を遅らせない。残りは画面が裏で取り直す。§11.1）。

| パラメータ | 動き | 応答 |
| --- | --- | --- |
| `messageId` ＋ `attachmentId` | 添付の中身を取る（`fake-` の ID なら取らない） | `{ data: base64url \| null }` |
| `filters=1` | Gmail のフィルターの一覧（`users.settings.filters.list`。Gmail の画面で作ったものも含む）。`{ filters }`。権限が足りなければ `403 { error: "SCOPE_MISSING" }` |
| `labels=1` | Gmail のラベルの一覧（`labels.list`。`gmail.modify` で読める）。`{ labels: [{ id, name, type, color? }] }`（`sanitizeLabels`） |
| `forwarding=1` | 転送先のアドレス（`forwardingAddresses.list`。`gmail.modify` で読める）。`{ addresses: [{ email, verified }] }`（`verified` は `verificationStatus` が `accepted`）。フィルターの「転送する」に使う |
| `sendAs=1` | 送信元エイリアスと署名の一覧。`sendAs` は `isPrimary` か `verificationStatus === "accepted"` のものだけ。`receiveAddresses` は確認待ちも含めた sendAs のすべてのアドレス（最大200件。受け取ったメールの自分のアドレスの判定にだけ使う。§7.7） | `{ sendAs: [{ sendAsEmail, displayName, replyToAddress, signature, isPrimary, isDefault }], receiveAddresses: string[] }` |
| `sync=1` ＋ `historyId` | 差分同期（§13.4） | 下記 |
| `idsOnly=1`（＋ `q`・`pageToken`・`maxResults`） | ID だけの一覧（`messages.list` を `fields=messages(id),nextPageToken` で1回。詳細は取らない。`maxResults` は 1〜500、既定500。下書きは除く）。チャットのアーカイブ・解除でそのチャットのメールをたどるのに使う（§13.10） | `{ ids, nextPageToken }` |
| `ids=<id,id,...>` | ID 指定で取る（16進6〜32文字だけ、重複を除いて最大50件、バッチで20件ずつ） | `{ messages, missing, failedIds }`（404・400 は `missing`） |
| `drafts=1` | Gmail の下書きの一覧（`drafts.list`、最大100件。`fields` で絞らない） | `{ drafts: [{ id, messageId, threadId }], more }`（`more` は100件を超えた分の目安） |
| `draft=<下書き ID>` ＋ `meta=1` | 出し先を決めるための宛先・件名・冒頭（`format=metadata`） | `{ draftId, messageId, threadId, internalDate, to, cc, bcc, subject, snippet }`。`DRAFT` ラベルが無い（純正で送られた直後）・404 は `404 DRAFT_GONE` |
| `draft=<下書き ID>` | 入力欄に入れる中身（`format=full`）。HTML は画面が入力欄に入れるときに安全化する | 上に加えて `from, inReplyTo, references, html, text, inlineImages[{ contentId, attachmentId, mimeType, size }], attachments[{ filename, mimeType, size }]`（画像と添付は一覧だけ） |
| `lookupByMessageId=<Message-ID>` | `rfc822msgid:` で検索して1件取る（迷惑メール・ゴミ箱も含む） | `{ found, email? }` |
| `messageId` ＋ `html=true` | HTML 本文（§11.4）。`full=true` なら加工しない HTML とテキストを返す | `{ htmlBody, hasHtml, inlineImages }` / `{ htmlBody, textBody, hasHtml }` |
| （上記以外） | 一覧（§11.1） | `{ messages, topIds, nextPageToken, failedIds }` |

`lite=1` を付けると、一覧・`ids=`・`sync=1` の詳細を本文なしの軽い取得にする。Gmail の **`format=metadata`** で、必要なヘッダーだけを `metadataHeaders`（`LITE_METADATA_HEADERS`：From・To・Cc・Bcc・Subject・Date・Message-ID・In-Reply-To・References・Reply-To・Delivered-To・Received・List-Id）に並べ、`fields` は `id,threadId,snippet,labelIds,internalDate,sizeEstimate,payload/headers` だけにする（List-Id と sizeEstimate は検索・タブのメーリングリスト・サイズの条件に使う。2026-12-13 に足した。同じ取得の中の値なので呼び出しも利用量も増えない。本文を取るときの `fields` にも `sizeEstimate` を足した）（`liteMessageQuery`、`parseMessageLite`。§11.3）。`format` を指定しないと、`fields` で絞っても本文込みの `full` として数えられ、Gmail の利用上限（1ユーザー毎分のユニット数）を1通あたり3倍使うため。画面は一覧・続きの読み込み・チャットを開いたときの取得・読み込めなかった分の取り直し・差分同期・差分で表示する場所に入ってきたメールで付け、本文を取るとき（`useBodyLoader.ts`）・サーバー検索では付けない。

`thread=<スレッド ID>`＋`only=<メール ID,...>`：スレッド単位の本文の取得（`threads.get` の `format=full` 1回。1通ずつ `full` で取るより使うユニットが少ない）。`only`（最大100件）に無いメール・下書きは捨て、スレッドに無かった `only` のメールは `missing` で返す（スレッドごと無ければ全部 `missing`）。応答 `{ messages, missing }`。失敗は 429（利用上限）か 502。画面は、チャットを開いて本文が未取得のメールが同じスレッドに3通以上あるときだけ使う（§11.1）。

**`sync=1` の詳細**
- `historyId` が無い（数字1〜20桁でない）とき：`/profile?fields=historyId` を取り、`{ historyId }` を返すだけ（起点を作る）。
- あるとき：`history.list` を `historyTypes=messageAdded,messageDeleted,labelAdded,labelRemoved`・`maxResults=500` で**最大5ページ**取る。
  - 404（起点が古すぎる）か、5ページで取り切れなかったら `{ reset: true }`（画面は一覧を取り直す）。
  - `summarizeHistory` で、新着・削除・ラベルが変わったメッセージにまとめる（§12.2）。
  - 新着は**最大100件**まで、バッチで詳細を取る。404 だったものは削除扱い。
  - 新着をすべて取れたとき（失敗が無く、100件以内）だけ `historyId` を最新に進める。取れなかったものがあれば元の `historyId` を返し、次回同じ位置から取り直す。
  - `DRAFT` ラベルのメールの追加は詳細を取らない（一覧に出さないため）。下書きの追加・削除・`DRAFT` の付け外しがあれば `draftChanged: true`（`draftHistory`）。
  - 応答：`{ historyId, messages, labelUpdates: [{ id, labelIds }], deleted, draftChanged }`。

### 9.7 `POST /api/emails`（`action` で切り替える）
本文に `accountEmail` を入れると、そのアカウントのトークンを使う。

| `action` | 本文 | 動き |
| --- | --- | --- |
| `send`（省略時も） | `to, cc, bcc, subject, body, bodyHtml, threadId, inReplyTo, references, from, replyTo, attachments[{filename,mimeType,data}], forwardAttachmentsFrom, messageId` | §10。宛先は `validateSendHeaders` で確かめ、1件も無ければ `400 NO_RECIPIENTS`、合計500件を超えたら `400 TOO_MANY_RECIPIENTS`、改行・形が正しくないアドレスがあれば `400 INVALID_RECIPIENTS`（宛先を勝手に直さない） |
| `verifySent` | `messageId, to, cc, bcc, subject, body, sentAfterMs`（下書きを送ったときは `draftId` も） | 送信済みフォルダを照合し、`{ found, id?, threadId? }`。`draftId` があれば先に下書きが残っているかを見て、残っていれば `{ found: false, draftExists: true }`（送られていない） |
| `modifyLabels` | `ids, addLabelIds, removeLabelIds` | スター・重要マーク・ユーザーのラベルの付け外し（`batchModify`、1000件ごと）。送れるラベルは `STARRED` / `IMPORTANT` / `Label_<数字>` だけ（各50まで）で、どちらも空なら `400` |
| `labelCreate` | `name` | ラベルを作る（`labels.create`。名前は `cleanLabelName`、だめなら `400 INVALID_LABEL_NAME`）。**自動で再試行しない**。同じ名前があれば `409 LABEL_EXISTS`（画面は一覧を読み直してそれを使う）。`{ label }` |
| `filterCreate` | `filter: { criteria, action }` | Gmail のフィルターを1つ作る（`users.settings.filters.create`）。条件は `from` / `to` / `subject` / `query` / `negatedQuery`（1500文字まで）/ `hasAttachment`、実行は `addLabelIds` / `removeLabelIds`（ラベル ID の形のものを10件まで）だけを通し、どちらかが空なら `400`。**自動で再試行しない**（同じフィルターが二重にできるため）。`{ filter }` |
| `filterDelete` | `id` | Gmail のフィルターを消す（`users.settings.filters.delete`）。もう無い（404）も成功。Gmail には更新が無いので、編集は削除＋作成 |
| `applyFilter` | `query, addLabelIds, removeLabelIds` | 既存のメールに一回だけ当てる（純正の「一致するスレッドにも適用する」）。`<query> -in:drafts` で探し、`batchModify`。付け外しできるのは `INBOX` / `TRASH` / `SPAM` / `STARRED` / `UNREAD` / `IMPORTANT` / `CATEGORY_*` / ユーザーのラベル（`Label_<数字>`）だけ（各20まで）。1回に1000件まで、残りがあれば `more: true`。`{ count, more }` |
| `draftSave` | `send` と同じ ＋ `draftId?, expectMessageId?, mayExist?` | Gmail の下書きに保存する（`drafts.create` / `drafts.update`。upload の口）。`draftAttachments`（Gmail から読み込んだ下書きの添付の名前と大きさ）があれば、今の下書きから名前と大きさで取り直して付ける（1つでも取れなければ `DRAFT_ATTACHMENTS_FAILED`。下書きが無い・下書きにもうその添付が無いときは取り直しても取れないので 409、ほかは 502。下書きが無い `send` でも同じ）。`draftId` があれば先に `drafts.get`（minimal）で今のメッセージ ID を見て（`DRAFT` ラベルが無ければ、もう下書きではない＝ほかで送信された。純正から送った下書きは、しばらく同じ ID で送ったメールが返るため）、`expectMessageId` と違えば `409 DRAFT_CONFLICT`（ただし宛先・件名・HTML が同じなら競合にせず成功）。下書きが無ければ `404 DRAFT_GONE`。update は 429・5xx を `fetchWithRetry` で送り直し、create は 429 だけ送り直す（5xx で送り直すと二重にできるため。結果が分からなければ同じ中身の下書きを探す）。`mayExist` なら作る前に、新しい順に10件の下書きから宛先・件名・HTML が同じものを探して上書きする（Gmail は下書きの Message-ID を保存のときに付け替えるので、Message-ID では探せない。一覧を読めなかった〔開いた直後のレート制限など〕ときは、作らずに失敗で返して画面に送り直させる。読めないまま作ると二重にできていた。一覧は `fields` で絞らない〔絞ると読めず0件になっていた〕）。成功は `{ success, draftId, gmailMessageId, threadId }` |
| `draftSend` | `send` と同じ ＋ `draftId, withContent, expectMessageId?` | `drafts.send`。`withContent` なら今の中身で置き換えて送る（upload の口）。`expectMessageId` があれば（中身を付けるかにかかわらず）、先に `drafts.get`（minimal）で今のメッセージ ID を見て、違えば送らずに `409 DRAFT_CONFLICT`（純正で書き換えた直後に、画面に無い中身が送られない・純正側の変更が黙って上書きされないように。`draftSave` と違い、中身が同じでも競合にする）。`expectMessageId` が無い（「この画面のほうを使う」を選んだ後）ときは確かめない。429 だけ待って送り直し、ほかは送り直さない。404（または 400 で下書きがもう無い。ほかで送られた下書きは 400 invalidArgument になる）なら送信済みと照合し、見つかれば `409 DRAFT_ALREADY_SENT`、無ければ `404 DRAFT_GONE`（どちらも `messages.send` に切り替えない）。結果が分からなければ下書きが残っているかを見て、残っていれば `502 SEND_UNCONFIRMED`（送られていない）、無ければ送信済みと照合して見つからなければ `502 SEND_UNVERIFIED` |
| `draftDelete` | `draftId, expectMessageId?` | `drafts.delete`（純正の「下書きを破棄」と同じ）。メッセージ ID が違えば `409 DRAFT_CONFLICT`（消さない）。もう無ければ成功 |
| `delete` | `trashIds` | ゴミ箱へ移す（`TRASH` を付け、`INBOX`・`SPAM` を外す）。`permanentIds` が付いていれば `400 { error: "Permanent delete is not supported" }`（完全削除は `gmail.modify` では使えない。スコープは増やさない） |
| `move` | `ids`, `destination` | `labelChangeFor(destination)` のラベルを付け外しする（§12.2 の `mailboxOps.ts`）。移動先が `INBOX` / `ARCHIVE` / `SPAM` / `TRASH` 以外なら `400 { error: "Invalid destination" }` |
| `markRead` | `ids`, `read`（boolean） | 既読（`UNREAD` を外す）／未読（`UNREAD` を付ける）。`read` が boolean でなければ 400 |

- `move` / `delete` / `markRead` はすべて `batchModify`（`fetchWithRetry` を通す）。ID は `sanitizeMessageIds`（英数字1〜64文字だけ、重複を除く。`fake-` は外れる）で整え、**1000件ずつ**に分けて送る。対象が0件なら `{ success: true, count: 0 }`。
- Gmail が失敗したら、**成功と返さずに** `{ error: "Failed to <action>", reason }` をそのステータス（4xx/5xx）で返す。401 は `Unauthorized`。成功は `{ success: true, count }`。
- 1回のリクエストは1つのアカウント分（`accountEmail`）。画面は対象のメールをアカウントごとに分けて、それぞれ送る（§13.10）。
- 下書きの中身は Gmail にだけ置き、Worker は通すだけ（D1・ログに残さない。ログは処理名・ステータス・理由コード・メッセージ ID だけ）。送信と下書きは同じ `prepareSendMime` で MIME を作る。

---

### 9.8 `/api/notify`・`/api/notify/gmail`（新着通知。§13.16）
| 呼び方 | 中身 |
| --- | --- |
| `GET /api/notify` | `{ configured, vapidPublicKey }`。サーバーの設定（下の環境変数）が無ければ `configured: false`（通知だけ使えない） |
| `POST /api/notify` `{ action: "subscribe", endpoint, accounts }` | この端末（受け口）で通知するアカウントを置き換える（ログインしている本人のアカウントだけ。20まで）。受け口はブラウザのプッシュの受け口だけ（`isAllowedPushEndpoint`）。通知するアカウントの watch が無い・期限が2日を切っていれば付け直し、この端末から外れて通知する端末が無くなったアカウントの watch は止める。画面は開くたびにも送る。`{ ok, accounts, failed }` |
| `POST /api/notify` `{ action: "unsubscribe", endpoint }` | この端末の登録を消す（本人の登録だけ）。通知する端末が無くなったアカウントの watch を止める |
| `POST /api/notify` `{ action: "removeAccount", account }` | 本人のどの端末からも、そのアカウントの通知を外す |
| `POST /api/notify` `{ action: "peek", endpoint, since }` | Service Worker が起こされたときに呼ぶ。その端末で通知するアカウントごとに、`since`（アカウントごとの「ここまで通知した」時刻）より後に届いた受信箱の未読を5通まで、差出人・件名だけ取り（`format=metadata`）、通知の文（`buildNotification`）と次の `cursors` を返す。本文は取らない |
| `POST /api/notify/gmail?token=<合言葉>` | Pub/Sub の push の受け口。合言葉（`PUBSUB_VERIFICATION_TOKEN`）が違えば 403。届くのはアドレスと historyId だけで、**Gmail API は呼ばない**。watch の無いアカウント・20秒以内に続けて届いた知らせは何もしない。そのアカウントを通知する端末に中身の無い Web Push を送り（VAPID。`sendEmptyPush`）、受け口が無くなった（404・410）端末の登録を消す。いつも 204（Pub/Sub に送り直させない） |
| `GET /sw.js`・`/manifest.webmanifest`・`/icon.svg` | Service Worker・PWA のマニフェスト・アイコン |

環境変数（Worker のシークレット。値はどこにも書かない。どれかが無ければ通知だけが使えず、ほかの機能は変わらない）：`VAPID_PUBLIC_KEY`・`VAPID_PRIVATE_KEY`・`VAPID_SUBJECT`（`mailto:` か `https://`）・`GMAIL_PUBSUB_TOPIC`（`projects/<プロジェクト>/topics/<名前>`）・`PUBSUB_VERIFICATION_TOKEN`（16文字以上）。

### 9.9 `/api/gmail-settings`（Gmail の設定。§13.17）
| 呼び方 | 中身 |
| --- | --- |
| `GET ?kind=vacation[&accountEmail=]` | 自動返信（`users.settings.getVacation`）を `vacationFromGmail` で整えて `{ vacation }` |
| `GET ?kind=language[&accountEmail=]` | 言語（`displayLanguage`）を `{ displayLanguage }` |
| `POST { kind: "vacation", settings, originalText }` | 自動返信を置き換える（PUT。`vacationToGmail`：件名1000字・本文2万字まで、件名の改行・終了が開始以前・オンで件名も本文も空は 400 `INVALID`）。本文を変えていなければ Gmail の HTML の本文をそのまま戻す |
| `POST { kind: "language", displayLanguage }` | 言語を変える（Gmail が近い言語に置き換えたら、その値を返す） |
| `POST { kind: "sendAs", sendAsEmail, displayName?, signature? }` | 送信元の名前・署名を patch（名前200字・改行なし、署名1万字まで）。Gmail が保存した値を返す |

失敗は 401（再ログイン）・403 `SCOPE_MISSING`（`gmail.settings.basic` に同意する前のアカウント。`gmailScopeError.ts`）・400 `REJECTED`（Gmail が断った）・502。読み取りは `fetchWithRetry`、書き込みは送り直さない。値はどこにも保存せず、ログには処理名とステータスだけ。

## 10. 送信の仕様（純正 Gmail と同じにする）

### 10.1 再試行の規則
- **読み取り・ラベル操作（`fetchWithRetry`）**：最大3回まで再試行する。
  - 5xx：`300 × 2^n` ミリ秒＋0〜200ミリ秒の揺らぎ。
  - 429 と、レート制限を表す 403：`Retry-After` があればそれ（上限10秒）、無ければ `2000 × 2^n` ミリ秒＋0〜500ミリ秒（約2秒→4秒→8秒）。画面を開いた直後の一括取得で上限に触れ、15秒ほどで戻ることを実機で確かめて延ばした。
  - 一覧の詳細のバッチ（§9.6 の `batchGetMessages`）だけは、待つのを短く（約0.6〜1秒）1回にする（`fetchWithRetry` の `fast`）。取れなかった分は画面が裏で取り直す。
  - レート制限の 403 とは、理由コード（`error.errors[0].reason`）が `rateLimitExceeded` / `userRateLimitExceeded` / `quotaExceeded` / `dailyLimitExceeded` のもの、または `error.status` が `RESOURCE_EXHAUSTED` のもの。
- **送信は `fetchWithRetry` を通さない。** `classifySendStatus` で結果を分ける。
  - `ok`：2xx。
  - `unauthorized`：401。
  - `retry`：429・レート制限の 403。Gmail が受け付けを断った＝送られていないので、待って再試行してよい（最大3回。待ち時間は `Retry-After`（上限10秒）か `500 × 2^n` ミリ秒＋0〜300ミリ秒）。3回とも断られたら `failed`。
  - `failed`：それ以外の 4xx。送られていないので失敗として返す。
  - `unknown`：5xx・タイムアウト（90秒）・通信断。**送れている可能性がある**ので再試行せず、§10.6 の照合に回す。

### 10.2 送り方
- **upload エンドポイント**（`https://gmail.googleapis.com/upload/gmail/v1/users/me/messages/send?uploadType=multipart`、上限35MB）に送る。本体は `multipart/related` で、1つ目のパートがメタデータ JSON（`{"threadId": ...}`、無ければ `{}`）、2つ目が `message/rfc822` の組み立てたメール。raw を JSON に入れる方式は、数MB を超えると失敗していたので切り替えた。
- 添付の合計は純正 Gmail と同じ **25MB** が上限。画面（送る前）とサーバー（`413 Attachments too large`）の両方で確かめる。base64 で約1.37倍に膨らんでも 35MB に収まる。

### 10.3 メールの組み立て（`mime.ts`）
- メール全体を **7bit の ASCII** にする。ヘッダーは RFC 2047（`=?UTF-8?B?...?=`、1語45バイトまで、`CRLF＋空白` で折り返す。ASCII だけなら符号化しない）。本文はすべて base64（76文字で折り返す）。
- ヘッダーの値から CR・LF を取り除き、ヘッダーの差し込みを防ぐ。
- アドレスのヘッダー（From / To / Cc / Bcc / Reply-To）は、表示名だけを符号化し、`<アドレス>` はそのまま残す。
- **Bcc**：Bcc ヘッダーを入れた raw を `messages.send` に渡すと、Gmail が受信者側のメールからは取り除き、自分の送信済みにだけ残す（純正と同じ）。Bcc だけで送るとき（To が空）は To ヘッダーを付けない。受け取った側のメールには、純正と同じく Gmail が `To: undisclosed-recipients:;` を付ける。こちらで `undisclosed-recipients:;` を入れると Gmail API が 400（`invalidArgument`）で送信を断る（実機で確認済み）。そのため自分の送信済みにだけ、純正との違い（To の行が無い）が残る。宛先の分解（`splitAddressList`）は、中身の無いグループ（`undisclosed-recipients:;`）を宛先として数えない。
- 構造：
  - テキストと HTML の両方を `multipart/alternative` にする。
  - 本文中の画像（入力欄で入れた画像、転送で引き継いだ cid: 画像）があれば、HTML と画像を `multipart/related` にまとめる。各画像は `Content-Disposition: inline; filename=…`・`Content-ID: <ii_…>`・`X-Attachment-Id: ii_…`（純正と同じ）。入力欄の画像は画面から `inlineImages`（`{ contentId, filename, mimeType, data }`）で届き、サーバーが `validateInlineImages` で形（`ii_` で始まる ID・PNG/JPEG/GIF/WebP/BMP・1枚10MB・20枚まで・重なりなし）を確かめる。1つでも違えば送らずに 400 `INVALID_INLINE_IMAGES`。添付と合わせて 25MB まで。
  - 添付があれば、全体を `multipart/mixed` にする。添付のファイル名は `name=`（RFC 2047）・`filename=`（RFC 2047）・`filename*=UTF-8''...`（RFC 2231）を併記する。
  - 区切り文字は `remail_<UUID>`。
- **ヘッダーの並び**は純正 Gmail に合わせて `MIME-Version` → `References` → `In-Reply-To` → `From` → `Date` → `Message-ID` → `Subject` → `To` → `Cc` → `Bcc` → `Reply-To`（無いものは出さない）。
- **Message-ID は送る前にこちらで決める。** 形は純正 Gmail と同じ `<CA` ＋ 英数字40文字 ＋ `@mail.gmail.com>`。照合に使うためと、Re:Mail から送ったことが分からないようにするため。画面から有効な Message-ID が送られてくればそれを使う（再送で同じ ID を使えるように）。
- **Date ヘッダーは付けない**（Gmail が付ける。純正と同じ）。
- `From` は、既定ではない送信元エイリアスを使うときだけ付ける（既定なら Gmail が付ける）。
- **本文の HTML とテキスト版**（`composeHtml.ts`）：入力欄の HTML（本文・引用・署名が1つの HTML）を、送る前に必ず `normalizeComposeHtml` で安全化して純正の形に整え、テキスト版は `composeHtmlToText` でその HTML から作る。どちらも純正 Gmail の作成画面から実際に送ったメール（`__fixtures__/gmailCompose.json`）と同じになることをテストで確かめている。
  - HTML の形（純正の見本どおり）：全体を `<div dir="ltr">` で包む。1行は `<div>…</div>`、空行は `<div><br></div>`。返信は1行目を `<div dir="ltr">` の直下に置き、2行目から `<div>`。太字 `<b>`・斜体 `<i>`・下線 `<u>`・取り消し線 `<strike>`。フォント `<font face="arial, sans-serif">`（候補は §14.4）、大きさ `<font size="1|4|6">`（標準は付けない）、文字の色 `<font color="#ff0000">`、背景の色 `<span style="background-color:rgb(255,255,0)">`、配置 `<div style="text-align:center">`、リスト `<ol><li>`・`<ul><li>`、インデント `<blockquote style="margin:0 0 0 40px;border:none;padding:0px">`、引用のボタン `<blockquote class="gmail_quote" style="margin:0px 0px 0px 0.8ex;border-left:1px solid rgb(204,204,204);padding-left:1ex">`、リンク `<a href>`、画像 `<img src="cid:ii_…" alt="ファイル名" width height>`（「元のサイズ」は width/height なし）。貼り付けた表は表の要素と見た目の属性・style を残し、色は `rgb(r,g,b)`（空白なし）。
  - ブラウザごとの違い（`<p>`・`<strong>`・`<em>`・`<s>`・`<span style="font-weight:bold">`・Firefox の `align` 属性・WebKit の1行目の裸の文字やリストの項目の最後の `<br>`・style の空白）は、整えるときに純正の形にそろえる。入力欄だけの印（`data-remail-*`・`remail-` で始まるクラス）は残さない。
  - 署名：新しいメールは本文の後ろに `<div><br></div><div><br></div><span class="gmail_signature_prefix">-- </span><br><div dir="ltr" class="gmail_signature" data-smartmail="gmail_signature">署名</div>` を `<div dir="ltr">` の中に、返信は引用の後ろに `<div><br clear="all"></div><div><br></div><span class="gmail_signature_prefix">-- </span><br><div dir="ltr" class="gmail_signature">署名</div>`（`data-smartmail` なし）。引用は本文の後ろに `<br><div class="gmail_quote gmail_quote_container">…</div>`（見出しのアドレスは mailto のリンク。`</blockquote>` の前に改行）。
  - テキスト版の決まり（純正の見本どおり）：行は CRLF、最後も改行。太字・斜体・下線は `*文字*`、取り消し線・フォント・色・配置は付けない。番号付きリストは `   1. `、箇条書きは `   - `（前後に空行）。インデントは文字だけ（前後に空行）。引用のボタンの引用は `> ` を付けて後ろに空行。返信の引用は「見出し」「空行」「`> ` の行」「最後に `>` の行」。リンクは `文字 <URL>`（文字と URL が同じ・mailto なら文字だけ）。画像は `[image: ファイル名]`。表は1行に1行、セルは空白区切り。署名は `-- ` の行の後ろ。署名の前の `<br clear="all">` は改行にしない。行末の空白は消す（`-- ` は残す）。

### 10.4 返信と宛先（`replyCompose.ts` / `recipients.ts` / `composeRecipients.ts`）
- **件名**：「Re: 元の件名」。すでに `Re:`（大文字小文字は問わない）で始まっていれば付け足さない。元の件名が空なら `Re: `。返信元があるときは件名の欄を出さない。
- **スレッド**：`In-Reply-To` に元の Message-ID、`References` に元の References ＋ 元の Message-ID（**直近20件まで**）、Gmail API の `threadId` を付ける。
- **宛先はすべて入力欄の「送信先」で決める**（To / Cc / Bcc。`{ address, name?, role }[]`）。以前の「Cc：〇〇さん ほか2名」と「全員に返信」の切り替え（`replyAll`）はなくした。
  - 既定は**開いているチャットの相手を To に1人**。同じアドレスは1回だけで、重なったら To > Cc > Bcc の順で残す（`normalizeRecipients`）。合計500件（純正 Gmail の1通あたりの上限）、1件のアドレスは320文字まで。形が正しくないアドレスは足さない。
  - **返信元を選んだとき**（`replyChoices`。返信元の画面で選んだときも、アクションバーの「リプライ」でも同じ）：先に**そのアカウントの sendAs が読めるまで待つ**（自分のエイリアスを送信先から除くため。待つあいだは「送信元の設定を読み込んでいます…」。待つあいだにほかのチャットへ移ったり別のメールを選び直したりしたら何もしない）。読めなかったときは、送るときの確認と同じく「署名と送信元の設定を読み込めませんでした。純正 Gmail と違い、自分のエイリアスが送信先に入ることがあります（そのときは自分にも届きます）。このまま送信先を決めますか？」（「このまま決める」「送信先はそのまま」）と確かめる。そのうえで、返信元の `planReply(...).extra` が空でなければ（自分と相手以外の宛先があれば）確認画面で選んでもらい、送信先を**置き換える**。
    - 「返信」：今のチャットの相手（To）＋ `planReply(...).senderOnly`（To。Reply-To があればそちら、自分が送ったメールなら元の To）
    - 「全員に返信」：今のチャットの相手（To）＋ `planReply(...).all`（To は To、Cc は Cc）
    - Bcc は入れない（受け取ったメールには残らないため）。自分のアドレスとすべてのエイリアスは除く。確認画面には、それぞれ実際に入る宛先（名前・アドレス・立場）を並べる。`extra` が空なら確認なしで「返信」と同じに入れる。
    - 送信先を自分で変えていた（既定または前回の置き換えから足した・外した）ときは、先に「送信先を置き換えます。自分で足した人は外れます。」と確かめる（「送信先はそのまま」を選ぶと、返信元だけ変えて送信先は変えない）。
  - **今のチャットの相手が送信先から外れたとき**（`excludesPartner`）：送信先が1人以上残っていれば、確認画面を1つだけ出す（「〇〇さんを外すと、このチャットからは送れません。△△さんとのチャットに移って続けますか？ 入力中の本文・添付・送信先・返信元はそのまま持っていきます。」「移る」「やめる」）。△△さんは To の最初、無ければ Cc の最初、無ければ Bcc の最初（`pickMoveTarget`）。移り先は同じアカウントのその相手のチャット、無ければ下書きチャット。移り元の下書きは、移り先で読み戻せたら消す（二重送信を防ぐ。移り先に書きかけの下書きがあれば、どちらも消さずに残してトーストで伝える）。「やめる」ならその変更をしない。送信先が0人になったときは移らず、送信ボタンを押せなくして「送信先がありません」と出す。送る直前にも同じ条件を確かめる。
  - **引用が元のやり取りにいなかった人に届くとき**（`quoteGoesToOutsiders`）：返信元があり、送信先に返信元のメールの差出人・Reply-To・To・Cc（自分を除く）が1人もいなければ、送る前に「元のメールの内容（引用）が、元のやり取りにいなかった人に届きます。送りますか？」と確かめる。
  - グループチャットでも送信先（To / Cc / Bcc）を編集できる。初期値はメンバー全員の To（`getGroupMembers`）。送ったメールは、送った宛先（To＋Cc）の組み合わせで振り分ける（宛先を変えれば、変えた後の組み合わせのグループ・個人チャットに出る）。グループでは「相手が外れたら移る」確認は出さない。フィルターのグループは送信しない。
- **送信元（`pickSendAs`）**：Gmail の sendAs 設定に従う。元のメールの宛先に自分のエイリアスが入っていればそのエイリアスから、そうでなければ既定の送信元から（純正の「受信したアドレスから返信する」と同じ）。元のメールが**自分の送ったメール**（送信済み）なら、宛先は見ずに**送ったアドレス（元の From）から**送る（sendAs に無ければ既定の送信元）。宛先で選んでいたため、sendAs に登録した連携アカウントあてに送ったメールを転送すると、送り先のアドレスが差出人になっていた（相手のアカウントでは自分自身から届いたメールになり、自分自身のチャットに送信済みとして入った。2026-12-11 本番）。
- **署名**：**入力欄の中に、送るときと同じ形で入れる**（データを分けない。`withSignature`）。送信元（アカウント・エイリアス。`pickSendAs`）の sendAs の署名を、新しいメール・返信のどちらでも入れる。sendAs が読めるまでは入れない。送信元が変わったら署名の部分だけを入れ替える（純正と同じ）。署名を手で書き換えていたら、入れ替える前に「署名を 〇〇 の署名に入れ替えます。署名に書き足した内容は消えます。」（「入れ替える」「今の署名のまま」）と確かめる。最後に入れた署名は下書きにも残す（`insertedSignature`。手で書き換えたかを見分けるため）。自分で消した署名は入れ直さない。並びは純正の既定と同じ「本文 → 引用 → 署名」。
- **引用**：返信元を選んだら（返信元の画面でも「リプライ」でも）`fetchOriginalFull`（`html=true&full=true`）で元のメールを取り、`buildQuoteHtml` で `gmail_quote` の形にして入力欄に入れる（`withQuote`。元の HTML は入れる前に安全化する）。見出しは `2026年1月1日(木) 9:05 名前 <アドレス>:`（`formatQuoteHeader`。時は0で埋めない。時刻は純正と同じく実際に届いた時刻＝一番上の `Received` の「;」より後ろの日付を分で切り捨てる（`quoteTimeOf`・`parseReceivedTime`。最初の1つだけ・1000文字まで・正規表現なし）。無い・読めなければ `internalDate`、次に Date ヘッダー、どれも使えなければ時刻を出さず `名前 <アドレス>:` だけ。元のメールの取り直し（`full=true`）の値を優先するので、端末のキャッシュにある古いメールでも合う。転送の `Date:` 行も同じ。これらは見出しにだけ使い、並び順・差分同期・一覧の時刻には使わない）。返信元を外したら引用も消す。取れなかったら「引用を読み込めませんでした。送る前にもう一度読み込みます。」と出し、送る前にもう一度取りにいく。それでも取れなければ「元のメールを読み込めなかったため、引用は画面に出ている本文（整形済み）で入れることになります。このまま送りますか？」（「このまま送る」）と確かめる。引用の中の外部の画像は、表示と同じ設定（「メールの外部の画像」）に従って読むかを決める。読まないときも送る HTML の `src` は元のまま残す。
- **sendAs の読み込み**：10分キャッシュする。失敗したら4秒待って1回だけ取り直す。それでもだめなら、**送る前に「署名なし・既定のアドレスで送りますか」と確かめる**（ボタン「このまま送る」）。黙って署名なしで送らない。

### 10.5 転送
- 宛先選びは新規作成と同じモーダル（`compose_new_chat` の `composeMode: "forward"`）。ボタンは「転送」。選んだ宛先ごとに立場（宛先〔To〕・Cc・Bcc。既定は To）を選べ、そのとおりに To / Cc / Bcc のヘッダーへ振り分けて送る（2026-12-14。`splitByRole`。送信先を追加する画面〔`select_recipients`〕と同じ選び方）。
- 送信元は元のメールのアカウントから、`pickSendAs`（§10.4。自分の送ったメールの転送は送ったアドレスから）で決める。
- 件名は「Fwd: 元の件名」（すでに `Fwd:` / `Fw:` で始まっていれば付け足さない）。本文は純正と同じ見出し `---------- Forwarded message ---------` に、From・Date・Subject・To（・Cc）を並べ、元の HTML・テキストを続ける（`composeForwardBodies`）。
- **元のメールの添付と本文中の画像（cid:）は、サーバーで元のメールから取り直して一緒に送る**（`forwardAttachmentsFrom` に元のメッセージ ID）。本文から参照されている cid: 画像は `multipart/related` のインライン画像に、それ以外は添付にする。
- 取れなかったら**送らずに** `502 { error: "FORWARD_ATTACHMENTS_FAILED", stage, status, reason }` を返す（`stage` は `list` / `tooLarge` / `get` / `empty` / `exception`）。画面は理由を伝え、利用上限のときは「1分ほど待ってから」と案内する。25MB を超えるなら送る前に止める。
- `In-Reply-To` / `References` / `threadId` を付ける（純正の転送と同じく元のスレッドに入る）。
- 転送中は「転送しています…」、終わったら「転送しました」と表示する。送信直後で実 ID がまだ無いメール（`fake-`）は転送できない旨を伝える。

### 10.6 二重送信・送信漏れを防ぐ流れ
1. 入力中の内容（本文・件名・返信元・送信先・添付）は、チャットごとに端末へ下書き保存してある（§13.7）。
2. 送信ボタンは、1回押したら終わるまで押せなくする。
   - **送信取り消し**（2026-12-14。共通設定 `sendUndoSeconds`。既定はオフ＝0、5・10・20・30秒から選ぶ。`sendUndo.ts`）：オンなら、送信の確認（送信先・引用・送信元・添付の大きさ）が済んだあと、**Gmail に送る直前**（Message-ID を決める・送信中の印を付ける・`drafts.send` より前）に、その秒数だけ待つ（`openUndoWindow`）。待っているあいだは入力欄の上に「n秒後に送信します」と「取り消す」を出し、入力欄は書き換えられない（送る中身は押した時点のもの）。送信ボタンは 2. のとおり押せないので、待っているあいだに二重に送られることはない。「取り消す」を押せば何も送らず（Gmail には何も届いていない）、入力欄・送信先・添付・端末の下書きはそのまま残る。取り消したあとにもう一度送ると、最初から同じ流れ（新しい Message-ID）で1通だけ送る。待っているあいだにタブを閉じたら、何も送られず、入力のたびに保存している端末の下書き（1.）と Gmail の下書き（§13.7）に残る。転送（§10.5）には使わない。
3. **成功**（Gmail が ID を返した）：画面に送ったメールを足し、下書きを消す。送った添付は、あとで見るときに取り直さなくて済むよう、添付キャッシュに先に書いておく。
4. **`failed`**：原因を表示し、下書きは残す。
5. **`unknown`**：サーバーが `findSentMessage` で送信済みフォルダを照合する。1.5秒待って1回目、4秒待って2回目。
   - まず自前の Message-ID で `rfc822msgid:` 検索する。
   - 見つからなければ、`in:sent after:<送信の60秒前>` の直近10件を、件名（空白を除いて比較）・To と Cc と Bcc の集合（送信済みには Bcc が残るので、Bcc だけの送信でも照合できる。メタデータは `metadataHeaders` に Bcc を足して取る）・時刻（送信の60秒前以降）・本文の冒頭（最大40文字。Gmail の snippet の文字参照を戻して比較）で照合する。
   - 見つかれば成功（`verified: true`）。見つからなければ `502 { error: "SEND_UNCONFIRMED", messageId }`。
   - 画面は `SEND_UNCONFIRMED` を受けたら `verifySent` でもう一度確かめ、それでも見つからなければ「送信されていません。再送しますか？」と**ユーザーに確かめる**。**自動では再送しない。** 再送するときは同じ Message-ID を使う。
6. **Gmail の下書きがある入力**（§13.7）は `drafts.send` で送る（`draftSend`。最後の保存から変えていれば中身を付けて送る）。保存の途中なら終わるのを待ち、送っている間は保存しない。失敗しても `messages.send` に勝手に切り替えない。Gmail から読み込んだ下書き（こちらで付けた Message-ID を持たない）も同じく `drafts.send` で送る（照合用の Message-ID はそのときに決める）。何も変えていなければ中身を付けずに送るので、純正から送ったのと同じになる（受信側のソースで比べ、本文中の画像の ID 以外は同じことを確認済み）。純正で書き換えられていれば（中身を付けるときも）`409 DRAFT_CONFLICT` で送らず、送信中の印を外してから下書きを読み直す（§13.7）。
   - 404・400 で下書きがもう無い（ほかで送信・削除された）：送信済みに見つかれば「このメールは別の場所から送信済みです」と出して入力欄と端末の下書きを空に戻す。見つからなければ「この下書きは別の場所で削除されたか、送信済みです。本文は入力欄に残っています。新しいメールとして送りますか？」と確かめ、「送る」のときだけ新しい Message-ID で `messages.send`。
   - 結果が分からない：下書きが残っていれば「送信されていません。再送しますか？」（再送は同じ下書きを `drafts.send`）。無ければ送信済みと照合し、見つからなければ「送信できたか確認できませんでした。Gmail の送信済みを確認してから、必要なら再送してください。」
   - **Gmail は下書きの Message-ID を、保存のときと `drafts.send` のときの両方で付け替える**（実機で確認。こちらで付けた `<CA…>` も、保存したときに Gmail が付けたものも、送ったメールには残らない）。そのため下書きを送ったあとの照合は、`rfc822msgid:` では見つからず、宛先・件名・時刻・本文の冒頭（上の 5 と同じ）で行う。ほかで送られた（404）ときは、時刻の幅を24時間に広げて直近10件から探す。
7. 実 ID が取れなかったとき（照合でも ID が分からないとき）だけ、画面に `fake-` で始まる仮 ID のメールを置く。次に一覧を取ったとき、`reconcileFakeSentEmails` で本物と重複する仮のメールを消す。仮 ID は Gmail に存在しないので、API に渡さない。
8. **二重送信の計測**（`sendTrace.ts`。送信の挙動は変えず、ログに印を付けるだけ）：画面は1回の送信操作（再送ダイアログからの再送・「新しいメールとして送る」を含む一連）ごとにランダムな16進の `sendId` を作り、`send` / `draftSend` を実際に呼ぶたびに新しい `requestId` と `attempt`（その操作の中で何回目か。1から）を付ける（`createSendTrace` / `nextSendRequest`。通常送信と下書き送信で共通）。サーバーは形を確かめて（`pickSendTrace`。16進16〜32文字・`attempt` は1〜100の整数。合わないものは捨てる）ログにだけ付ける。成功は `send.ok` / `draft.send.ok`（Gmail のメッセージ ID・所要時間・3つの印）、失敗・結果不明（`send.failed` / `send.serverError` / `send.verifiedSent` / `send.unconfirmed` / `send.rateLimited` / `send.noResponse` / `send.invalidRecipients` / `send.invalidInlineImages` / `draft.send.*`）にも同じ3つを付ける。照合（`verifySent`）は送信ではないので印を付けず、`send.ok` も出さない。読み方：同じ `requestId` が2回＝通信経路での繰り返し、同じ `sendId` で `attempt` が増える＝再送ダイアログ経由、`sendId` が違う＝送信操作が2回始まった。

### 9.10 `POST /api/link-preview`（リンクプレビュー。§13.18）
- `{ url }`（2000字まで。クエリに入れないのは、リクエストのログに URL を残さないため）→ `{ preview: { url, host, title, description?, image? } | null }`。ログインしていなければ 401、形が違えば 400。取れないものはすべて `preview: null`。

---

## 11. 受信・解析の仕様

### 11.1 一覧の取得
- パラメータ：`q`（Gmail の検索式）・`maxResults`（既定10）・`pageToken`・`includeTrash`（`includeSpamTrash=true` にする）・`knownIds`（取得済みの ID。カンマ区切り）・`labelIds`（カンマ区切り。`STARRED` / `IMPORTANT` / `Label_<数字>` だけ、10個まで。すべて付いたメールに絞る。検索の「スター付き・重要・ラベル」で使う）。
- `messages.list` で ID を取り、`knownIds` に無いものだけ詳細を**バッチで**（20件ずつ）取る（§9.6。以前は1件ずつ20件並列で、利用上限に触れると1件ごとに2→4→8秒待ち、一覧の表示が数十秒遅れていた）。
- **本文は一覧では取らない**（`lite=1`。§9.6・§11.3）。一覧のメールは `partial: true` で、冒頭（snippet）を本文の欄に出す。本文は要るときに `ids=`（本文あり）で取り、一覧の同じメールと入れ替える（`useBodyLoader.ts` の `loadBodies`。アカウントごとに20件ずつ（新しいメールから）順に、同じメールを同時に二度取らない、取れなかったものは30秒あけるまで取り直さない、Gmail から消えていたもの〔`missing`〕は一覧から外す）。本文を取るのは：
  - チャットを開いたとき（そのチャットの `partial` のメール。§13.5）。取れなかったら一度だけ「本文を読み込めませんでした…」と出し、冒頭を出したまま次の更新で取り直す。
  - 本文が要る条件（本文の語・転送・HTML かテキストか・添付・返信。`criteriaNeedsContent`）の追加したタブ：`partial` のメールには当てない（`messageMatchesFilter`）。フィルターは Gmail が実行するので、フィルターのために本文は取らない（§13.11）。
  - 検索（検索モーダル・返信元を選ぶ画面）：入力中は読み込み済みのメール（`partial` は冒頭だけ）を手元で絞る。Gmail のサーバー検索は「検索」ボタンか Enter のときだけ（§14.6・§14.7）。
  - 転送・コピー：`partial` なら先に本文を取る（添付の一覧を仮の値のまま転送しない。取れなければ送らずに知らせる）。
  - 本文を取ってあるメールを、あとの軽い取得（差分同期など）で本文なしに戻さない（`historySync.ts` の `preferLoaded`。ラベルだけ新しくする）。
- 詳細が取れなかったものは捨てずに `failedIds` で返す（404 は消えたものとして数えない）。画面は「読み込めなかったメールが○件あります（再試行）」と出し（**いまの一覧にもう入っているメールは数えない**。差分同期・本文の取得・スター付きタブの取得などほかの取得で読み込めたものは、バナーの数と取り直しの対象から外す〔`stillUnloaded`〕。以前は、読み込めたあともバナーが残っていた。2026-12-13）、再試行では**そのメールだけを `ids=` で取り直す**（50件ずつ）。押さなくても、**5秒・15秒・30秒・1分・2分・3分・5分・5分あとに裏で自動で取り直す**（`scheduleUnloadedRetry`。その間ボタンは「取り直し中…」、バナーに「（自動で取り直しています）」。自動の取り直しでは失敗のトーストを出さず、残った分は知らせ続ける）。一覧ごと取り直すと利用上限にすぐ触れ、実機でかえって読み込めない数が増えたため。
- 一覧取得そのものが 429 なら `429` を返し、画面は時間をおいて取り直す。
- Gmail の下書き（`DRAFT` ラベル）は一覧に出さない（検索式に必ず `-in:drafts` を足し、漏れたものも外す。画面でも `DRAFT` のメールは吹き出しにしない。送ったメールのように見えてしまうため）。下書きの一覧は別に `drafts=1` で取り、チャットの入力欄に出す（§13.7）。

### 11.2 入力の上限（ルール3-4）
Workers では処理中に時計が進まないので、「○ミリ秒で打ち切る」ことができない。だから**後戻りが爆発する正規表現を使わず（前から1回なめる）、長さと数に上限を置く**。

| 対象 | 上限 |
| --- | --- |
| MIME の入れ子の深さ | 30 |
| 1通で見る MIME パートの数 | 500 |
| 整形する本文の長さ | 30万文字（超えたら整形せず先頭だけを出し「全文は Gmail で確認」と添える） |
| CSS を探す本文の長さ | 10万文字 |
| リンク抽出・転送判定にかける HTML | 200万文字 |
| 取り出すリンクの数 | 300（リンクの文字は150文字まで） |
| HTML 本文で返す cid: 画像の数 | 30 |
| 画面で差し込む cid: 画像1枚の大きさ | 10MB |

### 11.3 解析（`messageParse.ts`）
- **文字コード**：Gmail API はテキストのパートを UTF-8 に直して返すのに、charset ヘッダーは元のまま残す（実機で確認）。そのため、**まず UTF-8（不正なら例外にする設定）として読み**、UTF-8 として正しくないとき・ISO-2022-JP の切り替えの印（ESC `$B` など）があるときだけ、書かれた charset（ISO-2022-JP・Shift_JIS・EUC-JP など。別名は `normalizeCharset` で揃える）で読み直す。
- **ヘッダー**：`decodeMimeHeader` で RFC 2047 を戻す。同じ charset の隣り合った符号化語は、間の空白を除いてつなげる（折り返された日本語の件名に空白が入らないように）。
- **本文**：`text/plain` を優先し、無ければ HTML からテキストを作る（`getTextBody`）。HTML は最も長い `text/html`（`getHtmlBody`）。
- **整形（表示上だけ）**：
  - `stripQuotedReply`：最初の `>` 行から後ろを引用として折りたたむ。その直前（空行をさかのぼった行）が引用の見出し（`YYYY年M月D日`・`さんは書きました`・`On ... wrote:`）ならそこから折りたたむ。`>` 行が無くても、末尾に残った日英の見出し行以降は取り除く。
  - `stripLooseCssRules`：壊れた text/plain に紛れ込んだ CSS の規則を取り除く（10万文字まで）。
  - `cleanseBody`：これらをまとめて行う（30万文字まで）。
  - `stripHtmlQuote`：HTML の `gmail_attr` / `gmail_quote` の div や blockquote 以降を取り除く。
  - `looksLikeForward`：件名が `Fwd:` / `Fw:` で始まるか、本文（200万文字まで）に `forwarded message` があり、その行が `>` で始まっていなければ転送メールとみなす。転送なら引用を取り除かない（中身そのものなので）。
- **リンク**：`extractHtmlLinks` で HTML の `<a href>` を `indexOf` でなめて取り出す（`https?://` だけ）。テキスト版の本文ではリンク先が失われるため。
- **添付**：`extractAttachments` で添付の一覧を作る。S/MIME の署名（`application/pkcs7-signature` など）は除く。本文から cid: で参照されていない名前のないインライン画像（iPhone のメールの写真など）は `image.<拡張子>` という名前を付けて添付として並べる（どこにも出ずに消えないように）。
- **`parseMessageDetail`**（`Email` 型に変える）：`subject`（無ければ「(件名なし)」）・`from`・`to`（無ければ `Delivered-To`）・`cc`・`bcc`（自分が送ったメール＝送信済みにだけ入る）・`replyTo`・`date`・`messageIdHeader`・`references`・`inReplyTo`（転送メールでは付けない）・`isForward`・`body`（整形後）・`snippet`・`labelIds`・`attachments`・`htmlLinks`・`hasHtml`。
- **`parseMessageLite`**（本文を取らない軽い取得〔`lite=1`。`format=metadata` で `liteMessageQuery` のヘッダーだけを取る〕を `Email` 型に変える）：ヘッダーの項目は `parseMessageDetail` と同じ（共通の `parseHeaderFields`）。`partial: true` を付け、`body` は冒頭（`snippet`）を `cleanseBody` で整えたもの（画面を空にしない）、`isForward` は件名と冒頭での仮の判定。metadata ではパートの組み立てが返らないので、**`attachments`（添付の一覧）・`hasHtml`・`htmlLinks` は付けない**（`undefined`＝まだ分からない。「添付なし」の `[]` とは別）。すでに知っている値（端末のキャッシュ・本文を取ってある一覧）は、軽い取得で消さない（`historySync.ts` の `preferLoaded`：本文を取ってあるメールはラベルだけ新しくし、本文の無いものどうしは新しいほうに、添付の一覧・`hasHtml`・転送かを引き継ぐ）。本文を取ったとき正しい値に入れ替わる（§11.1）。添付の有無が分からない間は、添付のボタンを出さない。

### 11.4 HTML 本文（`html=true`）
- `fields=payload` で取り、`getHtmlBody` で最も長い HTML を選ぶ。転送メールでなければ `stripHtmlQuote` で引用を除く。
- 本文から `cid:` で参照されている画像の情報（`contentId`・`attachmentId`・`mimeType`・`size`）を最大30件返す。画面は本文を先に出し、画像は**同時に3枚まで**添付 API で取りにいって、あとから差し込む（`replaceCidImages`）。サーバーにも端末にも保存しない。1枚が10MB を超えるものは差し込まず、「Gmail で開く」を案内する。
- 表示の下ごしらえ（`emailHtml.ts`）は §15.3。

---
## 12. `app/lib/` モジュール仕様

React に依存しない純粋関数を置く。ほぼすべてに `*.test.ts` がある。★の付いたものは、**既存のデータとの互換や送信の忠実性に直結する**。変えるときは、§8.2 の形・§10 の送信の仕様を崩していないかをテストと §17.2 の比較テストで確かめる。

### 12.1 キー・グルーピング・フィルター
| ファイル | 役割 |
| --- | --- |
| ★`roomKey.ts` | `encodeRoomKey(account, localKey, ownAddress?)` / `decodeRoomKey(roomKey)`（`{ accountEmail, localKey, ownAddress, partnerKey }`）・`localKeyFor` / `splitLocalKey`（§7.7）。区切りは `\u0000`（表示名やアドレスに絶対に出てこない文字）、ローカルキーの中の自分のアドレスと相手の区切りは `\u0001`。`LocalKey` / `RoomKeyStr` の branded type、`asLocalKey`、`keysOf`。**区切り文字で直接 `split` してはいけない** |
| `groupEmails.ts` | グループの参加者（`participantsOf`・`autoGroupKey`・`isAutoGroupKey`・`autoGroupAddressesFromKey`・`autoGroupParticipants`・`autoGroupName`。§12.1 の 5）。`groupEmailsByOwnAddress(emails, account, book, chatConfigs)`：自分のアドレスごとに分けてから `groupEmailsByRoom` をかける（§7.7。画面はこちらを使う）。`groupEmailsByRoom(emails, myAddress, chatConfigs, myAliases)`：1アカウント分をローカルキーでまとめる（エイリアスは Reply-To が自分宛てかの判定にだけ使う）。`mailPartnerOf`：受け取ったメールの相手（Reply-To 優先）。`roomPartner`：ルームの相手の表示名とアドレス（画面の `getRoomAddress` / `getRoomRecipient` が使う）。`mergeAccountGroups`：アカウントごとの結果を複合キーにして合体する。`groupMemberAddresses`：グループのメンバーの保存したアドレス |
| `ownAddresses.ts` | 自分のアドレス（§7.7）。`buildOwnAddressBook`・`ownAddressList`・`canSendFrom`・`isReceiveOnlyAddress`・`checkReceiveOnlyAddress`・`isValidOwnAddress`・`resolveOwnAddress`・`assignOwnAddresses`・`sendAsLoadStatus`（sendAs の読み込み中・読めなかったアカウント） |
| `visibleBoxes.ts` | **表示中の場所**（§13.2）。`DEFAULT_VISIBLE_BOXES`（受信箱＋送信済み）・`BOX_LABELS`（場所の名前。色分けをやめたので文字で出す）・`isInVisibleBoxes`・`isShownEmail`（表示中の場所か、読み込みボタンで読み込んだメールか）・`shouldListChat`（チャットを一覧に出すか。§14.3）・`isChatViewReady`（トーク画面と入力欄を出すか。§14.4）・`searchBoxDefaults`（検索モーダルの場所の絞り込みの初期値。§14.7） |
| `chatArchive.ts` | **チャットのアーカイブ**（§13.10）。`chatArchiveQuery`（候補を集める Gmail の検索式。アーカイブは `in:inbox`、解除は `-in:inbox -in:sent`。個人は `from:相手`、グループはメンバー全員が差出人か宛先にいるもの。検索式を壊すアドレスなら検索しない）・`needsVerification`（グループと、自分のアドレスが2つ以上あるアカウントの個人チャットは、詳細を取って確かめる）・`belongsToArchivedChat`（個人＝その相手から届いた〔Reply-To 優先〕、グループ＝参加者の組み合わせが同じ。どちらもそのチャットの自分のアドレスに届いたもの）・`isChatArchiveRule` / `archivedRoomsOf`（まだ移していない以前の継続ルールの行と、そのチャット。`ArchiveRef` の `legacy`）・`archivedRoomsFromFilters`（チャットのアーカイブの Gmail のフィルターから、アーカイブしているチャット。`ArchiveRef` の `gmail`）・上限 `MAX_CHAT_ARCHIVE_IDS = 5000` |
| `gmailFilters.ts` | **Gmail のフィルター**（§13.11）。`conditionSetToQuery`（条件セット→検索式。`from:("語")`・`to:`・`subject:`・本文の語・`-` で含まない・`has:attachment`・`is:unread`・`deliveredto:(a OR b)`。語の引用符・括弧は除き、1500文字まで）・`unsupportedConditions`（Gmail で表せない条件：送信方向・返信・転送・形式・期間）・`actionsToGmail` / `gmailToActions`（複数の実行↔ラベルの付け外しと転送。§13.11）・`actionToGmail`（以前の1つだけの実行。移行用）・`extrasToCriteria` / `criteriaExtras` / `sizeToBytes` / `bytesToSize`（サイズ・チャットを除外）・`sanitizeRawCriteria`（Gmail の形式）・`parseGmailFilter`（Gmail のフィルター→条件。表せない式は null）・`describeGmailCriteria` / `describeGmailAction`（表せないものをそのまま見せる）・`chatArchiveFilter` / `chatArchiveOf`（チャットのアーカイブのフィルター）・`filterKey` / `filtersToCreate`（同じ条件・実行のものは作らない）・`legacyFilterToGmail`（以前の D1 のフィルターの変換。できなければ理由）・`criteriaSearchQuery`（既存のメールに当てる検索式） |
| `filterMatch.ts` | `isMineEmail`・`getFindBarBoxKey`・`BOX_KEY_TO_LABEL`・`isActionBoxRestricted`・`messageMatchesFilter`（本文をまだ取っていないメールは、本文が要る条件では当てない）・`criteriaNeedsContent`（本文の語・転送・HTML・添付・返信の条件があるか。壊れた条件も true）・`getConditionSets`・`chatConfigTab`（個人／グループ）・`parseChatListTab`（保存した種類のタブを読む。旧 `filter` は個人）・`isLegacyFilterChat`（廃止したフィルターチャットの行か）・`isEmptyFilterCriteria`（下記）。2026-12-13 に検索・タブの条件を足した：`recipientRole`・`datePreset`（`datePresetRange`）・`attachmentType`（`attachmentKindOf`）・`attachmentName`・`size`・`isStarred`・`isImportant`・`isGroup`（`otherParticipantCount`）・`isMailingList`・`isCalendarInvite`・`category`（`matchesCategory`）・`hasLink`・`fromDomain`（`normalizeDomain`）（Gmail のフィルターでは使わない。`unsupportedConditions`）、`setNeedsHeaderInfo` |
| `mailboxOps.ts` | 移動・削除・既読／未読のラベル（`labelChangeFor`：`INBOX` は INBOX を付け TRASH・SPAM を外す／`ARCHIVE` は INBOX・TRASH・SPAM を外すだけ（Gmail にアーカイブのラベルは無い）／`SPAM` は SPAM を付け INBOX・TRASH を外す／`TRASH` は TRASH を付け INBOX・SPAM を外す。`readLabelChange`）、`sanitizeMessageIds`、`chunkIds`（`BATCH_MODIFY_LIMIT = 1000`）、`groupIdsByAccount`、`emailIdsByAccount`（メールの写しをアカウントごとに分ける）、`MoveGroup`（移動のまとまり。`account` 付き）。サーバーと画面の両方で使う |
| `gmailBatch.ts` | Gmail のバッチ取得の組み立てと読み取り（`buildBatchBody`・`boundaryOf`・`parseBatchResponse`〔Content-ID の番号で要求順に並べる。改行は CRLF・LF どちらも。パートの数は要求した数まで〕・`classifyBatchItem`〔2xx は ok、404・400 は missing、401、429・5xx・レート制限の 403・読めない応答は retry、ほかは failed〕・`BATCH_CHUNK = 20`）。通信は `api/emails/route.ts` の `batchGetMessages` |
| `gmailQuota.ts` | Gmail の利用上限の見積もり（§13.6）。`UNITS`（API ごとのユニット数）・`estimateEmailsApiUsage(url)`（`/api/emails` の URL から、アカウントと使うユニット数を見積もる）・`createUsageLedger`（アカウントごとの直近1分の使用量。`waitMs` は枠に収まるまでの待ち）・`createSharedLedger`（タブ間で共有）・`BUDGET_UNITS_PER_WINDOW` / `BUDGET_WINDOW_MS` |
| `requestGate.ts` | `/api/emails` の同時数・優先順・利用上限の配分（§13.6）。`createRequestGate`・`gatedFetch`・`chargeUnits` |
| `bodyPlan.ts` | 本文をまだ取っていないメールを、スレッド単位（同じスレッドで3通以上。`THREAD_FETCH_MIN`）か ID 指定かに分ける `planBodyTasks`（§11.1） |
| `groupPaging.ts` | グループチャットの、メンバーごとのページトークンの状態をまとめる。`PAGING_DONE_STATES = ["END_ALL", "END_LIMIT"]`、`pendingMembers`、`aggregateGroupPagingState`（まだ読める人がいれば `MORE`） |
| `archiveList.ts` | 設定のアーカイブリスト（§14.6 の `archive_list`）。`archiveSearchQuery`（「メール」タブの Gmail の検索式。`-in:inbox -in:sent -in:drafts -in:spam -in:trash` に、検索語を語ごとに引用符で囲んだ語句として AND でつなぐ。引用符・制御文字は空白にし、`OR`・`in:inbox`・括弧・`-` も語句の中の文字になるので、アーカイブの条件の外に出られない。長さ200文字・10語まで）・`isArchivedMail` / `mergeArchivePage`（取得したメールを場所の判定でも確かめてから一覧の後ろに足す）・`removeDone`・`archivedChatRowsFor`（チャットのアーカイブの Gmail のフィルターと、まだ移していない以前の継続ルールの行。名前の順）・`filterArchivedChatRows`（チャット名・相手／参加者のアドレス・自分のアドレス）・`toggleSelected` / `allVisibleSelected` / `toggleAllVisible`（表示中の全選択） |

**`isMineEmail(email, myEmail | myEmail[])`**：`email.isMe` が true なら自分。そうでなければ、From の `<アドレス>`（無ければヘッダー全体）を小文字にして、自分のアドレス（複数可）と**完全一致**で比べる。`.includes` で部分一致させてはいけない（`a@gmail.com` が `ba@gmail.com` を自分と誤判定する）。

**保存場所の判定（`getFindBarBoxKey`）**：`TRASH` ならゴミ箱 → `SPAM` なら迷惑メール → `SENT` か `isMe` なら送信済み → `INBOX` なら受信箱 → どれでもなければアーカイブ。チャット・検索（`getSearchBoxInfo`）・場所ごとの確認画面（`categorized_action_select`）・アクションバーのボタン・フィルターのすべてでこれを使う。ゴミ箱・迷惑メールにある送ったメールは、純正 Gmail の送信済みにも出ないので、ゴミ箱・迷惑メールとして扱う（受信箱へ移せる。削除はできない）。以前は送信済みを最優先にしていたため、送信済みの付いたメール（エイリアスから届いたメールなど）をゴミ箱へ移すと、検索の「ゴミ箱」に出ず、送信済みとして移動もできず、受信箱へ戻せなかった（2026-12-11 本番）。

**操作できない場所（`isActionBoxRestricted`）**：スターを付ける（`star`）はどの場所のメールにもできる（純正 Gmail と同じ）。アーカイブはアーカイブ済みではできない（迷惑メール・ゴミ箱のメールはアーカイブへ出せる）。削除はゴミ箱ではできない。移動は送信済みではできない。既読・未読にするはどこでもできる。**送信済みのメールのアーカイブと削除は 2026-12-14 にできるようにした**（本人の指示）：削除はゴミ箱へ移し（場所がゴミ箱になり、ほかのゴミ箱のメールと同じく、トークでは「ゴミ箱のメールが含まれています。読み込みますか？」のボタンで読み込む）、アーカイブは純正 Gmail と同じく受信箱から外すだけ（Gmail に「アーカイブした送信済み」の状態は無く、送信済みに残るので、表示もそのまま）。ゴミ箱にある送ったメールは場所がゴミ箱なので削除できないまま、移動も送信済みでは使えないまま。削除の確認には送信済みの件数も出す。迷惑メール・ゴミ箱に入った送ったメールは、ほかのメールと同じく表示中の場所の外として読み込みボタンで出す（チャットを開いたときの取得は `includeTrash` で迷惑メール・ゴミ箱も取る。確認済み）。

**グルーピング（`groupEmailsByRoom`）の規則**（ここを変えると既存のチャットの分かれ方が変わる）：
1. `senderRoom` が付いたメールは、そのルームに入れる。
2. 自分のメールでなければ、相手を決める（`mailPartnerOf`）。**Reply-To に自分（エイリアスを含む）以外のアドレスがあれば、その最初のアドレスをそのメールの相手にする**。ルーム名は Reply-To の表示名、無ければ Reply-To のアドレス（From の表示名は使わない。問い合わせフォームのように From が共通で Reply-To が人ごとに違うメールを、1つのチャットに混ぜないため）。Reply-To が無ければ、From の表示名（`<` の前、`"` を除いて trim。空なら `Unknown`）をルーム名にする。**同じ相手のアドレスで表示名が複数あるとき**（「高澤悠樹」と「髙澤家」など）は、1つのルーム名にまとめる（`canonicalRoomNames`：設定〔ピン留め・名前の変更など〕のある名前を優先し、無ければいちばん新しいメールの表示名。アドレスだけの名前より表示名を優先）。「自分のメール」は From がそのアカウントか、そのエイリアス（別のアドレスから送信）のもの（`isOwnMail`）。From が主アドレスのプラスエイリアスのものは、主アドレスと同じく、受信箱にあっても自分のメールにする（宛先が sendAs の別アカウントのアドレスで、そのアドレスあてのメールがこのアカウントにも届くと、Gmail は送ったメールに `INBOX` も付ける。受信箱にあるから受け取ったメールにしていたため、プラスエイリアスから送ったメールがそのアドレス〔宛先〕のチャットに受け取ったメールとして入り、エイリアスのチャットに出なかった。2026-12-11）。ほかのエイリアスからのメールは、そのアカウントに届いたもの（`INBOX` がある・To / Cc に差出人とは別の、そのアカウントに届くアドレスがある）は受け取ったメールにする。「そのアカウントに届くアドレス」は主アドレス・受信専用アドレス・sendAs のうち主アドレスのプラスエイリアス（`ownAddresses.ts` の `receivingAddresses`）で、sendAs のほかのアドレス（連携しているほかのアカウントなど）は別の受信箱なので数えない（数えていたため、登録したプラスエイリアスから sendAs に登録した連携アカウントへ送ったメールが受け取ったメールになって送信済みが外れ、再読み込みのあとチャットから消えていた。2026-12-11）（エイリアスが連携しているほかのアカウントのアドレスのとき、そこから届いたメールに Gmail が `SENT` を付けるため。画面に出すコピーでは `SENT` を外す。検索・削除・場所の判定に使う一覧（`allUniqueEmails`）でも同じく外す〔`normalizeAliasReceived`〕。受け取った欄の表示〔`receivedRole`〕でも差出人のアドレスは自分に数えない）。
3. 自分が送ったメールは、まずメモリ上で `INBOX` ラベルを外す。**To / Cc / Bcc のどれかに相手のアドレス（またはルーム名と同じ表示名・アドレス）が入っている、同じアカウントの個人チャットすべてに入れる**（完全一致。部分一致では入れない。グループのルームは対象外）。どれにも当たらなければ、To の最初の宛先の表示名（無ければアドレス）、To が無ければ Cc、Cc も無ければ Bcc の最初で新しいルームを作り、あとの送ったメールの照合先にもする。`isMe: true` を付ける。1通が複数のルームに入るので、画面の `emailRoomMap`（メッセージ ID → ルーム）は「どれか1つのルーム」を返す。連携アカウントどうしでやり取りしたメールは、両方のアカウントに**同じメッセージ ID** で入ることがあるため、メールの一覧は「アカウント＋ID」（`mailIdentity`）で重ね、差分のラベル・削除はそのアカウントのメールにだけ当てる（`applySyncResult` の account）。画面に出ているメールのルームは `roomOfEmail`、メッセージ単位の設定のキーは `messageConfigKey(id, そのメールの accountId)`、移動・削除・既読などの Gmail への操作は開いているチャットのアカウントを優先する（`accountOfMessage`）。アカウントの判定にはそのまま使える（どのルームでも同じアカウント）。ピン留めで覚えるルームは、開いているチャットに入っていればそのチャットにする（`roomOfMessage`）。
4. まだ返信が無くアドレスそのものがルーム名になっているルームは、同じアドレスの表示名ルーム（グループではないもの。相手のアドレスは Reply-To 優先）があれば、そちらに統合する（同じ相手のチャットが2つに分かれないように）。
5. **グループ（参加者の組み合わせ。2026-12-10 から）**：メールごとに**自分を除く参加者の集合**を求める（`participantsOf`。送ったメールは To＋Cc、受け取ったメールは差出人＋To＋Cc。**Bcc は数えない**。受け取ったメールで To・Cc に自分がいなければ、Bcc などで受け取ったものとして対象外＝差出人の個人チャットだけに出す）。ここでの「自分」は、このアカウントに届くアドレス（`receivingAddresses`：主アドレス・受信専用アドレス・主アドレスのプラスエイリアス）と、そのチャットの自分のアドレス（`participantSelfAddresses`）。sendAs のほかのアドレス（連携しているほかのアカウントなど）は別の人の受信箱なので、参加者（相手）として数える（手動のグループのメンバーの照合・自動のグループの参加者と名前・チャットのアーカイブの判定〔`chatArchive.ts`〕も同じ）。sendAs すべてを自分として除いていたため、連携アカウント同士で相互に sendAs 登録していると、相手のアカウントあてのメールで相手まで除かれ、そのアカウントと自分のエイリアスの手動グループが0件のままだった（2026-12-11）。
   - その集合とメンバーがちょうど同じ**手動のグループ**（`isGroup` かつ `filterCriteria` が無いもの。メンバーの実アドレスは作成時に確定した `groupMemberAddresses` だけを使い、保存が無い・数が合わない〔壊れた〕グループは集めない）があれば、そのグループに入れる。メンバーに自分のアドレス（エイリアスなど）があるグループは、それを除いたメンバーと集合を比べ、除いた自分のアドレスがそのメールの To・Cc（受け取ったメールは差出人も）にいることも条件にする（グループから初期値の宛先で送ったメールがそのグループに入るように。自分のアドレスを除かずに比べていたため、相手1人と自分のエイリアスのグループから送ったメールがグループに入らず個人チャットにだけ出ていた。2026-12-11）。手動のグループから送ったメールは各メンバーの個人チャットにも入れる（以前からの動き）。手動のグループはメールが0通でも空のチャットとして返す。
   - 無ければ、**どのグループにも入れない**（個人チャットへの振り分け〔上の 1〜4〕だけ）。**自動のグループは 2026-12-14 に作るのをやめた**（本人の指示。複数人あてのメールで新しいグループを作らない）。以前に名前変更・ピン留めで保存した自動のグループ（`autoGroup` の印・`auto:` のキー）は消さず、保存したメンバー（`groupMemberAddresses`）で**通常のグループ**として集める（メールが0通でも空のチャットとして出す、削除はグループの設定の削除、送信先の初期値はメンバー全員）。以下は以前の自動のグループの決まり（保存したもののキー・名前に使う）：ローカルキーは `autoGroupKey`：小文字のアドレスを並べ替えて `,` でつないだものに `auto:` を付ける。200文字を超えるときは、並べ替えた集合のハッシュ（FNV-1a を種を変えて2回、16桁の16進）で `auto:#…` にする。**人数の制限は無い**。To・Cc の並び順や、送った／送られたの違いでは別のグループにしない。判定はメール単位（スレッドの途中で Cc が増えたら、そのメールからグループにも出る）。単位はアカウント×自分のアドレス。
   - 自動のグループは D1 に何も書かず、毎回メールから作る（`useRooms.ts` の `roomConfigs` が、保存した設定にグループとしての値〔`isGroup`・`autoGroup`・`groupMembers`／`groupMemberAddresses`＝参加者のアドレス〕を重ねる）。名前は参加者の名前（無ければアドレスの @ の前）を「、」で並べたもの（`autoGroupName`）。名前変更・ピン留めをすると、その値ごと `autoGroup: true` の印つきで保存される（同じキーなので、保存したあとも同じメールが集まる）。自動のグループの「削除」はメールの削除（グループの設定の削除ではない）。
   - 受信専用・送信専用のモード（`groupMode`）は廃止した。保存されていても読まない（すべて通常のグループ）。
6. 各ルームを日時の新しい順に並べる。

**フィルターチャットの廃止（2026-12-11）**：以前の、条件で集めるフィルターチャット（`applyFilterGroups`）は廃止した。チャットは個人とグループだけで、フィルターは継続アクション（§13.11）にだけ使う。中身のメールは個人・グループのチャットにそのまま出る。

**フィルター条件（`FilterCriteria`）**：
```ts
type TextRule = { field: "recipientName" | "recipientAddress" | "subject" | "body"; mode: "contains" | "not_contains"; keyword: string };
type ConditionSet = {            // セットの中は AND
  direction?: "received" | "sent";
  textRules?: TextRule[];
  dateRange?: { from?: string; to?: string };   // "YYYY-MM-DD"（閲覧者の地域時間のその日の 0:00〜23:59:59.999）
  hasAttachment?: boolean;
  isReply?: boolean;             // replyToId か inReplyTo があるか
  isForward?: boolean;
  format?: "html" | "text";
  isUnread?: boolean;            // 未読か（UNREAD ラベル）
};
type FilterCriteria = {
  conditionSets?: ConditionSet[]; // セットどうしは OR。空なら場所とアカウントだけで絞る
  boxes?: ("inbox" | "archive" | "sent" | "spam" | "trash")[];
  accountEmail?: string;          // このフィルターのアカウント。必ず入る。無いフィルターは壊れた設定として、どのメールにも一致させない
  ownAddresses?: string[];        // 受け取ったアドレス（小文字）。空・未指定＝そのアカウントの全アドレス（§7.7）
};
```
- `messageMatchesFilter(email, criteria, myEmail, own?)` の `own` は `{ mine, ownAddress }`（そのアカウントの自分のアドレスすべてと、そのメールの自分のアドレス。画面では `ownContextOf(e)`）。送受信の方向・「自分でない方」は `mine` で判定する。`own` が無ければ主アドレスだけで判定し、メールの自分のアドレスは主アドレスとみなす。
- 相手の名前・アドレスの条件は、`direction` が `sent` なら To、`received` なら From、未指定なら「自分でない方」を見る。比較は小文字にした部分一致。
- 語が空・壊れている条件、`accountEmail` の無いフィルター、`conditionSets` が配列でないフィルターはどのメールにも一致させない。`messageMatchesFilter` 全体を `try/catch` で囲み、例外なら「一致しない」にする（壊れた設定で画面を落とさない）。
- `isEmptyFilterCriteria`：条件セットも場所もアカウントも無いフィルターは、誤って全件に効かないよう弾く。

### 12.2 同期・解析・送信
| ファイル | 役割 |
| --- | --- |
| `historySync.ts` | `summarizeHistory(records)`：history の記録を「新着 `added`・削除 `deleted`・ラベルが変わった `labels`（変わった後のラベル）」にまとめる。新着のあとに消えたものは両方から外す。新着のラベルはまとめない（詳細を取るので）。`matchesBoxFlags(labelIds, flags)`：今のチェックボックスで表示する場所か（下書きは出さない。迷惑メール・ゴミ箱・送信済みのどれもオフなら、迷惑メールとゴミ箱は出さない。アーカイブがオンなら「受信箱がオン、または受信箱ではない」）。`applySyncResult`：削除を外し、ラベルを書き換え、新着を足す（すでに画面にあるか、表示する場所に入るものだけ）。`idsToFetchForLabelChanges`：ラベルの変化で表示する場所に入ってきた、画面に無いメールの ID。`mergeEmails`・`applySyncResult` は `preferLoaded` で、本文を取ってあるメールを本文なしの取得（`partial`）で上書きしない（ラベルだけ新しくする） |
| ★`messageParse.ts` | §11.3 |
| ★`mime.ts` | §10.3。`buildMimeSegments`・`buildGmailUploadBody`・`encodeMimeHeader`・`decodeMimeHeader`・`formatAddressHeader`・`splitAddressList`・`parseAddress`・`normalizeCharset` |
| ★`replyCompose.ts` | §10.4・§10.5 |
| ★`recipients.ts` | §10.4。`planReply`（純正 Gmail と同じ返信・全員に返信の宛先） |
| ★`composeRecipients.ts` | §10.4。入力欄の送信先：`normalizeRecipients`（重なり・上限・形）・`recipientsFromHeader` / `recipientsHeader`・`summarizeRecipients`（「山田さん ほか2名（Cc 1・Bcc 1）」）・`pickMoveTarget`・`excludesPartner`・`replyChoices`・`originalParticipants`・`quoteGoesToOutsiders`・`validateSendHeaders`（サーバーの宛先の検証）・`sentRecipientCounts` / `receivedRole`（宛先の表示設定） |
| ★`sendVerify.ts` | §10.1・§10.6 |
| `sendTrace.ts` | 送信の印（`createSendTrace` / `nextSendRequest` / `pickSendTrace`。§10.6 の 8） |
| ★`emailHtml.ts` | §15.3 |
| ★`composeHtml.ts` | §10.3・§15.6。入力欄の HTML：`sanitizeHtml(html, "paste" / "trusted")`（安全化。貼り付けは §2 の書式だけに減らす）・`normalizeComposeHtml`（純正の形に整える）・`composeHtmlToText`（テキスト版）・`withSignature` / `signatureOf` / `sameSignature`・`buildQuoteHtml` / `withQuote` / `hasQuote`・`isComposeBodyEmpty`（署名・引用を除いて文字・画像・表があるか）・`mapImageSources` / `imageCids`（blob: と cid:）・`imageDimensions`（小・最適・元のサイズ）・`makeInlineContentId`・`textToComposeHtml`（文字だけの古い下書き）・`isDangerousElement` / `isDangerousAttribute`（安全化と見張りで共通の決まり）・上限 `COMPOSE_LIMITS`。ブラウザでだけ使う `safeFragment` / `replaceContent` / `insertSafeHtml`（入力欄に HTML を入れる唯一の入口） |
| ★`htmlTree.ts` | HTML を1回なめて木にする（`parseHtml`。入れ子は100まで、超えた部分は文字だけ）・戻す（`serializeHtml`。値と文字は必ずエスケープ）・文字参照を戻す（`decodeEntities`）。DOMParser を使わないので、テスト・Worker でも同じに動く |
| `composeEditor.ts` | 入力欄の編集の処理（ブラウザでだけ動く。`ComposeEditorController`）：iframe の最初の HTML（`editorSrcDoc`）、イベント（入力・変換・ショートカット・貼り付け・ドロップ・選択）、見張り（MutationObserver）、書式の操作、本文中の画像、高さ、引用・署名のたたみ方。§14.4・§15.6 |
| ★`inlineImages.ts` | `validateInlineImages`：送信の API に届いた本文中の画像の検証（§10.3） |
| ★`outgoingMail.ts` | 送る中身の仕上げ（送信と Gmail の下書きの保存で共通）：`finalizeOutgoing`（HTML を純正の形に整え、件名・`threadId`・`In-Reply-To`・`References`・From・Reply-To・添付・本文中の画像を API の形にする。下書きの添付は `draftAttachments` に分ける）・`headersOf`（送信先から To / Cc / Bcc）・`fromHeaderOf` |
| ★`gmailDrafts.ts` | §13.7。Gmail の下書きとの同期の判断：`draftFingerprint` / `normalizedFingerprint`（中身の指紋）・`hasUnsavedChanges`（最後の保存から書き換えたか）・`planDraftSave`（保存・消す・何もしない）・`judgeDraftSend`（`drafts.send` の結果の扱い）・`planDraftReconcile`（一覧と端末の下書きを比べる）・`draftTargetAddress`（出し先）・`normalizeDraftCids`・`readGmailLink`（端末に残す同期の状態の検証） |

### 12.3 暗号・保存
| ファイル | 役割 |
| --- | --- |
| ★`tokenCrypto.ts` | `encryptSecret` / `decryptSecret` / `hmacId` / `EncryptionKeyMissingError`（§8.2。鍵が無ければどれも例外） |
| ★`addressKey.ts` | `normalizeAddress` / `isAddressKey` / `addressKeyFor`（`a1:`。空のアドレスは例外） |
| ★`configCrypto.ts` | `sealRow` / `openRow`（`h1:` と封筒。`openRow` は `sealRow` の形でない行を `null` にする）、`isReservedRow`、`isSealedChatId` |
| ★`configStore.ts` | §8.3・§8.3.1（`openConfigs`・`openSessionConfigs`・`saveSessionConfig`・`deleteSessionConfig`・`saveCommonSettings`・`saveAccountSettings`・`UnknownAccountError`）。`stripMailBodies`（保存の前に JSON から `data` を取り除く守り） |
| `googleScopes.ts` | `GOOGLE_OAUTH_SCOPE`（§7.1） |
| `linkedAccountsStore.ts` | §8.4（`promoteLinkedAccount`、設定の読み書きで使う軽い `listLinkedAccountEmails` を含む） |
| ★`syncedSettings.ts` | **共通設定**（`SYNCED_SETTING_TYPES`）：`customTabs`（「タブを編集」で足したタブの配列。`sanitizeCustomTabs` で整える。§14.3）、`sendUndoSeconds`（送信取り消しの秒数。0＝オフ、5〜30。`normalizeUndoSeconds`。§10.6）、`hiddenTabs`（非表示にしたスター付き・重要タブ。`"starred"` / `"important"` の配列。`sanitizeHiddenTabs` で整える。§14.3）、`uiPrefs`（Re:Mail 独自の表示の設定。`uiPrefs.ts` の `sanitizeUiPrefs` で整える：`chatSort`・`theme`・`fontSize`・`enterToSend`・`linkPreview`・`startupTab`・`accountTabOrder`・`hiddenAccountTabs`・`accountColors`・`hideFromPersonal`。§14.1・§14.3・§14.6）。以前の `iconLabels`（文字／アイコン表示。2026-12-14 に廃止し常にアイコン）と、場所のチェックボックス `inbox` / `archive` / `spam` / `trash` / `sent` と、アカウント・自分のアドレスの表示チェックボックス `accounts` / `ownAddresses` は廃止し、D1 に残っていても読まずに捨てる〔次に保存したときに消える〕）、`updatedAt`（ミリ秒。写しのどれが新しいかを決める）。画面が持つのは `COMMON_SETTING_KEYS`（`updatedAt` を除く）。**アカウント設定**（`ACCOUNT_SETTING_TYPES`）：`alwaysLoadImages` / `autoReadOnOpenChat` / `autoReadOnOpenMail` / `gmailDraftSync` / `showSentRecipients` / `showReceivedRecipients`（boolean）、`receiveOnlyAddresses`（受信専用アドレスの配列。形の正しいものだけ・小文字・重なりなし・20件まで。§7.7）。`sanitizeSyncedSettings` / `sanitizeAccountSettings` は一覧に無いものを捨てる。`syncedSettingsKey`（名前の順番に左右されない比較用の文字列）・`pickCommonSettings`・`newestCommonSettings` |
| `configName.ts` | チャット・メッセージの設定を `custom_name` に保存する形にする（`chatConfigSaveName`・`messageConfigSaveName`）。書くのは決めた値だけで、廃止した `forceFetch`・`ids`・`filterIncludeExisting` は書かない |
| `drafts.ts` | `loadDraft` / `saveDraft`（空なら消す）/ `removeDraft` / `removeAccountDrafts` / `clearDrafts`。中身のある下書きがあるチャットの一覧（`draftContentRooms` / `subscribeDraftContent`。書き換えるたびに合わせる。起動時は `scanDraftContent` で上限まで読む。チャットの複合キーだけで中身は持たない）。`ComposeDraft = { subject, body, replyToMessage, attachments[{filename,mimeType,size,data}], updatedAt }` |
| `attachmentCache.ts` | §8.7 |
| `mailListCache.ts` | §8.7・§13.1。`toCachedEmail`（本文と HTML のリンクを外し、本文の欄は冒頭にして `partial`）・`selectEmailsToCache`（そのアカウントの受信箱＋送信済みのメールを新しい順に `MAIL_LIST_CACHE_MAX = 300` 件。仮のメール・下書きは除く）・`readCacheEntry`（版・持ち主・アカウント・古さ〔7日〕・`historyId`・壊れた値を確かめる）・`readMailListCaches`・`saveMailListCache`・`pruneMailListCaches`・`removeAccountMailListCache`・`clearMailListCaches` |
| `mailBodyCache.ts` | §8.7・§11.1。本文の端末キャッシュ：`toBodyEntry`・`readBodyEntry`・`applyCachedBody`・`planBodyPrune`・`saveBodies`・`readBodies`・`removeBodies`・`pruneBodyCaches`・`removeAccountBodyCache`・`clearBodyCaches` |
| `syncTiming.ts` | 自動更新の間隔（`SYNC_INTERVAL_MS = 15秒`・`LINKED_STATUS_INTERVAL_MS = 60秒`。§13.4） |
| `deviceData.ts` | §8.7。`clearDeviceData()`（ログアウト：`remail_` で始まる localStorage のキーを `KEEP_ON_LOGOUT` 以外すべて、sessionStorage の `remail_` のキーすべて、添付・下書き・一覧と本文のキャッシュのストアと以前のピン留めのストア、`localforage.clear()`）。`clearAccountDeviceData(account)`（1つのアカウントだけのログアウト：`remail_draft_chats` からそのアカウントの分を除き、そのアカウントのタブを選んでいたら `remail_active_account_tab` を消し〔`isAccountTabOf`。残った先頭のタブに戻る〕、開いていたのがそのアカウントのチャットなら `remail_selected_sender` と `remail_scroll_main` を消し、`remail_ui_state` は丸ごと消す。添付・下書き・一覧と本文のキャッシュはそのアカウントの分だけ消し、以前のピン留めのストアは丸ごと消す）。`clearLegacyPinnedCache()`（以前のピン留めのストアを消す。起動時にも呼ぶ）。`DEVICE_OWNER_KEY = "remail_device_owner"` |

### 12.4 トークン・ログ・そのほか
| ファイル | 役割 |
| --- | --- |
| `googleToken.ts` | `getValidAccessToken(account, accessToken, expiresAt, refreshToken)`。期限まで60秒より余裕があればそのまま返す。そうでなければ `https://oauth2.googleapis.com/token` で `grant_type=refresh_token`。**同じアカウントへの同時のリフレッシュは、メモリ上の `inFlightRefreshes`（Map）で1回にまとめる**（同じ Worker インスタンスの中だけの対策）。失敗したら Google の応答（`error` を含む）を投げる。新しい `refresh_token` が返ればそれも返す |
| ★`safeLog.ts` | `logError` / `logWarn` / `logInfo`（§15.4） |
| ★`securityHeaders.ts` | §15.1 |
| `staticPage.ts` | §15.1。トップページを静的に配るための `extractInlineScripts`（src の無い `<script>` の中身）・`assertStaticPageHtml`・`buildHeadersFile`（`_headers` の中身。改行・2,000文字を超える行は失敗） |
| `advancedConditions.ts` | §14.7・§14.3。検索とタブの詳細条件（以前の Re:Mail 独自フィルターの条件）：`AdvancedCriteria`（条件セットの OR・場所・受け取ったアドレス）・`emailMatchesAdvanced`（`messageMatchesFilter` をメール自身のアカウントの条件として）・`advancedNeedsContent` / `emailsNeedingBodyForAdvanced`（本文が要る条件と、判定のために本文を取るメール）・`sanitizeAdvanced` / `sanitizeConditionSet`（決まった形と上限）・`summarizeAdvanced`・`matchesBoxes` / `sameBoxes`（検索の場所の選択） |
| `searchSelection.ts` | §14.7。検索結果の選択と一括操作：`selectedEmails`（アカウント＋ID で引く）・`bulkTargets`（アカウントごとの対象。場所で使えない・すでにその状態・仮 ID を除く）・`allStarred` / `allRead`（ボタンの向き）・`toggleKey` / `toggleAllKeys` |
| `otpDetect.ts` | §14.3。`isOtpEmail`（認証コードの判定。確認リンクは判定しない）・`isListedOtp` / `isListedOtpCached`・`isListedPromotion` |
| `chatTabEmails.ts` | §14.3。種類のタブの対象メール：`emailsForChatTab`（トークに出すメール）・`latestTabEmail`（一覧の行）・`sortRoomsByTabLatest`（並び） |
| `uiPrefs.ts` | §14.3・§14.6。`sanitizeUiPrefs`・並び（`compareBySort` / `sortFactsOf`）・アドレスのタブの並びと非表示（`orderAccountTabs` / `moveTabKey`）・テーマ（`resolveTheme`）・文字サイズ（`FONT_SIZE_PX`）・アカウントの色（`ACCOUNT_COLORS`）・起動時のタブ（`startupAccountTab`）・個人チャットに出さない種類（`roomHiddenFromPersonal`） |
| `uiKit.ts` | §14.1。内製部品（`components/kit.tsx`）の判定：`moveIndex`（選択・メニューの矢印キー／Home／End。使えない項目は飛ばし、端で回る）・`ariaChecked`（3つの状態のチェック→`aria-checked`）・`badgeLabel`（0以下は出さない、上限99を超えたら「99+」）；`filterOptions`（検索できる選択の絞り込み。入力60文字まで） |
| `calendar.ts` | §14.1。内製の日付選択（`DatePicker`）の判定：`parseDateInput`（実在する `YYYY-MM-DD` だけ）・`formatDateInput`・`todayInput`・`displayDate`・`monthGrid`（日曜はじまり6週42マス）・`shiftMonth` / `addMonths`（月末に丸める）・`addDays`・`moveDate`（キー操作）・`inRange` |
| `chatListUi.ts` | §14.3。チャット一覧の見た目と指の操作の判定：`avatarInitial` / `avatarHue`（行のアバターの頭文字と色。`/api/avatar` と同じ計算で、通信せずに描く）・`listTime`（行の時刻。今日は時刻、昨日は「昨日」、今年は月日、それより前は年月日）・`isChatActionRestricted` / `chatRowActions`（1件のチャットに出す操作の向きと押せるか。アクションバーと同じ決まり）・`movedBeyondSlop`（長押しをやめる指のずれ）・`horizontalSwipeOwner`（横の動きを行とアドレスのタブのどちらが受けるか）・`rowSwipeOffset` / `rowSwipeEnd`（行のずれと、離したときにアーカイブ・ボタンを開く・戻すのどれか） |
| `talkUi.ts` | §14.4。トーク画面の見た目と指の操作の判定：`bubbleCornerClass`（吹き出しの角丸。尻尾の側だけ小さく）・`messageMenuActions`（長押しメニューの既読／未読の向きと、アーカイブ・削除・移動を押せるか。アクションバーと同じ `isActionBoxRestricted`）・`talkSwipeOwner`（右への横の動きを、左端からなら一覧へ戻る、吹き出しの上なら返信が受ける）・`replySwipeOffset` / `replySwipeEnd`（吹き出しのずれと返信するか）・`backSwipeOffset` / `backSwipeEnd`（画面のずれと一覧へ戻るか） |
| `gmailSettings.ts` | §13.17。自動返信（`vacationFromGmail` / `vacationToGmail` / `parseVacationInput`・日付の入力の変換）・送信元（`parseSendAsPatch`・`signatureToText` / `textToSignatureHtml` / `signatureHasFormatting`）・言語（`GMAIL_LANGUAGES`・`isLanguageCode`）・ブロック（`blockFilterFor` / `blockedAddressOf` / `blockedList`） |
| `linkPreview.ts` / `linkPreviewFetch.ts` | §13.18。取得してよい URL の判定（`parsePublicUrl` / `isSensitiveUrl`）・本文から選ぶ（`previewCandidates`）・タイトルなどを読む（`parsePreviewMeta`）・サーバーでの取得（`fetchLinkPreview`） |
| `gmailScopeError.ts` | `isScopeMissing`（Gmail の 403 が権限不足か。フィルターと Gmail の設定で共通） |
| `webPush.ts` | §13.16。`isAllowedPushEndpoint`（送り先はブラウザのプッシュの受け口だけ）・`vapidJwt`（ES256。Web Crypto）・`sendEmptyPush`（中身の無いプッシュ） |
| `notifyCore.ts` | §13.16。`parsePubSubPush`・`watchNeedsRenewal`・`shouldPushNow`（20秒の間引き）・`sameSecret`・`notifyConfigured`・`buildNotification`（差出人・件名だけ）・`peekSince` |
| `notifyStore.ts` | §8.4.1。通知の D1 の読み書き（HMAC のキー・暗号化した中身）と、watch を止める判断（`orphanedAccountKeys`） |
| `gmailWatch.ts` | §13.16。`startWatch` / `stopWatch` / `ensureWatch` / `renewWatches`（Cron Trigger） |
| `notifyClient.ts` | §13.16。端末側：この端末で通知するアカウントの読み書き・画面に出す状態（`notifyStatus`） |
| `serverAccessToken.ts`・`gmailFetch.ts` | `/api/emails` と `/api/notify` で共通に使う、アカウントのアクセストークン（`resolveAccessToken`）と Gmail の読み取りの取得（`fetchWithRetry`） |
| `searchQuery.ts` | §14.7。検索の「検索」ボタン：`planServerSearch`（押せるか・Gmail の検索式・Gmail 側で絞れているか）・`conditionQueryTerms`（詳細条件→式）・`boxQueryTerm`（場所→式） |
| `searchMarks.ts` | §14.7。検索のラベルの条件と自分のアドレスの選択（`searchAddressOptions`・`accountsForAddresses`・`matchesSelectedAddress`）。ラベル：`emailMatchesMarks`（ラベルはアカウントごと・すべて付いたもの）・`accountsForMarks`・`marksLabelIds`（Gmail の `labelIds`）・`marksKey`（同じ条件で二度探さない）・`toggleSearchLabel`（10個まで） |
| `gmailLabels.ts` | §13.10・§14.6。Gmail のラベル（スター・重要マーク・ユーザーのラベル）：`sanitizeLabels`（labels.list の結果を整える。色は `#rrggbb` だけ）・`selectableLabels`（選べるのはユーザーのラベルだけ）・`cleanLabelName`（新しいラベルの名前。225文字まで・Gmail の決まった名前は不可）・`labelState` / `cycleLabelPending` / `displayedLabelState`（複数選んだときの全部／一部／無しと、押したときの変わり方）・`labelChangeFromSelection`（送れるのは `STARRED` / `IMPORTANT` / `Label_<数字>` だけ）・`applyLabelChange` / `labelChangeAffects` / `restoreLabels`・`messageUserLabels`・`isImportant` |
| `starred.ts` | §13.10・§14.3。Gmail のスター（`STARRED`）：`isStarred`・`applyStarLabels`（画面の一覧に先に当てる）・`isListedStarred`（スター付きタブに出すメール＝ゴミ箱・迷惑メールでない）・`starredRooms` / `importantRooms`（スター付き・重要タブのチャット。ピン留めが先。共通は `markedRooms`）・`isListedImportant`・`legacyPinsToStar`（以前のメッセージのピン留めの行をスターへ移す対象にする）・`normalizeFilterAction`（`pin` → `star`）。ラベルの付け外しは `mailboxOps.ts` の `starLabelChange` |
| `customTabs.ts` | §14.3。「タブを編集」のタブ：`CustomTab`（`id`・`conditionSets`）・`sanitizeCustomTabs`（上限：8個・10セット・10語・200文字）・`customTabName`（条件から名前を作る）・`addCustomTab` / `updateCustomTab` / `removeCustomTab`・`resolveChatTab`・`emailMatchesTab`（フィルターと同じ判定）・`customTabRooms`・`emailsNeedingBodyForTab` |
| `filterSummary.ts` | 条件セットの日本語の要約（`summarizeConditionSet`。フィルターの画面）と、タブの名前に使う短い表現（`conditionSetLabel`）。フィルターとタブの画面で共通 |
| `configSaveQueue.ts` | §12.6 |
| `gmailLink.ts` | `gmailOpenUrl(account, threadId)` → `https://mail.google.com/mail/?authuser=<アカウント>#all/<スレッドID>`（スレッド ID が16進でなければ `#inbox`） |
| `videoThumbnail.ts` | 動画の Blob から `<video>` でサムネイルを作る。0.3秒の位置に移動して canvas に描き、JPEG（品質0.7）の data URL と縦横比を返す。8秒で諦める |
| `errorMessage.ts` | `unknown` のエラーから文字列を取り出す（画面の表示用。ログには使わない） |
| `fakeD1.testutil.ts` | テスト用の D1 の偽物（`migrations/` を本物の SQLite に当てる。途中まで当ててから `applyMigration` で残りを当てることもできる） |
| `publicSession.ts` | §7.2 |
| `mailAppHelpers.ts` | `useMailApp` から移した計算：`mapWithConcurrency`（同時数を絞った並列処理）・`reconcileFakeSentEmails`（送信直後の仮のメール `fake-` と取得したメールの突き合わせ）・`parseAddressSet` / `sameAddressSet`・`countOccurrences`・`getSaved*Settings` |

### 12.5 型（`app/types/email.ts`）
`Email`：`id` / `threadId` / `subject` / `from` / `to` / `cc?` / `replyTo?` / `date` / `body` / `snippet` / `labelIds` / `isMe?` / `senderRoom?` / `attachments?: EmailAttachment[]` / `htmlLinks?: {text, href}[]` / `hasHtml?` / `replyToId?`（返信元のローカル ID）/ `inReplyTo?` / `messageIdHeader?` / `references?` / `isForward?` / `accountId?`（どのアカウントのメールか）/ `partial?`（本文をまだ取っていない。`body` は冒頭、`isForward`・`hasHtml`・`htmlLinks`・`attachments` は仮の値。§11.1）。
`EmailAttachment`：`filename` / `mimeType` / `size` / `attachmentId?`（送った直後のメールには無い）。

### 12.6 設定の保存の送り直し（`configSaveQueue.ts`）
- 設定の保存（`/api/config` の POST・DELETE）が、通信断・408・429・5xx で失敗したら、**2秒・5秒・15秒・30秒・60秒あとに**自動で送り直す（合計約2分）。`online` イベントが来たらすぐ送る。
- 設定の保存は上書きなので、何度送っても害が無い（メールの送信とは違う）。
- キーは行（アカウント＋chat_id、共通設定は専用のキー）ごと。同じ行に新しい保存が来たら、古い値は送らない。
- 400・401 など、送り直しても結果が変わらない失敗と、送り直しても届かなかったときは、トーストで伝える。送り直しの待ちに入ったときは「通信が戻りしだい自動でもう一度保存します。保存できるまでページを閉じないでください。」と伝える。
- 送り直す中身は相手の名前などを含むので、**端末に保存しない**（メモリだけ）。再読み込みすると消えることを画面で伝える。

---

## 13. 中核ロジック `useMailApp.ts`（と役割ごとのフック）

`HomePage.tsx`（トップページの中身。`page.tsx` はそれを静的に描くだけ。§15.1）と各コンポーネントは、このフックが返す `{ state, actions, computed, refs }`（型 `MailAppHook`）を受け取って描画するだけにする。ロジックは `app/hooks/` に集める。`useMailApp.ts` は state の宣言と、役割ごとのフック（§5 の一覧）の組み合わせだけを持ち、返す形は変えない。各節の見出しに、その処理があるファイルを書く。

### 13.1 初回の読み込み（`useMailSync.ts`）
1. ログインが済んだら、`remail_device_owner` で端末の持ち主を確かめる。別の人が記録されていれば `clearDeviceData()` してから自分を記録する（共有 PC 対策）。
2. D1 の設定（`/api/config`。チャットの設定・共通設定・アカウント設定）とほかにログインしているアカウント（`/api/accounts`）を**並列で**読む。失敗したら1.5秒待って1回だけ取り直し、それでもだめならトーストで伝える（「ピン留め・名前変更などの設定を読み込めませんでした…」）。
3. 共通設定を `applySyncedSettings` で、アカウント設定を `accountSettings` に入れて画面に当てる。**D1 から読み終えるまでは共通設定を保存しない**（ほかの端末で変えた設定を、この端末の古い値で上書きしないため）。それまでは localStorage の仮の値で表示する。
4. **端末のキャッシュ（§8.7 の `mail_list_v1`）**：端末の持ち主（`remail_device_owner`）が今の人なら、ログインしている各アカウントの前回の一覧を読み、あればすぐ一覧に出す（本文なし・`partial`。開いていたチャットの取得もすぐ始める）。そのあと裏で：
   - キャッシュのあるアカウント：キャッシュの `historyId` から差分（§13.4 の `syncAccounts`）を当て、続けて1ページ目を `knownIds`（キャッシュの ID）付きで取る（新しく届いた分の詳細と続きの位置だけが増える。起点はキャッシュの差分から進めたものを使い、取り直さない）。
   - 差分の起点が古すぎた（`reset`）アカウント：1ページ目を取り直し、キャッシュから出したメールのうち、取り直した一覧に無く本文も取っていないものを外す（消えた・移ったかを確かめられないため）。起点も取り直す。
   - 差分を取れなかった（通信・利用上限）アカウント：1ページ目を取り直し（`knownIds` なし。上のほうのラベルを新しくする）、起点はキャッシュのまま残して、次の自動更新でもう一度差分を取る（古いキャッシュの表示を残し続けない）。
   - キャッシュの無いアカウント：同時に、下の 5 のとおり取る。
   キャッシュが1つも無ければ、これまでどおり下の 5 から。
5. ログインしている全アカウントのメールを `mapWithConcurrency`（**同時3件**）で取り、各メールに `accountId` を付ける。1回に取る数は合計100件を、表示するアカウントで分ける。**取れたアカウントからすぐ一覧に出す**（全アカウントを待たない。画面の一覧に重ねるので、その間にほかの取得で足したメールも消さない）。ページトークンと読み込み完了の状態（`END_ALL` / `END_LIMIT`）はアカウントごとに持つ（全アカウントを取り終えてから入れる）。「読み込み中...」は全アカウントを取り終えるまで出す。
6. 一覧を取る**前に**、各アカウントの `historyId` の起点を `sync=1`（historyId なし）で取っておく（一覧を取っている間に届いたメールを取りこぼさないため）。
7. 開いていたチャット・画面の状態・スクロール位置を localStorage から戻す。

### 13.2 一覧の検索式（`useMailSync.ts`）
**場所のチェックボックスは廃止した（2026-12-10）。表示中の場所は受信箱＋送信済みで固定**（`visibleBoxes.ts` の `DEFAULT_VISIBLE_BOXES`。画面は `visibleBoxes` という状態として持ち、変える操作は無い）。チャット一覧・トーク・一括操作（移動・削除・ピン留め・アーカイブ・既読）の対象範囲は、この表示中の場所のメールと、トークの読み込みボタンで読み込んだメール（`revealedCrossPrompts`）だけにする。検索モーダルの場所の絞り込みの初期値は、表示中の場所にアーカイブを足したもの（`searchBoxDefaults`。§14.7）。
表示中の場所から Gmail の検索式を作る（`visibleBoxes.ts` の `boxSearchTerms`。今は `in:inbox OR from:me OR in:sent`。下の決まりはそのまま残している。もっと読み込む〔`useLoadMore.ts`〕も同じ）。
- アーカイブがオン：受信箱もオンなら条件なし、受信箱がオフなら `-in:inbox`。
- アーカイブがオフ：オンの場所を OR でつなぐ（受信箱 `in:inbox`、送信済み `from:me` と `in:sent`、迷惑メール `in:spam`、ゴミ箱 `in:trash`）。送信済みに `in:sent` も入れるのは、送信済みラベルの付いたメールを確実に含めるため（2026-12-11 に、プラスエイリアスから送ったメールが再読み込みのあとチャットから消える不具合への対応として足したが、原因は検索式ではなく、取得したメールのチャットへの分け方〔§12.1 の `isOwnMail`：宛先が sendAs の別アカウントのアドレスのときや、送ったメールに `INBOX` も付いているときに受け取ったメールと判定していた〕だった）。
- 迷惑メール・ゴミ箱・送信済みのどれかがオンなら `includeTrash=true`。
- 下書きは出さない。

### 13.3 アカウントの 401 の扱い（`useMailSync.ts`）
- セッションのアカウントで 401 / 403 が返ったら、§7.2 のとおり、セッションを取り直してから判断する。本当に無効なら `clearDeviceData()` → `signOut()` → 再読み込み。一時的なら「Gmail との接続が一時的に切れました。しばらくすると自動でつながります。」と伝える。
- ほかのアカウントで 401 なら、そのアカウントだけを止め、`needs_reauth` を画面に反映して再ログインを案内する（「ログインが切れているため、このアカウントのメールが読み込めていません。「再ログイン」からログインし直してください。」）。ほかのアカウントは続ける。

### 13.4 自動更新（差分同期。`useMailSync.ts`）
- **15秒ごと**（`SYNC_INTERVAL_MS`。タブが見えているときだけ）・タブに戻ったとき（`visibilitychange`）・通信が戻ったとき（`online`）に、`syncOrRefetch` を呼ぶ（最初の読み込みが終わるまでは呼ばない。前回の確認・一覧の取り直しが終わっていなければ重ねて走らせない〔`syncingRef`〕）。連携アカウントの状態確認（`refreshLinkedAccountsStatus`）は別に60秒ごと（`LINKED_STATUS_INTERVAL_MS`）。差分確認は `history.list`（1回2ユニット）で、新着があるときだけ詳細を取る。
- 各アカウントの差分は `syncAccounts` で取り、一覧に当て終えてから起点（`historyId`）を進める（端末のキャッシュに、当てていない変化の先の起点を保存しないため。§8.7）。
- 各アカウントで `sync=1&historyId=…` を呼び、`applySyncResult` で画面に当てる。`idsToFetchForLabelChanges` で出てきた、画面に無いのに表示する場所へ入ってきたメールは `ids=` で詳細を取る。
- `reset: true` が返ったら、そのアカウントの一覧を取り直す（取りこぼしを残さない）。
- history.list は1回2ユニットで、詳細を取るのは新着だけ（最新100通を毎回取り直す方式は Gmail API の利用上限をすぐに使い切るため採らない）。

### 13.5 チャットを開いたとき（`useChatNavigation.ts`・`useMailSync.ts`）
- **クロスボックス取得**：その相手について、全部の場所を横断して取る。検索式は `(from:"相手" OR to:"相手")` に、分かっている相手のアドレスを OR で足したもの。`maxResults=100`、`knownIds`（最大300件）で取得済みの詳細は取り直さない。
- 開いているチャットに、表示中の場所（受信箱＋送信済み）以外のメール（アーカイブ・迷惑メール・ゴミ箱）が含まれるときは、トークの中に「{場所}のメールが含まれています。読み込みますか？」のボタンを出し、押したら出す（場所ごとの切り替えボタンは作らない）。グループのチャットでも同じ（アーカイブ済みのメールはボタンを押すまで出さない）。
- グループチャット（自動のグループも。起動直後で設定がまだ無いときはキーに並んだアドレスで）は、メンバーごとに独立したページトークンで読み進め（`GROUP_MORE_<時刻>` の印で次を読む）、`groupPaging.ts` で全体の状態をまとめる。
- チャットごとのメール一覧はメモリに LRU で残す（既定10チャット分）。
- チャットを開いたときの取得（クロスボックス）も `lite=1`（本文なし）で取り、本文は新しいメールから `useBodyLoader` が先に取る（本文が全文になるまでを短くするため）。**同じスレッドで本文が未取得のメールが3通以上**あれば、そのスレッドは `thread=`（`threads.get` の full 1回。§9.6）でまとめて取る（`bodyPlan.ts` の `planBodyTasks`。1通ずつ `full` で取るより使うユニットが少ない）。2通以下・スレッド ID の無いメールはこれまでどおり ID 指定（バッチ）。スレッド取得で返った、求めていない（`only` に無い）メールは捨てる。失敗したものは同じ自動の取り直し（3・8・15・30秒）に乗る。
- 開いているチャットのメールで本文をまだ取っていない（`partial`）ものは、開いたときと、そのチャットのメールが変わったとき（新着・続きの読み込み）に本文を取る（`useMailApp.ts` から `useBodyLoader.ts`。§11.1）。本文は新しいメールから20件ずつ取る。取れなかったら**3秒・8秒・15秒・30秒あとに自動で取り直す**。取れなかった理由に Gmail の利用上限が含まれるとき（`ids=` の応答の `rateLimited`）は「Gmail の利用上限に触れているため、○件のメールの本文を待っています。…数秒おきに自動で読み込み直します。」と伝える（失敗の待ち〔30秒〕を飛ばして）。起動直後は一覧の読み込みで Gmail の利用上限に触れやすく、取り直さないと冒頭（snippet）のまま止まっていた。差分を一覧に当てるときは、画面の一覧に重ねる（`setEmails` の関数形）。描画前の `emailsRef` から作った一覧で置き換えると、その間に取れた本文を冒頭に戻すことがあった。クロスボックス取得は取得済みの ID（`partial` も含む）を `knownIds` で省くので、同じメールを二度取らない。

### 13.6 無限スクロール（`useLoadMore.ts`）

**同時に流す /api/emails の数と利用上限の配分（`requestGate.ts`・`gmailQuota.ts`）**：画面から出す `/api/emails` の要求（一覧・差分・追加読み込み・本文・下書き・sendAs）は、同時4件までにして、待っている間は **本文・チャットを開いたときの取得（high）→ 一覧・差分・検索（normal）→ 追加の自動読み込み・自動の取り直し・Gmail の下書き・sendAs（low）** の順に流す。起動直後に全部が同時に走り、利用上限に触れて本文が取れなかったため。流れている要求は止めない。
- **利用上限の配分**：アカウントごとに、直近1分（`BUDGET_WINDOW_MS`）に使ったユニット数の見積もりを持つ（`createUsageLedger`）。要求ごとのユニット数は URL から見積もる（`estimateEmailsApiUsage`：`messages.list` 5・`messages.get` は metadata 20／full 60・`threads.get` 120・`history.list` 2 など Gmail の公開値。差分同期の新着の詳細は応答を見てから `chargeUnits` で足す）。**low は、足すと枠（`BUDGET_UNITS_PER_WINDOW`。Gmail の毎分の上限に余裕を残した値）を超えるなら、古い使用量が枠を出るまで待つ**（待つあいだ、あとの normal・high は先に流れる）。**high・normal は利用者が待っている取得なので、枠を超えても止めず、使った分は数える**。**使用量の見積もりは同じブラウザのタブ間で共有する**（`createSharedLedger`・BroadcastChannel）：自分が使った分は自分の台帳に1回だけ足してほかのタブへ知らせ、ほかのタブから届いた分は足すだけで知らせ直さない（印〔id〕で重ねても足さない）。新しく開いたタブには各タブが自分の分だけを渡す。BroadcastChannel が無い環境ではこのタブの中だけで動く。ほかの端末の使用量とは共有しない。待ちは同じ流し方（`requestGate`）に統合してあり、別の仕組みは持たない。
一覧・トークとも、下（トークは上）まで来たら次のページを読む。画面が埋まらないときは自動でも読むが、**自動で読むのは1アカウントあたり2ページ（200通）まで**（`AUTO_PAGES_PER_ACCOUNT`）。それでも埋まらなければ自動は止め、一覧の下に「さらに読み込む」を出す（押すか、スクロールで下に来ると続きを読む。上限は数えない）。見えていない分を裏で読み続けて Gmail の利用上限を使わないため（以前は埋まるまで全ページを自動で読み、チャットが少ないタブでは全部を読み切るまで続いていた）。そのため、古いチャットが一覧に出るのは「新しい順に自動で読んだ200通（アカウントごと）に入っているか、スクロール・ボタンで続きを読んだとき」になる。「すべてのメールを読み込みました」は、いま見ているタブのアカウントの続きが本当に無いときだけ出す（自動を止めただけのときは出さない）。**チャットを開いている間は、一覧の自動の追加読み込みをしない**（本文を先に取る。スクロール・ボタンでは読める）。開いているチャットの古いメールの自動の追加読み込みも、本文を取っていないメールがあるうちは待つ。
- **一覧の追加読み込みは、いま見ているタブのアカウントだけ**を読む（`planLoadMore`。ほかのタブのアカウントを読んでも、このタブの一覧は埋まらない。以前は全アカウントを同時に読み、一覧が短いと全アカウントの全ページを読み切るまで自動で続いていた）。同時は3アカウントまで、取れたアカウントからすぐ一覧に出す。続きがあるかも、「すべて読み込みました」の知らせも、このタブのアカウントで決める。タブを切り替えたら前のタブの知らせを消し、そのタブの続きを読み直す。
- **失敗したアカウントは待ってから自動で取り直す**（`loadMorePlan.ts`。3・6・12秒あと。連続4回失敗したら「メールが読み込めませんでした。」を出し、60秒あとに消して最初からやり直す）。以前は全アカウントが一度失敗すると、この知らせが出たまま自動の読み込みが止まり、戻らなかった。一部のアカウントだけ失敗したときは知らせず、そのアカウントだけ待って取り直す（ほかは続ける）。

### 13.7 下書き（`useDrafts.ts`）
- 入力中の返信（本文・件名・返信元・送信先・添付）を、**チャットごとに** IndexedDB に保存する（`drafts.ts`）。本文は入力欄の HTML（本文・引用・署名。本文中の画像は `cid:`）と本文中の画像（`images`。base64）と最後に入れた署名（`insertedSignature`）。文字だけの古い形（`body`）の下書きは、読むときに `<div>` の行に直す。「空」は署名・引用を除いた本文に文字・画像・表が無いこと（署名だけの下書きは残さず、開き直したときに署名を入れ直す）。送信先は既定（相手を To に1人）のままなら保存しない（`null`）。送信の失敗・通信断・再読み込み・チャットの切り替えで失わない。空なら消す。
- チャットを切り替えたら、そのチャットの下書きを読み込む。読み込み終わるまで送信ボタンを押せなくする（`isDraftReady`。別のチャットで書きかけた文が今のチャットに残って誤送信されるのを防ぐ）。
- 端末に保存できなかったら「入力中の内容を端末に保存できませんでした。再読み込みすると消えます…」と伝える。
- **下書きチャット**：新しい宛先でチャットを作って、まだ送っていない状態。`remail_draft_chats` に持ち、送ると普通のチャットになる。ほかのチャットへ離れたとき、**書いた内容（本文・件名・添付・返信元）もその相手とのやり取りも無ければ**、一覧から消し、下書き（送信先を変えただけのものも）も消す。書いた内容があれば残す（離れる直前の入力はすぐ保存する）。入力を持って移った（送信先を変えて移る・送信元を切り替える）ときは、移り先で読み戻して移り元の下書きを消したあと（2秒後）に判断する。
- **Gmail の下書きとの同期（Re:Mail → Gmail。`useGmailDraftSync.ts`・`gmailDrafts.ts`）**：アカウント設定 `gmailDraftSync`（既定はオン。読み終えるまでは同期しない）。グループチャットと、送信先が1人もいない書きかけは同期しない。
  - 保存するのは、チャットを離れたとき（送信先を変えて移る・送信元を切り替えるときは移り先で）、タブ・アプリを離れたとき（`visibilitychange` の `hidden`）、タブを閉じる・再読み込みするとき（`pagehide`。打つのが2秒止まったときに作っておいた中身を `fetch` の `keepalive` で送る。60KB を超えるものは送らず次の起動で拾う。閉じるときブラウザは `pagehide` のあとに `visibilitychange` の `hidden` を出すので、閉じる途中は通常の保存を出さない〔両方で下書きが2つできていた〕）、起動したとき（端末にまだ保存していない下書きがあれば、アカウント設定を読み終えてから2秒ずつあけて1件ずつ）、入力が60秒止まったとき。中身の指紋（`draftFingerprint`）が最後に保存したときと同じなら呼ばない。保存は全チャットで1件ずつ順に行う。起動したときは、タブを閉じるときに作ろうとした（結果が分からない）下書きを、開いているチャットの分も含めて先に照合する。チャットの相手のアドレスがまだ分からない（メールの読み込み前）ときは、飛ばさずに少しあとで試し直す。
  - 中身は送信と同じ `prepareOutgoing`（`useSend.ts`）→ `finalizeOutgoing`（`outgoingMail.ts`）で作る。たたんでいる引用・署名も含む。署名と送信元の設定が読めない・引用が取れないときは保存しない（完成形でない下書きを置かない）。
  - 本文が空で添付も無く、件名・送信先・返信元が既定に戻った入力は `drafts.delete`（`planDraftSave`）。
  - 送った・ほかで送信済みだった中身はチャットごとに覚えておき（`sentMarkOf`。メモリにだけ持ち、20チャットまで）、その中身と、件名・本文・本文中の画像・添付・返信元のそれぞれが「空」か「送ったものと同じ」だけでできている中身（`isSentLeftover`）は、Gmail にも、チャットを離れるときの端末の下書きにも保存しない。送った直後は入力欄の本文がすぐ空になる一方、件名などは次の描画まで前の値が残り、その間に保存が割り込むと件名だけの下書きが残っていたため（2026-12-11）。
  - 同じアカウントのチャットへ入力を持って移ったら、Gmail の下書きも持っていく（スレッド・差出人も一緒に移る）。移り先の入力が既定でも Gmail の下書きとつながっていることがある（本文を消しただけで削除が保留・失敗している、純正で作った本文が空の下書き）。そのときもつながりを持ってきた下書きに差し替え（添付を持ってきた下書きから取り出すため）、移り先のもとの下書きは保存と同じ列で `draftDelete`（`expectMessageId` 付き）で消す。純正で書き換えられていた（409）・消せなかったときは残し、次の読み直しで「ほかに下書きが○件」に出す。移り先のチャットをもう離れていても、端末の下書きのつながりを書き換えて同じようにする（端末の下書きがまだ無ければ書き込めないので、これまでどおり元の下書きは添付があれば残し、無ければ消す）。違うアカウントへ切り替えたら、元のアカウントの下書きを消す。ただし Gmail から読み込んだ下書きの添付（`fromDraft`）があれば、その添付は外して名前を伝え、元の下書きは消さない（添付は元の下書きからしか取り出せないため）。
  - 失敗したら入力欄の近くに小さく「Gmail に保存できていません（この端末には残っています）」（401 は再ログインの案内、409 は「別の場所でも変更されたため上書きしていません」、404 は「Gmail で送信または削除されました。入力中の内容は残っています」と出して下書きとのつながりを外す）。429・5xx・通信断は15秒・1分・3分あけて3回まで送り直す。
  - 同期をオフにしても、どちらの下書きも消さない。ログアウトで消えるのは端末の分だけ（Gmail の下書きは消さない）。
- **Gmail の下書きとの同期（Gmail → Re:Mail。`useGmailDraftInbound.ts`）**：
  - 読むのは、起動したとき（残っていた分を保存し終え、最初のメールの一覧を読み終えたあと〔読む前は出し先の既存のチャットが分からず、同じ相手の下書きチャットを別に作ってしまうため〕。アカウントごとに `drafts=1` を1回。読めなければ30秒・2分・5分あけて読み直す）と、差分同期で `draftChanged` か知っている下書きのメッセージ ID の削除があったときだけ。保存と同じ列で順に行う（自分で作った下書きを「知らない下書き」と見ないため）。メールの一覧を待つのは列の外（列の中で待つと、送信が最大2分止まっていた）。知らない・変わった下書きだけ `draft=…&meta=1` で宛先を取る（同時に3件まで。メッセージ ID ごとに覚えて取り直さない）。
  - 出し先：To の最初、無ければ Cc、Bcc の最初の人（`draftTargetAddress`）の同じアカウントの個人チャット。無ければ下書きチャットを作る。宛先が無い・100件を超えた分は、一覧の上に「宛先のない下書きが○件あります」「Re:Mail で扱えない下書きが○件あります」（押すと Gmail の下書きを開く）。
  - 入力欄が既定のまま（何も書いていない・ほかの下書きとつながっていない）なら、一番新しい下書きを黙って入れる。ほかは「ほかに下書きが○件」に並べ、押すと一覧（宛先・件名・本文の冒頭・日時）から選べる。選ぶと今の入力は先に Gmail に保存してから入れ替える（保存できなかった〔送信先が無い・25MB 超・通信断・競合中など〕ときは入れ替えずにトーストで伝える）。
  - 黙って入れる下書きが、そのチャットで送ったばかりの中身の名残（上の `isSentLeftover`）なら、入力欄に入れずに Gmail の下書きを消す（`draftDelete`。読んだときから Gmail で書き換えられていれば消さない。中身は送ったメールにすべて入っている）。
  - 入れるとき：HTML は入力欄の安全化（`composeEditor.ts` の `load` → `replaceContent`）を通す。本文中の画像は1枚ずつ取って `ii_` の ID にそろえる（1枚でも取れなければ入れない）。送信先は To / Cc / Bcc のまま（チャットの相手を To に1人だけなら既定）。返信元は `In-Reply-To` のメール（無ければ `lookupByMessageId`）。見つからない・件名を変えてあれば返信元なしで、件名と `threadId`・`In-Reply-To`・`References` をそのまま残す（`threadRef`）。署名は入れ替えない（`keepSignature`）。差出人（From）のアドレスを覚え（`fromAddress`）、送信元の設定にあるアドレスなら保存・送信でそのエイリアスを使う。添付は一覧だけ持ち、保存・送信のときにサーバーが下書きから取り直す（`fromDraft`）。
  - Gmail 側だけ変わっていれば入れ直し、入力欄の近くに小さく「Gmail で変更された内容に更新しました」と出す（トーストは出さない。開いていないチャットにも付けておき、開いたときに見える。入力を Gmail に保存できた・送った・下書きとのつながりを外したときに消える。起動したときに知らない下書きを空の入力欄へ初めて入れるときと、「Gmail のほうを使う」を選んだときは出さない）。この画面でも書き換えていれば上書きせず「この下書きは別の場所でも変更されました。どちらを残しますか？」（両方の冒頭と日時、「Gmail のほうを使う」「この画面のほうを使う」）。答えるまで Gmail には保存しない。Gmail のほうを使ったら今の入力を1つだけ控え、「元に戻す」で1度だけ戻せる。この画面のほうを使ったら、そのあと Gmail 側がまた変わっていても確かめずに上書きする（本人が選んだため）。
  - 読み込んだだけで「書き換えた」としない：入力欄に入れると HTML の書き方が変わるので、Gmail から読み込んだ中身を送るときと同じ形に整えた指紋（`normalizedFingerprint`）を持ち（`baseNormFp`）、入力欄の部品が出てから15秒のあいだ、整えた指紋が同じなら今の中身を保存済みとみなす。自分で書いた分は指紋が変わるので、保存し、送るときは中身を付けて送る。書き換えていなければ中身を付けずに `drafts.send`（純正のままの形で送る）。
  - 入力欄を書き換える直前に、判断したときの中身（整えた指紋）から変わっていないかをもう一度見る。読み込み（数秒）のあいだに打った分があれば書き換えず、書き換えていたものとして扱う（変わった下書きはどちらを残すか聞く、知らない下書きは「ほかに下書きが○件」に並べる）。
  - 純正で書き換えた直後（差分同期が拾う前）に送ると、Re:Mail でも書き換えていたかにかかわらず、サーバーが `409 DRAFT_CONFLICT` で止める（送信のたびに `drafts.get` が1回）。書き換えていない入力は「この下書きは Gmail で書き換えられていたため、送信しませんでした…」と出し、読み直しで新しい中身を入力欄に入れる。書き換えている入力は「この下書きは Gmail でも書き換えられていたため、送信しませんでした。どちらを残すか選んでから、もう一度送ってください。本文は入力欄に残っています。」と出し、読み直しで「どちらを残すか」を聞く。読み直しは送信中の印（`sendingRoomsRef`）を外した後に呼ぶ（印があると読み直しがそのチャットを飛ばし、古いメッセージ ID が残って 409 が繰り返されていた）。
  - 一覧から消えた（純正で送信・削除された）：一覧は100件までなので、100件を超えるとき（`more` > 0）は1件ずつ `draft=…&meta=1` で確かめ、404 のときだけ消えたとする（残っていれば変わったかを見る。確かめられなければ何もしない）。書き換えていなければ入力欄を既定に戻して端末の下書きを消し、送信済みに同じメールがあれば「この下書きは Gmail から送信されました」。書き換えていれば入力は残し「この下書きは Gmail で送信または削除されました。入力中の内容は残っています」と出して下書きとのつながりを外す。

### 13.8 送信（`handleSend`。`useSend.ts`、入力欄まわりは `useCompose.ts`）
1. 個人・グループのどのチャットからも送れる（以前のフィルターグループは廃止した）。受信専用・送信専用のモードは廃止した（以前に作ったグループも通常のグループとして扱う）。
2. グループでも個人チャットと同じく、宛先は入力欄の送信先。初期値はメンバー全員の To（手動のグループは保存した `groupMemberAddresses`、自動のグループはそのグループのメールの参加者）。アドレスが読めない（壊れた）手動のグループは初期値が0人になり、「送信先がありません」と伝えて送らない。
3. 個別チャットでも、宛先は入力欄の送信先そのもの（`recipientsHeader` で To / Cc / Bcc にする）。送る前に、送信先が0人なら「送信先がありません」と伝えて止め、今のチャットの相手を含まないなら移る確認（§10.4。個人チャットだけ）を出して止め、引用が元のやり取りにいなかった人にだけ届くなら確かめる。返信元はほかのチャットのメールでもよい（`threadId`・`In-Reply-To`・`References` はそのメールのもの）。
   本文・署名・引用は組み立て直さず、**入力欄の HTML（`editorApiRef` で今の中身を取る）を `normalizeComposeHtml` で整えて送り、テキスト版は `composeHtmlToText` で作る**。引用がまだ入っていなければここで取りにいく（§10.4）。本文が空（署名・引用だけ）なら送らない。整えた HTML が100万文字を超えたら送らない。本文から参照している画像だけを `inlineImages` で送る。
4. sendAs を取り（10分キャッシュ、失敗したら4秒後に1回だけ）、`pickSendAs` で送信元を決める。読めなければ「このまま送る」で確かめる。既定ではない送信元のときだけ From を付ける。
5. 添付の合計が25MB を超えていたら送らずに伝える。
6. `/api/emails` に `send` を POST する。Message-ID は画面で作って渡す（再送で同じ ID を使うため）。
7. 結果は §10.6 のとおり。成功したら、送ったメールを画面に足し（実 ID、無ければ `fake-`。`to` / `cc` / `bcc` も入れる。吹き出しの本文は署名・引用を除いたテキスト〔`composeBodyText`〕）、送った添付を添付キャッシュに先に書き、下書き（送信先を含む）を消し、入力欄を空にして署名を入れ直す。
8. 失敗のトースト：「メールの送信に失敗しました。通信状況を確認してください。」など。結果が分からないときは、送信確認のダイアログ（「再送する」）を出す。

**送信元のアドレスを切り替える（`switchSendAccount`）**：返信欄の「送信元」から別の差出人のアドレス（ほかのアカウントのアドレス・同じアカウントのエイリアス・指定したプラスエイリアス）を選ぶと、そのアカウント・自分のアドレスで同じ相手とのチャット（無ければ下書きチャット）を開く（`resolveDirectRoom` に自分のアドレスを渡す）。入力中の本文・添付・送信先（返信元が無ければ件名も）を切り替え先へ持っていき、切り替え先で読み戻せたら**切り替え元の下書きは消す**（両方に残って二重に送られないように）。返信元はスレッドがアドレスごとのチャットにあるため外す。トースト「送信元を （選んだアドレス） に切り替えました」。

**返信チップ**：返信元がほかのチャットのメールなら、押したときに「返信元のメールがある〇〇さんとのチャットに移りますか？」と確かめてから移り、そのメールまでスクロールする。同じチャットならスクロールするだけ。

### 13.9 転送（`forwardMessageTo`。`useSend.ts`）
§10.5。まず「転送しています…」を出し、終わったら「転送しました」。

### 13.10 移動・削除・既読／未読・アーカイブ・ピン留め・リセット・名前変更（`useMailboxActions.ts`）
- 選択モード（`SelectionMode`）でチャットやメッセージを選び、アクションバーから操作する。対象が複数の場所にまたがるときは、`categorized_action_select` モーダルで「アカウント × 場所」ごとの件数を見せて選ばせる。移動先も、この場所ごとの確認画面で選ぶ。
- **Gmail への反映（`postMailboxChange`）**：画面は先に（楽観的に）書き換え、対象のメールを**アカウントごとに分けて**（`groupIdsByAccount`。メールの `accountId` で分け、無ければセッションのアカウント）、それぞれのアカウントで `/api/emails` に POST する。`fake-` の ID は送らない。
- **操作の対象のアカウント**：連携アカウントどうしのメールは両方のアカウントに同じ ID で入ることがあるため、1通単位の操作（`applyPinToIds` / `applyDeleteToIds` / `applyMoveToIds` / `applyArchiveToIds` / `applyReadToIds` / `postMailboxChange`）は対象のアカウントを受け取り、そのアカウントの写しだけを変えて、そのアカウントとして送る。フィルターツールの「既存のメールにも適用する」はフィルターのアカウント、チャット単位の削除・既読／未読は選んだチャットのメールの `accountId` ごと（`emailIdsByAccount`）、場所ごとの確認画面の移動は「アカウント × 場所」のアカウント（`MoveGroup.account`）を渡す。渡さないとき（開いているチャットでのメール単位の選択）だけ `accountOfMessage`（開いているチャット→ `emailRoomMap`）で引く。ボタンを押せるか・場所ごとの件数も、その写し（`messageCopy`）で判定する（ID だけで引いていたため、ほかのアカウントの写しの場所で判定していた。2026-12-11）。ピン留めの解除（ゴミ箱へ移ったとき・設定のリセット）とピン留め一覧も、そのピン留めのアカウントのメールで見る。
  - 失敗したらトーストで伝える。401 なら「〇〇がGmailに反映されませんでした（ログインが切れています）。プロフィールのボタンから再ログインしてから、もう一度お試しください。」、そのほかは「〇〇がGmailに反映されませんでした。再読み込みすると元の場所に戻ります。時間をおいてもう一度お試しいただくか、純正 Gmail で操作してください。」（既読・未読では「元の場所に戻ります」の代わりに「元の既読・未読の状態に戻ります」）、通信できなかったら「〇〇がGmailに反映されなかった可能性があります。通信状況を確認し、再読み込みして確かめてください。」（〇〇は 移動・削除・既読・未読）。
- 削除はゴミ箱へ移す（ゴミ箱・送信済みのメールは対象外）。完全削除は無い。
- **既読・未読（`applyReadToIds`）**：Gmail の既読は「`UNREAD` ラベルが無い」こと（純正と同じ）。すでにその状態のメールと `fake-` は送らず（Gmail の呼び出しを増やさない）、アカウントごとに1回だけ送る。送っている間（5秒）は、自動の既読で同じメールをもう一度送らない。
  - アクションバーの「既読」／「未読」：チャットなら、そのチャットに表示されているメールすべてが対象。すべて既読なら「未読」になる。
  - **アカウント設定「チャットを開いたら既読にする」**（既定オフ）：オンのアカウントでは、開いているチャットに表示されている未読メールを既読にする。開いている間に届いたメールも既読にするが、**画面が見えていないとき（`visibilityState` が `visible` でない）は既読にしない**。開いているチャットで自分で「未読にする」を押したメールは、チャットを開き直すまで既読に戻さない（すぐ既読に戻ってしまうため）。
  - **アカウント設定「メールを開いたら既読にする」**（既定オフ）：メールの詳細を開いたら、そのメールを既読にする。
  - 外部の画像を読み込んだことと既読はそろえない（Gmail の既読は相手に伝わるものではないため。一度入れた変更を元に戻した）。
- 未読のあるチャットは一覧で名前を太く・明るく、最後のメッセージを少し太く出す。未読のメッセージは本文を少し太く出す。
- **Re:Mail 独自の非表示は廃止した（2026-12-10）**。代わりに Gmail のアーカイブを使う。メールの「アーカイブ」（`applyArchiveToIds`）はその1通だけを Gmail でアーカイブする（`move` の `ARCHIVE`。アーカイブ済み・送信済みは対象外、迷惑メール・ゴミ箱のメールはアーカイブへ出る）。チャットは一覧に残り、新着も普通に出る。
- **チャットのアーカイブ（`useChatArchive.ts`・`chatArchive.ts`・`gmailFilters.ts`）**：アクションバーの「アーカイブ」（チャット）→ `confirm_archive`。確認画面に「これから届くメールも Gmail のフィルターでアーカイブされる」ことを書き、グループのときは「参加者のいずれかから届いたメールは、このグループと別の話題でもアーカイブされる」ことを黄色の文字で出す。
  - そのチャットの**今までの受信箱のメールをすべて** Gmail でアーカイブする。読み込み済みのメールは画面も一緒に変え（`moveOnScreen`。Gmail へはこのチャットのアカウントを明示して `move` を送る。ID からアカウントを引き直す `applyMoveToIds` は通さない：連携アカウントどうしで同じ ID のメールや開いているチャットのアカウントに引かれて、別のアカウントへ送ることがあるため）、読み込んでいないメールは `idsOnly=1` で ID をたどり（上限5000件。超えたら「もう一度アーカイブすると続きをアーカイブします」）、画面にあるほかのチャットのメールは除き、確かめが要るもの（`needsVerification`）は `ids=` で詳細を取って `belongsToArchivedChat` で確かめてから、`move` の `ARCHIVE` をアカウントを明示して送る。
  - **これからのメールは Gmail のフィルターでアーカイブする**（2026-12-13 に Re:Mail の継続ルールを廃止）：そのアカウントに「相手（グループなら参加者のいずれか）からのメール → 受信箱をスキップ」のフィルターを作る（`chatArchiveFilter`。`from:(a OR b)`、そのチャットの自分のアドレスが主アドレスでなければ `deliveredto:(そのアドレス)` も付ける）。同じものがもうあれば作らない。フィルターを作れなかった（権限が無い・失敗）ときも今あるメールのアーカイブはして、`showErrorToast` で「これから届くメールは自動でアーカイブされません」と再ログイン・やり直しを伝える。アーカイブしているチャットは、このフィルターの一覧（`archivedRoomsFromFilters`）と、まだ移していない以前の継続ルールの行（`archivedRoomsOf`）から決める。
  - アーカイブしたチャットは、あとから自分が送ったメールがあっても通常の一覧に戻らない（`shouldListChat` の `isArchivedChat`。ピン留めしたチャットは例外のまま出る）。検索から開くと、トークの上に「このチャットはアーカイブしています」と「アーカイブを解除」を出す。
  - **解除**（アクションバーの「アーカイブ解除」〔選んだチャットがすべてアーカイブ済みのとき〕・トークの上・フィルターの一覧の「解除」）→ `confirm_unarchive`、または設定のアーカイブリストの「チャット」タブ（§14.6 の `archive_list`。同じ `unarchiveChats` を使う）：そのチャットのアーカイブの Gmail のフィルターを消し（以前の継続ルールの行なら D1 の行を消し）、そのチャットのアーカイブ済みのメール（チャットのアーカイブの前に1通ずつアーカイブしていたものも）をすべて受信箱に戻す（同じたどり方で `move` の `INBOX`）。
  - 迷惑メール・ゴミ箱のメールは、アーカイブでも解除でも動かさない（アーカイブへ出すならメールの「アーカイブ」を使う）。結果は全チャット分をまとめて1つのトーストで伝える（`chatMoveResultToast`）：失敗が無ければ「N件のメールをアーカイブしました…」だけ（対象0件も成功）。失敗があれば、Gmail が受け付けなかった件数（画面では移って見えても再読み込みで戻ること）・読み込んでいないメールを探せなかったこと・途中で失敗したこと・動かせた件数を分けて伝え、「時間をおいてもう一度…純正 Gmail で操作してください。」を添える（以前は読み込み済みのメールの移動を別に送っていたため、成功と失敗のトーストが同時に出ることがあった）。
  - Gmail API の量：アーカイブ・解除1回につき `messages.list` が（500件ごとに）1回、確かめが要るときは読み込んでいないメール50件ごとに `ids=`（詳細は1件ずつ）、`batchModify` が1000件ごとに1回。押したときだけ動く（自動では動かない）。これから届くメールは Gmail がフィルターで処理するので、Re:Mail の呼び出しは増えない（作るときに `filters.create` 1回、一覧は開いたとき・作った／消したあとに `filters.list` 1回）。
- 移動・削除の画面の更新（`moveOnScreen`・`applyDeleteToIds`）は、呼んだ時点の描画の一覧ではなく最新の一覧（`emailsRef`／`setEmails(prev => …)`）に当てる（古い一覧で上書きして、検索や差分取得で足したメールを消さないため）。
- チャットのピン留め・名前変更・リセットは Re:Mail の中だけの設定で、Gmail は変えない。D1 のそのアカウントの置き場所に保存する（§8.3.1・§12.6）。
- **名前変更とそのリセット**：名前は `customName`。手動のグループは作成時の名前を `createdName` に別に持ち、名前を空にして変更したときとリセットのときは `createdName` に戻す（`renameChat`・`nameAfterReset`。`configName.ts`）。個人チャットは相手の名前、自動のグループは参加者の名前に戻る。リセットの一覧に出すのは `isRenamed`（手動のグループは `createdName` と違うときだけ。`createdName` を持たない以前のグループは戻す先が無いので出さない）。名前が無い手動のグループは内部のキー（`group:…`）を出さず、メンバーの名前を並べて表示し（`roomDisplayName`）、名前変更の画面から付け直せる（2026-12-11 の本番テストで、名前変更のリセットが手動のグループの名前を消して内部 ID が出た）。
- **チャットのピン留め**：確認を出さずにその場で行い、上限は無い（2026-12-11 に上限と確認を廃止）。一覧の上に固定する（表示中の場所のメールが無くても出す。スター付きタブ・追加したタブでも上に固定する）。ピン解除は `confirm_unpin` で確かめる。
- **メッセージのラベル（スター・重要マーク・ユーザーのラベル）**（`applyLabelsToIds`。2026-12-13 にメッセージのピン留めを廃止してスターに一本化し、同じ日に重要マーク・ユーザーのラベルへ広げた）：Gmail の `STARRED` / `IMPORTANT` / ユーザーのラベル（`Label_<数字>`）の付け外し（サーバーは `POST /api/emails` の `action: "modifyLabels"`。`batchModify`。受信箱・ゴミ箱などの場所は送れない〔「移動」で扱う〕。以前の `markStar` は旧ピンの移行だけが使う）。アクションバーの「ラベル」→ `label_edit`（§14.6）で選び、「適用」で、選んだメッセージすべてをその状態に揃える（一部だけ付いていたものも）。**確認は出さない**（外すときも。純正 Gmail と同じ）。ラベルの一覧はアカウントごとに `labels.list`（`GET /api/emails?labels=1`。`useGmailLabels.ts`。アカウントがそろったら一度ずつ読み、`label_edit` を開いたときに読み直す。読めなくてもほかの機能は止めない。ラベルを作ったら、その一覧の状態をすぐ更新し〔取り直しはしない〕、ラベルの画面・検索・フィルターのどこでも再読み込みなしで候補に出る。作った分は、あとから届く取得結果にも重ねて消さない）。画面は先に変え、Gmail にはアカウントごとに1回だけ送り、**失敗したら画面を元に戻して**（`applyStarLabels` の逆）知らせる。すでにその状態のメール・送信直後の仮 ID は送らない。ゴミ箱・迷惑メールのメールにも付け外しでき、ゴミ箱・迷惑メールへ移ったメールのスターは**外さない**（Gmail の値のまま表示。以前のピン留めの自動解除〔`syncConfigs`〕は廃止）。トークでは、スター付きメールに星の印（吹き出し）と帯（押すとそこまでスクロール。ゴミ箱・迷惑メールのものは帯に出さない）を出す。設定のリセット（ピン留め・名前変更）はチャットのピン留めと名前変更だけが対象で、スターは対象にしない。
  - **付けた（外した）ラベルを古い取得の結果で戻さない**（`labelOverrides.ts`。スター・重要マーク・ユーザーのラベルのどれにも同じく効く。記録はメールごとに「ラベル ID → 付いているべきか」。失敗したら、その操作のラベルの記録だけを消し、触ったラベルだけを元の有無へ戻す〔`restoreLabels`〕。2026-12-13 の本番検証で、スターを付けた直後に星が消えて見え、再読み込みでも消えたまま〔しばらくして再表示〕だった）：操作より前の状態を持った取得の結果が操作のあとに届くと、付けたスターが外れたラベルで上書きされていた（例：差分同期の「前の変化のときのラベル」〔`summarizeHistory` は変化の記録の `message.labelIds` を使うので、操作より前の記録だとスターが無い〕・開いたときの本文の取得・一覧の取り直し。上書きされたまま端末のキャッシュにも入り、次の差分でスターの記録が届くまで戻らなかった）。そこで、スターの操作を**記録**し（2分。`recordLabelOverrides`）、画面の一覧への書き込み（`useMailApp.ts` の `setEmails`）のたびに、その間のスターの有無を重ねる（`applyLabelOverrides`。変わるメールが無ければ同じ配列を返す）。記録は `sessionStorage`（`remail_label_overrides`）にも持ち、再読み込み・端末のキャッシュからの表示のあとも効く（タブを閉じる・ログアウトで消える）。Gmail への反映が失敗したら記録を消して画面を戻す。送信は `keepalive: true`（付けた直後に再読み込み・タブを閉じても、Gmail への反映を止めない）。既読・未読・移動などほかのラベルの操作には、この記録は使っていない。

### 13.11 フィルター（Gmail のフィルターと同期。`useGmailFilters.ts`・`gmailFilters.ts`）
- **保存も実行も Gmail だけ**（2026-12-13 に Re:Mail 独自の継続フィルターと D1 への保存を廃止）。一覧・作成・編集・削除はそのアカウントの `users.settings.filters` を直接操作し（§9.6 `filters=1`・§9.7 `filterCreate` / `filterDelete`）、Gmail の画面で作ったフィルターも一覧に出る。これから届くメールへの適用は Gmail が行い、Re:Mail は届いたメールに何も当てない。
- 一覧はアカウントごとに持ち（`byAccount` の `status`：読み込み中・`ok`・`scope`〔権限に同意していない。作成・削除で断られたときに付け、一覧を読み直しても保つ。一覧の中身は見せる。§7.1。`gmailFilters.ts` の `markScopeMissing` / `afterFilterLoad` / `filtersReadable`〕・`reauth`〔ログインが切れている〕・`error`）、アカウントがそろったら読み、作成・削除のあとに読み直す。1つのアカウントが読めなくても、ほかのアカウントと画面のほかの機能は止めない。
- **条件**：差出人・宛先・件名・本文の語（含む／含まない）・添付あり／なし・未読／既読・受け取ったアドレス（`deliveredto:`）を Gmail の検索式（フィルターの `query`）にする（`conditionSetToQuery`）。OR（条件セットがいくつか）は Gmail のフィルターを条件セットごとに1つずつ作る。純正の作成画面の「サイズ」（より大きい／より小さい・MB／KB／バイト。フィルターの `size` / `sizeComparison`。2GB 未満）と「チャットを除外」（`excludeChats`）は、条件セットとは別にフィルター全体にかけ、どの条件セットのフィルターにも付ける（`extrasToCriteria` / `criteriaExtras`。既存のメールに当てるときは `larger:` / `smaller:`）。送信方向・返信か・転送か・HTML／テキスト・期間・場所は Gmail のフィルターで表せないので廃止した。
- **Gmail の形式**（2026-12-13）：条件セットで表せない Gmail のフィルター（任意の検索式・OR・`label:`・期間・サイズだけの条件など）は、純正の作成画面と同じ欄（From・To・件名・含む・含まない・添付ファイルあり・サイズ・チャットを除外）で編集し、そのまま Gmail に送る（`sanitizeRawCriteria`。改行・制御文字は空白にし、各欄1500文字まで）。新しく作るときも、条件の一覧から「Gmail の形式で入力する」で使える（条件セットが1つなら、その検索式を「含む」に入れて始める）。
- **実行**（2026-12-13 に純正の作成画面と同じ項目にし、複数をまとめて1つのフィルターにできるようにした。`FilterActions`・`actionsToGmail` / `gmailToActions`）：受信トレイをスキップ（アーカイブ。`INBOX` を外す）・既読にする（`UNREAD` を外す）・スターを付ける・ラベルを付ける（ユーザーのラベル1つ。Gmail の決まりで1フィルター1つまで。既存から選ぶか新しく作る〔`label_edit` と同じ部品〕）・転送する（`forward`。転送先は `forwardingAddresses.list` の確認済み〔`accepted`〕のものだけ選べ、確認待ちは選べない。無ければ純正の「メール転送と POP/IMAP」で追加・確認するよう出す。既存のメールには転送しない）・削除する（`TRASH`）・迷惑メールにしない（`SPAM` を外す）・重要マーク（指定しない／常に付ける〔`IMPORTANT`〕／付けない〔`IMPORTANT` を外す〕）・カテゴリを設定（`CATEGORY_*`）。**「未読にする」（`UNREAD` を付ける）は新しくは選べない**（2026-12-14 の監査。Gmail のフィルターの実行に無い：純正の作成画面にも、Gmail API のフィルターの説明の実行の表〔`removeLabelIds` の INBOX・UNREAD・SPAM・IMPORTANT、`addLabelIds` の IMPORTANT・TRASH・STARRED・ユーザーのラベル1つ〕にも無い）。以前の Re:Mail が API で作ったフィルターに付いているときだけ、編集の画面に出して外せるようにする（`canChooseUnread`）。以前の D1 のフィルターで「未読にする」のものは移さず、理由を出す（`legacyFilterToGmail`）。カテゴリを設定（`CATEGORY_*`）は API の説明の表には無いが、純正の作成画面の「カテゴリを設定」と同じなので残す。権限は増やしていない（転送先の一覧は `gmail.modify`、フィルターの作成は `gmail.settings.basic`）。
- **既存のメールにも当てる**：確認画面の「一致する既存のメールにも適用する」（既定オフ。純正の「一致するスレッドにも適用する」と同じ）をオンにしたときだけ、保存のあとに一回だけ検索＋一括変更する（§9.7 `applyFilter`。1回に1000件まで、残りがあれば知らせる）。
- **編集**は Gmail に更新が無いので、元のフィルターを消してから作り直す。Gmail で作ったフィルター（ラベル付け・転送・複数の実行を含む）も編集でき、条件セットで読めるもの（`parseGmailFilter`）は条件の画面で、読めないものは Gmail の形式の画面で開く。編集できないのは、純正の画面にも無い付け外し（ほかのシステムラベル・ユーザーのラベル2つ以上など。`gmailToActions` が null）を含むものだけで、それは条件と実行をそのまま文字で見せ、削除だけできる。チャットのアーカイブのフィルター（`chatArchiveOf`。実行がアーカイブだけのもの）はチャット名で出し、「解除」だけ（§13.10）。
- Gmail のフィルターの作成は自動で再試行しない（二重にできるため）。失敗・権限不足は画面に出し、入力した条件は消さない。
- **以前の Re:Mail のフィルターの移行（一回だけ。`useMailApp.ts`）**：D1 の `chatConfigs` のフィルターの行（`filterAction` のある行）と、チャットのアーカイブの継続ルールの行を、アカウントごとに、そのアカウントの Gmail のフィルターの一覧を読めた（権限がそろった）ときに Gmail のフィルターへ移す（`legacyFilterToGmail` / `chatArchiveFilter`）。**作れた行だけ D1 から消し**、作れなかったら D1 の行を残してそのアカウントの移行を止め、次の読み込みで試す。同じ条件・同じ実行のフィルターがもう Gmail にあれば作らない（`filtersToCreate`。途中で止まったあとのやり直しでも二重にしない）。チャットのアーカイブの継続ルールは、相手のアドレスが分かる（そのチャットのメールを読み込んだ）まで待つ。表せない条件（送信方向・返信・転送・形式・期間・受信箱以外の場所・非表示・迷惑メールへの移動）を含む行は消さず、フィルターの画面に理由と一緒に出して削除だけできる（以前の継続フィルターとしても、もう動かない）。

### 13.12 設定の保存（`useConfigs.ts`）
- **共通設定**（`uiPrefs`・追加したタブ・送信取り消しなど）：変えたら少し待ってまとめて（続けて切り替えたら最後の分だけ）`global_settings` を POST する。サーバーが全アカウントの置き場所に書く。
- **アカウント設定**（メールの外部の画像・チャットを開いたら既読にする・メールを開いたら既読にする・Gmail の下書きと同期する）：`setAccountSetting(account, updates)` で、そのアカウントの `account_settings` を POST する。
- **チャットの設定の読み込み**：廃止したフィルターチャット（`isGroup` かつ `filterCriteria` の行。`isLegacyFilterChat`）は state に入れず、D1 の行を `DELETE /api/config` で消す。開いていたチャットなら閉じる。消せなくても一覧には出さず、次の読み込みでもう一度消す（知らせない）。継続フィルター（チャットのアーカイブの継続ルール・廃止した「非表示」の行を含む）は `isGroup` を持たないので消さない。D1 に残った `forceFetch`・`ids`・`filterIncludeExisting` は読まない。
- 新しい設定を足すときは、共通設定なら `syncedSettings.ts` の `SYNCED_SETTING_TYPES` と `COMMON_SETTING_KEYS`、`useConfigs.ts` の `syncedSettings` / `applySyncedSettings` に、アカウント設定なら `ACCOUNT_SETTING_TYPES` に足す。

### 13.13 ブラウザ履歴との連携（`useChatNavigation.ts`・`useMailboxActions.ts`・`useFindBar.ts`・`useEmailModals.ts`）
- モーダル・選択モード・検索バー・モバイルのチャット画面を `history.pushState` で積み、「戻る」で閉じる（state は `{ chat }` / `{ action: "select" | "modal" | "findbar" }`）。モバイルでチャットを開いたときは URL に `#chat` を付ける。
- スクロール位置はタブごとに保存して戻す。アカウントのタブ（「すべて」を含む）ごと（×種類のタブごと）のスクロール位置は、画面を開いている間だけメモリに持つ（`accountTabScrollTop`）。一覧のスクロールする要素は `data-chat-list-scroll`（`CHAT_LIST_SCROLL_SELECTOR`）で探す。

### 13.14 そのほかの定数
| 項目 | 値 |
| --- | --- |
| モバイルとみなす幅 | 768px 未満 |
| 長押しの時間（一覧の行・トークの吹き出しのメニュー。`chatListUi.ts` の `LONG_PRESS_MS`） | 500ミリ秒 |
| 一覧の行の横スワイプ（`chatListUi.ts`） | 右へ幅の35％超か速く払うとアーカイブ、左へ76px超か速く払うとボタン（幅76px×2）を開く。一覧の左右の端40px（幅の4分の1まで）から動かしたときはアドレスのタブの切り替え |
| エラートーストの表示時間 | 4秒 |
| 本文中の画像の同時取得 | 3枚、1枚10MB まで |
| 読み込めなかったメールの再試行 | 50件ずつ `ids=` で |
| 自動更新の間隔 | 60秒 |

### 13.15 エラー表示
- ユーザーの操作に関わる失敗は、すべて `showErrorToast` で伝える（`alert()` は使わない）。メッセージには次の行動（再試行・再ログイン・純正 Gmail で開く・通信状況の確認）を添える。
- 想定外の例外は `app/error.tsx`（ページ）と `app/global-error.tsx`（レイアウトごと。`<html><body>` から自分で描く）で受け止める。真っ白な画面にせず、見出し「画面の表示で問題が起きました」、説明「読み込み直すと直ることがあります。急ぎのメールは、純正の Gmail で確認・送信できます。」、ボタン「もう一度表示する」（`reset()`）・「ページを読み込み直す」、リンク「純正 Gmail で開く」（`gmailOpenUrl()`、新しいタブ）を出す。ログは `logError("ui.errorBoundary", {}, error)` で、エラーの種類だけが残る。

---

### 13.16 新着通知（`useNotifications.ts`・`/sw.js`・`/api/notify`・`gmailWatch.ts`。2026-12-14）
- **本人の指示（2026-12-14）による、絶対ルール1「外部通信を増やさない」の例外**：増やす外部の通信は、Gmail の watch／stop（Pub/Sub の topic へ知らせてもらう登録）と、Web Push の送信先（ブラウザのプッシュの受け口：FCM・Mozilla・Apple・Windows）だけ。それ以外は増やさない。
- **流れ**：Gmail（watch）→ Pub/Sub の topic → push の購読 → `POST /api/notify/gmail` → 中身の無い Web Push → 端末の Service Worker が起きる → その端末が `peek` で差出人・件名を取る → 通知を出す。**サーバーは差出人・件名・本文を取りにいかない**（Pub/Sub の受け口は Gmail API を呼ばない。`peek` は起こされた端末のログインで、その端末が取る。本文は今までどおり開いた端末がそのとき取る）。プッシュに中身を入れないので、プッシュのサービスにもメールの情報は渡らない。
- **新着の知り方は Gmail watch＋Pub/Sub**（全アカウントをサーバーが定期的に見にいく方式は採らない。費用が利用者の数ではなく新着の数に比例するため）。watch は**通知をオンにしたアカウントだけ**に付け（受信箱の変化だけ。`labelIds: ["INBOX"]`）、期限（7日）の2日前から付け直す（6時間ごとの Cron Trigger〔`wrangler.json` の `triggers.crons`、`worker.ts` の `scheduled`、`renewWatches`〕と、画面を開いたときの `subscribe`）。通知する端末が無くなったアカウントの watch は止めて消す（オフにした・端末の登録を消した・そのアカウントからログアウトした・ブラウザが受け口を消した）。watch の付け直しには、そのアカウントのリフレッシュトークンを暗号化して `gmail_watches` に持つ（ログインのアカウントのものはセッションから。サーバーのセッションにだけ載せ、ブラウザに返すセッションからは取り除く〔`publicSession.ts`〕）。
- **通知の中身**：1通なら差出人の名前と件名（80文字まで）、2通以上なら「n件の新着メール」と差出人の名前（3人まで）。**本文は出さない**。差出人・件名を出すのは、何のメールか分からない通知では開くかどうか決められない（実用）ためで、ロック画面に出したくない人は端末の通知の設定で中身を隠す。取りにいけなかった（ログインが切れた・通信できない）ときは「新着メールがあります」だけ。画面を見ているときは出さない。押すと Re:Mail を開く。同じアカウントへのプッシュは20秒より詰めない（既読などの変化でも Gmail は知らせてくるため。その間に届いた新着は次に起きたときに拾う）。新着が無い知らせ（既読の変化など）では何も出さない。
- **設定**：アカウントごとに「新着メールの通知（この端末）」のオン／オフ（設定のアカウントのタブ）。どのアカウントをどの端末で通知するかは端末ごと（`remail_notify_accounts`。ログアウトで消える）。オンにするとき通知の許可を聞く。共通のタブに状態（使えない理由）と「この端末の通知をすべて止める」。状態：このブラウザは使えない／iPhone・iPad は「ホーム画面に追加」して、ホーム画面の Re:Mail から開く必要がある（案内を出す）／サーバーの設定が無い／通知が拒否されている（サイトの設定で許可し直すよう出す）。すべてログアウトするときは、先にこの端末の登録を消す。1つのアカウントからログアウトしたら、サーバーが本人のどの端末からもそのアカウントを外す（`DELETE /api/accounts`）。
- **PWA**：`/manifest.webmanifest`（`app/manifest.ts`）と `/sw.js`（`app/sw.js/route.ts`）でインストールできる。Service Worker はオフラインのキャッシュを持たない（メールを端末の別の場所に置かない）。持つのは「ここまで通知した」時刻だけ（Cache Storage の `remail-notify-v1`。ログアウトで消す）。

### 13.17 Gmail の設定（`useGmailSettings.ts`・`gmailSettings.ts`・`GmailAccountSettings.tsx`。2026-12-14）
- 設定のアカウントのタブを開いたときに、そのアカウントの自動返信・言語・送信元（sendAs）・フィルターを Gmail から読む。値はメモリにだけ持つ（Gmail が正。端末にも D1 にも置かない）。読めない（権限・ログイン切れ・通信）ときは欄ごとに出し、ほかの欄は使える。
- **名前と署名**：sendAs のアドレスごとに名前と署名（文字）を編集して保存（`saveSendAs`）。保存した値は `useSendAs` の一覧と10分のキャッシュに入れる（`applySendAsPatch`）ので、作成画面で差出人に合わせて入る署名もそのまま新しいものになる。署名は文字で編集し、行ごとの `div` の HTML にして保存する（`textToSignatureHtml`）。リンク・画像・書式のある署名を書き換えると書式が外れるので、そのときだけ一言出す。署名を変えなければ送らない（純正の書式を保つ）。
- **自動返信**：オン／オフ・開始日・終了日（その日の終わりまで）・件名・本文・連絡先にだけ返信する。Workspace の「組織内のみ」は読んだ値のまま戻す。
- **言語**：Gmail の表示言語（純正と同期）。
- **ブロック**：純正の「ブロック」と同じ「From がそのアドレスなら削除する」フィルター（`criteria.from` だけ＋`addLabelIds: ["TRASH"]` だけ。`blockFilterFor` / `blockedAddressOf`）。同じ形のフィルターをブロックとして一覧に出すので、純正でブロックしたものも出て、Re:Mail で追加したものも純正に出る。解除はそのフィルターを消す。フィルターツールにも同じフィルターが出る。

### 13.18 リンクプレビュー（`LinkPreviews.tsx`・`linkPreview.ts`・`linkPreviewFetch.ts`。2026-12-14）
- **本人の指示（2026-12-14）による、絶対ルール1「外部通信を増やさない」の例外**。共通設定 `uiPrefs.linkPreview`（**既定はオフ**）がオンのときだけ動く。オフのときは部品を描かず、何もつながない。
- トーク画面の吹き出しの下に、本文に見えているリンク（本文の URL → 本文に文字が出ている HTML のリンクの順）のサイト名・タイトル・説明・画像を出す。**1通3件まで**。画面に入ったものから、同時2件で取る。結果はタブのメモリーに100件まで置くだけで、端末にもサーバーにも保存しない。
- 出さないもの：本文をまだ取っていないメール、迷惑メール・ゴミ箱のメール、メール詳細の画面。**開くだけで何かが起きうる URL**（配信停止・確認・再設定・ログイン・招待などの語、長い英数字の合言葉や UUID を含むもの。`isSensitiveUrl`）。
- 取得はサーバー（`/api/link-preview`）が行う。画像もサーバーが取って `data:` で返すので、ブラウザはリンク先につながない（CSP は変えない）。
- SSRF 対策：http / https・既定のポート・ユーザー名なし・公開のドメイン名だけ（IP アドレスの直書き・`localhost`・`.local`・`.internal` などと、Re:Mail 自身は断る）。転送は手でたどって毎回確かめ、3回まで。全体で5秒。HTML は `text/html` の先頭512KBまで、画像は png / jpeg / gif / webp の500KBまで。Cookie・Referer は送らない。DNS の引き先は調べられないので、Workers の外向き通信の制限（`global_fetch_strictly_public`）に任せる。
- 失敗は何も出さない（普通のリンクのまま）。URL はログに出さない。

## 14. 画面仕様

### 14.1 色・デザイントークン・内製部品
2026-12-15 から UI を段階的に刷新している（段階1：トークンと内製部品の土台。配置は段階2〜5で変える）。色・角丸・影・動き・タップ領域は `app/globals.css` のトークンだけで決め、画面はトークンのクラスを使う（色の値をクラスに直接書かない）。

| 用途 | クラス | ダーク（既定） | ライト |
| --- | --- | --- | --- |
| 広い面（トーク・モーダル） | `bg-app` | `#24212E` | `#FFFFFF` |
| 一覧・カード | `bg-surface` / `bg-surface-2` | `#1E1B27` / `#1A1722` | `#F7F5FD` / `#F0EDF9` |
| 入力欄の背景（沈んだ面） | `bg-sunken` | `#15131C` | `#EFECF8` |
| ホバー・選択中 | `bg-hover` / `bg-active` | `#2F2A3C` / `#3A3449` | `#EBE7F7` / `#E1DBF4` |
| 控えめなボタン | `bg-control`（ホバー `control-hover`） | `#474058` | `#DDD7EE` |
| 境界線（髪の毛ほどの線） | `border-line` / `border-line-strong` | 白の8％ / 22％ | 紫みの黒の10％ / 28％ |
| 文字（濃い順） | `text-fg` `fg-2` `fg-3` `muted` `faint` `dim` | `#F5F3FA` → `#5F5972` | `#16131F` → `#A6A1B5` |
| アクセント（ボタン・自分の吹き出し・選択） | `bg-primary`（ホバー `primary-strong`） | `#8B6DFF`（`#7C5CFF`） | `#7C5CFF`（`#6747EE`） |
| 相手の吹き出し | `bg-bubble` | `#363241`（濃いグレー） | `#EEEDF2`（薄いグレー） |
| 危険・ログイン切れ | `bg-danger` / `text-danger-fg` | `#E5484D` / `#FF8B8F` | `#DC3A40` / `#C92A30` |
| ピン留め・スター・重要 | `text-pin` | `#FFD866` | `#A07800` |
| 検索のヒット / 今のヒット | `bg-highlight` / `bg-highlight-active` | `#FFE27A` / `#FFB020` | 同じ |
| モーダルの後ろ | `bg-scrim` | 濃い紫黒の60％ | 紫みの黒の40％ |

- アクセント・危険の色の面（`bg-primary` など）の中では、文字のトークン（`fg`・`fg-2`・`fg-3`）を白にする（中のアイコン・件数がライトで暗くならないように）。
- 角丸：`rounded`（8px）・`rounded-lg`（14px）・`rounded-card`（16px）・`rounded-2xl` / `rounded-bubble`（20px）。影は `shadow-pop` / `shadow-sheet` だけ。余白は Tailwind の4px刻み。
- 動き：遷移は220ms（`cubic-bezier(0.2, 0.8, 0.2, 1)`）。端末の「動きを減らす」設定（`prefers-reduced-motion`）では、すべての遷移・アニメーションを止める。
- 文字：外部フォントは使わない（システムフォント。`-apple-system`・ヒラギノ・Segoe UI など）。タッチ端末では本文（`text-sm`）を16px・補足（`text-xs`）を13pxにする（PC は14px・12pxのまま）。rem なので文字サイズの設定に合わせて変わる。タップ領域はタッチ端末で最低44px（`min-h-tap`・内製部品）。
- アカウントの色（`ACCOUNT_COLORS`）は保存済みの値をそのまま使うため変えていない。メール本文の表示（白い背景の iframe）・動画のサムネイル・画像の表示の黒い背景もそのまま。
- **テーマ**（共通設定 `uiPrefs.theme`。「ライト」「ダーク」「自動」〔端末の明るさの設定に合わせて追う〕）は `<html data-theme="light">` にし、上のトークンの値だけを切り替える（以前のクラス名ごとの色の置き換えは廃止）。入力欄の iframe は `setLight` で文字の色を変えるだけで、送る HTML には入らない。**文字サイズ**（`uiPrefs.fontSize`：小14px／標準16px／大18px）は `<html>` の文字の大きさを変え、rem で書いた大きさがまとめて変わる。次に開いたときに一瞬元の見た目にならないよう、テーマと文字サイズの写しをこの端末にも置く（`remail_theme`・`remail_font_size`。ログアウトで消える）。

**内製部品**（`app/components/kit.tsx`。判定は `app/lib/uiKit.ts`）。OS 標準の見た目の部品の代わりに使う（文字入力・ファイル選択・スクロールバーは OS のまま）。キーボード操作・フォーカスの印（紫の輪）・読み上げのラベルは部品が持つ。
| 部品 | 中身 |
| --- | --- |
| `Logo` | 「Re:」の文字（「:」が紫）。読み上げは「Re:Mail」 |
| `Avatar` | 名前の頭文字と色の丸（`/api/avatar` と同じ見た目を通信せずに描く。`chatListUi.ts` の `avatarInitial` / `avatarHue`）。一覧の行・トークのヘッダーと吹き出しの横で使う |
| `Button` / `IconButton` / `segmentClass` | 丸いボタン（`primary`・`secondary`・`ghost`・`danger`）、アイコンだけのボタン（ラベル必須）、2つ以上から1つを選ぶ並びのボタン |
| `Chip` / `Badge` | 横に並べて選ぶピル（`aria-pressed`）、数のバッジ（0は出さない・99を超えたら「99+」。`badgeLabel`） |
| `Toggle` / `Checkbox` / `CheckMark` / `RadioGroup` | スイッチ（`role="switch"`）、3つの状態のチェック（一部だけ＝`aria-checked="mixed"`。`ariaChecked`）、ラジオ（矢印キーで移動） |
| `Select` | ドロップダウンの代わり。スマホは下からのシート、PC はボタンの下に一覧（矢印・Home・End・Enter・Esc。使えない項目は飛ばし端で回る。`moveIndex`） |
| `Sheet` / `Menu` | スマホは下からのシート（つまみ・セーフエリア）、PC（幅640px以上）は中央のダイアログ。`onClose` を渡したときだけ外側・Esc で閉じる。メニューはシートの中の縦の並び |
| `Toast` | 画面下中央の知らせ（情報は押せない、エラーは赤の枠で `role="alert"`） |

段階4a（設定まわり）で足した部品：
| 部品 | 中身 |
| --- | --- |
| `SettingsGroup` / `SettingsRow` / `RowIcon` / `ToggleRow` / `SelectRow` | 設定のグループ化リスト（角丸のカード＋行のあいだの細い線・上に見出し・下に説明）。行は最低56px。`ToggleRow` は行全体が `role="switch"`、`SelectRow` は右に今の値を出し押すと `OptionSheet` |
| `OptionSheet` / `Select` の `searchable` | 選択肢のシート（スマホは下から、PC は中央）。`searchable` では上に検索欄（言語など選択肢が多いもの。入力は60文字まで・大文字小文字を無視。`filterOptions`）。キーボードは PC のときだけ検索欄に最初から入る |
| `DatePicker` | `<input type="date">` の代わり。値は同じ `YYYY-MM-DD`（空は未設定）。シートの中の内製カレンダー：月送り・今日・クリア・矢印（1日・1週）・PageUp/Down（1か月）・Home/End（週の端）。判定は `app/lib/calendar.ts`（`parseDateInput`・`monthGrid`・`moveDate`・`shiftMonth`・`inRange` ほか）。自動返信の開始日・終了日に使う（Gmail への変換は `gmailSettings.ts` のまま） |

段階4a で OS 標準の `select`・チェックボックス・日付入力を置き換えたのは、設定（共通・タブ・アカウント・Gmail の設定）・アカウントメニュー・アーカイブリスト・設定のリセット。フィルター・検索・返信元・新規作成・タブ編集の条件・移動／削除の対象選び（`categorized_action_select`）は段階4b。

段階1で内製部品にしたのは、共通の箇所だけ：モーダルの枠（`Modals.tsx`）、送信確認・入力欄の確認画面、トースト（情報・エラー・コピー・返信元が無い）、ログイン画面とエラー画面のボタン、ロゴ、3つの状態のチェック（`TriCheck`）、設定の選ぶボタン（`segmentClass`）、設定のタブ（`ModalTabs`）。各画面の OS 標準の部品（`select`・チェックボックスなど）の置き換えは段階4。

### 14.2 ログイン画面
背景（`bg-app`）の中央に、大きなロゴ「Re:」（`Logo`）と、丸い紫の「Googleでログインして始める」ボタン（`Button`）。読み込み中は「読み込み中...」。

### 14.3 チャット一覧（左。PC は幅320px、モバイルは全幅）
2026-12-15 の UI 刷新の段階2で、スマホの一覧をメッセージアプリの形（大きい行・ピル・チップ・スワイプ・長押し）にした。PC も同じ部品で描く（PC の作り分けは段階5）。上から順に：
1. **ヘッダー**（半透明＋ぼかし。`bg-glass`）：左にロゴ「Re:」（`Logo`。選択モード中はその左に戻るボタン）、右にアイコンのボタン（検索・設定・自分のアバター＝アカウントメニュー。`IconButton`、タッチ端末で44px）。**フィルターは検索の画面（検索欄の右の「フィルター」）と設定（「共通」の「フィルター」）から開く**（一覧のヘッダーのボタンは段階2で外した。トーク画面のヘッダーのボタンは段階3まで残る。開く画面は同じ `filter_tool`）。
2. （場所のチェックボックスは廃止した。表示中の場所は受信箱＋送信済みで固定。§13.2）
3. **「すべて」とアカウントと自分のアドレスのタブ**（アドレスのタブが2つ以上のときだけ。アカウントが1つでも自分のアドレスが2つ以上あれば出す。アドレスが1つだけなら「すべて」と同じ内容なので、タブバーごと出さない。`app/lib/accountTabs.ts` の `tabBarKeys`）：いちばん左に「すべて」（`all`）、その右にアカウント（ログインした順）ごとに、主アドレス → そのアカウントのほかの自分のアドレス（sendAs の別名・受信専用アドレス）のタブを、横にスクロールできる1行で並べる。タブのラベルはアドレスだけ（主アドレスのタブは主アドレス、ほかのアドレスのタブはそのアドレス。アバターとアカウント名は出さない）。タブの title はアカウント（ほかのアドレスなら「アカウント の アドレス」）。ログインが切れたアカウントは、そのアカウントのすべてのタブに警告の印を出す。タブは横にスクロールできるピル（高さ36px、上下に広げた押せる範囲は44px）で、選んでいるタブは紫（`bg-primary`）のピルになり、切り替えると紫のピルが滑って移る（横スワイプの途中も指に追随する）。選んだタブは端末に保存する（`remail_active_account_tab`。§8.7）。
   - **出すチャット**：個人・グループはそのタブの「アカウント＋自分のアドレス」のチャットだけ。「すべて」は全アカウント・全アドレスのチャット（`isRoomShownInTab`）。メールの表示・Gmail の下書きのお知らせも「すべて」では全アカウントの分を出す（`isAccountInTab`）。
   - **横スワイプ（Playlist 方式）**：一覧を横に動かすと（行の上では、一覧の左右の端40pxから動かしたときだけ。内側は行のスワイプ。7.）、指に追随して隣のタブの一覧が滑り込み、下線も一緒に動く（「すべて」とアカウントをまたいでも1列でつながる）。離したとき、幅の3割を超えたか速く払っていれば隣のタブへ切り替え、それ以外は元に戻す（`swipeAxis` / `swipeOffset` / `swipeResult`）。端のタブより先は少しだけ動いて戻る。
   - **選択モード中は、タップでも横スワイプでも切り替えない**（`canSwitchAccountTab`。ほかのタブのボタンは押せない表示にし、切り替えの関数の側でも止める）。種類のタブは選択モード中も切り替えられる。
   - タブごとのスクロール位置を保持する。開いているチャット（PC）が切り替え先のタブに無ければ閉じる（「すべて」へ切り替えたときは常にあるので閉じない）。検索などから今のタブに無いチャットを開いたら、そのチャットの「アカウント＋自分のアドレス」のタブに移る（「すべて」を選んでいれば移らない）。自分のアドレスの一覧があとから読めたときも合わせ直す。
   - 作成モーダル・フィルターツールは、選んでいるタブのアカウントで開く（「すべて」を選んでいるときは右隣＝先頭のアドレスのタブのアカウント。`actionTabOf`）。作成モーダルでは、そのタブの自分のアドレスが差出人に使える（確認済みの sendAs・登録したプラスエイリアス）なら差出人の初期値にする（受信専用アドレスのタブではそのアカウントの既定の差出人。§7.7）。チャットを開いて送るときは、今までどおりそのチャットのアカウントで送る。
   - **チェックボックスは無い**（アカウント別・自分のアドレス別の表示チェックボックスは廃止した。§7.7）。
   - **並び・非表示・色・起動時のタブ**（2026-12-14。共通設定 `uiPrefs`。設定の「タブ」とアカウントのタブ）：アドレスのタブは `accountTabOrder` の順に並べ（無いタブは後ろに元の順。`orderAccountTabs`）、`hiddenAccountTabs` のタブはタブバーに出さない（そのチャットは「すべて」に出る。全部隠したら隠さない。隠したタブを選んでいたら「すべて」）。アカウントの色（`accountColors`。決まった8色か「なし」）は、そのアカウントのタブのアドレスの前に小さな丸で出す。起動時のタブ（`startupTab`）：「前回のタブ」（既定。この端末に保存したタブ）・「すべて」・「メインのアドレス」（ログインのアカウントの主アドレス）。起動のあとにタブを選んだら、選んだタブのまま（`startupAccountTab`）。
4. **種類のタブ**（アドレスのタブの下。アドレスのタブを出さないときはヘッダーの下。横にスクロールできるチップ〔`Chip`〕で、選んだタブは紫のチップ）：「個人チャット」「グループチャット」「プロモーション」「OTP」「スター付き」「重要」の順（以前の「フィルター」タブは廃止した）と、そのあとに追加したタブ（設定の「タブ」→「タブを追加・編集」）。タップで切り替えると一覧も向きに合わせて横から滑り込む（左のタブへは左から、右のタブへは右から。`chatTabSlideFrom`。動きを減らす設定の端末では滑らせない）。一覧の横スワイプはアドレスのタブの切り替えのまま。選択モード中も切り替えられ、種類のタブごとのスクロール位置は今までどおり戻す。開いているチャット（PC）の種類に合わせてタブを切り替えるのは、開いているチャットが変わったときと、そのチャットの種類が変わった（読み込みで分かった）ときだけ（手で切り替えたタブを、ほかのチャットのピン留めなどの設定の変化で引き戻さない）。チャット一覧の画面だけに出し、トーク画面には出さない。
   - **3つ目の「スター付き」タブ**（2026-12-13）：スター付きメール（`STARRED`。ゴミ箱・迷惑メールのものを除く）を含むチャットだけを、個人・グループの区別なく出す（`starredRooms`。アーカイブしたチャットは出さない。表示中の場所の外〔アーカイブ〕のスター付きメールだけのチャットも出し、そのメールを見出しにする）。アドレスのタブの絞り込みは他のタブと同じで、チャットのピン留めを上に固定し、そのあとは新しい順。開いたとき、読み込み範囲の外のスター付きメールも見つけるため、そのタブのアカウントごとに Gmail の `is:starred` を本文なし（`lite=1`）で最大2ページ（200通）取って一覧に当てる（`useStarredFetch.ts`。優先度は low〔利用量の配分で待つことがある。§13.6〕。同じアカウントは60秒のあいだ取り直さない。失敗しても一覧は止めず、次に開いたときにもう一度取る）。チャットを開いたときのトーク表示は通常どおり全メール（スター付きだけに絞らない）。
   - **4つ目の「重要」タブ**（2026-12-13）：スター付きタブと同じ作りで、重要マーク（`IMPORTANT`。ゴミ箱・迷惑メールのものを除く）の付いたメールを含むチャットを出す（`importantRooms`・`isListedImportant`。`starred.ts` の `markedRooms` を共通に使う）。開いたときは Gmail の `is:important` を同じ決まりで取る（`useStarredFetch.ts` の `query`。スター付きと重要は別々に60秒の間隔を数える）。
   - **「プロモーション」「OTP」タブ**（2026-12-14）：スター付きタブと同じ作り（`markedRooms`。アーカイブしたチャットは出さない、ピン留めが先）。プロモーションは Gmail のカテゴリがプロモーション（`CATEGORY_PROMOTIONS`）のメール（`isListedPromotion`）、OTP はワンタイムパスワード・確認コードなど認証コードのメール（確認リンク・ログインリンクだけのメールは入れない。リンクの判定は2026-12-14に廃止。`otpDetect.ts` の `isOtpEmail`。受け取ったメールだけ）。OTP の判定は弱い手がかり1つでは当てない：①強い語（確認コード・認証コード・ワンタイムパスワード・verification code・OTP など）の近く（90文字以内）に数字のコードの形（4〜8桁・「123 456」「123-456」、強い語の近くなら大文字と数字まじりの6〜8文字）、②件名に強い語＋本文にコード、③「確認番号」「confirmation code」「コード」はコードの近く＋有効期限の言葉があり予約・注文の文でないときだけ、コードの無いログイン通知（「パスコードを変更してください」「change your passcode」などパスワード・パスコードの変更の案内）は、その語を強い語として数えない。「確認済み」「で確認しました」「verified with」など過去の確認に触れる文は、その文を判定から外す（コードが別にあればそちらで当たる）。「2段階認証」「two-factor」などの話題の語は、コードの近く（前後40文字）に入力・番号・code・「:」などの手がかりがあるときだけ強い語として数える。コードの前に注文・金額・電話・追跡・予約・会員・クーポン・郵便番号などの語がある数字、年（19xx・20xx）、商品ID・参照ID・案件・受付の後の数字、「年月日時分秒」が続く数字、通貨・小数点・桁区切り・ハイフン・コロンの続く数字（金額・電話番号・時刻・日付）は数えない。見るのは件名と本文の先頭6000文字まで（本文を取っていないメールは冒頭〔snippet〕で判定し、本文を取ったら判定し直す。結果はメールごとに覚える〔`isListedOtpCached`〕）。判定の例はテスト（`otpDetect.test.ts`：当てたい18例・当てない48例）。並び・一覧の行・開いたトークの「対象メールだけ」の決まりは、プロモーション・OTP・スター付き・重要・追加したタブ・グループで共通（下の「種類のタブの対象メール」）。
   - **タブの非表示**（2026-12-14）：設定の「タブ」の「種類のタブ」で、プロモーション・OTP・スター付き・重要のそれぞれの「表示」のチェックを外すと、種類タブから消える（削除ではなく、チェックを付ければ戻る）。共通設定 `hiddenTabs` に保存し、どの端末・どのアカウントでも同じ。非表示にしたタブを選んでいたら個人タブに戻す（`resolveChatTab` の `hidden`・`setBuiltinTabHidden`。ほかの端末で非表示にしたときも、読み込んだ時点で個人タブになる）。個人・グループのタブは非表示にできない。
   - **追加したタブ**（2026-12-13）：設定の「タブ」の「タブを追加・編集」で、追加済みタブの一覧画面（`TabEditModal.tsx`。閉じると設定に戻る）を開く（種類タブの右端の「タブを編集」のボタンは 2026-12-14 に廃止）。ここでタブの削除（確認あり）と、**検索と同じ詳細条件**（`AdvancedConditionsEditor.tsx`・`advancedConditions.ts`。以前の Re:Mail 独自フィルターの条件：方向〔受信／送信〕・差出人・宛先・相手の名前・相手のアドレス・件名・本文の語〔含む／含まない〕・期間・添付・返信・転送・HTML／テキスト・未読、条件セットの OR、場所〔画面のいちばん上。条件セット全部にかかる〕、受け取ったアドレス、カテゴリ、リンク、差出人のドメイン）でのタブの追加・条件の編集ができる（2026-12-13 に足した宛先の役割・相対の期間・添付の種類と名前・サイズ・スター付き・重要・グループ宛て・メーリングリスト・招待もタブで使える。タブは条件セットの OR も使える。最大8個。条件セットは1タブ10個まで。2026-12-13 に Gmail のフィルターの条件画面から切り替えた。Gmail のフィルターの画面〔§14.8〕は Gmail で表せる条件のままで別）。場所は、一覧に出している場所のメールの中で絞る。**以前に保存したタブ**（条件セットだけ）もそのまま読み、場所・受け取ったアドレスは問わない（`sanitizeCustomTabs`。保存の形は `conditionSets` に `boxes` / `ownAddresses` を足しただけで、書き換えの移行は要らない）。**名前は条件から自動で付ける**（`customTabName`：条件セットごとの短い表現〔`conditionSetLabel`。「請求書」「受信・未読」「田中・添付あり」〕と場所・受け取ったアドレスを ／ でつなぎ、16文字を超えたら「…」。保存せず毎回作るので、条件を編集すれば名前も変わる）。タブは**表示専用**で、フィルターの実行（アーカイブ・スター付けなど）はしない。条件に合うメール（表示中の場所のもの）を含むチャットを、そのタブにチャット行で出す（`customTabRooms`。判定は `messageMatchesFilter`〔`emailMatchesAdvanced`〕。タブはアカウントをまたぐので、メール自身のアカウントの条件として見る）。アドレスのタブの絞り込みと、チャットのピン留め（上に固定）は他のタブと同じ。**作成した条件はフィルター一覧には出ない**（フィルターは `chatConfigs` の行、タブは共通設定の `customTabs`）。
   - **保存**：共通設定（`syncedSettings.ts` の `customTabs`。どのアカウントでも同じ。全アカウントの `__GLOBAL_SETTINGS__` に暗号化して書く。§8）。フィルターのようにアカウントごとではなくアカウントをまたぐのは、タブは見せ方の設定で、アカウントの置き場所に分けて持つと、アカウントを足し引きしたときにタブが食い違うため。読み込みで形・上限（`sanitizeCustomTabs`）を整え、壊れたタブは捨てる。
   - **本文が要る条件**（本文の語・転送・HTML・添付・返信）のタブは、本文を取っていないメール（`partial`）に当てない（本文が揃うまで判定しない。§11.1）。そのタブを開いている間、本文を取っていない表示中の場所のメールを新しい順に最大200通まで取り（`emailsNeedingBodyForTab`。取れたぶん順にタブに出る）、取り終えるまで「本文を読み込んで、このタブの条件を確かめています…」と出す。200通より古いメールは、チャットを開く・「さらに読み込む」で本文が揃ったときに判定される。
   - **個人チャットに表示**（2026-12-14。共通設定 `uiPrefs.hideFromPersonal`。設定の「タブ」の「種類のタブ」の行ごとのチェック。既定はすべて表示＝今までどおり）：グループチャット・プロモーション・OTP・スター付き・重要・追加したタブごとに、外すと、**表示中のメールがすべてその種類に当たる個人チャット**を個人チャットのタブに出さない（`roomHiddenFromPersonal`。その種類のタブには出る。ピン留めしたチャットとメールの無いチャットは出す）。グループチャットの「種類のメール」は、グループのチャットにも入ったメール（＝グループ全員あてのメール。手動のグループから送ったメールは各メンバーの個人チャットにも入る）。全員あてではないメール（送信先を変えて送ったもの・過去の全員あてでないもの）はグループに入らないので、1通でもあればその個人チャットは出る。チャットを開いたときのトークは、隠す種類のメールも含めて全部出す（隠すのは一覧の行だけ）。
   - **横に溢れたら**：種類タブの行は横にスクロールできる。一覧の横スワイプ（アドレスのタブの切り替え）は一覧の領域だけで受けるので、この行のスクロールとは競合しない。タブを消したあとに、そのタブを選んだままにしない（読み終えたあとは個人タブへ戻す）。
5. **アクションバー**（チャットを選んでいるときだけ。§14.5）。
6. **読み込めなかったメールのお知らせ**（あるときだけ）：「読み込めなかったメールが○件あります」と「再試行」（実行中は「取り直し中…」）。
   - **Gmail の下書きのお知らせ**（あるときだけ）：「宛先のない下書きが○件あります」「Re:Mail で扱えない下書きが○件あります」と「Gmail で開く」（§13.7）。
   - **並び順**（共通設定 `uiPrefs.chatSort`。2026-12-14）：作成直後の下書き → ピン留め → 選んだ並び。「日時優先」（既定）は新しい順、「未読優先」「スター付き優先」「重要ラベル優先」は、表示中のメール（ゴミ箱・迷惑メールのものを除く）にその印があるチャットを先にし、同じ組の中は新しい順（`compareBySort`）。**効くのは個人チャットのタブだけ**で、グループ・プロモーション・OTP・スター付き・重要・追加したタブは並び順の設定を使わず、対象メールの受信順で固定（上の「種類のタブの対象メール」）。設定画面の項目名は「並び順（個人チャット）」。
   - **種類のタブの対象メール**（2026-12-14。`lib/chatTabEmails.ts`。`useMailApp.ts` の `tabEmailFilter`）：プロモーション（`isListedPromotion`）・OTP（`isListedOtpCached`）・スター付き（`isListedStarred`）・重要（`isListedImportant`）・追加したタブ（条件に合うメール。`emailMatchesTab`）は、そのタブに出す理由になったメールを「対象メール」とし、次の3つを対象メールだけで決める（グループは全メールが対象、個人チャットは今までどおり全メール）。①**一覧の並び**：作成直後の下書き → ピン留め → 対象メールのうち最新のものの受信日時の新しい順（`sortRoomsByTabLatest`。スター付き・プロモーション・OTP・重要は `markedRooms`。最新のメールが対象でなくても並びには使わない）。②**一覧の行の件名・時刻**：表示中の場所の最新の対象メール、無ければ別の場所の最新の対象メール（`latestTabEmail`。対象でないメールの件名・時刻は出さない）。③**そのタブから開いたチャットのトーク**：対象のメールだけを出し（`emailsForChatTab`）、ほかのメールと、別の場所（アーカイブ・迷惑メール・ゴミ箱など）のメールの「読み込みますか？」ボタンは出さない（別の場所の対象メールは出る。メールの選択・Shift 範囲選択も出ているメールだけが対象）。一覧に出るチャットは今までどおり。個人チャットなど対象を決めないタブから開いたときは全メール。追加したタブで本文が要る条件のとき、本文を取るまでは条件に合うか分からないので、取れたぶん順に並び・件名・トークに出る。
7. **チャットの行**（スマホは高さ72px・アバター52px・名前17px、PC は68px・48px・15px。仕切り線なし）：アバター（名前の頭文字と色。`/api/avatar` と同じ見た目を通信せずに描く。`avatarInitial` / `avatarHue`）、名前と右に時刻（`listTime`。押さえると日時の全体）、その下に件名（新規作成中のチャットは「新規作成中」、入力欄の下書きに中身があれば前に「下書きあり・」）と、右にスター（表示中のメールにスター付きがあれば。`isListedStarred`）・ピン留めの印・未読の数の紫のバッジ（`Badge`。表示中の未読メールの数。99を超えたら「99+」）。未読があれば名前を太く・濃く、件名を少し太く、時刻を紫にする。メッセージの数（以前の「N件のメッセージ」）は画面に出さず、読み上げのラベルに入れる。チェックはマウスのある端末と選択モード中だけ出す（押すと選択モードに入る／選ぶ。Shift で範囲）。
   - **スワイプ**（タッチ。選択モード中・メールの無い行〔新規作成中・空のグループ〕では効かない）：右へ払うとアーカイブ（アーカイブ済みならアーカイブ解除。選択モードと同じ確認の画面を出す）。左へ払うと「既読にする」／「未読にする」（すべて既読なら未読）と「その他」（長押しと同じメニュー）のボタンが開く。開いた行はほかを触る・スクロールで閉じる。横の動きは縦のスクロールと最初の10pxの向きで分け、行とアドレスのタブの切り替えは一覧の左右の端で分ける（`horizontalSwipeOwner`）。
   - **長押し**（500ミリ秒。指が10px動いたらやめる）：下からのメニュー（`Menu`）に「選択」（選択モードに入る。以前の長押しの動き）・「ピン留め」／「ピン留めを外す」・「既読にする」／「未読にする」・「名前を変更」・「移動」・「アーカイブ」／「アーカイブ解除」・「削除」。中身は選択モードのアクションバーと同じ処理を1件に行う（`useMailboxActions.ts` の `runChatAction`。選択モードに入ったときと同じく、そのチャットのほかの場所のメールを取りにいく。使えない操作〔送ったメールだけのチャットの移動など〕は押せない。`chatRowActions`）。チャットの選択モード中の長押しは今までどおり選ぶ／外す。メニューは履歴を積まない（外側・Esc で閉じる）。
   - **出す行**：場所の色分け（行の枠の色）は廃止した。**チャットは表示中の場所のメール（読み込みボタンで読み込んだものを含む）が1通以上あるときだけ出す**（`shouldListChat`）。アーカイブだけ・迷惑メールとゴミ箱だけのチャットは出さない。例外：ピン留めしたチャット（表示中の場所のメールが無くても出す。見出しはいちばん新しいメール）・手動で作ったばかりでメールが1通も無いグループ（グループタブに「まだメッセージがありません」で出す）・まだ送っていない下書きチャット。「すべて」タブの一覧（横スワイプで滑り込む「すべて」の一覧も）でだけ、名前の行と件名の行の間に、アカウントのアイコン（頭文字の小さな丸いバッジ。ログインが切れていれば赤い警告、ホバーで「（ログインが切れています。再ログインしてください）」）と、そのチャットの受け取ったアドレス（自分のアドレス）を出す（`showsRoomOwnAddress`）。アドレスのタブでは、どちらも出さない。入力欄の下書き（端末の下書き・Gmail から取り込んだ分）に中身がある（`hasDraftContent`）チャットは、件名の前に「下書きあり・」と出す（`drafts.ts` の `draftContentRooms`。下書きの保存・削除・送信・Gmail からの取り込みで変わる。起動時に端末の下書きを見て作る）。
8. 下に「チャットを追加読み込み中...」や「もっと見る...」などの状態表示。初回は「初期データ読み込み中...」。
9. （種類のタブはアドレスのタブの下に移した。4.）
10. **作成ボタン**：一覧の右下に浮かせた直径60pxの丸いボタン（アクセントの紫・鉛筆）。押すと作成モーダル（個人チャットの新規作成／グループの作成。`compose_new_chat`）を開く。チャット一覧を見ているときだけ出し、選択モード中・モーダルや確認画面を出している間・モバイルでチャットを開いているときは出さない（`shouldShowComposeFab`）。

### 14.4 トーク画面（右。PC は残りの幅、モバイルはチャットを開いたら全幅）
2026-12-15 の UI 刷新の段階3で、トークをメッセージアプリの形（大きい吹き出し・ピル型の入力欄・スワイプ・長押し）にした。PC も同じ部品で描く（PC の作り分けは段階5）。判定は `app/lib/talkUi.ts`。
1. **ヘッダー**（半透明＋ぼかし `bg-glass`、ボタンはタッチ端末で44px）：（モバイルは「戻る」）、相手のアバター（`Avatar`）、相手の名前（自動のグループは参加者の名前を並べたもの）、その下に小さくアカウントのバッジ・相手のアドレス（グループなら「グループ・N人」）・自分のアドレス（2つ以上あるアカウントだけ）、「検索」、「その他」。「その他」は下からのメニュー（`Menu`）で、スマホは「フィルター」「設定」「アカウント」（以前ヘッダーに並べていた入口）、PC・スマホとも「ピン留め」／「ピン留めを外す」・「名前を変更」・「アーカイブ」／「アーカイブ解除」（一覧の行の長押しメニューと同じ処理。`runChatAction`）。
2. **検索バー**（Ctrl+F 風。開いたときだけ）：丸い「キーワードで検索...」、ヒット数、「前の一致」「次の一致」「閉じる」、件名・本文のチェック（`Checkbox`）、場所の絞り込み（`Chip`）。
3. **アクションバー**（選択モードのとき）。
4. **スターの帯**：スター付きメッセージ（ゴミ箱・迷惑メールのものを除く）を横並びのチップ（`Chip`）で出し、押すとそこまでスクロールする（以前はピン留めの帯）。
   - 吹き出しの下には、スター（星）・重要マーク（札の形。どちらも `text-pin`）・付いている Gmail のユーザーのラベル（名前。Gmail で色を付けたものはその色。6つまで、残りは「+N」）を出す（`gmailLabels.ts` の `messageUserLabels`。名前はそのアカウントのラベルの一覧から。一覧に無いラベルは出さない）。
5. **メッセージ**（新しいものが下。`flex-col-reverse`）：
   - 自分の吹き出しは右寄せでアクセントの紫（`bg-primary`）、相手は左寄せで `bg-bubble`（ライトは薄いグレー、ダークは濃いグレー）。角丸20px で、尻尾の側（自分は右下、相手は左下）だけ小さい（`bubbleCornerClass`）。幅は最大78%、本文はタッチ端末で16px（PC は15px）。未読は本文を少し太く出す。相手の吹き出しの左に差出人のアバター（`Avatar`。選択モード中は出さない）。自分の吹き出しのアバターは出さない（2026-12-15）。
   - 吹き出しの中は、上に件名（小さく太字）、本文（URL と HTML のリンクを押せる。ホバーでリンク先を見せる。件名も本文も無ければ「(件名なし)」）。吹き出しの下に、リンクのプレビュー（カード）、添付（画像はその場で表示、動画はサムネイル、そのほかはファイル名と大きさのカード）、小さな文字で差出人（相手のとき）・日時・場所の名前・宛先の表示・スター・重要マーク・ラベル。
   - チェック（選ぶ）は選択モード中と、マウスのある端末（押すと選択モードに入る）で出す（以前は常に出していた）。
   - **右スワイプ**（タッチ。選択モード中は効かない）：吹き出しを右へ64px以上動かして離すと、そのメッセージに返信する（アクションバーの「リプライ」と同じ。返信元の置き換えと送信スペースを開く）。動かしている間は左に返信の印を出す。左へは動かない。横の動きは縦のスクロールと最初の10pxの向きで分け、横にスクロールできる中身（広い表など）の上・文字を選んでいる間は効かせない。
   - **長押し**（500ミリ秒。指が10px動いたらやめる。リンク・ボタン・添付の上と、文字を選んでいる間は除く）：下からのメニューに「返信」「転送」「コピー」「スター・ラベル」（`label_edit`）「既読にする」／「未読にする」「アーカイブ」「移動」「削除」「選択」（選択モードに入る）。選択モードのアクションバーと同じ処理を1通に行う（`useMailboxActions.ts` の `runMessageAction`。場所で使えない操作は押せない。`talkUi.ts` の `messageMenuActions`）。メッセージの選択モード中の長押しは今までどおり選ぶ／外す。長押し・スワイプのあとのクリックでは詳細・リンクを開かない。
   - **画面の左端（24px）からの右スワイプ**（スマホ。選択モード中は効かない）：画面ごと右へ滑らせ、幅の35％を超えるか速く払って離すと、「戻る」と同じ処理で一覧へ戻る（`talkSwipeOwner` / `backSwipeEnd`）。
   - 返信のメッセージには、返信元へ飛べる「返信チップ」（Discord 風）を出す。返信元が読み込まれていなければ `lookupByMessageId` で探しにいき、無ければ「存在しません」と出す。
   - 押すとメールの詳細モーダル（HTML 表示・「Gmail で開く」）。
   - 表示中の場所（受信箱＋送信済み）以外のメールは「{場所}のメールが含まれています。読み込みますか？」の吹き出しの形のボタン（点線の枠・高さ44px以上）にする（アーカイブも対象）。場所の色分けは廃止し、選択モードの間と、読み込んだほかの場所のメールだけ、日時の横に場所の名前（「アーカイブ」など）を文字で出す。
   - メッセージが無ければ「まだメッセージがありません」、読み込み中は「過去のメッセージを読み込み中...」。
   - トーク画面と入力欄を出すのは、メールのあるチャット・新規作成中の下書きチャット・手動で作ったメール0通のグループ（`isChatViewReady`。グループは新規作成中の個人チャットと同じく「まだメッセージがありません」と入力欄を出し、メンバー全員を To にして送れる）。どれでもなければ（再読み込み直後でメールがまだ無いなど）ヘッダーと「読み込み中...」だけを出す（以前はメール0通のグループもこちらになり、開いても入力欄が出なかった。2026-12-11）。
6. **入力欄**：
   - 並びは上から **送信元 → 送信先 → 返信元 → 件名（返信元なしのときだけ）→ 添付・本文・送信**。
   - 見た目（段階3）：いちばん下の行は、左に添付（丸いボタン）、真ん中に丸いピル型の本文の欄、右に紫の丸い送信ボタン（どれもタッチ端末で44px）。送信元・送信先・返信元・件名は角の丸いカード。下はセーフエリアの分だけ空ける。送信先の立場は内製の `Select`。
   - **たたみ方（PC・スマホ共通）**：送信スペースを「開いている」かを持つ（`composeActive`）。**送信元・送信先・返信元・件名を出すのは、本文に何か書いてあるか、送信スペースを開いているか、送信スペースから開いた確認画面・選ぶ画面を出している間**。それ以外は隠してメッセージを読む場所を広くとる。
     - 開く：送信スペースのどこかを押したとき（キーボードで中に入ったときも）、アクションバーの「リプライ」を押したとき。
     - たたむ（開いている状態を解く）：送信スペース以外の場所を押したとき（確認画面・モーダルの中は除く）、メッセージ一覧のスクロールが始まったとき（ホイール・指で動かしたときだけ。読み込みによる自動のスクロールでは解かない）。このとき送信先の欄も閉じる。
     - **本文に何か書いてあれば、開いている状態を解いても隠さない**（書きかけのままスクロールしても、送信元・送信先・返信元は出たまま）。フォーカスが外れただけではたたまない。
     - メール本文（HTML の表示部分）の中を押したときは、押したことがアプリに届かないため、たたまない。
   - **送信元**：アカウントのアイコン・名前・実際の From を1つのチップで出す。**送るときと同じ決め方（`pickSendAs`）で、実際に使う From を出す**（元のメールが自分のエイリアス宛てならそのエイリアスと表示名、後ろに「（<アカウント> のエイリアス）」）。欄を押すと `select_send_account`（「変更」などの文言は出さない。送信元は必ず1つ要るので「外す」は無い）。ログインしているアカウントが1つでエイリアスも無ければ押せない。sendAs はアカウントごとに10分キャッシュし、**起動時にログイン中のすべてのアカウントの分を1回ずつ取る**（開いているチャットのアカウントを先に。1.5秒待ってから、1件ずつ1.5秒あけて。開いた直後の一括取得とぶつからないように）。読めなかったアカウントは、そのアカウントのチャットを開いたときに取り直す。チャットのまとめ方（Reply-To が自分のエイリアスなら無視する）と返信の宛先（自分のエイリアスを除く）に要るため、開いたチャットの分だけでなく全部を取る。
   - **送信先**：たたんでいるときは1行の要約「送信先：山田さん ほか2名（Cc 1・Bcc 1）」。押すと開き、1人ずつのチップ（`/api/avatar` のアイコン・名前〔無ければアドレス〕・立場のラベル「宛先」「ほかの人にも見せる（Cc）」「こっそり送る（Bcc）」と一言説明〔Cc：「全員がお互いの名前とアドレスを見られます」、Bcc：「ほかの受信者には、この人に送ったことが見えません」〕）と「＋ 送信先を追加」（`select_recipients`）を出す。欄を押すと開く／閉じる（「開く」「閉じる」の文言は出さない）。各チップの右の選択で、その人の立場（宛先〔To〕・ほかの人にも見せる〔Cc〕・こっそり送る〔Bcc〕）をその場で変えられる（2026-12-14。`withRecipientRole`。顔ぶれは変わらないので移る確認は出さない）。チップの「×」で確認を挟んで外す（「〇〇さんを送信先から外しますか？」「外す」「やめる」）。送るときは立場どおりに To / Cc / Bcc のヘッダーへ振り分ける（`headersOf`）。返信・全員に返信・転送の初期値（§10.4）・下書き（端末・Gmail）でも立場を保つ。0人なら「送信先がありません」。グループでも同じ欄で編集できる（初期値はメンバー全員の To）。
   - **返信元**：「返信元:」と元のメッセージ（無ければ「なし（新しいメール）」）と「×」（返信元を外す）。欄を押すと `select_reply_target`（「返信元を選択／変更」の文言は出さない）。「×」で外すと、返信元を選んだときに自動で入れた件名（Re: 元の件名）も一緒に消す（自分で書き換えた件名は残す）。
   - 件名「件名 (省略可)」は返信元が無いときだけ出す（返信の件名はスレッドが分かれないよう元の件名に揃える）。
   - 添付（📎「ファイルを添付」。複数可、25MB まで）、本文、「送信」ボタン（本文が空・送信先が0人・送信中・下書きを読み込み中は押せない）。本文の欄は最初は1行で、入力に合わせて伸び、画面の高さの約40%（13rem まで）で止まって中をスクロールし、カーソルの位置が見えるようにする（PC・スマホ共通。スマホでキーボードが出たら、入力欄が隠れないようにスクロールする）。
   - **本文は書式付きの入力欄**（`ComposeEditor.tsx` ＋ `composeEditor.ts`。チャットを開いたときに読み込む〔`next/dynamic`〕。§15.6 の iframe）。見た目は今の入力欄に合わせて暗い背景・明るい文字（入力欄の中の CSS だけ。送る HTML には画面の色を入れない。文字の色を付けたところだけ色が入る）。本文が空のときは「Message to 〇〇」を薄く出す。本文と「Message to 〇〇」の文字は16px・行の高さ24px（iOS Safari は16px未満の入力欄にフォーカスすると画面を拡大するため。ほかの入力欄も、タッチ端末では `globals.css` で16pxにする。viewport の `maximum-scale` / `user-scalable=no` では止めない〔利用者が拡大できなくなるため〕）。送信のキー操作は今までどおり（Enter は改行。送信は「送信」ボタン）。
   - **書式のボタン**（純正の作成画面にあるものだけ。表を作る機能は付けない）：
     - 文字を選んだとき：**小さな書式バー（太字・斜体・下線・リンク・色・書式をクリア）は 2026-12-14 に出さないことにした**（「Aa」をやめたので、書式を選べる入口を残さない。`ComposeEditor.tsx` の `SELECTION_FORMAT_BAR_ENABLED = false`。部品は残してあり、戻すときはこの値を true にする）。画像を選んだときのバー（小・最適・元のサイズ・削除）も 2026-12-15 に出さないことにした（`IMAGE_SIZE_BAR_ENABLED = false`。部品は残してあり、戻すときはこの値を true にする。画像の選択・Backspace/Delete での削除・挿入時の大きさ（最適）は今までどおり）。キーボードのショートカット（下）は今までどおり効く。
     - **「Aa」（すべての書式のバー）は 2026-12-14 に一旦やめた**（`Composer.tsx` の `FORMAT_TOOLBAR_ENABLED = false`。ボタンも、小さなバーの「その他」も出さない。部品は残してあり、戻すときはこの値を true にする）。**貼り付けた書式**（太字・斜体・下線・リンク・箇条書き・番号付きリスト・引用・色・フォント・大きさ・配置・表など、下の「貼り付け」の決まりで残すもの）は今までどおり安全化して残し、送るときは HTML パート（`multipart/alternative` の `text/html`）として送り、下書きの保存・読み戻しでも HTML のまま保つ。以前の「Aa」のバーの中身：すべての書式のバー（フォント〔Ｐゴシック・Ｐ明朝・ゴシック・Sans Serif・Serif・固定幅・幅広・幅狭・Comic Sans MS・Garamond・Georgia・Tahoma・Trebuchet MS・Verdana。純正の日本語版と同じ14種類〕・大きさ〔小・標準・大・最大〕・太字・斜体・下線・取り消し線・色〔純正と同じ64色。文字の色と背景の色〕・配置〔左・中央・右〕・番号付きリスト・箇条書き・インデント解除・インデント・引用・リンク・本文に画像を入れる・書式をクリア）。押している書式は明るくして分かるようにする。送信スペースをたたむと閉じる。
     - ショートカット：Ctrl/⌘+B・I・U、取り消し線 Ctrl/⌘+Shift+X（純正の Alt+Shift+5 も）、リンク Ctrl/⌘+K、書式をクリア Ctrl/⌘+\、文字だけで貼り付け Ctrl/⌘+Shift+V、元に戻す Ctrl/⌘+Z、やり直す Ctrl/⌘+Shift+Z・Ctrl+Y。日本語の変換中（`compositionstart`〜`compositionend`、Safari の確定直後の keyCode 229）は、ショートカットも自動の整形も動かさない。
     - リンク：「リンク」の画面で URL を入れる（http・https・mailto だけ。ほかは「リンクにできるのは http・https・mailto のアドレスだけです。」）。文字を選んでいなければ URL をそのまま文字にする。「リンクを外す」もある。
     - 本文中の画像：「本文に画像を入れる」でファイルを選ぶ（「Aa」をやめているあいだは出ない）・貼り付ける・ドロップする（PNG・JPEG・GIF・WebP・BMP、1枚10MB、20枚まで。添付と合わせて25MB）。入れたときは「最適」（幅 558px まで）。画像を押すと「小」（最適の0.4倍）「最適」「元のサイズ」「削除」を出す（純正と同じ大きさ）。画像以外のファイルをドロップしたら添付にする。編集中は `blob:` で出し、送る・保存するときに `cid:` にする。
     - 貼り付け：ほかのページの書式は §2 の書式だけに減らして入れる（§15.6）。表はそのまま入る（行・列の追加や削除はできない）。50万文字を超える貼り付けは「文字だけで貼り付けますか？」と聞く。本文が100万文字を超える貼り付けは入れずに理由を出す。
   - **引用と署名**は入力欄の中に入り（§10.4）、まとめて「…」ボタンにたたむ。押すと開いて中も編集できる（純正と同じ）。
   - Gmail の下書きに保存できていないとき・ほかで変更されたとき・Gmail での変更を入れ直したとき（「Gmail で変更された内容に更新しました」）だけ、添付の上に小さく灰色の文字で知らせる（「Gmail に保存できていません（この端末には残っています）」など。押せる文字「どちらを残すか選ぶ」「元に戻す」が付くことがある。トーストは出さない。§13.7）。同じ相手への Gmail の下書きがほかにもあれば「ほかに下書きが○件」（押すと一覧から選ぶ）。
   - **宛先の表示設定**（アカウント設定・既定オフ。メールのアカウントの設定で出し分ける）：送ったメールの時間の横に「To 1・Cc 2・Bcc 1」（0のものは出さない）、受け取ったメールの時間の横に自分の立場「To」「Cc」（どちらにも自分〔エイリアスを含む〕がいなければ「宛先に自分なし」。Bcc・メーリングリスト・自動転送のどれか分からないため「Bcc」とは書かない）。
   - 入力欄の確認画面（送信先を外す・チャットを移る・送信先を置き換える・返信／全員に返信・引用の注意）は、送信確認のダイアログと同じ形で出す。
   - チャットが無いときは、ヘッダーに「新規作成中」「未選択」などを出す。
7. **トースト**：画面下中央に出す（`Toast`）。情報（薄い枠）、エラー（赤の枠、4秒）、送信確認のダイアログ（「再送する」。`Sheet`）。

### 14.5 アクションバー（`ui.tsx` の `ActionBar`）
チャットやメールを選んでいるとき（選択モード）だけ出す（`shouldShowActionBar`）。アイコンの下に名前を出した大きいボタン（タッチ端末で高さ56px）を並べる（チャットは 2026-12-15 段階2、メッセージは段階3から）。一覧の行の長押しメニュー・スワイプも同じ処理（`runAction`）を通る。「作成」は右下の＋ボタン（§14.3）に、「リセット」は設定のアカウントのタブ（§14.6）に移した。トークの吹き出しの長押しメニューも同じ処理を通る（`runMessageAction`）。ボタンは状況に応じて：「全選択」「キャンセル」、「名前変更」（チャット）、「転送」「リプライ」「コピー」（メッセージ）、「ピン留め」／「ピン解除」（チャット）、「ラベル」（メッセージ。スター・重要マーク・Gmail のラベルを選ぶ `label_edit` を開く。2026-12-13 に「スター」ボタンを置き換えた）、「既読」／「未読」（チャットなら表示されているメールすべて。すべて既読なら「未読」）、「移動」、「アーカイブ」（メッセージはその1通、チャットは今までと今後のメールすべて。選んだチャットがすべてアーカイブ済みなら「アーカイブ解除」）、「削除」。保存場所で使えない操作（§12.1）は無効にする。設定で「アイコン」にするとアイコンで出す。

### 14.6 モーダル（`Modals.tsx` が振り分け、中身は `components/modals/`）
枠は内製部品の `Sheet`（スマホは下からのシート、PC は中央のダイアログ。外側を押しても閉じないのは以前と同じ）。
| 種類 | 中身 |
| --- | --- |
| `account_menu` | 見出し「ログイン中のアカウント」。全アカウントを同じ形で並べ（名前・アドレス・画像、セッションのものに「使用中」、切れていれば「再ログインが必要」）、各アカウントに「ログアウト」（確認：「このアカウントだけログアウトします…」と「はい」「いいえ」）、切れていれば「再ログイン」（`/api/accounts/connect`）。「+ 別のアカウントでもログイン」（`/api/accounts/connect`）、「すべてのアカウントからログアウト」（1つだけなら「ログアウト」。`clearDeviceData` してから `signOut`） |
| `settings` | iOS 風のグループ化リスト（段階4a。`SettingsGroup`・`SettingsRow`〔高さ56px・左に色付き丸角アイコン・右に値と矢印〕・`ToggleRow`・`SelectRow`。項目・既定値・保存先・同期・復元は変えていない）。最初の画面（`root`）に「フィルター」「共通」〔表示と操作・タブ〕「アカウント」〔アカウントごとの行→そのアカウントのページ〕を並べ、各ページは左上の戻る（画面の中の戻り。履歴は積まない）で root へ。開いているページ `settingsTab`（`root` / `common` / `tabs` / アカウントのアドレス）は `Modals.tsx` が持つので、アーカイブリストなどから戻っても同じページ。2択の設定は `ToggleRow`、3つ以上は `SelectRow`（押すと選択肢のシート）。**共通**（「表示と操作」ページ。以下の「共通」「タブ」「アカウントごとのタブ」は、それぞれこのページ・「タブ」ページ・アカウントのページのこと）：いちばん上に「フィルター」（「フィルターを開く」→ `filter_tool`。§14.8）、「並び順（個人チャット）」（未読優先／日時優先〔既定〕／スター付き優先／重要ラベル優先。§14.3）、「テーマ」（ライト／ダーク〔既定〕／自動。§14.1）、「文字サイズ」（小／標準〔既定〕／大）、「Enter キーで送信」（オフ〔既定〕／オン。オンでは Enter で送り Shift+Enter で改行。送信ボタンを押せないときは改行）、「リンクプレビュー」（オフ〔既定〕／オン。§13.18）。送信ボタン・アクションバーは常にアイコン（文字／アイコンの切り替えは 2026-12-14 に廃止）。「送信取り消し」の「オフ」（既定）／「5秒」「10秒」「20秒」「30秒」（§10.6）、「新着メールの通知（この端末）」の状態と「この端末の通知をすべて止める」（§13.16）。アカウントのタブに「新着メールの通知（この端末）」のオフ／オン。「どのアカウントでログインしても同じ設定になります。あとから追加したアカウントにも使われます」。設定のタブ「タブ」（2026-12-14。どのアカウントでも同じ）：「起動時に開くタブ」（すべて／前回のタブ〔既定〕／メインのアドレス）、「アドレスのタブ」（アドレスのタブが2つ以上のとき。行ごとに ↑ ↓ と「表示」）、「種類のタブ」（個人チャット・グループチャット・プロモーション・OTP・スター付き・重要・追加したタブの行。プロモーション〜重要に「表示」、個人チャット以外に「個人チャットに表示」。下に「タブを追加・編集」→ `tab_edit`）。**アカウント**：「アカウントの色」（なし／8色）、「メールの外部の画像」の「押したときだけ」（既定）／「毎回読み込む」（「画像を読み込んだ時点で、送り手に『メールを開いたこと・開いた日時・おおよその場所（IP アドレス）』が伝わることがあります」）、「チャットを開いたら既読にする」「メールを開いたら既読にする」のオン／オフ（既定はオフ）、「Gmail の下書きと同期する」のオン（既定）／オフ（「Re:Mail の書きかけを Gmail の下書きに保存し、Gmail の下書きをチャットの入力欄に出します。オフにすると同期をやめるだけで、どちらの下書きも消しません」）、「送ったメールに宛先の人数を表示する」「受け取ったメールに、自分がどの欄で受け取ったかを表示する」のオン／オフ（既定はオフ。説明に To / Cc / Bcc の一言説明。以前の共通設定の値は、まだ決めていないアカウントに写す）、Gmail の設定（§13.17）の「名前と署名」（sendAs ごと）・「自動返信」・「言語」・「ブロック」、「アーカイブリスト」（→ `archive_list`）、「設定のリセット」（「リセットする項目を選ぶ」→ `reset_select`。対象はそのアカウントのチャット・メールだけ） |
| `archive_list` | アーカイブリスト（`ArchiveListModal.tsx`・`archiveList.ts`）：設定のアカウントのタブの「アーカイブリスト」から開く、そのアカウント（`archiveAccount`）だけのアーカイブ。見出しの下にアカウントのアドレス。「チャット」（開いたとき）と「メール」のタブ（`ModalTabs`）に分け、タブを切り替えても各タブの検索語と選択は保つ。×で設定画面に戻る（`settings` に戻すだけで、履歴は積まない）。再ログインが必要なアカウントでは、読めないことだけを出す（ほかのアカウントで代用しない）。どちらも「表示中をすべて選ぶ」と「アーカイブを解除（選んだ数）」があり、解除はモーダルの中で効果と数を確かめてから行い、モーダルは開いたまま。空・見つからない・読み込めなかった（「再読み込み」）をそれぞれ出す。**チャット**：そのアカウントのチャットのアーカイブの Gmail のフィルター（§13.10。Gmail のフィルターの一覧から）と、まだ移していない以前の継続ルール（「以前の Re:Mail のルール」と出す）を、名前の順に。各行にチャット名（チャットが一覧に無ければ相手のアドレス）・個人／グループ・相手／参加者のアドレス・自分のアドレス。フィルターの権限に同意していないアカウントでは、このタブに再ログインを促す（`FilterAccessNotice`）。入力に合わせてその場で絞る。解除は `unarchiveRows`（その Gmail のフィルター〔以前のものは D1 の行〕を消し、相手のアドレスからのアーカイブ済みのメールをすべて受信箱へ。結果のトーストもそちら）。解除できたチャットはフィルターが消えるので一覧から消え、読み込み済みなら「メール」タブを読み直す（戻せなかったメールは残る）。**メール**：場所がアーカイブのメール全部（経路は問わない。受信箱・送信済み・迷惑メール・ゴミ箱・下書きは含めない）を1通ずつ、新しい順に30通ずつ読み（初めて「メール」タブを開いたとき・検索したとき・「もっと読み込む」のときだけ。`GET /api/emails` の `q`〔`archiveSearchQuery`〕と `pageToken`、連携アカウントは `accountEmail`）、通常の一覧の状態には混ぜない（チャット一覧・未読数は変わらない）。検索は「検索」か Enter で Gmail 側に（差出人の名前・アドレス・件名・本文）。検索語を変えたら選択を外し、「もっと読み込む」では保つ。各行に差出人・件名・日時・未読（印と太字）。解除は選んだメールだけを `move` の `INBOX`（アカウントを明示、1000件ごと）で受信箱へ戻す。Gmail のフィルター（チャットのアーカイブのものも）は消さない（アーカイブしたチャットは一覧に出ないままで、これから届くメールも自動でアーカイブされることを確認に出す）。戻せたものは一覧と選択から外し、戻せなかったものは残して `showErrorToast`（401 は再ログイン、通信できなかったときは「再読み込み」で確かめる） |
| `select_send_account` | 見出し「送信元のアドレス」。全アカウントの差出人に使えるアドレス（§7.7 の `senderChoices`）を1行ずつ、アカウントのアイコン・名前とアドレスで出す（エイリアスなら「（アカウント） のエイリアス」）。今のチャットの差出人の行は「使用中」、再ログインが必要なアカウントの行は「再ログインが必要」で押せない。選ぶと、そのアドレスで同じ相手とのチャットを開く（「…入力中の本文・添付・送信先は引き継ぎ、返信元は外します（スレッドはアドレスごとのチャットにあるため）」）。下に「＋ エイリアスを指定」（主アドレスのプラスエイリアスを入力して選ぶ）。開いたときに sendAs を読みにいき、読み込み中・読めなかったことを出す（読み込み中は「＋ エイリアスを指定」を押せない。§7.7） |
| `select_recipients` | 入力欄の「＋ 送信先を追加」。`compose_new_chat` の相手選び（既存の相手＋新しいアドレス、検索つき）を使い回す。候補は送信元と同じアカウントのチャットの相手だけで、もう送信先にいる人は出さない。複数選べ、選んだ人ごとに立場（宛先／ほかの人にも見せる（Cc）／こっそり送る（Bcc）。既定は To）を選べる。返信元が選ばれていれば、一番上に「元のメールに入っていた人」（差出人〔Reply-To 優先〕・To・Cc、自分とエイリアスを除く）を元の立場付きで出す。ボタンは「追加」 |
| `compose_new_chat` | 新規作成・グループ作成・転送の宛先選び。作成では「差出人」（全アカウントの差出人のアドレスのチップと「＋ エイリアスを指定」。アカウントが2つ以上なら「（名前）（選んでいる差出人のアドレス）から送ります」〔エイリアスを選んでも主アドレスを出していた。2026-12-11〕。sendAs の読み込み中・読めなかったことを出し、タブのアカウントを読み込み中は差出人を選ぶまで作成に進めない。§7.7）を選び、既存の相手か新しいアドレスを選ぶ（転送では差出人を出さない）。複数選ぶとグループ作成になり、チャット名を入れる（受信専用・送信専用のモードと、メンバーの個別チャットを隠すオプションは廃止した）。転送モードでは25MB を確かめ、ボタンは「転送」。転送の候補は元のメールのアカウント（送るアカウント）の相手で、**アドレスごとに1件**（`uniqueContactsByAddress`。いちばん新しくやり取りしたチャットを残す。自分のアドレスのタブごとに同じ相手が出ていた。2026-12-11）。送信先の追加も同じくアドレスごとに1件。作成は選んだ差出人のアドレスのチャットだけを候補にするのでそのまま |
| `categorized_action_select` | 移動・削除・アーカイブの対象を、アカウント × 場所ごとの件数で選ぶ。移動では移動先（受信箱／迷惑メール／ゴミ箱）も選ぶ（アーカイブは移動先に出さず、専用の「アーカイブ」で行う）。チャットのピン留め・メッセージのスターは確認も選ぶ画面も無く、アクションバーから直接行う |
| `confirm_unpin` / `confirm_delete` / `confirm_delete_group` / `confirm_archive` / `confirm_unarchive` | 確認。メールのアーカイブは Gmail でアーカイブすることと件数、チャットのアーカイブは読み込んでいないメールも含めてすべてアーカイブすること・これからのメールも自動でアーカイブすること・一覧に出なくなること・迷惑メールとゴミ箱は動かさないことを出す。解除は継続ルールを消してアーカイブ済みのメールを受信箱に戻すことを出す。グループの削除は設定の行を消すだけ（メールは触らない） |
| `rename` | チャットの名前を変える |
| `reset_select` | 設定のリセット：設定のアカウントのタブの「設定のリセット」→「リセットする項目を選ぶ」から開く。そのアカウントの**チャットのピン留め・名前変更**から、元に戻すものを選ぶ（メッセージのスターは対象外。Gmail は変えない） |
| `select_reply_target` | 返信元のメッセージを選ぶ。上に検索モーダル（§14.7）と同じ形の検索（タブ・並び替え・場所の絞り込み。**入力中は読み込み済みのメールを手元で絞るだけで Gmail の API は呼ばず、「検索」ボタンか Enter のときだけ送信元のアカウントだけを**件名と本文でサーバー検索する）、その下に今のチャットのメール。選べるのは送信元と同じアカウントのメールだけ（ほかのチャットのメールも選べる）。選んでも開いているチャットは変わらない。`fake-` や読み込めていないメールは選べない。選ぶと §10.4 の「返信／全員に返信」の確認に進む |
| `search` | 検索モーダル（§14.7） |
| `filter_tool` | フィルターツール（§14.8） |
| `label_edit` | メッセージのラベル（`LabelEditModal.tsx`）：アクションバーの「ラベル」から。上に「スター」「重要マーク」、その下に選んだメッセージのアカウントごとの Gmail のユーザーのラベル（システムラベル〔受信箱・送信済み・カテゴリなど〕は出さない。9件以上なら絞り込みの入力。開いたときに一覧を読み直す）と「新しいラベルの名前」＋「作成して付ける」（`labels.create`。作ったラベルは付ける予定にする）。チェックは3つの状態（✓＝選んだもの全部に付いている、−＝一部だけ、空＝無し。`TriCheck`）で、押すと 一部だけ → 全部 → 無し → 元のまま と変わる（`cycleLabelPending`）。「適用」で変えたものだけを、アカウントごとに Gmail へ送り（§13.10 `applyLabelsToIds`）、選択も終える。「キャンセル」は選択に戻る。部品（`TriCheck`・`LabelChoiceList`・`NewLabelInput`）は `shared.tsx` にあり、フィルターの「ラベルを付ける」でも使う |

**メールの詳細（`EmailModal`）**：差出人・To・Cc（送ったメールなら Bcc も。設定に関係なく出す）・日時・場所（「場所: アーカイブ」のように文字で）・件名、HTML 本文（§15.3 の iframe）、「画像を表示」ボタン（リモートの画像があるときだけ）、添付の一覧、「Gmail で開く」。

**添付（`AttachmentModal`）**：画像（ピンチ・ホイールで拡大）、PDF（Blob にして新しいタブで開く）、音声、動画、テキストのプレビュー。ダウンロードと共有（Web Share API があれば）。取得（`useEmailModals.ts` の `openAttachmentModal`）は、端末の保存先の読み出しに3秒、通信に40秒の期限を置き（`withTimeout`・`AbortController`。どちらかが返らなくても「読み込み中」のまま止まらない）、取れなかったら「ファイルを読み込めませんでした」と「再試行」ボタンを出してトーストでも伝える（`retryAttachmentModal`）。Gmail の base64url は `attachmentBase64FromGmail` で標準の base64（パディング付き）にする。開いていた添付の画面状態を復元するときも、メールのアカウント（`accountId`）を保存して同じアカウントで取り直す（以前は保存しておらず、連携アカウントのメールを主アカウントのメールとして取りに行っていた）。

**段階4bの共通ルール**：フィルターツール・タブを編集・入力欄のリンク／書式の確認など残りのモーダルも、スマホは下からのシート（`rounded-t-[20px]`・`rm-sheet-in`）、PC は中央のダイアログ。OS 標準の select・checkbox・radio・date・range は使わない（`Select`／`SelectRow`・`Checkbox`／`CheckMark`・`RadioGroup`・`DatePicker`。例外は文字・数の入力、ファイル選択、スクロールバー）。`AdvancedConditionsEditor`（方向・場所・期間〔`DatePicker`〕・添付・サイズ・テキスト条件）、`FilterToolModal`（サイズ・処理のチェック・転送先のラジオ・カテゴリ）、`CategorizedActionSelect`、`ComposeNewChatModal`（To／Cc／Bcc の `Select`）、`ReplyTargetModal`を置き換え済み。タップ領域は44px以上（`pointer-coarse:min-h-tap`）。`lib/noNativeControls.test.ts` が戻りを防ぐ。

### 14.7 検索モーダル
- **見た目（2026-12-15 段階4b）**：スマホは**全画面**、PC は中央のダイアログ。大きな丸い検索欄（高さ48px）。タブ・並び替え・アドレス・ラベル・詳細条件の入口は `Chip`。**詳細条件は下からのシート**（`Sheet`。中身は共通の `AdvancedConditionsEditor`。「閉じる」と「詳細条件を消す」）。結果の選択と一括操作のアクションバーは**画面の下**（セーフエリア対応）。行頭のチェックは内製の `CheckMark`（タップ領域44px）。移動先・削除の確認・ラベルも `Sheet`。条件・保存先・検索の仕組みは変えていない。
- 検索欄の右に「フィルター」のボタン（§14.8 のフィルターツールを開く。2026-12-15 段階2で一覧のヘッダーから移した入口の1つ）。
- 対象のタブ：すべて／宛先名／アドレス／件名／本文。並び替え、場所と**自分のアドレス**の絞り込み（2026-12-13 にアカウントのチェックを廃止。主アドレス・sendAs・受信専用アドレスをアカウントをまたいで並べ〔`searchAddressOptions`〕、選んだアドレスに届いた・から送ったメール〔`ownContextOf` の自分のアドレス〕だけにする。アドレスを選べばアカウントは決まり〔`accountsForAddresses`〕、宛先名・アドレスのチャット・ラベルの選択肢・Gmail 本体の検索もそのアカウントだけにする。何も選ばない「すべて」が開いたときの状態）。**場所**（受信箱・アーカイブ・送信済み・迷惑メール・ゴミ箱）は 2026-12-13 に「詳細条件」の中へ移した（画面の上の場所のチェックは廃止）。件名・本文のメールの検索にだけかかる。開いたときの初期値は受信箱・送信済み・アーカイブ（`searchBoxDefaults`。アーカイブしたチャットは通常の一覧に出ず検索から開くため。迷惑メール・ゴミ箱は選んで足す）。何も選ばなければすべての場所（迷惑メール・ゴミ箱も含む。`matchesBoxes`。2026-12-14 に本人がこの扱いでよいと決めた）。初期値から変えたら、語が無くてもそれだけで検索できる（`sameBoxes`）。閉じているときも、選んでいる場所を「詳細条件」のボタンの横に出す。
- **入力中は、読み込み済みのメールを手元で絞って出すだけで、Gmail の API は呼ばない**（2026-12-13。以前は語を入れると500ミリ秒後に自動で Gmail を検索していた）。Gmail 本体の検索と、詳細条件の判定のための本文の取得は、**「検索」ボタンか Enter のときだけ**行う（`runGmailSearch`）：選んだアドレスのアカウントで、語があれば件名（`subject:"語"`）と本文（`"語"`）の2回（ラベル・スター付き・重要があれば `labelIds` を付けて本文の1回）、語が無ければ条件の式だけで1回（`searchServerSide`。1回・1アカウントにつき新しい順に50件まで）。見つかったメールは一覧に入り、手元の絞り込みに出る。
- **ボタンを押せる条件と Gmail の検索式**（`searchQuery.ts` の `planServerSearch`。押せるかと探す内容を同じ入力から決める）：語・ラベル・詳細条件のどれかがあるか、場所を初期値から変えたら押せる。詳細条件と場所のうち検索式にできるものは足す：場所（`in:inbox` / `in:sent` / `in:spam` / `in:trash`・アーカイブは `-in:inbox -in:sent -in:spam -in:trash`、複数は OR。受信箱・アーカイブ・送信済みは `-in:spam -in:trash`。すべてなら足さない）・カテゴリ（`category:…`）・差出人のドメイン（`from:`）・送信の方向（`from:me`）・差出人／宛先／件名／本文の「含む」・期間（`after:` / `before:` に秒）・添付あり・添付の名前（`filename:`）・招待（`filename:ics`）・サイズ（`larger:` / `smaller:`）・未読／既読・スター／重要の「なし」。**式にしない**条件（「含まない」・受信の方向・添付なし・添付の種類〔カレンダー以外〕・返信・転送・形式・リンク・グループ宛て・メーリングリスト・宛先の役割・相手の名前／アドレス）は、当てはまるメールを落とすおそれがあるか Gmail に演算子が無いため。これらだけのときは、新しいメールを取り込んで手元で当てる（画面にその旨を出す）。取り込んだメールには、式にした条件も含めて手元の判定をもう一度当てる。
- **ラベル**（`searchMarks.ts`）：「ラベル ▼」で、選んだアドレスのアカウント（「すべて」なら全アカウント）ごとにユーザーのラベルを選べる（部品は `label_edit` と同じ `LabelChoiceList`。1アカウント10個まで）。選んだラベルが**すべて**付いたメールに絞り、ラベルを選んだアカウントのメールだけを対象にする。スター付き・重要は 2026-12-13 に詳細条件へ移した（重ねて出さない。Gmail 本体の検索では `labelIds` の `STARRED` / `IMPORTANT` にする）。
- **詳細条件**（`advancedConditions.ts`・部品は「タブを編集」と共通の `AdvancedConditionsEditor`）：「詳細条件 ▼」で入れる。**検索では条件セットは1つだけ**（`allowOr={false}`。OR の画面は出さない。`searchAdvanced` が2つ目以降と入力中の空の語を落として当てる。タブは OR のまま）。条件：**場所**（この画面のいちばん上。上の項目）・方向（受信／送信）・差出人・宛先・相手の名前・相手のアドレス・件名・本文の語（含む／含まない）・期間（相対〔今日・昨日・直近7日・直近30日・今週〔月曜から〕・今月・今年。`datePresetRange`〕と日付の範囲。方向と合わせて受け取った期間／送った期間）・添付あり／なし・返信・転送・HTML／テキスト・未読・スター付き・重要・**宛先の役割**（To／Cc／Bcc。受け取ったメールは自分〔エイリアスを含む〕がいた欄〔`receivedRole`〕で、To にも Cc にもいなければ Bcc〔Bcc・メーリングリスト・自動転送など〕。送ったメールはその欄に相手がいるか）・**添付の種類**（画像・PDF・文書・表計算・プレゼン・圧縮・音声・動画・カレンダー。拡張子と MIME で `attachmentKindOf`）と**ファイル名の語**（拡張子も）・**サイズ**（MB でより大きい／より小さい。Gmail の `sizeEstimate`）・**グループ宛て／個人宛て**（自分を除く参加者が2人以上か。`otherParticipantCount`。チャットへの分け方と同じ数え方）・**メーリングリスト経由**（`List-Id` ヘッダー）・**カレンダーの招待**（`text/calendar` / `application/ics` のパートか `.ics` の添付。`hasCalendarPart`）・**カテゴリ**（メイン・プロモーション・ソーシャル・新着・フォーラム。Gmail の `CATEGORY_*` ラベル。メインは `CATEGORY_PERSONAL` か、どのカテゴリも無い受け取ったメール。`matchesCategory`）・**リンク**を含む／含まない（本文の `http(s)` の `<a>` か、本文の `http(s)://`・`www.`。本文を取ったときに `hasLink` に入る）・**差出人のドメイン**（差出人のアドレスのドメインかそのサブドメイン。表示名や `example.com.au` のような似たドメインには一致しないよう、テキスト条件とは別に持つ。`normalizeDomain`）。受け取ったアドレスはこの画面の上のアドレスの選択を使う。キーワード・ラベル・場所・アドレスの絞り込みと AND で、件名・本文のメールの検索にかかる（宛先名・アドレスのチャットの検索にはかからない）。語が空でも詳細条件だけで探せる（「すべて」タブの「条件に合うメール」と件名のタブに出す）。判定は `messageMatchesFilter`（チャットへの分け方と同じ自分の判定〔`ownContextOf`〕）。**本文が要る条件**（本文の語・添付〔種類・名前を含む〕・返信・転送・形式・招待・リンク）は、本文を取っていないメールに一致させない。**サイズ・メーリングリスト**は、値の分からないメール（値を置く前の一覧の端末キャッシュ）に一致させない（`setNeedsHeaderInfo`）。どちらも「検索」を押したとき、ほかの絞り込みに合うそういうメールを新しい順に30通まで取りにいく（`emailsNeedingBodyForAdvanced`・`loadBodies`。取れたら次の描画で判定）。Gmail 本体の検索で取り込んだメールにも手元で当てる（検索式にする条件は上の項目）。
- **検索結果の選択と一括操作**（`searchSelection.ts`）：件名・本文のメールの行の**左端のチェック**で選ぶ（行を押すと今までどおりトークへ飛ぶ。アカウント＋ID で持つ。2026-12-13 に「選択」ボタンの方式から変えた）。1つでもチェックがあると、結果の上に**アクションバー**を出し、全部外すと消す。見た目はトークのアクションバーと同じ（`ui.tsx` の `ActionBarButton`・`actionBarColorClass`。設定の文字／アイコンにも従う）：「n件選択中」・全選択（表示中）・キャンセル（全部外す）・既読（全部既読なら「未読」）・スター（全部付いていれば「スター解除」）・ラベル（トークの「ラベル」と同じ中身の `LabelEditor` を重ねて開く）・移動（受信箱・アーカイブ・迷惑メール・ゴミ箱。各件数を出す）・アーカイブ・削除（件数を出して確認）。対象はアカウントごとに分け、場所で使えない操作（`isActionBoxRestricted`）・すでにその状態・送信直後の仮 ID は除いて（`bulkTargets`）、トークの操作と同じ関数（`applyArchiveToIds` など。画面は先に変え、失敗は知らせて戻す）で送る。対象が無ければ知らせる。操作のあとは選択を外す。
- 結果は5件ずつ出し、「もっと見る」で続きを出す。
- 検索語に正規表現の記号が入っても落ちない（`HighlightText` は記号をエスケープしてから強調する）。

### 14.8 フィルターツール
**入口**：検索モーダルの「フィルター」（§14.7）、設定の「共通」の「フィルター」→「フィルターを開く」、トーク画面のヘッダーのボタン（段階3まで）。どこから開いても同じ画面で、閉じると一覧（またはトーク）に戻る。
**アカウントごとのタブ**に分かれていて、フィルターは必ずどれか1つのアカウントの **Gmail のフィルター**（§13.11）。（「タブを編集」〔`tab_edit`〕は 2026-12-13 から別の画面〔`TabEditModal.tsx`。検索と同じ詳細条件。§14.3〕で、この画面は Gmail のフィルターだけ）開いたときは、チャット一覧で選んでいるタブ（§14.3）のアカウントを出す。画面の流れ：一覧 → 条件 → OR の一覧（または Gmail の形式） → 実行 → 確認。
- 一覧：そのアカウントの Gmail のフィルター（Gmail で作ったものも）。条件の要約（条件セットで読めないものは Gmail の形式の条件をそのまま）と実行（ラベルは名前で）を出して編集・削除（純正の画面にも無い付け外しを含むものだけ削除だけ）、チャットのアーカイブのものはチャット名で「解除」だけ。移せなかった以前の Re:Mail のフィルターは理由と一緒に出して削除だけ。権限に同意していないアカウントは再ログインを促し（`FilterAccessNotice`）、読めなかったら「再読み込み」。
- 条件：差出人・宛先・件名・本文のキーワード（含む／含まない）、添付ファイルのあり／なし、未読／既読。これを「条件セット」として OR でいくつでも足せ（Gmail にはセットごとに1つのフィルター）、受け取ったアドレスで絞れる。OR の一覧の画面に、フィルター全体にかかる「サイズ」「チャットを除外」と、「Gmail の形式で入力する」がある。名前は条件から自動で付く（Gmail のフィルターには保存されない）。以前の条件で表せないもの（送信方向など）が入ったセットは警告を出し、保存できない。
- Gmail の形式：From・To・件名・含む・含まない・添付ファイルあり・サイズ・チャットを除外（§13.11）。
- 実行（チェックで複数選べる）：受信トレイをスキップ（アーカイブする）・既読にする・（以前の Re:Mail のフィルターに付いているときだけ「未読にする」）・スターを付ける・ラベルを付ける（1つまで。一覧から選ぶか「作成して付ける」）・転送する（確認済みの転送先から選ぶ）・削除する・迷惑メールにしない・重要マーク（指定しない／常に付ける／付けない）・カテゴリを設定。1つも選んでいない・ラベルや転送先が未選択なら「次へ」を押せない。
- 確認画面：実行の説明（`describeGmailAction`）、Gmail の形式なら条件、転送するなら転送先、「一致する既存のメールにも適用する」（既定オフ）。保存は「Gmail に保存」。編集は元のフィルターを消してから作る。
- 通常のグループのローカルキーは `group:<時刻の36進>-<乱数>`。

---
## 15. セキュリティ

### 15.1 ページ全体のヘッダー（`securityHeaders.ts`）
**本番のビルドだけに付ける。** 開発サーバーには付けない。

**CSP**（トップページは `_headers`、それ以外のページは `worker.ts` が付ける）
```
default-src 'self';
script-src 'self' 'nonce-<毎回作る値>';   ← トップページ（/）は 'self' 'sha256-<インラインスクリプトのハッシュ>' …
style-src 'self' 'unsafe-inline' https:;
img-src 'self' data: blob: https:;
font-src 'self' data: https:;
media-src 'self' data: blob:;
frame-src 'self' data: blob:;
connect-src 'self';
worker-src 'self' blob:;
object-src 'none';
base-uri 'self';
form-action 'self' https://accounts.google.com;
frame-ancestors 'none'
```
- **nonce の流れ**：`worker.ts` がリクエストのたびに16バイトの乱数（base64）を作る → `withNonceRequest` でリクエストに CSP ヘッダーを付けて OpenNext に渡す → Next.js がリクエストの CSP から nonce を読み、自分の起動用スクリプトに付ける → `withNonceResponse` で、HTML の応答に同じ nonce の CSP を、それ以外の応答には nonce なしの CSP を付ける。
- スクリプトに `'unsafe-inline'` を使わない。入り込んだスクリプトは nonce を知らないので動かない。**`script-src` に `'unsafe-inline'` を戻さない。**
- **CSP を `next.config.ts` の `headers()` に入れてはいけない。** OpenNext がリクエスト側を上書きして nonce が消え、画面が動かなくなる（ページは 200 を返すので気づきにくい。ヘルスチェックで見つける）。
- **トップページ（`/`）は静的アセットとして配る**（ページの応答に Worker の起動と Next.js の描画を待たないため）。トップページの中身はブラウザで動くアプリ（`HomePage.tsx`）で、サーバーで描くものに人ごとの内容は無い（ログインの判定もブラウザ）ので、ビルドのときに一度だけ描く（`app/page.tsx` の `force-static`）。
  - ビルドのあと `script/build-static-root.mjs`（`npm run cf-build` の中で `opennextjs-cloudflare build` のあとに実行。Actions もこれでビルドする）が、Next.js の描いた HTML（`.next/server/app/index.html`）を `.open-next/assets/index.html` に置き、そのインラインスクリプトの SHA-256 ハッシュを `script-src` に入れた CSP（`buildContentSecurityPolicy(undefined, hashes)`。`'unsafe-inline'` と nonce は入れない）と、下の「そのほかのヘッダー」と `Cache-Control: no-cache`（`STATIC_PAGE_CACHE_CONTROL`）を、静的アセットの `_headers`（`/` と `/index.html`）に書く。HTML が見つからない・インラインスクリプトが無い・nonce が付いている（開くたびに描く形になっている）・`_headers` の行が長すぎる（2,000文字）ときは失敗にしてデプロイしない（`staticPage.ts` の `assertStaticPageHtml` / `buildHeadersFile`）。`public/_headers` は置かない（このスクリプトが作る）。
  - 静的アセットは Worker より先に返されるので、`/` はクエリ付き（`/?…`）・`RSC` のリクエストも同じ HTML になる（クライアントの画面遷移は通常の読み込みに切り替わる）。
  - **古い HTML を返し続けない**：HTML と CSP は Worker・チャンクと同じデプロイの静的アセットとして入れ替わる（デプロイの版ごとに一緒に変わる）。ブラウザには `no-cache` で毎回確かめさせる（変わっていなければ 304）。
  - トップページを `opennextjs-cloudflare build` だけで作ってデプロイすると、`/` を Worker が nonce の無い HTML で返して画面が動かない。必ず `npm run cf-build` で作る。デプロイ後の動作確認（`script/ci/check-csp.mjs`）がハッシュと nonce の両方を確かめ、合わなければ前の版に戻す。
- **それ以外のページ（`/privacy`・404 など）は開くたびにサーバーで描き、nonce で許す**（各ページの `export const dynamic = "force-dynamic"`。`layout.tsx` には置かない〔置くとトップページも毎回描く形になる〕）。
- CSS の `'unsafe-inline'` は、React の style 属性とメール本文の style が使うため残す（CSS ではスクリプトは動かない）。
- 画像・CSS・フォントの `https:` は、「画像を表示」を押したあとに出すため。押す前は iframe の中の CSP が止める（§15.3）。

**そのほかのヘッダー**（`SECURITY_HEADERS`。`next.config.ts` の `headers()` で付ける）
| ヘッダー | 値 | 理由 |
| --- | --- | --- |
| `X-Frame-Options` | `DENY` | ほかのサイトに埋め込ませない |
| `X-Content-Type-Options` | `nosniff` | |
| `Referrer-Policy` | `no-referrer` | メールのリンク先に Re:Mail の URL を伝えない |
| `Permissions-Policy` | `camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()` | 使わない機能を使わせない |
| `Strict-Transport-Security` | `max-age=31536000` | |
| `Cross-Origin-Opener-Policy` | `same-origin` | |

### 15.2 トークン
- ブラウザには Gmail のアクセストークンを渡さない（§7.2）。Gmail への呼び出しはすべて Worker を通る。
- セッションを持たないアカウントのトークンは D1 に暗号化して置く（§8）。アカウントを1つだけログアウトするとき、そのアカウントのトークンは D1 にも Cookie にも残さない（§7.4）。
- セッションを引き継げるのは、今のアカウントの `linked_accounts` に付いているアカウントだけ（`promoteLinkedAccount` が確かめる）。画面から任意のアドレスを渡しても、ほかの人のアカウントにはなれない。

### 15.3 HTML メールの表示（`emailHtml.ts`）
- **sandbox 付きの iframe**（`srcDoc`）で表示する。`sandbox="allow-popups allow-popups-to-escape-sandbox allow-same-origin"`。**`allow-scripts` は無い**ので、本文のスクリプトは動かない。リンクは新しいタブで開く（`allow-popups`）。`allow-same-origin` は、画面側のコードが `iframe.contentDocument` に触ってズームなどを行うために要るので、残すと決めた（開発者の判断）。**これ以上の項目（`allow-scripts` / `allow-forms` / `allow-top-navigation` など）は足さない。**
- `prepareEmailHtml(html, allowRemote)` が表示の前に次を行う。
  - 外部の URL へ移動させる `<meta http-equiv="refresh">` を取り除く（CSP では止まらないため。`<meta>` を1つずつ切り出してから中身を見る。タグ全体を1つの正規表現で探すと、巨大なタグで後戻りが爆発する）。
  - `<head>` の先頭に CSP の `<meta>` を差し込む（`<head>` が無ければ `<!DOCTYPE html><html><head>…</head><body>…</body></html>` で包む）。
    - 既定（`allowRemote = false`）：`default-src 'none'; img-src data: blob: cid:; style-src 'unsafe-inline'; font-src data:; media-src data: blob:`。**リモートの読み込みを塞ぐ**（トラッキングピクセル対策）。書き方の抜け道があっても通らない。
    - 許すとき：`default-src 'none'; img-src * data: blob: cid:; style-src * 'unsafe-inline'; font-src * data:; media-src * data: blob:`。
    - どちらでもスクリプトは許さない（sandbox でも止めている）。
  - `<base target="_blank">` と、最小限のスタイル（`img{max-width:100%;height:auto}`、`body{margin:0;padding:16px;word-break:break-word;opacity:0;transform-origin:0 0}` など。`opacity:0` は、ズームを合わせ終わってから画面側で表示するため）を入れる。
- `hasRemoteContent(html)` で、リモートの読み込み（`<img src="http…"`・`url(http…)`・`background="http…"`・`<link href="http…"`。`//` 始まりも含む。200万文字まで）があるかを調べ、あれば「外部の画像を読み込んでいません」と「画像を表示」ボタンを出す。押したときだけ `allowRemote: true` で表示し直す。
- 設定の「メールの外部の画像」を「毎回読み込む」（`alwaysLoadImages`）にすると、押さずに読み込む。**既定は「押したときだけ」。** 設定画面に「毎回読み込むと開封が送り手に伝わる」ことを書いてある。
- 本文中の cid: 画像は `replaceCidImages` で data URL に差し替える（§11.4）。
- ピンチ・ホイールで拡大できる。本文はスクロールせず、transform で動かす（パン・ピンチ・ホイール・ドラッグ）。
  - タッチ端末（`hasMouse` でない）では、iframe の上に透明な層（`touch-action:none`）を重ね、指の動きを親の文書で受けてパン・ピンチにする。本文の iframe は `allow-scripts` が無いので、iOS Safari では親から iframe の文書に付けたタッチのリスナーが呼ばれず、指の動きが背景へ連鎖してスクロールしていたため。層をタップしたときは、その位置のリンク（http(s)・mailto・tel）を新しいタブで開く。
  - 開いている間は、ページ（html・body）のスクロールを止め（`overflow:hidden`・`overscroll-behavior:none`）、閉じたら元に戻す。テキストのメールは内側の欄でスクロールし、端まで行っても背景へ連鎖しない（`overscroll-behavior:contain`）。
- 差出人ごとの「常に表示」は、設定を増やさないため作らない。

### 15.4 ログ（`safeLog.ts`）
- `console.*` を直接使うことは ESLint の `no-console` で禁止している（例外は `safeLog.ts` だけ）。すべて `logError` / `logWarn` / `logInfo(op, fields, detail)` を通す。
- 出すのは JSON 1行：`{ level, op, status?, count?, durationMs?, messageId?, threadId?, sendId?, requestId?, attempt?, reason?, errorName? }`。
  - `op` は `^[A-Za-z0-9_.:-]{1,64}$`（違えば `invalid-op`）。
  - `messageId` / `threadId` は16進6〜32文字のときだけ。
  - `sendId` / `requestId` は小文字の16進16〜32文字、`attempt` は1〜100の整数のときだけ（送信の印。§10.6 の 8）。
  - `reason` は `^[A-Za-z_]{1,64}$`（Gmail / OAuth の理由コード。渡された `detail` からも拾う）。
  - `errorName` は `^[A-Za-z]{1,40}$`（エラーの種類）。
- **エラーの `message` は出さない**（URL の検索語やアドレスを含みうるため）。形が合わないものは捨てる。
- 開発環境（`NODE_ENV === "development"`）でだけ、原因を追えるよう `detail` もそのまま出す。

### 15.5 そのほか
- 追加アカウントの OAuth は `state` を httpOnly Cookie で照らし合わせる（CSRF 対策）。
- 外部への通信は Google（OAuth・Gmail API）だけ。CDN・解析・外部フォントは使わない。例外は、本人の指示による新着通知（§13.16）と、本人がオンにしたときのリンクプレビュー（§13.18）。
- テストやコメントに実在のメールアドレスや実データを書かない（例は `user@example.com`）。

### 15.6 入力欄の iframe（`ComposeEditor.tsx`・`composeEditor.ts`・`composeHtml.ts`）
入力欄に入る HTML（下書き・引用・貼り付け・ドロップ）は、相手が送ってきたメールを含むので信頼しない。スクリプトを動かさず、外部の画像・CSS・フォントを読まない（開封が伝わらないように）。守りは次の4枚。
1. **iframe の中の CSP**：iframe は `srcDoc` で作り、最初の HTML の `<head>` の**先頭**に `<meta http-equiv="Content-Security-Policy" content="default-src 'none'; img-src data: blob: cid:; style-src 'unsafe-inline'; font-src data:">` を置く。`script-src` は書かない（`default-src 'none'` でインラインのスクリプト・`on〜` 属性・`javascript:` も止まる）。nonce も渡さない。中身（本文・署名・引用）は、この最初の HTML を読み終わってから DOM の操作で入れる。「メールの外部の画像」が「毎回読み込む」のときだけ `img-src` に `https:` を足す（iframe を作り直す）。CSS・フォントの外部読み込みはどの設定でも許さない。
2. **画面の CSP**（§15.1）：iframe も受け継ぐ（nonce の無いスクリプトは動かない）。
3. **入れるときの安全化**：入る経路（下書きの読み込み・端末の下書きの読み戻し・引用の差し込み・署名の差し込み・入れ替え・貼り付け・ドロップ・画像の挿入）は、すべて `composeHtml.ts` の安全化（`sanitizeHtml`。`htmlTree.ts` で1回なめる）を通し、`replaceContent`（`DOMParser` で読んで `importNode`）か `insertSafeHtml`（元に戻すの履歴に残すため `execCommand("insertHTML")`。安全化した HTML だけ）で入れる。取り除くもの：要素 `script`・`iframe`・`frame`・`object`・`embed`・`form`（中身は残す）・`input`・`button`・`select`・`textarea`・`link`・`meta`・`base`・`svg`・`math`・`noscript`・`template`・`audio`・`video` など、`style`（貼り付けのときだけ。引用・下書きの `style` は残すが `@import`・式を含むものは消す）。属性 `on〜`・`srcdoc`・`formaction`・`action`・`srcset`・`xmlns`、`href` / `src` などが `javascript:`・`vbscript:`・`data:`（画像の `data:image/png|jpeg|gif|webp|bmp` は除く。SVG は不可）のもの。style の宣言のうち `expression(`・`javascript:`・`-moz-binding`・`behavior`、貼り付けでは外部の `url(` も。貼り付け・ドロップは親で受けて既定の動きを止め（`preventDefault`）、中身を安全化してから入れる。**生の HTML の文字列を `innerHTML`・`outerHTML`・`insertAdjacentHTML`・`document.write`・`execCommand("insertHTML")`・`dangerouslySetInnerHTML` で入れることは、ESLint（`no-restricted-syntax`）でアプリ全体に禁止している。** 例外は `composeHtml.ts` の `insertSafeHtml` の1か所だけ。
4. **見張り**：親から iframe の body に `MutationObserver`（`childList`・`subtree`・`attributes`）を付け、足された要素・変わった属性を、安全化と同じ決まり（`isDangerousElement` / `isDangerousAttribute`）で調べてすぐ取り除く（ブラウザの既定の動きで入ったもの、元に戻すで戻ってきたものも）。取り除いたら `logWarn("compose.guard", { count })` で件数だけ残す。1回に調べるのは3000ノードまで、残りは次に回す。

- `sandbox="allow-same-origin allow-scripts"`（ほかの項目は足さない）。**メール本文を表示する iframe（§15.3）とは別の部品で、設定も共有しない。表示の iframe には `allow-scripts` を足さない。** `allow-scripts` と `allow-same-origin` を両方付けた iframe は、中で動いたスクリプトが自分の sandbox を外せるので、sandbox はスクリプトの守りとしては働かない。守りは上の4枚（理由と試作の結果は §18.3・§19）。
- 外への通信の報告（CSP の `report-uri` / `report-to`）は付けない（第三者に送らないため）。
- **確かめ方**：`npm test` で、中の CSP の形・sandbox の値・表示の iframe に `allow-scripts` が無いこと（`composeEditor.test.ts`）と、攻撃の文字列の安全化（`composeHtml.test.ts`）を毎回確かめる。実際のブラウザでの攻撃の E2E（Chromium・Firefox・WebKit と iPhone・Pixel の画面の真似で、下書き・引用・貼り付け・ドロップ・ブラウザの既定の動き・元に戻すの経路ごとに、スクリプトが動かないこと・外への通信が0件・送る HTML に危ないものが残らないこと）は `remail-e2e/editor-test`（CI では動かせないので、入力欄・`composeHtml.ts`・CSP・`securityHeaders.ts` を変えたら手元で通して作業報告に書く）。Chromium は CSP で止めた読み込みも「出そうとした」記録を残すので、外への通信は計測用のサーバーに実際に届いた数で数える。

---

## 16. テスト

- `npm test`（Vitest、`app/**/*.test.ts`、Node 環境）。
- テストは、絶対ルールに直結するモジュール（§12 のキー・グルーピング・フィルター、同期・解析・送信、暗号・保存、セキュリティヘッダー、設定の送り直しなど）と `app/api/config/route` に付ける。個別の一覧はリポジトリの `*.test.ts` が正。固有の確かめ方として、`migrations`（0003 が古い形式の行だけを消すか）、`composeHtml`（純正の見本 `__fixtures__/gmailCompose.json` と同じ HTML・テキスト版になるか、ブラウザごとの違いの吸収、署名・引用、本文が空か、攻撃の文字列、巨大・深い入力）、`composeEditor`（iframe の中の CSP と sandbox）がある。
- D1 は `fakeD1.testutil.ts` の偽物で試す。暗号は、テスト用に作った鍵を `process.env.TOKEN_ENCRYPTION_KEY` に入れて試す（本物の鍵は使わない）。
- **必ず境界値のテストを書くもの**（壊れると絶対ルールに直結する）：送信の MIME の組み立て（日本語の件名、長い件名、絵文字、Cc あり、日本語のファイル名、ヘッダーへの改行の差し込み）、宛先の計算（Reply-To、自分が送ったメールへの返信、全員に返信で自分を除く）、暗号化と HMAC（古い形式の値は読まずに例外で止まらない・鍵が無いと平文で保存しない）、入力の上限（巨大な入力・深い入れ子・壊れた MIME）、ログの伏せ字、送信結果の分類。
- `npm test`・`npm run lint`・`npx tsc --noEmit` の3つがすべて通ってから push する（CI でも確かめ、どれか失敗するとデプロイされない）。
- Lint のエラーは0に保つ。React Compiler 向けの4つのルールは誤検知が多いので警告にしてある。その行だけルールを外すときは `// eslint-disable-next-line <ルール> -- <理由>` と必ず理由を書く。`any` を使わない。

---

## 17. 変更時のチェックリスト

### 17.1 毎回の確認（`CLAUDE.md` の『毎回のチェック』が短い版）
- [ ] サーバー（D1・ログ）にメールの中身や平文の個人情報を書いていないか
- [ ] ログ出力は `safeLog.ts` を通しているか
- [ ] 外部ドメインへの通信（CDN・解析・画像など）を増やしていないか
- [ ] 送信処理に自動再試行を入れていないか（429・レート制限の 403 以外）
- [ ] 宛先（To / Cc / Bcc）・件名・スレッド・添付・署名が落ちる経路はないか
- [ ] 失敗したとき、画面に見える表示と次の行動があるか
- [ ] 異常に大きい・壊れた入力で固まらないか（上限があるか）
- [ ] D1 の変更は2段階で、古いコードでも壊れないか（移行が終わったら古い形式のデータと読むコードを消す。§6.1）
- [ ] Gmail API・Workers の呼び出し回数を増やしていないか（増やしたなら量と理由）
- [ ] 端末に新しく保存するものは、アカウント別で、ログアウト（1つだけのログアウトを含む）で消えるか
- [ ] 新しい設定は、共通設定（`SYNCED_SETTING_TYPES` / `COMMON_SETTING_KEYS`）かアカウント設定（`ACCOUNT_SETTING_TYPES`）のどちらかに足して D1 に置いたか（端末だけに置いていないか）
- [ ] 設定・フィルター・グループ・送信元で、アカウントを取り違える経路はないか（ほかのアカウントのメールを混ぜていないか）
- [ ] CSP を広げすぎていないか（`script-src` に `'unsafe-inline'` を戻さない、CSP を `next.config.ts` に入れない）
- [ ] 入力欄に HTML を入れる経路を足したら、`composeHtml.ts` の安全化を通しているか。入力欄・`composeHtml.ts`・CSP・`securityHeaders.ts` を変えたら、`remail-e2e/editor-test` の攻撃の E2E（`node editor-test/build.mjs && node editor-test/run-attacks.mjs`）が全ブラウザで通るか
- [ ] 常に見える画面の要素を増やしていないか、既存の色と部品に合っているか
- [ ] 最初の表示やスクロールを遅くする処理を入れていないか
- [ ] テスト・lint・型チェックが通るか

### 17.2 送信まわりを変えたときの比較テスト
同じ内容を**純正 Gmail** と **Re:Mail** の両方から送り、受信側で「メッセージのソースを表示」して比べる。
- 新規作成（日本語の件名・絵文字・長い件名）
- 返信（スレッドがつながるか。相手側が Gmail でも Outlook でも）
- 全員に返信（Cc が残るか）／相手のみ（Cc に届かないか）／Reply-To 付きのメールへの返信
- 転送（HTML・添付・本文中の画像）
- 添付（日本語のファイル名、5MB 超、25MB 近く）
- 送信元エイリアス・署名（署名の読み込みに失敗したときの確認も）
- **Bcc**（受信側と自分の送信済みの両方でソースを見る）：To＋Bcc、Bcc だけ、To＋Cc＋Bcc。受信者側のメールに Bcc ヘッダーが無いこと、Bcc の人に届くこと、自分の送信済みに Bcc が残ること、ヘッダーの並び（純正の送信済みでの Bcc の位置）、Bcc だけのときの To ヘッダー（純正が付けるか）
- 返信で Cc を足す：スレッドがつながること、件名が「Re: 元の件名」のままのこと
- ほかのチャットのメールを返信元にして、今のチャットの相手に送る：スレッドと引用
- 送信結果が分からないときの照合：Bcc だけの送信でも `verifySent` が一致を見つけられること
- **書式**：純正 Gmail と Re:Mail で同じ書式（フォント・大きさ・太字など・色・配置・リスト・インデント・引用・リンク）のメールを送り、受信側のソース（HTML とテキスト版）を比べる
- **本文中の画像**入りのメールと、ほかの場所（Excel・Web ページ・Google スプレッドシート）からコピーした**表**を貼ったメールを、純正から同じように貼って送ったものと比べる。Gmail・Outlook・iPhone のメールでも見る
- 純正で書式を付けた下書きの HTML を入れて（テスト用に貼り付ける）、書式を崩さずに編集・送信できること
- iPhone・Android で日本語の入力・変換・取り消し・選んだ文字のバー・キーボードとの重なり
- **Gmail の下書きとの同期（Re:Mail → Gmail）**：純正 Gmail（PC とスマホ）と Re:Mail を並べて
  - Re:Mail で書いてチャットを移る／タブを閉じる／1分待つ → 純正の下書きに、書式・引用・署名の付いた完成形で出る。返信なら純正のスレッドの中に出る
  - その下書きを純正から送る → 受信側のソースが Re:Mail から送ったものと同じ
  - Re:Mail で送る（`drafts.send`）→ 純正の下書きが消え、送信済みに1通だけ。Gmail は送るときに Message-ID を付け替えるので（§10.6）、照合は宛先・件名・時刻・本文の冒頭で行われること
  - 純正で送った直後に Re:Mail で送信を押す → 二重に送られず「別の場所から送信済みです」と出る
  - 本文を消して既定に戻す → 純正の下書きが消える
  - 通信を切って書く → 再接続・再起動で Gmail に保存される
- **Gmail の下書きとの同期（Gmail → Re:Mail）**
  - 純正で書式・署名・引用・本文中の画像・添付を付けた下書き → Re:Mail の入力欄に崩れずに出る。そのまま Re:Mail から送っても署名・引用が二重にならず、添付も付く
  - 純正で下書きを書き換える → 1分ほどで入力欄が変わる。両方で書き換える → 競合の確認が出る
  - 純正で下書きを送る → Re:Mail の入力欄が空に戻り「Gmail から送信されました」
  - 同じ相手に下書きが2つ → 「ほかに下書きが1件」から選べる。宛先のない下書き → 一覧の上に出る

### 17.3 自動の結合テスト（まだ作っていない）
PC では `~/remail-e2e`（リポジトリの外）で、本番の Re:Mail と純正 Gmail を画面で操作して確かめる（`docs/claude/browser.md`）。Muse では、本番の画面で2つの開発用アカウント間の送受信を確かめられる。ただし自動の結合テストはまだ無い。作るなら、Re:Mail の送信処理で A から B に送り、B 側で `format=raw` を取ってヘッダー・スレッド・Cc・添付・文字コードを自動で調べられる。純正 Gmail から一度送ったソースを「正解」として保存しておけば、比べるところまで自動にできる。

---

## 18. 既知の問題・残り課題

### 18.1 直したもの（2026-10-22〜23）
README 作成時のコード確認で見つかった不具合は、すべて直した。現行の動きは各節に反映済み（アーカイブ移動のラベル操作とアカウントごとの送信は §12.1、完全削除を 400 で断るのは §9）。削除が Gmail で失敗したら、そのステータスと理由を返す。

### 18.2 2026-10-23 のコード確認で気づいた点（すべて対応済み）
すべて対応済みで、現行仕様は各節に反映済み（設定の置き場所は §8.3.1、`/api/config` がアドレスだけを読む点は §8、返信欄の送信元は §13.8、移行の完了は §6.1）。以前の置き場所の古い写しは、読んだときに消す。既読・未読の失敗の文言は「元の既読・未読の状態に戻ります」。

### 18.3 ルールとのギャップのうち、開発者が判断してそのままにするもの
| 項目 | 理由 |
| --- | --- |
| メール本文の iframe の `sandbox` に `allow-same-origin` が付いている | `allow-scripts` は無いので本文のスクリプトは動かない。これ以上の項目は足さない |
| CSP の `style-src` に `'unsafe-inline'` が残っている | React の style 属性とメール本文の style が使うため。CSS ではスクリプトは動かない |
| 入力欄の iframe に `allow-scripts` を付けている（`allow-same-origin allow-scripts`） | Safari（WebKit）は `allow-scripts` の無い iframe の中のイベントを親に渡さず、入力欄が作れないため（§19）。守りは中の CSP・画面の CSP・入れるときの安全化・見張りの4枚（§15.6）。メール本文を表示する iframe には付けない |

ほかに、品質の改善候補として `next.config.ts` の `ignoreBuildErrors: true` がある（CI で `tsc` を通しているので実害は無い）。

### 18.4 一般公開に向けて残っているもの
- **Google の OAuth 審査**：`gmail.modify` は制限付きスコープなので、100人を超えて公開するには審査と第三者のセキュリティ評価（CASA）が要る。今は審査を受けずに本番にしているので、「未確認のアプリ」の警告が出て、使える人は合計100人まで（§7.6）。審査では、ドメインの所有を Search Console で確かめる必要があるので、先に独自ドメインを取る。D1 に平文の個人情報を残さない形にしたので、審査で説明する範囲は小さくなった。
- **プライバシーポリシー・利用規約**：プライバシーポリシーは `/privacy` に掲載済み。お問い合わせ先（`app/privacy/contact.ts` の `PRIVACY_CONTACT_EMAIL`）はまだ例のアドレスのままで、独自ドメインを取ったらそのドメインのアドレスに変える。利用規約はまだ。
- **実際の利用者のメールでの検証**：ログには中身を残せないので、ログには「どの処理で・どの種類の失敗か」だけを残し、再現は利用者の同意を得た報告で行う。

---

## 19. 設計判断の記録

| 判断 | 理由 |
| --- | --- |
| 自前のサーバーを持たず、Cloudflare Workers ＋ D1 にする | 固定費をドメイン代と Workers の有料プランだけにするため |
| メールを保存しない（R2 も使わない） | ルール1。添付の一時保管も個人情報の保存にあたる |
| チャットはアカウントごとに完全に分ける | 文脈の混在と送信元の取り違え（ビジネス上の事故）を避けるため |
| 書式付きの入力欄を、依存パッケージを足さずに自前で作る（iframe ＋ designMode、HTML の読み書きも自前） | 依存を増やさない方針（§0.3）。HTML の安全化・整形・テキスト版を、純正 Gmail から送った見本と比べて確かめられる形にするため |
| 入力欄の iframe に `allow-scripts` を足す（案A） | 下の試作の結果。案C（`allow-scripts` なしのまま Safari だけ機能を減らす）は、iPhone のすべてのブラウザと Mac の Safari で Enter の決まり・ショートカット・文字だけの貼り付け・画像のドロップ・貼る前の安全化が使えず、選択範囲を定期的に見に行く無理も出て、ブラウザごとに2通りの動きを確かめ続けることになる。案B（iframe を使わず画面に直接置く）は、画面の CSP が外部の画像を許しているため、安全化を1つ取りこぼすと引用の中のトラッキング画像が読まれる（守りが1枚）。案A は全ブラウザで同じに動き、守りが4枚（§15.6）。弱いところは、sandbox がスクリプトの守りとして働かないこと（承知のうえで選んだ） |
| HTML の読み書きを DOMParser ではなく自前の `htmlTree.ts` にする | DOM の無い Node のテストで、純正の見本との比較・攻撃の文字列の安全化を確かめるため。入れるときはブラウザの DOMParser で読み直し、見張りでもう一度確かめる |

**入力欄の試作の結果**（Playwright で Chromium・Firefox・WebKit と iPhone・Pixel 相当の画面で比較）：`allow-same-origin` だけでは、WebKit（Safari・iPhone）でキー入力・貼り付けのイベントが画面側に届かず、貼り付けを安全化してから入れることもできない（WebKit は親が付けた処理でも、スクリプトを許していない iframe の中のイベントでは呼ばない）。案A（`allow-scripts` を足す）と案B（画面の中の div）は全ブラウザでイベントを受けられるが、案B は安全化を通らない分について外部の画像などが読まれる。中のスクリプトは、案A でも中の CSP で止まる。

| roomKey の区切りに `\u0000` を使い、`roomKey.ts` に集める | 表示名に区切りと同じ文字が入る衝突を構造的に防ぐため。型でも取り違えを防ぐ |
| グループのメールを D1 に残さず、参加者（To＋Cc、受信は差出人も）の集合で毎回判定する。自動のグループも D1 に書かない | 送るたびに D1 のデータが増えないようにするため |
| セッションを持たないアカウントのトークンは D1 に暗号化して置き、暗号化 Cookie には移さない | Cookie だと連携が「その端末・そのブラウザだけ」になりログアウトで消える／1つ約4KB で連携が多いと入らない／トークン更新のたびに書き換えて同時リクエストどうしで上書きし合う／D1 のトークンはすでに暗号化済みで、移しても安全性はそれほど上がらない |
| HMAC の鍵を新しいシークレットにせず、`TOKEN_ENCRYPTION_KEY` から HKDF で派生させる | シークレットを増やさないため |
| 保存の形の変更を2段階で入れ、終わったら古い形式を消す | ロールバックで壊れないようにするため。移行が終わったら古い形式を読むコードを消し、コードを単純にする |
| 鍵が無ければ例外にし、平文で保存しない | ローカル開発の便利さより、D1 に平文の個人情報を書く道をなくすことを取った（ルール1） |
| 送信を自動で再試行しない | 5xx やタイムアウトでも送れている可能性があり、再試行すると二重送信になる |
| Message-ID を自前で決め、純正の形にする | 結果が分からないときの照合に使うため。Re:Mail から送ったことが分からないように |
| 送信を upload エンドポイントにする | raw を JSON に入れる方式は数MB を超えると失敗したため |
| 差分同期を history API にする | 最新100通を毎分取り直す方式は Gmail API の利用上限をすぐに使い切ったため |
| 読み込めなかったメールは ID で取り直す | 一覧ごと取り直すと利用上限にすぐ触れ、かえって読み込めない数が増えたため |
| 401 ですぐにログアウトしない | トークン更新の一時的な失敗で勝手にログアウトされ、下書きまで消えたため |
| ブラウザに返すセッションからアクセストークンを除く | ページ上でスクリプトが動いても Gmail の鍵を持ち出せないように |
| 設定を端末ではなく D1 に置く | どの端末でも同じにし、ログアウトで消えないように |
| CSP を nonce にする | `script-src 'unsafe-inline'` をなくすため |
| HTML メールの外部画像を既定で読み込まない | トラッキングピクセルで開封や IP が送り手に伝わるのを防ぐため |
| 専用の右クリックメニューを作らず、選択モードとアクションバーにまとめる | PC とモバイルで同じ操作にし、画面の部品の種類を増やさないため |
| `groupEmailsByRoom` はローカルキーを返し、複合キーにするのは `mergeAccountGroups` | 複数アカウント対応のとき、既存のグルーピングのロジックを一切変えずに済ませるため（広がる破損を防ぐための、意図した仕様からの逸脱） |
| 複数のアカウントを対等に扱い、画面から「連携」「メイン」の区別をなくす | ログインできた＝同じ人なので、どのアカウントも同じように使え、どれでも1つだけログアウトできるようにするため |
| 設定をそのアカウント自身の置き場所に保存する | ほかのアカウントの付属として使っていたアカウントで直接ログインしても、同じ設定で使えるようにするため |
| フィルターをアカウントごとにする（アカウントの決まっていないフィルターは一致させない） | どのアカウントのフィルターかを明確にし、ほかのアカウントのメールを混ぜない（送信元の取り違えなどを防ぐ）ため |
| セッションを持つアカウントのログアウトは、ほかのアカウントへ引き継ぐ | 1つだけログアウトしても、残りのアカウントを使い続けられるようにするため。ログアウトしたアカウントのトークンは残さない |
| 権限の一覧を `googleScopes.ts` の1か所にまとめる | あとから追加したアカウントだけ `profile` が無く、名前と画像が出なかったため |
| 既読・未読を自動にする設定は既定でオフ | Gmail の状態を勝手に変えないため（シンプルなデザイン：新しい機能は既定でオフ） |
| 入力欄の文字を16pxにし、viewport で拡大を止めない | iOS Safari が入力欄へのフォーカスで画面を拡大するのを防ぎつつ、利用者がピンチで拡大できるようにするため |
| 外部の画像の読み込みと既読をそろえない | Gmail の既読は相手に伝わるものではなく、そろえる必要がないため（一度入れて元に戻した） |
| 完全削除を作らない | `gmail.modify` では使えず、作るには権限を増やす必要があるため（ルール1-6） |
| リフレッシュの同時実行をメモリの Map でまとめる | 同じインスタンス内での二重リフレッシュを防ぐ簡易な対策。厳密にするなら D1 に「リフレッシュ中」の印を持たせる |

---

## 20. 今後の構想（すべて §0 の範囲内で）
- **Outlook / iCloud 対応**：Gmail 固有の処理（ラベル名・history 同期・MIME の解読・upload 送信・sendAs）を差し替えやすい形を意識する。送信の忠実性のテストはプロバイダーごとに行う。
- **Android / iOS アプリ**：端末内の保存の決まり（アカウント別・消せる）を引き継ぐ。
- **AI 機能（有料プラン）**：Workers AI を使い、**オプトイン・その場で処理して保存しない・ログに残さない・学習に使われない**ことを条件にする。AI が書いた返信は、本人が確かめてから送る（自動で送らない）。
- **画像のプロキシ**：Worker を通して（保存せずに）中継すれば、既定で画像を出しても送り手に IP や開封時刻が伝わらない。Workers のリクエスト数との兼ね合いで判断する。
- **構成の見直し（要調査）**：ブラウザから Gmail API を直接呼べば、メールが Worker を通らなくなる。ただし「ブラウザにアクセストークンを渡さない」方針にしたので、採るなら安全性の比較から考え直す。
- **R2**：使わない方針。

---

## 21. Claude Code（PC）・Muse の役割分担
- **Muse**（Meta の AI エージェント）：仕様設計、原因の仮説出し、指示文づくりから、スマホからの指示の実行（実装・push・本番の確認・報告）までを担う。**指示文には、関係する §0 のルールを必ず書き添える。** 指示文は宛先（Claude Code か Muse 自身か）を分けて書く。確認手順は、本番サイトとブラウザの操作だけで済む形にする。実行環境と権限、シークレットの扱いは `CLAUDE.md` の「実行環境」と `docs/claude/secrets-deploy.md` が正。通常のデプロイとマイグレーションは GitHub Actions 経由を基本とする。既存の `TOKEN_ENCRYPTION_KEY` は上書きしない（変えると D1 のトークンと設定がすべて読めなくなる。変えるときはユーザーが行う）。
- **Claude Code（PC の VSCode）**：PC での開発。実装・テスト・`~/remail-e2e` での本番の確認（`docs/claude/browser.md`）・push。作業ルールは `CLAUDE.md` に従う。README は変えた節だけ直す。
- **この README を正とする。** 大きな変更をしたら、同じコミットで README の該当箇所も直す。

---
