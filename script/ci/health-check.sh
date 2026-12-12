#!/usr/bin/env bash
# デプロイした Worker の動作確認。反映を待つため、少し間を空けて最大3回試す。
# - トップページと、Auth.js のプロバイダー一覧（Worker 上の Next.js と
#   AUTH_SECRET などのシークレットが揃っているか）の両方が正しく応答するか
# - トップページ（静的アセット）の CSP のハッシュがページ内のインラインスクリプトすべてと合い、/privacy の CSP の nonce が
#   インラインスクリプトすべてと合っているか（合わないとスクリプトが止まって画面が動かないのに、ページ自体は 200 を返すため、ここで見る）
set -euo pipefail
URL="${HEALTH_CHECK_URL:-https://re-mail.eusng90912.workers.dev}"

# CSP とスクリプトが合っているか（/ はハッシュ、/privacy は nonce。script/ci/check-csp.mjs）
check_csp() {
  node script/ci/check-csp.mjs "$URL"
}

for i in 1 2 3; do
  if curl -fsS -o /dev/null "$URL/" \
    && curl -fsS "$URL/api/auth/providers" | grep -q '"google"' \
    && check_csp; then
    echo "Worker は正常に応答しています"
    exit 0
  fi
  sleep $((i * 10))
done
echo "::error::Worker が正しく応答しません: $URL"
exit 1
