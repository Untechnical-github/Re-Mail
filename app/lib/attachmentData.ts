// 添付の取得まわりの小さな純粋関数

// Gmail の添付は base64url（- と _、パディングなしのことがある）。標準の base64 に直す
export function attachmentBase64FromGmail(data: string): string {
  const b64 = data.replace(/-/g, "+").replace(/_/g, "/").replace(/=+$/, "");
  return b64 + "=".repeat((4 - (b64.length % 4)) % 4);
}

// 返らない処理で画面が止まらないよう、期限を過ぎたら失敗として扱う（元の処理は止めない）
export function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error("timeout")), ms);
    promise.then(
      (v) => { clearTimeout(timer); resolve(v); },
      (e) => { clearTimeout(timer); reject(e); },
    );
  });
}
