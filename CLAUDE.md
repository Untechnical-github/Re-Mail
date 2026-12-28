# Re:Mail（Claude Code 向け）

Gmail をチャット風（相手ごとのトークルーム）で読み書きする Web アプリ。Next.js（App Router）＋OpenNext で Cloudflare Workers、設定は D1。仕様の正は `README.md`。中核は `app/hooks/useMailApp.ts`（フック `app/hooks/use*.ts`、所在は README §5・§13）、純粋関数は `app/lib/`。

## 読み方（トークンを節約する。必ず守る）
- **大きいファイルは全体を読まない。** `README.md`・`composeHtml.ts`・`modals/FilterToolModal.tsx`・`useMailApp.ts`・`useMailSync.ts`・`api/emails/route.ts`・`composeEditor.ts` 等は `grep -n` で探し、offset / limit で要る範囲（目安200行）だけ読む。README は `grep -n "^##"` で節を探し、その節だけ。
- サブエージェントは原則使わない（読み直しで増えて遅くなる）。例外は、何十ものファイルをまたいで探し結果一覧が長くなりそうなときの Explore だけ。同じ範囲を読み直さない（編集後の確認も含む）。
- 出力は絞る：`npm test 2>&1 | tail -40`、`npx tsc --noEmit 2>&1 | head -40`、`npm run lint 2>&1 | tail -40`。CI は `gh run watch --exit-status > /dev/null && echo OK || gh run view --log-failed | tail -80`。
- スクリーンショット・画像は失敗原因を見るときだけ開き、報告に付けない。指示文にあっても画面確認はテスト・DOM・値の読み取りで文字報告。
- 詳しい決まりは `docs/claude/` にある。**下の表の作業をするときだけ**、その1つを読む。

| 作業 | 読む |
| --- | --- |
| D1・migrations・設定保存・暗号・トークン | `docs/claude/d1.md` |
| 複数アカウント・roomKey・設定・送受信コード | `docs/claude/code.md` |
| 入力欄・`composeHtml.ts`・CSP・`securityHeaders.ts`・iframe | `docs/claude/editor-security.md` |
| シークレット・環境変数・デプロイ失敗・本番確認 | `docs/claude/secrets-deploy.md` |
| ブラウザでの画面・送受信確認（`~/remail-e2e`） | `docs/claude/browser.md`（PC のときだけ） |
| Muse の環境で動く | `docs/claude/muse.md` |

## 実行環境（仕様設計と指示文づくりは Muse）
- **PC の VSCode**：ブラウザ確認は `~/remail-e2e`（リポジトリ外、Playwright＋手でログインしたプロファイルで本番操作。`docs/claude/browser.md`）。push は自分で（「Git とデプロイ」）。
- **Muse の環境**：`docs/claude/muse.md` を読む。既存の `TOKEN_ENCRYPTION_KEY` は上書きしない（変えると D1 のトークンと設定がすべて読めなくなる）。

## 大きな指示文の進め方（コンテキストを溜めない）
- 指示文を単独でテスト・コミットできる段階に分け TaskCreate で並べ、1つずつ commit・push。
- 段階ごとに `.claude/handoff.md`（git 管理外）を書き直す：終わった／次の段階・決まったこと・注意点（20行以内）。圧縮後・新会話の再開時は他ファイルより先に読む。
- 指示文に「止まって報告」とある所では止まる。

