# シークレット・デプロイの決まり（環境変数・シークレット・デプロイの失敗・本番の確認に触るときだけ読む）

- `.env.local`・`.dev.vars`・シークレット・API キー・トークンの値を、ファイル・コミット・ログに書かない。Claude は値を見ない・保管場所を聞き出さない。
- シークレットの名前（値はどこにも書かない）：
  - Worker 用（`npx wrangler secret put <名前>`）：`AUTH_SECRET` `GOOGLE_CLIENT_ID` `GOOGLE_CLIENT_SECRET` `TOKEN_ENCRYPTION_KEY`
  - 新着通知用（無くてもほかの機能は動く。README §9.8・§13.16）：`VAPID_PUBLIC_KEY` `VAPID_PRIVATE_KEY` `VAPID_SUBJECT` `GMAIL_PUBSUB_TOPIC` `PUBSUB_VERIFICATION_TOKEN`
  - 翻訳用（無くてもほかの機能は動く。README §13.21）：`AZURE_TRANSLATOR_KEY`・`AZURE_TRANSLATOR_REGION`（グローバル以外のリソースのときだけ）
  - ドライブから添付用（無くてもほかの機能は動く。README §13.22）：`GOOGLE_PICKER_API_KEY`（ブラウザ向けの API キー。本人が登録済み）
  - GitHub Actions 用（`gh secret set <名前>`）：`CLOUDFLARE_API_TOKEN`（Workers 編集＋D1 編集）`CLOUDFLARE_ACCOUNT_ID`
- 新しい環境変数・シークレットが要る変更では、**push の前に**登録する（後だとデプロイ後の動作確認に失敗して前の版に戻る）。Muse の環境では、保管庫のトークンで REST API 経由で自分で登録する（`cf_api.py secret-put`。値は標準入力でのみ渡す）。トークンが使えない環境では、名前と登録のコマンドをユーザーに伝えて登録してもらう。
- 本番への操作（シークレットの登録・変更、本番 D1、デプロイ）は Cloudflare REST API 経由で行える（2026-11-18 の本人の決定で権限を解放。wrangler には保管庫のトークンを渡せない）。既存の `TOKEN_ENCRYPTION_KEY` は上書きしない（変えると D1 のトークンと設定がすべて読めなくなる。変えるときはユーザーが行う）。通常のマイグレーションとデプロイは GitHub Actions 経由を基本とする。
- トークンは Muse の保管庫（Secure Vault）に登録済みで（コネクタ `custom.cloudflare`）、Muse からは値そのものに触れられない。呼び出しは保管庫経由で REST API に行う（手順は `~/workspace/custom-connectors/custom.cloudflare/CONNECTOR.md`）。認証エラーで通らないときは、失効している可能性があるので、そこで止まってユーザーに報告する。
- ローカル開発でも暗号の鍵が要るので、ユーザーが `.dev.vars` に開発用の鍵を入れる。
- デプロイは `.github/workflows/deploy-worker.yml`（`main` への push で、Worker に関係するファイルが変わったときだけ動く）。README など文書だけの push では動かない。やり直すときは `gh workflow run deploy-worker.yml` か `gh run rerun <ID> --failed`。
- 本番：https://re-mail.eusng90912.workers.dev 。デプロイ後の動作確認（`script/ci/health-check.sh`）に失敗すると1つ前の版に自動で戻る。
- 手で `wrangler deploy` / `opennextjs-cloudflare deploy` を実行するのは、Actions が使えないときだけにする。そのときもビルドは必ず `npm run cf-build`（`opennextjs-cloudflare build` だけではトップページの静的アセットと `_headers` ができず、画面が動かない。README §15.1）。
- よく使うコマンド：開発 `npm run dev`、Workers 用ビルド `npm run cf-build`、ローカルの Workers 環境 `npm run preview`。
- コミットメッセージには、何をなぜ変えたかを日本語1行で書く。`npm test`・`npm run lint`・`npx tsc --noEmit` は CI でも確かめ、1つでも失敗するとデプロイされない。