## 絶対ルール（最優先。ぶつかったら実装せず、どのルールとぶつかるか報告して止まる）
1. **個人情報を漏らさない・貯めない**：D1・ログにメール中身・平文個人情報を置かない（要るものは `tokenCrypto.ts` で暗号化・HMAC）。ログは `safeLog.ts` のみ（`console.*` 禁止）。外部通信（CDN・解析・外部フォント・外部 API）を増やさない。HTML メールの外部画像は本人の操作か設定なしに読まない。端末保存はアカウント別でログアウトで消える（`deviceData.ts`）。OAuth スコープを増やさない。
2. **純正 Gmail と同じに送受信する**：宛先（To / Cc / Bcc）・差出人・件名・スレッド・署名・引用・添付・文字コードを落とさない・変えない。**送信は自動再試行しない**（`fetchWithRetry` を通さない。結果不明なら送信済みと照合し、だめならユーザーに確かめる）。返信は `In-Reply-To` / `References` / `threadId` を付ける。純正と違う結果になる場合だけ、必要最低限の文で送る前に伝える。
3. **止まらない**：入力中の本文・添付を失わない。失敗は必要最低限のエラー文だけ伝える（`alert()` 禁止）。次の行動の案内は付けない。1件の失敗で一覧・他アカウントを止めない。長さ・深さ不定の入力には上限を置き、後戻りが爆発する正規表現を書かない。

## サブテーマ（絶対ルールの範囲内で）
- **コスト**：依存を足さない（要るなら理由・バンドルサイズを添えて確認）。有料サービス・R2 不使用。Gmail API・Workers 呼び出しを増やすなら量を見積もり報告。
- **案内文を足さない**：画面上の案内文・説明文・括弧書きは付けない。見出し・ボタン名・項目名・状態表示・必要最低限のエラー文だけにする。確認画面だけ対象外。
  結果が画面で見える成功通知（「保存しました」「追加しました」「切り替えました」等）も足さない。通知してよい成功は、結果が画面外・見えないもの（コピー・送信）、一部だけ完了したもの、取り消し付きのものだけ。
- **シンプルで多機能**：常時表示は送信・添付・返信程度。新機能はアクションバー・設定・モーダルに置き既定オフ。色は `app/globals.css` のデザイントークン（アクセント紫 `#7C5CFF` 系・ライト／ダーク両対応。色の値を直書きしない）と `components/kit.tsx` / `ui.tsx` / `Modals.tsx` の部品に合わせ、PC・モバイル両方で確かめる。
- **最速**：端末内キャッシュと差分取得で速くし、最初の表示を遅らせない。
- ぶつかったら、取った側と理由を報告に書く。

## してはいけないこと
- `.next/` `.open-next/` `.wrangler/`・Next.js 自動生成ファイル（`next-env.d.ts`・`types/routes.d.ts` 等）の手編集、`wrangler.json` の `database_id` 変更。
- シークレット・トークン・`.dev.vars` の値を見る・書く。実在アドレス・実データをテスト・コメントに書く（例 `user@example.com`）。
- 適用済み migration の書き換え・`DROP TABLE`。
- メール本文 iframe の `sandbox` への項目追加。入力欄 iframe に `composeHtml.ts` の安全化を通さず HTML を入れる。
- 2026-10-22 までに直したルール違反を未修正として作り直す。新規発見の違反は悪化させず、大きいものは直さず報告する。

## Git とデプロイ
- `main` 1本、PR なし。開始前に `git pull origin main`、日本語1行メッセージで直接コミットし `git push origin main`。push で Actions がデプロイ（手動 deploy は Actions が使えないときだけ）。push 後は上の絞ったコマンドで CI を確かめ、失敗したら原因を調べて報告。

## 毎回のチェック（報告に結果を1行ずつ書く）
- push 前に `npm test`・`npm run lint`・`npx tsc --noEmit` 通過。lint エラー0、`any` 不使用、ルールを外すときは `-- 理由`。
- `app/lib/` 変更時はテスト追加（送信 MIME・宛先・暗号・上限は境界値まで）。
- 絶対ルール1〜3・サブテーマ・「してはいけないこと」を自己点検し、結果を報告に1行ずつ書く（D1・ログの個人情報、外部通信、送信の再試行、宛先等の欠落、失敗表示、入力上限、D1 非破壊、依存・API 増、常時表示要素、アカウント別の端末保存）。
- README は**変えた節だけ**直す（全体を読まない・書き直さない）。
- 実機でしか確かめられないこと（ログイン・送受信・添付）はユーザーの確認手順を報告に書く。送信まわりは純正 Gmail と送り比べる手順も。
